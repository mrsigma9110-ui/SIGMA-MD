// Writes the pack name / publisher / emoji into a WebP sticker (this is what WhatsApp shows as the pack name).
const crypto = require('crypto');
const webp = require('node-webpmux');

async function setStickerExif(buffer, { name = 'SIGMA-MD', publisher, emoji } = {}) {
  const json = {
    'sticker-pack-id': crypto.randomBytes(16).toString('hex'),
    'sticker-pack-name': String(name).slice(0, 60),
    'sticker-pack-publisher': String(publisher || name).slice(0, 60),
    emojis: emoji ? [emoji] : []
  };
  const head = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00]);
  const body = Buffer.from(JSON.stringify(json), 'utf-8');
  const exif = Buffer.concat([head, body]);
  exif.writeUIntLE(body.length, 14, 4);
  const img = new webp.Image();
  await img.load(buffer);
  img.exif = exif;
  return img.save(null);
}
module.exports = { setStickerExif };
