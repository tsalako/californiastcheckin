function getSuppliedCheckInToken(req) {
  return (
    req.get("x-checkin-token") ||
    req.body?.checkin ||
    req.body?.autoToken ||
    req.query.checkin ||
    req.query.autoToken
  );
}

function isCheckInAuthorized(req) {
  const autoToken = process.env.CHECKIN_AUTO_TOKEN;
  if (!autoToken) return true;

  return getSuppliedCheckInToken(req) === autoToken;
}

function requireCheckInToken(req, res, next) {
  if (isCheckInAuthorized(req)) return next();

  return res.status(403).json({
    message: "A valid check-in token is required.",
  });
}

module.exports = {
  isCheckInAuthorized,
  requireCheckInToken,
};
