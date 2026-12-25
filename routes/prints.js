// The page each raffle winner uses to pick their print. No sign-in: the link is the key.
const express = require("express");
const router = express.Router();
const {
  getWinnerForPicks,
  requiredPicks,
  submitPicks,
  declinePrint,
} = require("../services/prints");
const { sendPhoto } = require("../utils/sendPhoto");

router.use((req, res, next) => {
  // Keep the private link out of other sites' logs and search engines.
  res.set({ "Referrer-Policy": "same-origin", "X-Robots-Tag": "noindex" });
  next();
});

async function renderPicks(res, winnerId, error = null) {
  const winner = await getWinnerForPicks(winnerId);
  if (!winner || winner.skippedAt) {
    return res.status(404).send("This link is no longer active.");
  }
  res.set("Cache-Control", "no-store");
  res.render("prints", {
    winner,
    raffle: winner.raffle,
    photos: winner.raffle.photos,
    pickCount: requiredPicks(winner.raffle.photos),
    error,
  });
}

function handle(action) {
  return async (req, res) => {
    const { winnerId } = req.params;
    try {
      await action(req, res);
    } catch (e) {
      if (e.code === "PRINTS_USER_ERROR") {
        try {
          return await renderPicks(res.status(400), winnerId, e.message);
        } catch (err) {
          e = err;
        }
      }
      console.error(e);
      if (!res.headersSent) res.status(500).send("Something went wrong. Please try again.");
    }
  };
}

router.get("/:winnerId", handle((req, res) => renderPicks(res, req.params.winnerId)));

router.post("/:winnerId/picks", handle(async (req, res) => {
  await submitPicks(req.params.winnerId, [].concat(req.body.photoIds || []));
  res.redirect(303, `/prints/${encodeURIComponent(req.params.winnerId)}`);
}));

router.post("/:winnerId/decline", handle(async (req, res) => {
  await declinePrint(req.params.winnerId);
  res.redirect(303, `/prints/${encodeURIComponent(req.params.winnerId)}`);
}));

router.get("/:winnerId/photos/:photoId/:size(thumb|full)", handle(async (req, res) => {
  const winner = await getWinnerForPicks(req.params.winnerId);
  const photo =
    winner &&
    !winner.skippedAt &&
    winner.raffle.photos.find((p) => p.id === req.params.photoId);
  if (!photo) return res.sendStatus(404);
  sendPhoto(res, photo, req.params.size);
}));

module.exports = router;
