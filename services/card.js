const { formatInTimeZone } = require("date-fns-tz");
const { prisma } = require("../utils/db");
const { isProd } = require("../utils/env");
const { getLevelDetails, getNextLevel } = require("../utils/levelConfig");
const { getOrCreateUserByEmail } = require("./users");
const { visitsCount, alreadyCheckedInToday, recordVisit } = require("./checkins");
const { getYearsInReview } = require("./year");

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

// `newVisit` is the visit recorded by this check-in, if any; "last visit" is the one before it.
async function buildCard(user, status, newVisit = null) {
  const now = newVisit ? newVisit.occurredAt : new Date();
  const [visits, lastVisit, years] = await Promise.all([
    visitsCount(user.id),
    prisma.visit.findFirst({
      where: { userId: user.id, ...(newVisit && { id: { not: newVisit.id } }) },
      orderBy: { occurredAt: "desc" },
      select: { occurredAt: true, kind: true },
    }),
    // An extra: if it fails, the guest should still see their card.
    getYearsInReview(user.id, now).catch((err) => {
      console.error("Failed to load the years in review:", err);
      return [];
    }),
  ]);
  if (!visits) return null;
  const level = getLevelDetails(visits);

  return {
    status,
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
    years,
  };
}

// Records today's visit (at most one a day) and returns the guest's card.
async function checkIn(email, name) {
  const user = await getOrCreateUserByEmail(email, name);
  if (isProd() && (await alreadyCheckedInToday(user.id))) {
    return buildCard(user, "alreadyCheckedIn");
  }
  return buildCard(user, "checkedIn", await recordVisit({ userId: user.id }));
}

// The guest's card without checking in, or null if they have never visited.
async function getCard(email) {
  const user = await prisma.user.findUnique({ where: { email } });
  return user && buildCard(user, "viewing");
}

// Any guest's card, for the admin page.
async function getCardByUserId(id) {
  const user = await prisma.user.findUnique({ where: { id } });
  return user && buildCard(user, "viewing");
}

// Everyone who has a card, most visits first.
async function listCards() {
  const [users, totals] = await Promise.all([
    prisma.user.findMany({ select: { id: true, name: true, email: true, role: true } }),
    prisma.visit.groupBy({
      by: ["userId"],
      where: { userId: { not: null } },
      _count: { _all: true },
      _max: { occurredAt: true },
    }),
  ]);
  const usersById = new Map(users.map((user) => [user.id, user]));
  const now = new Date();

  return totals
    .map(({ userId, _count, _max }) => {
      const { name, email, role } = usersById.get(userId);
      const level = getLevelDetails(_count._all);
      return {
        id: userId,
        name: name || email,
        email,
        isHouse: role === "house",
        visits: _count._all,
        level: level.name,
        levelBackground: level.backgroundColor,
        levelForeground: level.foregroundColor,
        lastVisit: formatLastVisit({ occurredAt: _max.occurredAt }, now),
        lastVisitAt: _max.occurredAt.getTime(),
      };
    })
    .sort((a, b) => b.visits - a.visits || b.lastVisitAt - a.lastVisitAt);
}

module.exports = { checkIn, getCard, getCardByUserId, getPunches, listCards };
