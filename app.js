const fetch = require("node-fetch");
const express = require("express");
const bodyParser = require("body-parser");
const crypto = require("node:crypto");
const path = require("path");
require("dotenv").config();

const {
  registerDevice,
  getUpdatedSerialNumbers,
  unregisterDevice,
  getUpdatedPass,
} = require("./utils/appleWallet");
const { checkIn, getCard } = require("./services/card");

const dashboardRoute = require("./routes/dashboard");
const raffleRoutes = require("./routes/raffle");
const retroRoutes = require("./routes/retro");
const cardsRoutes = require("./routes/cards");
const checkinRoutes = require("./routes/checkin");
const printsRoutes = require("./routes/prints");
const {
  isCheckInAuthorized,
  requireCheckInToken,
} = require("./utils/checkinToken");
const { OAuth2Client } = require("google-auth-library");

const app = express();
const googleClientId = process.env.GOOGLE_CLIENT_ID || process.env.GCP_PROJECT_ID;
const googleAuthClient = new OAuth2Client(googleClientId);
const identityCookieName = "californiastcheckin.identity";
const identityMaxAgeSeconds = 60 * 60 * 24 * 366;
const protectedPageCookieName = "californiastcheckin.protected";
const protectedPageMaxAgeSeconds = 60 * 60 * 12;

function getCookieValue(req, name) {
  const cookieHeader = req.headers.cookie || "";
  return cookieHeader
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function getConfiguredSecret() {
  return process.env.SESSION_SECRET || process.env.JWT_SECRET || process.env.PASS_SECRET || "";
}

// Public, so a signature made with it proves nothing.
const FALLBACK_SECRET = "dev-secret-change-me";

function getIdentitySecret() {
  return getConfiguredSecret() || FALLBACK_SECRET;
}

function signPayload(payload, secret = getIdentitySecret()) {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

function isValidSignature(payload, signature, secret = getIdentitySecret()) {
  const expectedSignature = signPayload(payload, secret);
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (signatureBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(signatureBuffer, expectedBuffer);
}

function safeReturnPath(nextPath) {
  if (typeof nextPath !== "string" || !nextPath.startsWith("/")) return "/dashboard";
  if (nextPath.startsWith("//")) return "/dashboard";
  return nextPath;
}

function serializeIdentity(identity) {
  const payload = Buffer.from(JSON.stringify(identity)).toString("base64url");
  return `${payload}.${signPayload(payload)}`;
}

function parseIdentityCookie(req) {
  const rawCookie = getCookieValue(req, identityCookieName);
  if (!rawCookie) return null;

  const [payload, signature] = decodeURIComponent(rawCookie).split(".");
  if (!payload || !signature) return null;

  // Guests remembered before a private secret was set stay signed in, without card access.
  const isTrusted = isValidSignature(payload, signature);
  if (!isTrusted && !isValidSignature(payload, signature, FALLBACK_SECRET)) return null;

  const identity = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (!identity.email) return null;
  return { ...identity, cardAccess: isTrusted && Boolean(identity.cardAccess) };
}

function getIdentity(req) {
  try {
    return parseIdentityCookie(req);
  } catch (err) {
    return null;
  }
}

// Without a private signing secret the cookie could be forged, so it proves nothing.
function hasCardAccess(req, email) {
  const identity = getIdentity(req);
  return Boolean(
    getConfiguredSecret() &&
      identity?.cardAccess &&
      identity.email.toLowerCase() === email.toLowerCase()
  );
}

function setIdentityCookie(req, res, identity) {
  res.cookie(identityCookieName, serializeIdentity({
    email: identity.email,
    name: identity.name || identity.email,
    // Whether this phone may see the card without the check-in tag. Earned by a Google
    // sign-in or a check-in at the house, because anyone can type any email.
    cardAccess: Boolean(identity.cardAccess),
    iat: Date.now(),
  }), {
    httpOnly: true,
    maxAge: identityMaxAgeSeconds * 1000,
    sameSite: "lax",
    secure: req.secure || req.get("x-forwarded-proto") === "https",
  });
}

function getProtectedPagePassword() {
  return process.env.ADMIN_PASSWORD || process.env.PROTECTED_PAGE_PASSWORD || "";
}

function hashValue(value) {
  return crypto.createHash("sha256").update(value).digest("base64url");
}

function verifyPassword(inputPassword) {
  const expectedPassword = getProtectedPagePassword();
  if (!expectedPassword) return false;

  const inputHash = Buffer.from(hashValue(inputPassword || ""));
  const expectedHash = Buffer.from(hashValue(expectedPassword));
  return crypto.timingSafeEqual(inputHash, expectedHash);
}

function serializeProtectedPageCookie() {
  const payload = Buffer.from(JSON.stringify({
    scope: "protected-pages",
    passwordHash: hashValue(getProtectedPagePassword()),
    iat: Date.now(),
  })).toString("base64url");
  return `${payload}.${signPayload(payload)}`;
}

function isProtectedPageAuthenticated(req) {
  const configuredPassword = getProtectedPagePassword();
  if (!configuredPassword) return false;

  const rawCookie = getCookieValue(req, protectedPageCookieName);
  if (!rawCookie) return false;

  const [payload, signature] = decodeURIComponent(rawCookie).split(".");
  if (!payload || !signature) return false;
  if (!isValidSignature(payload, signature)) return false;

  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return (
      session.scope === "protected-pages" &&
      session.passwordHash === hashValue(configuredPassword)
    );
  } catch (err) {
    return false;
  }
}

function setProtectedPageCookie(req, res) {
  res.cookie(protectedPageCookieName, serializeProtectedPageCookie(), {
    httpOnly: true,
    maxAge: protectedPageMaxAgeSeconds * 1000,
    sameSite: "lax",
    secure: req.secure || req.get("x-forwarded-proto") === "https",
  });
}

function requireProtectedPagePassword(req, res, next) {
  const isLoginAttempt = req.method === "POST" && req.body?.protectedPageLogin === "1";

  if (isLoginAttempt && verifyPassword(req.body.password)) {
    setProtectedPageCookie(req, res);
    res.redirect(safeReturnPath(req.originalUrl));
    return;
  }

  if (isProtectedPageAuthenticated(req)) {
    next();
    return;
  }

  if (!getProtectedPagePassword()) {
    res.status(503).send("Protected page password is not configured.");
    return;
  }

  res.status(req.method === "GET" ? 200 : 401).render("protected-login", {
    action: req.method === "GET" || isLoginAttempt ? req.originalUrl : req.baseUrl || "/dashboard",
    error: isLoginAttempt
      ? "Incorrect password."
      : req.method === "GET"
        ? null
        : "Sign in, then try that action again.",
  });
}

async function verifyGoogleCredential(credential) {
  const ticket = await googleAuthClient.verifyIdToken({
    idToken: credential,
    audience: googleClientId,
  });
  const payload = ticket.getPayload();
  return { email: payload.email, name: payload.name || payload.email };
}


app.set("view engine", "ejs");
app.set("trust proxy", 1);
app.set("views", path.join(__dirname, "views"));
app.use(express.static("public"));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

app.get("/auth/session", (req, res) => {
  try {
    res.json({ identity: parseIdentityCookie(req) });
  } catch (err) {
    console.error("auth/session error:", err);
    res.json({ identity: null });
  }
});

app.post("/auth/google", async (req, res) => {
  try {
    const { credential } = req.body;
    if (!credential) {
      return res.status(400).json({ error: "Missing Google credential" });
    }

    const identity = await verifyGoogleCredential(credential);
    setIdentityCookie(req, res, { ...identity, cardAccess: true });
    res.json({ ok: true, identity });
  } catch (err) {
    console.error("auth/google error:", err);
    res.status(401).json({ error: "Could not verify Google sign-in" });
  }
});

app.post("/auth/manual", (req, res) => {
  const { email, name } = req.body;
  if (!email) {
    return res.status(400).json({ error: "Missing email" });
  }

  const identity = { email, name: name || email };
  setIdentityCookie(req, res, { ...identity, cardAccess: hasCardAccess(req, email) });
  res.json({ ok: true, identity });
});

app.use("/admin", requireProtectedPagePassword);
app.use("/dashboard", requireProtectedPagePassword);
app.use("/raffle", requireProtectedPagePassword);
app.use("/retro", requireProtectedPagePassword);
app.use("/cards", requireProtectedPagePassword);
app.get("/admin", (req, res) => res.render("admin"));
app.use(dashboardRoute);
app.use("/raffle", raffleRoutes);
app.use("/retro", retroRoutes);
app.use("/cards", cardsRoutes);
app.use("/checkin", checkinRoutes);
app.use("/prints", printsRoutes);

function envFlag(name) {
  return process.env[name] === "true";
}

app.get("/", (req, res) => {
  const autoCheckInAuthorized = isCheckInAuthorized(req);

  // A saved copy of this page could be older than the card script it loads.
  res.set("Cache-Control", "no-store");
  res.render("index", {
    googleClientId: process.env.GCP_PROJECT_ID,
    autoCheckInAuthorized,
    autoVisitRecording:
      autoCheckInAuthorized && envFlag("AUTO_VISIT_RECORDING"),
  });
});

app.get("/healthz", (req, res) => {
  res.send("success");
});

// Ping /healthz every 14 minutes to prevent sleeping
setInterval(() => {
  // const pstHour = new Date().toLocaleString("en-US", {
  //   timeZone: "America/Los_Angeles",
  // });
  // const hour = new Date(pstHour).getHours();
  // if (hour >= 1 && hour < 9) {
  //   console.log("[healthz] Skipped ping (quiet hours)");
  //   return;
  // }

  fetch("https://californiastcheckin.onrender.com/healthz")
    .then((res) => console.log(`[healthz] Ping success: ${res.status}`))
    .catch((err) => console.error("[healthz] Ping failed:", err));
}, 14 * 60 * 1000); // 14 minutes

app.post("/record-visit", requireCheckInToken, async (req, res) => {
  const { email, name } = req.body;
  if (!email) {
    return res.status(400).json({ message: "Sign in to check in." });
  }
  try {
    const card = await checkIn(email, name);
    setIdentityCookie(req, res, { email, name, cardAccess: true });
    res.json(card);
    console.log(`${card.name} ${card.status === "checkedIn" ? "checked in" : "was already checked in"}.`);
  } catch (err) {
    console.error("record-visit error:", err);
    res.status(500).json({ message: "Couldn’t check you in. Please try again." });
  }
});

// The remembered guest's card, for looking at it away from the check-in tag. Records nothing.
app.get("/card", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const identity = getIdentity(req);
  if (!identity || !hasCardAccess(req, identity.email)) {
    return res.status(403).json({ googleSignInHelps: Boolean(getConfiguredSecret()) });
  }
  try {
    const card = await getCard(identity.email);
    if (!card) return res.status(404).json({});
    res.json(card);
  } catch (err) {
    console.error("card error:", err);
    res.status(500).json({});
  }
});

// The /v1 routes serve Apple Wallet passes that guests added before the web card replaced them.
// Register device
app.post(
  "/v1/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier/:serialNumber",
  async (req, res) => {
    console.time("registerDevice");
    const { deviceLibraryIdentifier, serialNumber } = req.params;
    const pushToken = req.body.pushToken;
    const authHeader = req.headers.authorization;
    console.log(`authHeader = ${authHeader}, ${deviceLibraryIdentifier}`);
    const newlyRegistered = await registerDevice(
      serialNumber,
      deviceLibraryIdentifier,
      pushToken
    );
    const status = newlyRegistered ? 201 : 200;
    res.status(status).send();
    console.timeEnd("registerDevice");
  }
);

// Get updates since timestamp (Apple calls this to get serials to update)
app.get(
  "/v1/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier",
  async (req, res) => {
    console.time("updatesSinceTime");
    const { deviceLibraryIdentifier, passTypeIdentifier } = req.params;
    const updatedSince = req.query.passesUpdatedSince;

    try {
      const { serialNumbers, lastUpdated } = await getUpdatedSerialNumbers(
        deviceLibraryIdentifier,
        updatedSince
      );
      res.status(200).json({ serialNumbers, lastUpdated });
    } catch (err) {
      if (err.message === "nothing found") {
        res.status(204).send();
      } else {
        console.error("Get updated passes error:", err);
        res.status(500).send("Internal Server Error");
      }
    }
    console.timeEnd("updatesSinceTime");
  }
);

// Unregister
app.delete(
  "/v1/devices/:deviceLibraryIdentifier/registrations/:passTypeIdentifier/:serialNumber",
  async (req, res) => {
    console.time("unregisterDevice");
    const { deviceLibraryIdentifier, serialNumber } = req.params;
    await unregisterDevice(serialNumber, deviceLibraryIdentifier);
    res.status(200).send();
    console.timeEnd("unregisterDevice");
  }
);

// Pass update request handler (Apple may call this)
app.get("/v1/passes/:passTypeIdentifier/:serialNumber", async (req, res) => {
  // Return updated pass.json or 304
  console.time("getUpdatedPass");
  const { passTypeIdentifier, serialNumber } = req.params;
  const authHeader = req.headers.authorization;
  try {
    const pass = await getUpdatedPass(serialNumber, authHeader);
    res.set({
      "Content-Type": "application/vnd.apple.pkpass",
      "Content-Disposition": "attachment; filename=pass.pkpass",
    });
    res.status(200).send(pass);
  } catch (err) {
    console.error("Error in /v1/passes:", err);
    res.status(500).send("Internal Server Error");
  }
  console.timeEnd("getUpdatedPass");
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Server listening on port ${PORT}`);
});
