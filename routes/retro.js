// routes/retro.js
const express = require("express");
const router = express.Router();
const { prisma } = require("../utils/db");
const {
  addRetroAnonymousVisit,
  addRetroVisitForUser,
} = require("../services/checkins");

// The people list only powers the search box, so if it can't be loaded the form
// still renders and an email can be typed by hand.
async function renderRetro(res, locals = {}) {
  let users = [];
  try {
    users = await prisma.user.findMany({
      select: { name: true, email: true },
      orderBy: { name: "asc" },
    });
  } catch (e) {
    console.error("Failed to load people for retro search:", e);
  }
  res.render("retro", { users, ...locals });
}

// GET form
router.get("/", (req, res) => renderRetro(res));

// POST handler
router.post("/", async (req, res) => {
  try {
    const { mode, email, name, date, count, note } = req.body;
    const occurredAt = new Date(`${date}T23:59:59.999`);

    if (mode === "user" && email) {
      await addRetroVisitForUser({ email, name, occurredAt, note });
    } else if (mode === "anonymous") {
      for (let i = 0; i < count; i++) {
        await addRetroAnonymousVisit({ occurredAt, note });
      }
    } else {
      await renderRetro(res, {
        message: "Failed to add. Check form values.",
        type: "error",
      });
      return;
    }

    await renderRetro(res, { message: "Added successfully.", type: "success" });
  } catch (e) {
    console.error(e);
    await renderRetro(res, { message: "Failed to add.", type: "error" });
  }
});

module.exports = router;
