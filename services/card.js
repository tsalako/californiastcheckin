const { formatInTimeZone } = require("date-fns-tz");
const { prisma } = require("../utils/db");
const { isProd } = require("../utils/env");
const { getLevelDetails, getNextLevel } = require("../utils/levelConfig");
const { getOrCreateUserByEmail } = require("./users");
const { visitsCount, alreadyCheckedInToday, recordVisit } = require("./checkins");
const { getYearInReview } = require("./year");

const TIME_ZONE = "America/Los_Angeles";
const TOP_LEVEL_CARD_SIZE = 10;

const inPacific = (date, format) => formatInTimeZone(date, TIME_ZONE, format);

// What the punches count towards: the next level, or the next multiple of 10 at the top.
// Each card starts at the visit that reached the current level (or follows the last goal).
function getPunches(visits) {
  const level = getLevelDetails(visits);
  const next = getNextLevel(visits);
  if (next) {
    return {
      from: Math.max(1, level.visits),
      goal: next.visits,
      goalName: next.name,
      goalBackground: next.backgroundColor,
      goalForeground: next.foregroundColor,
    };
  }
  const goal = Math.ceil(visits / TOP_LEVEL_CARD_SIZE) * TOP_LEVEL_CARD_SIZE;
  return {
    from: Math.max(level.visits, goal - TOP_LEVEL_CARD_SIZE + 1),
    goal,
    goalName: null,
    goalBackground: level.foregroundColor,
    goalForeground: level.backgroundColor,
  };
}

function formatLastVisit(visit, now) {
  if (!visit) return null;
  if (inPacific(visit.occurredAt, "yyyy-MM-dd") === inPacific(now, "yyyy-MM-dd")) {
    // Visits added by hand only have a date.
    return visit.kind === "self" ? `Today, ${inPacific(visit.occurredAt, "h:mm a")}` : "Today";
  }
  const sameYear = inPacific(visit.occurredAt, "yyyy") === inPacific(now, "yyyy");
  return inPacific(visit.occurredAt, sameYear ? "MMM d" : "MMM d, yyyy");
}

// Records today's visit (at most one a day) and returns what the guest's card shows.
async function checkIn(email, name) {
  const user = await getOrCreateUserByEmail(email, name);
  const alreadyCheckedIn = isProd() && (await alreadyCheckedInToday(user.id));
  const visit = alreadyCheckedIn ? null : await recordVisit({ userId: user.id });
  const now = visit ? visit.occurredAt : new Date();

  // "Last visit" is the one before this check-in.
  const [visits, lastVisit, year] = await Promise.all([
    visitsCount(user.id),
    prisma.visit.findFirst({
      where: { userId: user.id, ...(visit && { id: { not: visit.id } }) },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true, kind: true },
    }),
    // An extra: if it fails, the guest should still be checked in and see their card.
    getYearInReview(user.id, now).catch((err) => {
      console.error("Failed to load the year in review:", err);
      return null;
    }),
  ]);
  const level = getLevelDetails(visits);

  return {
    alreadyCheckedIn,
    checkedInAt: inPacific(now, "EEEE, MMMM d, h:mm a"),
    name: user.name || user.email,
    visits,
    lastVisit: formatLastVisit(lastVisit, now),
    level: {
      name: level.name,
      startsAt: level.visits,
      background: level.backgroundColor,
      foreground: level.foregroundColor,
    },
    punches: getPunches(visits),
    year,
  };
}

module.exports = { checkIn, getPunches };
