const fs = require("fs");
const path = require("path");
const { Storage } = require("@google-cloud/storage");

// Raffle photos live in the same bucket as the wallet passes, under raffle-photos/.
// For local development, set PHOTO_STORAGE_DIR to keep them in a folder instead.
const localDir = process.env.PHOTO_STORAGE_DIR;
const bucket = localDir
  ? null
  : new Storage({
      credentials: JSON.parse(process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON),
    }).bucket(process.env.GCS_BUCKET_NAME);

// size is "thumb" or "full"
function photoPath({ raffleId, id }, size) {
  return `raffle-photos/${raffleId}/${id}-${size}.jpg`;
}

async function savePhotoFile(photo, size, buffer) {
  const name = photoPath(photo, size);
  if (localDir) {
    const file = path.join(localDir, name);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    return fs.promises.writeFile(file, buffer);
  }
  return bucket
    .file(name)
    .save(buffer, { contentType: "image/jpeg", resumable: false });
}

function readPhotoFile(photo, size) {
  const name = photoPath(photo, size);
  return localDir
    ? fs.createReadStream(path.join(localDir, name))
    : bucket.file(name).createReadStream();
}

// Deletes exactly one file, and is fine if it's already gone.
async function deletePhotoFile(photo, size) {
  const name = photoPath(photo, size);
  if (localDir) return fs.promises.rm(path.join(localDir, name), { force: true });
  return bucket.file(name).delete({ ignoreNotFound: true });
}

module.exports = { savePhotoFile, readPhotoFile, deletePhotoFile };
