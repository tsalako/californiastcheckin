const crypto = require("node:crypto");
const { prisma } = require("../utils/db");
const { savePhotoFile, deletePhotoFile } = require("../utils/photoStorage");

const PICK_COUNT = 4;

// Problems the person can fix; the message is shown to them.
function userError(message) {
  const e = new Error(message);
  e.code = "PRINTS_USER_ERROR";
  return e;
}

// --- Photos ---

async function addPhoto({ raffleId, name, thumb, full }) {
  const photo = { id: crypto.randomUUID(), raffleId, name };
  await Promise.all([
    savePhotoFile(photo, "thumb", thumb),
    savePhotoFile(photo, "full", full),
  ]);
  return prisma.rafflePhoto.create({ data: photo });
}

async function setPhotoLarge(raffleId, photoId, isLarge) {
  return prisma.rafflePhoto.updateMany({
    where: { id: photoId, raffleId },
    data: { isLarge },
  });
}

async function removePhoto(raffleId, photoId) {
  // The conditions are part of the delete, so a photo picked a moment ago is never removed.
  const { count } = await prisma.rafflePhoto.deleteMany({
    where: { id: photoId, raffleId, picks: { none: {} }, winner: { is: null } },
  });
  if (!count) throw userError("That photo can't be removed because a winner has picked it.");
  await Promise.all(
    ["thumb", "full"].map((size) => deletePhotoFile({ raffleId, id: photoId }, size))
  );
}

// Once a raffle gets its own photos, the raffles before it only need their small images,
// which keep the record of who picked what.
async function clearOldFullSizePhotos(raffleId) {
  const raffle = await prisma.raffle.findUnique({ where: { id: raffleId } });
  const photos = await prisma.rafflePhoto.findMany({
    where: { raffle: { createdAt: { lt: raffle.createdAt } }, fullClearedAt: null },
    select: { id: true, raffleId: true },
  });
  for (const photo of photos) {
    await prisma.rafflePhoto.update({
      where: { id: photo.id },
      data: { fullClearedAt: new Date() },
    });
    await deletePhotoFile(photo, "full");
  }
}

// --- Winners' picks. A winner's id is random and only ever shared in their own link. ---

async function getWinnerForPicks(winnerId, db = prisma) {
  return db.raffleWinner.findUnique({
    where: { id: winnerId },
    include: {
      picks: { orderBy: { rank: "asc" } },
      raffle: {
        include: { photos: { orderBy: [{ name: "asc" }, { id: "asc" }] } },
      },
    },
  });
}

function requiredPicks(photos) {
  return Math.min(PICK_COUNT, photos.length);
}

async function saveResponse(winnerId, getPhotoIds) {
  return prisma.$transaction(async (tx) => {
    const winner = await getWinnerForPicks(winnerId, tx);
    if (!winner || winner.skippedAt) throw userError("This link is no longer active.");
    if (winner.raffle.printsAssignedAt) throw userError("Picks are closed for this raffle.");

    const photoIds = getPhotoIds(winner.raffle.photos);
    // Updating the winner first makes a second submit wait its turn instead of clashing.
    await tx.raffleWinner.update({
      where: { id: winnerId },
      data: { picksSubmittedAt: new Date(), printDeclined: photoIds.length === 0 },
    });
    await tx.rafflePick.deleteMany({ where: { winnerId } });
    if (photoIds.length) {
      await tx.rafflePick.createMany({
        data: photoIds.map((photoId, i) => ({ winnerId, photoId, rank: i + 1 })),
      });
    }
  });
}

async function submitPicks(winnerId, photoIds) {
  return saveResponse(winnerId, (photos) => {
    const available = new Set(photos.map((p) => p.id));
    const count = requiredPicks(photos);
    const valid =
      count > 0 &&
      photoIds.length === count &&
      new Set(photoIds).size === count &&
      photoIds.every((id) => available.has(id));
    if (!valid) throw userError(`Please pick ${count} different photos.`);
    return photoIds;
  });
}

async function declinePrint(winnerId) {
  return saveResponse(winnerId, () => []);
}

// --- Assigning prints ---

// Goes down the draw order, giving each winner their highest choice that's still available.
function allocatePrints(winners) {
  const taken = new Set();
  const result = new Map();
  for (const winner of winners) {
    const pick = winner.picks.find((p) => !taken.has(p.photoId));
    if (!pick) continue;
    taken.add(pick.photoId);
    result.set(winner.id, pick.photoId);
  }
  return result;
}

async function assignPrints(raffleId) {
  return prisma.$transaction(async (tx) => {
    // Close picks first, so nobody can change theirs while prints are being worked out.
    await tx.raffle.update({
      where: { id: raffleId },
      data: { printsAssignedAt: new Date() },
    });
    await tx.raffleWinner.updateMany({ where: { raffleId }, data: { photoId: null } });
    const winners = await tx.raffleWinner.findMany({
      where: { raffleId, skippedAt: null },
      orderBy: { drawOrder: "asc" },
      include: { picks: { orderBy: { rank: "asc" } } },
    });
    for (const [id, photoId] of allocatePrints(winners)) {
      await tx.raffleWinner.update({ where: { id }, data: { photoId } });
    }
  });
}

async function setPrint(raffleId, winnerId, photoId) {
  if (photoId) {
    const photo = await prisma.rafflePhoto.findFirst({
      where: { id: photoId, raffleId },
      include: { winner: true },
    });
    if (!photo) throw userError("That photo isn't in this raffle.");
    if (photo.winner && photo.winner.id !== winnerId) {
      throw userError(`That print already belongs to ${photo.winner.name}.`);
    }
  }
  await prisma.raffleWinner.updateMany({
    where: { id: winnerId, raffleId, skippedAt: null },
    data: { photoId: photoId || null },
  });
}

async function reopenPicks(raffleId) {
  await prisma.$transaction([
    prisma.raffleWinner.updateMany({ where: { raffleId }, data: { photoId: null } }),
    prisma.raffle.update({ where: { id: raffleId }, data: { printsAssignedAt: null } }),
  ]);
}

module.exports = {
  addPhoto,
  setPhotoLarge,
  removePhoto,
  clearOldFullSizePhotos,
  getWinnerForPicks,
  requiredPicks,
  submitPicks,
  declinePrint,
  assignPrints,
  setPrint,
  reopenPicks,
};
