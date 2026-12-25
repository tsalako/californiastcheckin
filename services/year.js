// The "Your <year>" section guests see on their card from December through February.
const { formatInTimeZone } = require("date-fns-tz");
const { prisma } = require("../utils/db");
const { getLevelDetails } = require("../utils/levelConfig");

const TIME_ZONE = "America/Los_Angeles";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Check-ins before 5 AM belong to the night before.
const NIGHT_ENDS_AT_HOUR = 5;
const MIN_GAP_DAYS = 14;
const MIN_VISITS_TO_COMPARE = 7; // In one year.
// The first year this ran, guests also got 2025. That was a one-time extra.
const BONUS_YEARS = { 2026: [2025] };

// December shows the current year so far; January and February show the finished one.
function getYearToShow(now) {
  const [year, month] = formatInTimeZone(now, TIME_ZONE, "yyyy-M").split("-").map(Number);
  if (month === 12) return year;
  if (month <= 2) return year - 1;
  return null;
}

// Calendar days are handled as UTC midnights so arithmetic isn't affected by daylight saving.
const toDay = (key) => Date.parse(`${key}T00:00:00Z`);
const formatDay = (day, pattern) => formatInTimeZone(new Date(day), "UTC", pattern);

function getVisitDays(occurredAt) {
  const date = formatInTimeZone(occurredAt, TIME_ZONE, "yyyy-MM-dd");
  const isLateNight = Number(formatInTimeZone(occurredAt, TIME_ZONE, "H")) < NIGHT_ENDS_AT_HOUR;
  return { date, night: isLateNight ? toDay(date) - DAY : toDay(date) };
}

function levelFact(visitsBefore, visitsAfter) {
  const from = getLevelDetails(visitsBefore).name;
  const to = getLevelDetails(visitsAfter).name;
  if (from === to) return null;
  return { label: "Level", value: visitsBefore ? `From ${from} to ${to}` : `Reached ${to}` };
}

function favoriteNightFact(nights) {
  const counts = new Map();
  for (const night of nights) {
    const weekday = formatDay(night, "EEEE");
    counts.set(weekday, (counts.get(weekday) || 0) + 1);
  }
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] < 2 || first[1] === second?.[1]) return null;
  return { label: "Favorite night", value: `${first[0]}, ${first[1]} of your ${nights.length} nights` };
}

function streakFact(nights) {
  const weekOf = (night) => Math.floor((night / DAY + 3) / 7); // Weeks start on Monday.
  let best = null;
  let current = null;
  for (const night of nights) {
    const week = weekOf(night);
    if (current && week - current.week <= 1) {
      current = { ...current, week, end: night, weeks: current.weeks + (week - current.week) };
    } else {
      current = { week, start: night, end: night, weeks: 1 };
    }
    if (!best || current.weeks > best.weeks) best = current;
  }
  if (!best || best.weeks < 2) return null;
  const [from, to] = [formatDay(best.start, "MMMM"), formatDay(best.end, "MMMM")];
  const when = from === to ? `in ${from}` : `from ${from} to ${to}`;
  return { label: "Longest streak", value: `${best.weeks} weeks in a row, ${when}` };
}

function gapFact(nights) {
  let best = null;
  for (let i = 1; i < nights.length; i++) {
    const days = Math.round((nights[i] - nights[i - 1]) / DAY);
    if (!best || days > best.days) best = { days, from: nights[i - 1], to: nights[i] };
  }
  if (!best || best.days < MIN_GAP_DAYS) return null;
  const range = `${formatDay(best.from, "MMM d")} to ${formatDay(best.to, "MMM d")}`;
  return { label: "Longest gap", value: `${best.days} days, ${range}` };
}

// Of the nights this guest came, the one with the most people checked in.
async function biggestNightFact(nights) {
  if (!nights.length) return null;
  const keys = nights.map((night) => formatDay(night, "yyyy-MM-dd"));
  const [biggest] = await prisma.$queryRaw`
    SELECT night, people FROM (
      SELECT
        to_char(
          ("occurredAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Los_Angeles')
            - make_interval(hours => ${NIGHT_ENDS_AT_HOUR}::int),
          'YYYY-MM-DD'
        ) AS night,
        (COUNT(DISTINCT "userId") + COUNT(*) FILTER (WHERE "userId" IS NULL))::int AS people
      FROM "Visit"
      WHERE "occurredAt" >= ${new Date(nights[0])}
        AND "occurredAt" < ${new Date(nights[nights.length - 1] + 2 * DAY)}
      GROUP BY 1
    ) AS nightly
    WHERE night = ANY(${keys})
    ORDER BY people DESC, night DESC
    LIMIT 1`;
  if (!biggest || biggest.people < 2) return null;
  return {
    label: "Biggest night you were here for",
    value: `${formatDay(toDay(biggest.night), "MMM d")}, with ${biggest.people} people`,
  };
}

// How many of the year's other guests this one visited more than. Null below half, or with
// few visits, where a high percentage only shows how rarely most guests come back.
async function getPercentBeaten(userId, year, visits) {
  if (visits < MIN_VISITS_TO_COMPARE) return null;
  const [row] = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS guests, (COUNT(*) FILTER (WHERE visits < ${visits}))::int AS beaten
    FROM (
      SELECT COUNT(*) AS visits
      FROM "Visit" v JOIN "User" u ON u.id = v."userId"
      WHERE u.role <> 'house' AND u.id <> ${userId}
        AND EXTRACT(YEAR FROM v."occurredAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Los_Angeles') = ${year}::int
      GROUP BY u.id
    ) AS guests`;
  const percent = row.guests ? Math.floor((row.beaten / row.guests) * 100) : 0;
  return percent >= 50 ? percent : null;
}

// `all` is every visit the guest has made, oldest first. Null if none were in `year`.
async function getYearInReview(userId, year, all) {
  const visits = all.filter(({ date }) => date.startsWith(`${year}-`));
  if (!visits.length) return null;

  const months = Array(12).fill(0);
  for (const { date } of visits) months[Number(date.slice(5, 7)) - 1] += 1;

  const visitsBefore = all.filter(({ date }) => date < `${year}-01-01`).length;
  // A check-in just after midnight on January 1 belongs to a night in the previous year.
  const nights = [...new Set(visits.map(({ night }) => night))].filter(
    (night) => formatDay(night, "yyyy") === String(year)
  );

  const [percentBeaten, biggestNight] = await Promise.all([
    getPercentBeaten(userId, year, visits.length),
    biggestNightFact(nights),
  ]);

  return {
    year,
    visits: visits.length,
    percentBeaten,
    months,
    facts: [
      levelFact(visitsBefore, visitsBefore + visits.length),
      favoriteNightFact(nights),
      streakFact(nights),
      gapFact(nights),
      biggestNight,
    ].filter(Boolean),
  };
}

// Newest year first, leaving out years without visits.
async function getYearsInReview(userId, now = new Date()) {
  const latest = getYearToShow(now);
  if (!latest) return [];

  const rows = await prisma.visit.findMany({
    where: { userId },
    orderBy: { occurredAt: "asc" },
    select: { occurredAt: true },
  });
  if (rows.length < 2) return []; // Nothing to look back on at a first visit.

  const all = rows.map((row) => getVisitDays(row.occurredAt));
  const years = await Promise.all(
    [latest, ...(BONUS_YEARS[latest] || [])].map((year) => getYearInReview(userId, year, all))
  );
  return years.filter(Boolean);
}

module.exports = { getYearsInReview, getYearToShow };
