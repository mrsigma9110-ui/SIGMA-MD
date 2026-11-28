// .tgs <telegram sticker pack link>
// Downloads the whole Telegram sticker pack and sends every sticker to the chat as a WhatsApp sticker,
// with the pack name / publisher set to SIGMA-MD.
//   .tgs https://t.me/addstickers/PackName
// Needs TELEGRAM_BOT_TOKEN in the environment (Telegram only lets bots read sticker packs).
// Static and video (webm) stickers keep their look/animation. Animated .tgs (Lottie) stickers can not be
// rendered here, so they are sent as their static preview.
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const sharp = require('sharp');
const webp = require('node-webpmux');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic = require('ffmpeg-static');
const { cmd } = require('../inconnuboy');

ffmpeg.setFfmpegPath(ffmpegStatic);

const PACK_NAME = 'SIGMA-MD';
const TGSTICKER_COMMANDS = ['tgs'];
const REACTIONS = { tgs: '🎴' };
const MAX_STICKERS = Number(process.env.TGS_MAX_STICKERS || 100);
const SEND_GAP_MS = Number(process.env.TGS_SEND_GAP_MS || 600);
const CONCURRENCY = 4;                 // stickers converted in parallel; they are still sent in order
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const running = new Set();             // one pack at a time per chat

function parsePackName(text) {
  const t = String(text || '');
  const m = t.match(/(?:t\.me|telegram\.me)\/addstickers\/([A-Za-z0-9_]+)/i)
    || t.match(/addstickers\?set=([A-Za-z0-9_]+)/i)
    || t.match(/^\s*([A-Za-z][A-Za-z0-9_]{2,})\s*$/);
  return m ? m[1] : null;
}

const tgApi = (token, method, params) =>
  axios.get(`https://api.telegram.org/bot${token}/${method}`, { params, timeout: 20000 }).then((r) => r.data?.result);

async function tgFile(token, fileId) {
  const info = await tgApi(token, 'getFile', { file_id: fileId });
  const res = await axios.get(`https://api.telegram.org/file/bot${token}/${info.file_path}`, { responseType: 'arraybuffer', timeout: 30000 });
  return { buffer: Buffer.from(res.data), ext: path.extname(info.file_path || '').toLowerCase() };
}

// Pack name + publisher + emoji go into the WebP's EXIF block; that is how WhatsApp shows the pack name.
async function withExif(buffer, emoji, packId) {
  const json = {
    'sticker-pack-id': packId,
    'sticker-pack-name': PACK_NAME,
    'sticker-pack-publisher': PACK_NAME,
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

async function staticToWebp(buffer) {
  for (const quality of [85, 65, 45]) {
    const out = await sharp(buffer, { animated: false })
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality })
      .toBuffer();
    if (out.length <= 100 * 1024 || quality === 45) return out;
  }
}

function runFfmpeg(input, output, { fps, quality, vp9 }) {
  return new Promise((resolve, reject) => {
    const cmdline = ffmpeg(input);
    if (vp9) cmdline.inputOptions(['-c:v libvpx-vp9']);     // the native vp9 decoder drops Telegram's transparency
    cmdline
      .outputOptions([
        '-vf', `scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,fps=${fps},format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
        '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(quality), '-compression_level', '6',
        '-loop', '0', '-preset', 'default', '-an', '-vsync', '0', '-t', '6'
      ])
      .on('end', resolve).on('error', reject)
      .save(output);
  });
}

async function videoToWebp(buffer) {
  const id = crypto.randomBytes(6).toString('hex');
  const input = path.join(os.tmpdir(), `tgs_${id}.webm`);
  const output = path.join(os.tmpdir(), `tgs_${id}.webp`);
  try {
    fs.writeFileSync(input, buffer);
    let result = null;
    // Quality ladder keeps each animated sticker under WhatsApp's ~500 KB limit.
    for (const opt of [{ fps: 15, quality: 55 }, { fps: 12, quality: 40 }, { fps: 10, quality: 25 }]) {
      try { await runFfmpeg(input, output, { ...opt, vp9: true }); }
      catch (_) { await runFfmpeg(input, output, { ...opt, vp9: false }); }
      result = fs.readFileSync(output);
      if (result.length <= 500 * 1024) break;
    }
    return result;
  } finally {
    for (const f of [input, output]) { try { fs.unlinkSync(f); } catch (_) {} }
  }
}

async function convert(token, st, packId) {
  let source = st;
  let file = null, kind = 'static';
  if (st.is_animated) {                       // .tgs (Lottie): use the static preview instead
    const thumb = st.thumbnail || st.thumb;
    if (!thumb?.file_id) return null;
    file = await tgFile(token, thumb.file_id);
    kind = 'thumb';
  } else {
    file = await tgFile(token, source.file_id);
    kind = st.is_video ? 'video' : 'static';
  }
  const out = kind === 'video' ? await videoToWebp(file.buffer) : await staticToWebp(file.buffer);
  return { buffer: await withExif(out, st.emoji, packId), animatedFallback: kind === 'thumb' };
}

async function tgs(conn, from, msg, args, q) {
  const reply = (text) => conn.sendMessage(from, { text }, { quoted: msg });
  const quotedText = (() => {
    const m = msg?.message || {};
    const inner = m.ephemeralMessage?.message || m;
    const qm = inner.extendedTextMessage?.contextInfo?.quotedMessage || {};
    return qm.conversation || qm.extendedTextMessage?.text || '';
  })();
  const name = parsePackName(String((args || []).join(' ') || q || '')) || parsePackName(quotedText);
  if (!name) return reply('❌ Telegram sticker pack ka link do.\nExample:\n.tgs https://t.me/addstickers/PackName');

  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  if (!token) return reply('❌ Is feature ke liye TELEGRAM_BOT_TOKEN set hona zaroori hai (Telegram sirf bot token se sticker packs deta hai).');

  if (running.has(from)) return reply('⏳ Pehla sticker pack abhi bhej raha hoon, khatam hone do.');
  running.add(from);
  try {
    let set;
    try { set = await tgApi(token, 'getStickerSet', { name }); }
    catch (e) { return reply('❌ Ye sticker pack nahi mila. Link check karo.'); }
    const list = (set?.stickers || []).slice(0, MAX_STICKERS);
    if (!list.length) return reply('❌ Is pack mein koi sticker nahi hai.');

    await reply(`🎴 *${set.title || name}* — ${list.length} stickers aa rahe hain...`);

    const packId = crypto.createHash('md5').update(`${PACK_NAME}:${name}`).digest('hex');
    // Convert a few stickers ahead in parallel, but send strictly in pack order.
    const jobs = list.map(() => null);
    let next = 0;
    const startNext = () => {
      if (next >= list.length) return;
      const i = next++;
      jobs[i] = convert(token, list[i], packId).catch((e) => { console.error('tgs convert failed:', e?.message || e); return null; });
    };
    for (let i = 0; i < CONCURRENCY; i++) startNext();

    let sent = 0, fallback = 0;
    for (let i = 0; i < list.length; i++) {
      const res = await jobs[i];
      startNext();
      if (!res) continue;
      try {
        await conn.sendMessage(from, { sticker: res.buffer });
        sent++;
        if (res.animatedFallback) fallback++;
      } catch (e) { console.error('tgs send failed:', e?.message || e); }
      await sleep(SEND_GAP_MS);
    }
    if (fallback) await conn.sendMessage(from, { text: `ℹ️ ${fallback} animated (.tgs) stickers static preview ki shakal mein bheje gaye.` }).catch(() => {});
    if (!sent) return reply('❌ Koi sticker convert nahi ho saka.');
  } catch (e) {
    return reply(`❌ Error: ${e?.message || e}`);
  } finally {
    running.delete(from);
  }
}

const TGSTICKER_HANDLERS = {
  tgs: (conn, from, msg, args, q) => tgs(conn, from, msg, args, q)
};

cmd({ pattern: 'tgs', desc: 'Download a Telegram sticker pack as WhatsApp stickers (pack: SIGMA-MD).', category: 'main', react: '🎴', filename: __filename },
  async (conn, mek, m, ctx) => tgs(conn, m, mek, ctx?.args || [], ctx?.q || ''));

module.exports = { TGSTICKER_COMMANDS, TGSTICKER_HANDLERS, REACTIONS, parsePackName };
