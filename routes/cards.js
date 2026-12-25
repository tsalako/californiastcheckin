// Admin page for looking through guests' cards. Read-only.
const express = require("express");
const router = express.Router();
const { getCardByUserId, listCards } = require("../services/card");

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get("/", async (req, res) => {
  try {
    res.render("cards", { guests: await listCards() });
  } catch (err) {
    console.error("cards error:", err);
    res.status(500).send("Couldn’t load the cards. Please try again.");
  }
});

router.get("/:id", async (req, res) => {
  try {
    const card = await getCardByUserId(req.params.id);
    if (!card) return res.status(404).json({});
    res.json(card);
  } catch (err) {
    console.error("cards error:", err);
    res.status(500).json({});
  }
});

module.exports = router;
