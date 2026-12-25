const { prisma } = require("../utils/db");
const { isProd } = require("../utils/env");

// Quarters are counted as year * 4 + (0..3), so consecutive quarters differ by 1.
function quarterLabel(index) {
  return `${Math.floor(index / 4)}Q${(index % 4) + 1}`;
}

function parseQuarter(label) {
  const match = /^(\d{4})Q([1-4])$/.exec(label || "");
  return match ? Number(match[1]) * 4 + Number(match[2]) - 1 : null;
}

function getCurrentQuarter(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return get("year") * 4 + Math.floor((get("month") - 1) / 3);
}

// Raffle dates hold Pacific wall-clock time written as if it were UTC, which is what
// buildParticipants compares against.
function getQuarterRange(startQuarter, endQuarter) {
  const startOf = (q) => new Date(Date.UTC(Math.floor(q / 4), (q % 4) * 3, 1));
  const startLabel = quarterLabel(startQuarter);
  const endLabel = quarterLabel(endQuarter);
  let name = startLabel;
  if (startQuarter !== endQuarter) {
    const sameYear = startLabel.slice(0, 4) === endLabel.slice(0, 4);
    name = `${startLabel}–${sameYear ? endLabel.slice(4) : endLabel}`;
  }
  return {
    start: startOf(startQuarter),
    end: new Date(startOf(endQuarter + 1).getTime() - 1),
    name,
  };
}

// Quarter choices for a new raffle. Defaults to everything since the last raffle, up to
// the last finished quarter (or the current one if nothing else is left).
async function getQuarterOptions(now = new Date()) {
  const current = getCurrentQuarter(now);
  const latest = await prisma.raffle.findFirst({
    orderBy: { end: "desc" },
    select: { end: true },
  });

  let lastCovered = null;
  if (latest) {
    // Step back from the boundary so a time zone offset can't tip it into the next quarter.
    const end = new Date(latest.end.getTime() - 12 * 60 * 60 * 1000);
    lastCovered = end.getUTCFullYear() * 4 + Math.floor(end.getUTCMonth() / 3);
  }

  const start =
    lastCovered === null ? current - 1 : Math.min(lastCovered + 1, current);
  const end = Math.max(start, current - 1);
  const oldest = Math.min(start, current - 11);
  const quarters = [];
  for (let q = current; q >= oldest; q--) quarters.push(quarterLabel(q));

  return {
    quarters,
    current: quarterLabel(current),
    lastCovered: lastCovered === null ? null : quarterLabel(lastCovered),
    start: quarterLabel(start),
    end: quarterLabel(end),
  };
}

async function buildParticipants({ start, end }) {
  const rows = await prisma.$queryRaw`
    SELECT u."id" as user_id, COALESCE(u."name", u."email") as name, COUNT(v.*)::int as entries
    FROM "User" u
    JOIN "Visit" v ON v."userId" = u."id"
    WHERE v."kind" = 'self'
      AND (
            (v."occurredAt" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Los_Angeles')
            BETWEEN ${start}::timestamp AND ${end}::timestamp
          )
      AND ( ${isProd()} = false OR COALESCE(u."role",'user') <> 'house' )
    GROUP BY u."id"
    HAVING COUNT(v.*) > 0
    ORDER BY entries DESC
  `;
  return rows.map((r) => ({
    userId: r.user_id,
    name: r.name,
    entries: Number(r.entries),
    remaining: Number(r.entries),
  }));
}

async function createRaffle({
  startQuarter,
  endQuarter,
  winnersTarget,
  nameOverride,
}) {
  const from = parseQuarter(startQuarter);
  const to = parseQuarter(endQuarter);
  if (from === null || to === null || from > to) {
    const e = new Error("The start quarter must be before the end quarter.");
    e.code = "INVALID_RANGE";
    throw e;
  }

  const { start, end, name: defaultName } = getQuarterRange(from, to);
  const name =
    nameOverride && nameOverride.trim() ? nameOverride.trim() : defaultName;

  const participants = await buildParticipants({ start, end });
  if (participants.length === 0) {
    const e = new Error(`No self check-ins found for ${defaultName}.`);
    e.code = "NO_PARTICIPANTS";
    throw e;
  }
  const totalEntries = participants.reduce((a, b) => a + b.entries, 0);

  const raffle = await prisma.raffle.create({
    data: {
      name,
      rangeType: "quarters",
      start,
      end,
      winnersTarget: Number(winnersTarget || 1),
      totalEntries,
      participants: {
        create: participants.map((p) => ({
          userId: p.userId,
          name: p.name,
          entries: p.entries,
          remaining: p.remaining,
        })),
      },
    },
    include: { participants: true, winners: true },
  });

  return raffle;
}

async function getRaffle(id) {
  return prisma.raffle.findUnique({
    where: { id },
    include: {
      participants: true,
      winners: {
        orderBy: { drawOrder: "asc" },
        include: {
          user: { select: { email: true } },
          picks: { orderBy: { rank: "asc" } },
        },
      },
      photos: { orderBy: [{ name: "asc" }, { id: "asc" }] },
    },
  });
}

function pickWeighted(participants) {
  const pool = participants.filter((p) => p.remaining > 0);
  const total = pool.reduce((a, b) => a + b.remaining, 0);
  if (total <= 0) return null;
  let r = Math.random() * total;
  for (const p of pool) {
    if (r < p.remaining) return p;
    r -= p.remaining;
  }
  return pool[pool.length - 1];
}

async function drawWinner(raffleId, { allowExtra = false } = {}) {
  const raffle = await prisma.raffle.findUnique({
    where: { id: raffleId },
    include: { participants: true, winners: true },
  });
  if (!raffle) throw new Error("raffle_not_found");
  const already = raffle.winners.filter((w) => !w.skippedAt).length;
  const needsExtraSlot = already >= raffle.winnersTarget;
  if (needsExtraSlot && !allowExtra) {
    const e = new Error("RAFFLE_COMPLETE");
    e.code = "RAFFLE_COMPLETE";
    throw e;
  }

  const pick = pickWeighted(raffle.participants);
  if (!pick) {
    const e = new Error("NO_ENTRIES");
    e.code = "NO_ENTRIES";
    throw e;
  }

  // Skipped winners keep their number, so undoing a skip puts them back in place.
  const order = raffle.winners.length + 1;
  const operations = [];
  if (needsExtraSlot) {
    operations.push(
      prisma.raffle.update({
        where: { id: raffleId },
        data: { winnersTarget: already + 1 },
      })
    );
  }
  operations.push(
    prisma.raffleParticipant.update({
      where: { id: pick.id },
      data: { remaining: 0 },
    }),
    prisma.raffleWinner.create({
      data: {
        raffleId,
        userId: pick.userId,
        name: pick.name,
        drawOrder: order,
      },
    })
  );

  const results = await prisma.$transaction(operations);
  return results[results.length - 1];
}

async function listRaffles() {
  return prisma.raffle.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      rangeType: true,
      start: true,
      end: true,
      winnersTarget: true,
      totalEntries: true,
      createdAt: true,
    },
  });
}

// A skipped winner keeps remaining = 0, so they can't be drawn again in this raffle.
async function setWinnerSkipped(raffleId, winnerId, skipped) {
  return prisma.raffleWinner.updateMany({
    where: { id: winnerId, raffleId },
    // Skipping also frees up any print they were given.
    data: skipped
      ? { skippedAt: new Date(), photoId: null }
      : { skippedAt: null },
  });
}

module.exports = {
  createRaffle,
  getRaffle,
  drawWinner,
  setWinnerSkipped,
  listRaffles,
  getQuarterOptions,
};
