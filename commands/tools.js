// .antispam on/off  .toimg  .togif  .spack <name>  .blur  .weather <city>  .shorten <link>
// Short bold small-caps replies on purpose.
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const sharp = require('sharp');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic = require('ffmpeg-static');
const { downloadContentFromMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');
const settings = require('./settings');
const { sc, status } = require('../lib/fancy');
const { dataPath } = require('../lib/persistData');
const { isAdmin } = require('../lib/isAdmin');
const { setStickerExif } = require('../lib/stickerexif');

ffmpeg.setFfmpegPath(ffmpegStatic);

const TOOLS_COMMANDS = ['toimg', 'togif', 'spack', 'blur', 'weather', 'shorten'];
const ANTISPAM_COMMANDS = ['antispam'];
const REACTIONS = { antispam: '🛡️', toimg: '🖼️', togif: '🎞️', spack: '🏷️', blur: '🌫️', weather: '🌤️', shorten: '🔗' };

const b = (t) => `*${sc(t)}*`;                       // bold + small caps
const ok = (t) => b(`✅ ${t}`);
const bad = (t) => b(`❌ ${t}`);
const send = (conn, from, msg, text, extra = {}) => conn.sendMessage(from, { text, ...extra }, { quoted: msg });

// ---------- shared media helpers ----------
function unwrap(m) {
  let c = m || {};
  for (let i = 0; i < 4; i++) {
    c = c.ephemeralMessage?.message || c.viewOnceMessage?.message || c.viewOnceMessageV2?.message
      || c.viewOnceMessageV2Extension?.message || c.documentWithCaptionMessage?.message || c;
  }
  return c;
}
function candidates(msg) {
  const direct = unwrap(msg?.message);
  const ci = Object.values(direct || {}).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo;
  const quoted = ci?.quotedMessage ? unwrap(ci.quotedMessage) : null;
  return [direct, quoted].filter(Boolean);
}
async function download(node, type) {
  const stream = await downloadContentFromMessage(node, type);
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  return Buffer.concat(chunks);
}
async function getSticker(msg) {
  for (const m of candidates(msg)) if (m.stickerMessage) return { buffer: await download(m.stickerMessage, 'sticker'), node: m.stickerMessage };
  return null;
}
async function getImage(msg) {
  for (const m of candidates(msg)) {
    if (m.imageMessage) return await download(m.imageMessage, 'image');
    if (m.stickerMessage && !m.stickerMessage.isAnimated) return await download(m.stickerMessage, 'sticker');
  }
  return null;
}

// ---------- .toimg ----------
async function toimg(conn, from, msg) {
  const st = await getSticker(msg);
  if (!st) return send(conn, from, msg, bad('reply to a sticker'));
  if (st.node.isAnimated) return send(conn, from, msg, bad('animated sticker: use .togif'));
  try {
    const image = await sharp(st.buffer).png().toBuffer();
    return conn.sendMessage(from, { image }, { quoted: msg });
  } catch (_) { return send(conn, from, msg, bad('failed')); }
}

// ---------- .togif ----------
async function togif(conn, from, msg) {
  const st = await getSticker(msg);
  if (!st) return send(conn, from, msg, bad('reply to a sticker'));
  if (!st.node.isAnimated) return send(conn, from, msg, bad('not animated: use .toimg'));
  const dir = path.join(os.tmpdir(), `togif_${crypto.randomBytes(6).toString('hex')}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const meta = await sharp(st.buffer, { animated: true }).metadata();
    const pages = Math.min(meta.pages || 1, 150);
    if (pages < 2) return send(conn, from, msg, bad('not animated: use .toimg'));
    const delays = (meta.delay || []).filter((d) => d > 0);
    const avg = delays.length ? delays.reduce((a, c) => a + c, 0) / delays.length : 80;
    const fps = Math.min(25, Math.max(5, Math.round(1000 / avg)));
    for (let i = 0; i < pages; i++) {
      const frame = await sharp(st.buffer, { page: i })
        .flatten({ background: '#ffffff' })
        .resize(512, 512, { fit: 'contain', background: '#ffffff' })
        .png().toBuffer();
      fs.writeFileSync(path.join(dir, `f_${String(i).padStart(3, '0')}.png`), frame);
    }
    const out = path.join(dir, 'out.mp4');
    await new Promise((resolve, reject) => {
      ffmpeg().input(path.join(dir, 'f_%03d.png')).inputOptions(['-framerate', String(fps)])
        .outputOptions(['-c:v libx264', '-pix_fmt yuv420p', '-crf 23', '-movflags +faststart'])
        .on('end', resolve).on('error', reject).save(out);
    });
    return conn.sendMessage(from, { video: fs.readFileSync(out), gifPlayback: true, mimetype: 'video/mp4' }, { quoted: msg });
  } catch (_) {
    return send(conn, from, msg, bad('failed'));
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  }
}

// ---------- .spack <name>  (sticker "take") ----------
async function spack(conn, from, msg, args) {
  const st = await getSticker(msg);
  if (!st) return send(conn, from, msg, bad('reply to a sticker: .spack name'));
  const [nameRaw, pubRaw] = String((args || []).join(' ')).split('|').map((x) => x.trim());
  const name = nameRaw || 'SIGMA-MD';
  try {
    const buffer = await setStickerExif(st.buffer, { name, publisher: pubRaw || name });
    return conn.sendMessage(from, { sticker: buffer }, { quoted: msg });
  } catch (_) { return send(conn, from, msg, bad('failed')); }
}

// ---------- .blur (background blur) ----------
async function cutout(work) {
  const magic = require('./magic');
  const key = process.env.REMOVE_BG_API_KEY;
  if (key) {
    try {
      const form = new (require('form-data'))();
      form.append('image_file', work, { filename: 'image.jpg', contentType: 'image/jpeg' });
      form.append('size', 'auto');
      const res = await axios.post('https://api.remove.bg/v1.0/removebg', form, {
        headers: { ...form.getHeaders(), 'X-Api-Key': key }, responseType: 'arraybuffer', timeout: 30000, maxContentLength: 15 * 1024 * 1024
      });
      if (res.data?.length > 16) return Buffer.from(res.data);
    } catch (_) {}
  }
  const url = await magic.uploadCatbox(work, `sigma-${Date.now()}.jpg`);
  return magic.fetchRemovedBg(url);
}

async function blur(conn, from, msg) {
  const input = await getImage(msg);
  if (!input) return send(conn, from, msg, bad('send or reply to a photo'));
  try {
    const base = await sharp(input).rotate().resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    const { width: w, height: h } = await sharp(base).metadata();
    const blurred = await sharp(base).blur(Math.max(10, Math.round(Math.max(w, h) / 70))).toBuffer();

    let subject = null, focus = false;
    try { subject = await cutout(base); } catch (_) {}
    if (subject) {
      try { subject = await sharp(subject).resize(w, h, { fit: 'fill' }).ensureAlpha().png().toBuffer(); } catch (_) { subject = null; }
    }
    if (!subject) {                                   // fallback: keep a soft oval in the centre sharp
      focus = true;
      const mask = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="g" cx="50%" cy="50%" r="60%"><stop offset="45%" stop-color="#fff" stop-opacity="1"/><stop offset="100%" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`);
      subject = await sharp(base).ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
    }
    const image = await sharp(blurred).composite([{ input: subject }]).jpeg({ quality: 90 }).toBuffer();
    return conn.sendMessage(from, { image, caption: ok(focus ? 'blur done (center focus)' : 'blur done') }, { quoted: msg });
  } catch (_) { return send(conn, from, msg, bad('failed')); }
}

// ---------- .weather ----------
const WCODE = {
  0: ['☀️', 'clear'], 1: ['🌤️', 'mostly clear'], 2: ['⛅', 'partly cloudy'], 3: ['☁️', 'cloudy'],
  45: ['🌫️', 'fog'], 48: ['🌫️', 'fog'], 51: ['🌦️', 'light drizzle'], 53: ['🌦️', 'drizzle'], 55: ['🌦️', 'heavy drizzle'],
  61: ['🌧️', 'light rain'], 63: ['🌧️', 'rain'], 65: ['🌧️', 'heavy rain'], 66: ['🌧️', 'freezing rain'], 67: ['🌧️', 'freezing rain'],
  71: ['🌨️', 'light snow'], 73: ['🌨️', 'snow'], 75: ['❄️', 'heavy snow'], 77: ['🌨️', 'snow grains'],
  80: ['🌦️', 'showers'], 81: ['🌧️', 'showers'], 82: ['⛈️', 'heavy showers'], 85: ['🌨️', 'snow showers'], 86: ['🌨️', 'snow showers'],
  95: ['⛈️', 'thunderstorm'], 96: ['⛈️', 'thunderstorm'], 99: ['⛈️', 'thunderstorm']
};
async function weather(conn, from, msg, args, q) {
  const city = String((args || []).join(' ') || q || '').trim();
  if (!city) return send(conn, from, msg, bad('.weather city'));
  try {
    const geo = await axios.get('https://geocoding-api.open-meteo.com/v1/search', { params: { name: city, count: 1, language: 'en' }, timeout: 12000 });
    const p = geo.data?.results?.[0];
    if (!p) return send(conn, from, msg, bad('city not found'));
    const w = await axios.get('https://api.open-meteo.com/v1/forecast', {
      params: { latitude: p.latitude, longitude: p.longitude, timezone: 'auto', wind_speed_unit: 'kmh',
        current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code' },
      timeout: 12000
    });
    const c = w.data?.current;
    if (!c) return send(conn, from, msg, bad('failed'));
    const [emoji, desc] = WCODE[c.weather_code] || ['🌡️', 'n/a'];
    const place = [p.name, p.country].filter(Boolean).join(', ');
    const text = [
      `*${emoji} ${place}*`,
      b(`🌡️ ${Math.round(c.temperature_2m)}°c · feels ${Math.round(c.apparent_temperature)}°c`),
      b(`${desc}`),
      b(`💧 ${Math.round(c.relative_humidity_2m)}% · 💨 ${Math.round(c.wind_speed_10m)} km/h`)
    ].join('\n');
    return send(conn, from, msg, text);
  } catch (_) { return send(conn, from, msg, bad('failed')); }
}

// ---------- .shorten ----------
function findUrl(text) {
  const m = String(text || '').match(/(?:https?:\/\/|www\.)[^\s<>]+/i);
  if (!m) return '';
  const u = m[0].replace(/[),.!?]+$/, '');
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}
async function shorten(conn, from, msg, args, q) {
  let url = findUrl((args || []).join(' ') || q);
  if (!url) {
    for (const m of candidates(msg).slice(1)) url = findUrl(m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption);
  }
  if (!url) return send(conn, from, msg, bad('.shorten link'));
  const tries = [
    async () => (await axios.get('https://is.gd/create.php', { params: { format: 'simple', url }, timeout: 10000 })).data,
    async () => (await axios.get('https://tinyurl.com/api-create.php', { params: { url }, timeout: 10000 })).data
  ];
  for (const t of tries) {
    try {
      const out = String(await t() || '').trim();
      if (/^https?:\/\/\S+$/.test(out)) return send(conn, from, msg, `${b('🔗 short link')}\n${out}`);
    } catch (_) {}
  }
  return send(conn, from, msg, bad('failed'));
}

// ---------- .antispam ----------
const DATA_FILE = dataPath('antispam_data.json');
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
let data = { users: {} };
try { if (fs.existsSync(DATA_FILE)) data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (_) {}
if (!data || typeof data !== 'object' || !data.users) data = { users: {} };
const saveData = () => { try { fs.writeFileSync(DATA_FILE, JSON.stringify(data)); } catch (_) {} };
const groupsOf = (userId) => (data.users[String(userId)] ||= {});

async function antispam(conn, from, msg, args, q, session) {
  if (!String(from).endsWith('@g.us')) return send(conn, from, msg, bad('group only'));
  const userId = String(session?.userId || conn?.__sigmaUserId || '');
  const sender = jidNormalizedUser(msg?.key?.participant || msg?.participant || '');
  const allowed = settings.isOwnerMessage(msg, conn, userId) || (sender && await isAdmin(conn, from, sender));
  if (!allowed) return send(conn, from, msg, bad('admins only'));
  const val = String((args && args[0]) || '').toLowerCase();
  if (!['on', 'off'].includes(val)) return send(conn, from, msg, bad('.antispam on/off'));
  const groups = groupsOf(userId);
  if (val === 'on') groups[from] = true; else delete groups[from];
  saveData();
  return send(conn, from, msg, status(val === 'on' ? '✅' : '❌', val === 'on' ? 'enabled' : 'disabled', val === 'on' ? sc('spammers get deleted + warned') : ''));
}

const SPAM_COUNT = Number(process.env.ANTISPAM_COUNT || 6);        // messages ...
const SPAM_WINDOW_MS = Number(process.env.ANTISPAM_WINDOW_MS || 7000); // ... inside this time
const MAX_WARNS = 3;
const hits = new Map();   // group|sender -> [{ t, key }]
const warns = new Map();  // group|sender -> { n, t }
const IGNORE = ['protocolMessage', 'reactionMessage', 'senderKeyDistributionMessage', 'messageContextInfo', 'pollUpdateMessage', 'editedMessage'];

// Called for every incoming message from index.js. Cheap path: only groups with .antispam on are looked at.
async function handleIncoming(conn, msg, userId) {
  const from = String(msg?.key?.remoteJid || '');
  if (!from.endsWith('@g.us') || msg?.key?.fromMe || !msg?.message) return;
  if (!groupsOf(userId)[from]) return;
  const inner = unwrap(msg.message);
  const type = Object.keys(inner).find((k) => !IGNORE.includes(k));
  if (!type || /stub|notification/i.test(type)) return;

  const sender = jidNormalizedUser(msg.key.participant || msg.participant || '');
  if (!sender) return;
  const k = `${from}|${sender}`;
  const now = Date.now();
  const list = (hits.get(k) || []).filter((h) => now - h.t < SPAM_WINDOW_MS);
  list.push({ t: now, key: msg.key });
  hits.set(k, list);
  if (hits.size > 2000) hits.delete(hits.keys().next().value);
  if (list.length < SPAM_COUNT) return;

  hits.delete(k);                                           // one action per burst
  try {
    if (settings.isOwnerMessage(msg, conn, userId)) return;
    if (await isAdmin(conn, from, sender)) return;
    const botId = jidNormalizedUser(conn?.user?.id || '');
    if (!(await isAdmin(conn, from, botId))) return;       // no noisy errors when the bot is not admin

    await Promise.all(list.map((h) => conn.sendMessage(from, { delete: h.key }).catch(() => {})));
    const w = warns.get(k);
    const n = (w && now - w.t < 10 * 60 * 1000 ? w.n : 0) + 1;
    warns.set(k, { n, t: now });
    const num = sender.split('@')[0];
    if (n >= MAX_WARNS) {
      warns.delete(k);
      await conn.groupParticipantsUpdate(from, [sender], 'remove').catch(() => {});
      await conn.sendMessage(from, { text: b(`🚫 @${num} removed: spam`), mentions: [sender] });
    } else {
      await conn.sendMessage(from, { text: b(`⚠️ @${num} no spam (${n}/${MAX_WARNS})`), mentions: [sender] });
    }
  } catch (_) {}
}

const TOOLS_HANDLERS = {
  antispam: (conn, from, msg, args, q, session) => antispam(conn, from, msg, args, q, session),
  toimg: (conn, from, msg) => toimg(conn, from, msg),
  togif: (conn, from, msg) => togif(conn, from, msg),
  spack: (conn, from, msg, args) => spack(conn, from, msg, args),
  blur: (conn, from, msg) => blur(conn, from, msg),
  weather: (conn, from, msg, args, q) => weather(conn, from, msg, args, q),
  shorten: (conn, from, msg, args, q) => shorten(conn, from, msg, args, q)
};

for (const name of [...ANTISPAM_COMMANDS, ...TOOLS_COMMANDS]) {
  cmd({ pattern: name, desc: `.${name}`, category: 'main', react: REACTIONS[name], filename: __filename },
    async (conn, mek, m, ctx) => TOOLS_HANDLERS[name](conn, m, mek, ctx?.args || [], ctx?.q || '', ctx));
}

module.exports = { TOOLS_COMMANDS, ANTISPAM_COMMANDS, TOOLS_HANDLERS, REACTIONS, handleIncoming };
