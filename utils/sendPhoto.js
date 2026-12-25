const { readPhotoFile } = require("./photoStorage");

function sendPhoto(res, photo, size) {
  // Older raffles only keep the small version.
  const stream = readPhotoFile(photo, photo.fullClearedAt ? "thumb" : size);
  res.set({
    "Content-Type": "image/jpeg",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=86400",
  });
  stream.on("error", (err) => {
    console.error("Failed to read raffle photo:", err.message);
    if (res.headersSent) return res.destroy();
    res.removeHeader("Cache-Control");
    res.sendStatus(404);
  });
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

module.exports = { sendPhoto };
