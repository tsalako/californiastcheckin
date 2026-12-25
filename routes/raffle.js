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

async function renderRaffle(res, raffle, error = null) {
  res.render("raffle", {
    raffles: await listRaffles(),
    quarterOptions: await getQuarterOptions(),
    raffle,
    participants: raffle
      ? raffle.participants.sort((a, b) => b.remaining - a.remaining)
      : [],
    winners: raffle ? raffle.winners : [],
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

module.exports = router;
