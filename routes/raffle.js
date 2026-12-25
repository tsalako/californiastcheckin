const express = require("express");
const router = express.Router();
const {
  createRaffle,
  getRaffle,
  drawWinner,
  setWinnerSkipped,
  listRaffles,
  getQuarterOptions,
} = require("../services/raffle");
const {
  addPhoto,
  setPhotoLarge,
  removePhoto,
  clearOldFullSizePhotos,
  assignPrints,
  setPrint,
  reopenPicks,
} = require("../services/prints");
const { prisma } = require("../utils/db");
const { sendPhoto } = require("../utils/sendPhoto");

async function renderRaffle(res, raffle, error = null) {
  res.render("raffle", {
    raffles: await listRaffles(),
    quarterOptions: await getQuarterOptions(),
    raffle,
    participants: raffle
      ? raffle.participants.sort((a, b) => b.remaining - a.remaining)
      : [],
    winners: raffle ? raffle.winners : [],
    baseUrl: `${res.req.protocol}://${res.req.get("host")}`,
    error,
  });
}

// Every action redirects back to the raffle page, so refreshing it can't repeat the action.
function redirectToRaffle(res, id) {
  res.redirect(303, `/raffle/${encodeURIComponent(id)}`);
}

router.get("/", async (req, res) => {
  await renderRaffle(res, null);
});

router.post("/create", async (req, res) => {
  try {
    const { startQuarter, endQuarter, winnersTarget, name } = req.body;
    const raffle = await createRaffle({
      startQuarter,
      endQuarter,
      winnersTarget,
      nameOverride: name,
    });
    redirectToRaffle(res, raffle.id);
  } catch (e) {
    if (e.code === "INVALID_RANGE" || e.code === "NO_PARTICIPANTS") {
      return renderRaffle(res.status(400), null, e.message);
    }
    console.error(e);
    res.status(500).send("Failed to create raffle");
  }
});

router.get("/:id", async (req, res) => {
  const raffle = await getRaffle(req.params.id);
  if (!raffle) return res.status(404).send("Raffle not found");
  await renderRaffle(res, raffle);
});

router.post("/:id/draw", async (req, res) => {
  try {
    await drawWinner(req.params.id, {
      allowExtra: req.body.allowExtra === "1",
    });
    redirectToRaffle(res, req.params.id);
  } catch (e) {
    console.error(e);
    res.status(500).send("Failed to draw winner");
  }
});

router.post("/:id/winners/:winnerId/:action(skip|unskip)", async (req, res) => {
  try {
    const { id, winnerId, action } = req.params;
    await setWinnerSkipped(id, winnerId, action === "skip");
    redirectToRaffle(res, id);
  } catch (e) {
    console.error(e);
    res.status(500).send("Failed to update winner");
  }
});

// --- Prints ---

router.get("/photos/:photoId/:size(thumb|full)", async (req, res) => {
  try {
    const photo = await prisma.rafflePhoto.findUnique({
      where: { id: req.params.photoId },
    });
    if (!photo) return res.sendStatus(404);
    sendPhoto(res, photo, req.params.size);
  } catch (e) {
    console.error(e);
    res.sendStatus(500);
  }
});

// The body is the small JPEG followed by the large one; x-thumb-size says where to split.
router.post(
  "/:id/photos",
  express.raw({ type: "application/octet-stream", limit: "8mb" }),
  async (req, res) => {
    try {
      const split = Number(req.get("x-thumb-size"));
      const body = req.body;
      const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
      if (!Buffer.isBuffer(body) || !Number.isInteger(split) || split <= 0) {
        return res.sendStatus(400);
      }
      const thumb = body.subarray(0, split);
      const full = body.subarray(split);
      const name = String(req.query.name || "").slice(0, 200);
      if (!name || !isJpeg(thumb) || !isJpeg(full)) return res.sendStatus(400);
      if (!(await prisma.raffle.findUnique({ where: { id: req.params.id } }))) {
        return res.sendStatus(404);
      }
      await addPhoto({ raffleId: req.params.id, name, thumb, full });
      res.sendStatus(201);
      clearOldFullSizePhotos(req.params.id).catch((e) =>
        console.error("Failed to clear old raffle photos:", e)
      );
    } catch (e) {
      console.error(e);
      res.sendStatus(500);
    }
  }
);

// Runs a print action, then goes back to the raffle, or shows what went wrong.
function printAction(action) {
  return async (req, res) => {
    try {
      await action(req);
      res.redirect(303, `/raffle/${encodeURIComponent(req.params.id)}#prints`);
    } catch (e) {
      if (e.code === "PRINTS_USER_ERROR") {
        const raffle = await getRaffle(req.params.id).catch(() => null);
        if (raffle) return renderRaffle(res.status(400), raffle, e.message);
      }
      console.error(e);
      res.status(500).send("Failed to update prints");
    }
  };
}

router.post("/:id/photos/:photoId/size", printAction((req) =>
  setPhotoLarge(req.params.id, req.params.photoId, req.body.large === "1")
));
router.post("/:id/photos/:photoId/remove", printAction((req) =>
  removePhoto(req.params.id, req.params.photoId)
));
router.post("/:id/prints/assign", printAction((req) => assignPrints(req.params.id)));
router.post("/:id/prints/reopen", printAction((req) => reopenPicks(req.params.id)));
router.post("/:id/winners/:winnerId/print", printAction((req) =>
  setPrint(req.params.id, req.params.winnerId, req.body.photoId)
));

module.exports = router;
