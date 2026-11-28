// .bass  .nightcore  .slow [0.5-0.9]  .fast [1.1-4]  .speed <0.25-4>  .trim <start-end>
// Reply to an audio, voice note or video. Audio in -> audio out (voice notes stay voice notes), video in -> video out.
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegStatic = require('ffmpeg-static');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');
const { sc } = require('../lib/fancy');

ffmpeg.setFfmpegPath(ffmpegStatic);

const AUDIOFX_COMMANDS = ['bass', 'nightcore', 'slow', 'fast', 'speed', 'trim'];
const REACTIONS = { bass: '🔊', nightcore: '🎶', slow: '🐢', fast: '⚡', speed: '⏩', trim: '✂️' };
const MAX_BYTES = 60 * 1024 * 1024;

const b = (t) => `*${sc(t)}*`;
const bad = (t) => b(`❌ ${t}`);
const send = (conn, from, msg, text) => conn.sendMessage(from, { text }, { quoted: msg });

// ---------- input ----------
function unwrap(m) {
  let c = m || {};
  for (let i = 0; i < 4; i++) {
    c = c.ephemeralMessage?.message || c.viewOnceMessage?.message || c.viewOnceMessageV2?.message
      || c.viewOnceMessageV2Extension?.message || c.documentWithCaptionMessage?.message || c;
  }
  return c;
}
function findMedia(msg) {
  const direct = unwrap(msg?.message);
  const ci = Object.values(direct || {}).find((v) => v && typeof v === 'object' && v.contextInfo)?.contextInfo;
  const quoted = ci?.quotedMessage ? unwrap(ci.quotedMessage) : null;
  for (const m of [direct, quoted].filter(Boolean)) {
    if (m.audioMessage) return { node: m.audioMessage, dl: 'audio', kind: 'audio', ptt: !!m.audioMessage.ptt };
    if (m.videoMessage) return { node: m.videoMessage, dl: 'video', kind: 'video', gif: !!m.videoMessage.gifPlayback };
    const d = m.documentMessage;
    if (d && /^audio\//i.test(d.mimetype || '')) return { node: d, dl: 'document', kind: 'audio', ptt: false };
    if (d && /^video\//i.test(d.mimetype || '')) return { node: d, dl: 'document', kind: 'video', gif: false };
  }
  return null;
}
async function download(media) {
  const size = Number(media.node.fileLength || 0);
  if (size > MAX_BYTES) throw new Error('too big');
  const stream = await downloadContentFromMessage(media.node, media.dl);
  const chunks = [];
  let total = 0;
  for await (const c of stream) { total += c.length; if (total > MAX_BYTES) throw new Error('too big'); chunks.push(c); }
  return Buffer.concat(chunks);
}

// ---------- ffmpeg helpers ----------
function atempoChain(f) {            // atempo only accepts 0.5-2 per filter on older builds, so chain them
  const parts = [];
  while (f > 2) { parts.push(2); f /= 2; }
  while (f < 0.5) { parts.push(0.5); f /= 0.5; }
  parts.push(Number(f.toFixed(4)));
  return parts.map((p) => `atempo=${p}`).join(',');
}
function run(input, output, { inOpts = [], outOpts = [] }) {
  return new Promise((resolve, reject) => {
    ffmpeg(input).inputOptions(inOpts).outputOptions(outOpts).on('end', resolve).on('error', reject).save(output);
  });
}
function parseTime(s) {
  const t = String(s || '').trim();
  if (!t) return null;
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(t)) return NaN;
  return t.split(':').reduce((acc, p) => acc * 60 + parseFloat(p), 0);
}
function parseFactor(s) {
  const n = parseFloat(String(s || '').toLowerCase().replace('x', ''));
  return Number.isFinite(n) && n > 0 ? n : NaN;
}

// Each effect returns { af, vf, ss, to } pieces (all optional) or { error }.
const EFFECTS = {
  bass: () => ({ af: 'bass=g=18:f=110:w=0.6,alimiter=limit=0.9' }),
  nightcore: () => ({ af: 'aresample=44100,asetrate=44100*1.25,aresample=44100', vf: 'setpts=PTS/1.25' }),
  slow: (a) => {
    const f = a ? parseFactor(a) : 0.75;
    if (!(f >= 0.25 && f < 1)) return { error: '.slow 0.5 (0.25-0.9)' };
    return { af: atempoChain(f), vf: `setpts=PTS/${f}` };
  },
  fast: (a) => {
    const f = a ? parseFactor(a) : 1.5;
    if (!(f > 1 && f <= 4)) return { error: '.fast 2 (1.1-4)' };
    return { af: atempoChain(f), vf: `setpts=PTS/${f}` };
  },
  speed: (a) => {
    const f = parseFactor(a);
    if (!(f >= 0.25 && f <= 4)) return { error: '.speed 2 (0.25-4)' };
    return { af: atempoChain(f), vf: `setpts=PTS/${f}` };
  },
  trim: (a) => {
    const [s, e] = String(a || '').split('-');
    if (!String(a || '').trim()) return { error: '.trim 5-15 or .trim 0:10-1:05' };
    const start = parseTime(s), end = parseTime(e);
    if (Number.isNaN(start) || Number.isNaN(end) || (start == null && end == null)) return { error: '.trim 5-15 or .trim 0:10-1:05' };
    if (start != null && end != null && end <= start) return { error: 'end must be after start' };
    return { ss: start || 0, to: end };
  }
};

async function process_(conn, from, msg, name, args) {
  const media = findMedia(msg);
  if (!media) return send(conn, from, msg, bad('reply to an audio or video'));
  // trim takes the whole argument ("0:10 - 1:05" may contain spaces); the others take the first word.
  const fx2 = EFFECTS[name](name === 'trim' ? String((args || []).join('')).trim() : String((args && args[0]) || '').trim());
  if (fx2.error) return send(conn, from, msg, bad(fx2.error));

  const id = crypto.randomBytes(6).toString('hex');
  const tmp = os.tmpdir();
  const inFile = path.join(tmp, `afx_${id}_in`);
  const isVideo = media.kind === 'video';
  const outFile = path.join(tmp, `afx_${id}_out.${isVideo ? 'mp4' : 'mp3'}`);
  const opusFile = path.join(tmp, `afx_${id}_out.ogg`);
  try {
    fs.writeFileSync(inFile, await download(media));

    const inOpts = [];
    const outOpts = [];
    if (fx2.ss != null) outOpts.push('-ss', String(fx2.ss));
    if (fx2.to != null) outOpts.push('-to', String(fx2.to));
    if (fx2.af) outOpts.push('-af', fx2.af);
    if (isVideo) {
      const vf = [fx2.vf, 'scale=trunc(iw/2)*2:trunc(ih/2)*2'].filter(Boolean).join(',');
      outOpts.push('-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart');
    } else {
      outOpts.push('-vn');
    }

    if (!isVideo && media.ptt) {                       // voice notes stay voice notes
      try {
        await run(inFile, opusFile, { inOpts, outOpts: [...outOpts, '-c:a', 'libopus', '-b:a', '64k', '-ar', '48000', '-f', 'ogg'] });
        if (fs.existsSync(opusFile) && fs.statSync(opusFile).size > 2000) {
          return conn.sendMessage(from, { audio: fs.readFileSync(opusFile), mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: msg });
        }
      } catch (_) { /* fall back to mp3 below */ }
    }
    await run(inFile, outFile, { inOpts, outOpts: isVideo ? outOpts : [...outOpts, '-c:a', 'libmp3lame', '-b:a', '128k'] });
    // A start past the end of the file leaves just a header behind; treat that as an invalid range.
    if (!fs.existsSync(outFile) || fs.statSync(outFile).size < (isVideo ? 3000 : 2000)) return send(conn, from, msg, bad(name === 'trim' ? 'invalid range' : 'failed'));
    const data = fs.readFileSync(outFile);
    if (isVideo) return conn.sendMessage(from, { video: data, mimetype: 'video/mp4', gifPlayback: !!media.gif }, { quoted: msg });
    return conn.sendMessage(from, { audio: data, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
  } catch (e) {
    return send(conn, from, msg, bad(String(e?.message) === 'too big' ? 'file too big' : 'failed'));
  } finally {
    for (const f of [inFile, outFile, opusFile]) { try { fs.unlinkSync(f); } catch (_) {} }
  }
}

const AUDIOFX_HANDLERS = Object.fromEntries(
  AUDIOFX_COMMANDS.map((name) => [name, (conn, from, msg, args) => process_(conn, from, msg, name, args)])
);
for (const name of AUDIOFX_COMMANDS) {
  cmd({ pattern: name, desc: `.${name}`, category: 'main', react: REACTIONS[name], filename: __filename },
    async (conn, mek, m, ctx) => process_(conn, m, mek, name, ctx?.args || []));
}

module.exports = { AUDIOFX_COMMANDS, AUDIOFX_HANDLERS, REACTIONS, parseTime, atempoChain };
