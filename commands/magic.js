const axios = require('axios');
const yts = require('yt-search');
const os = require('os');
let ytdl = null;
let ffmpegPath = null;
try { ytdl = require('../lib/ytdlp').ytdl; } catch (_) {}
try { ffmpegPath = require('ffmpeg-static'); } catch (_) {}
const fs = require('fs-extra');
const path = require('path');
const { dataPath } = require('../lib/persistData');
const ARC_FILE = dataPath('arc_channels.json');
const ARC_LINKS_FILE = dataPath('arc_links.json');
function loadArcLinks() { try { return fs.existsSync(ARC_LINKS_FILE) ? fs.readJsonSync(ARC_LINKS_FILE) : {}; } catch (_) { return {}; } }
function saveArcLinks(links) { fs.writeJsonSync(ARC_LINKS_FILE, links || {}, { spaces: 2 }); }
let ruhendTiktok = null;
try { ruhendTiktok = require('ruhend-scraper'); } catch (_) {}
const { downloadContentFromMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');
const { uploadAny } = require('../lib/uploadHost');
const { cmd } = require('../inconnuboy');
const { toAudio } = require('../lib/converter');
const sharp = require('sharp');
const settingsCommands = require('./settings');

function loadArcChannels() {
  try {
    const raw = fs.existsSync(ARC_FILE) ? fs.readJsonSync(ARC_FILE) : {};
    const entries = Array.isArray(raw) ? raw : Array.isArray(raw?.channels) ? raw.channels : Object.entries(raw || {}).map(([jid, emojis]) => ({ jid, emojis }));
    const out = {};
    for (const item of entries) {
      const jid = String(item?.jid || item?.channel || '').trim();
      const emojis = Array.isArray(item?.emojis) ? item.emojis.map(v => String(v || '').trim()).filter(Boolean) : [];
      if (jid.endsWith('@newsletter') && emojis.length) out[jid] = [...new Set(emojis)];
    }
    return out;
  } catch (_) { return {}; }
}
function saveArcChannels(channels) {
  const clean = {};
  for (const [jid, emojis] of Object.entries(channels || {})) {
    const key = String(jid || '').trim();
    const pool = [...new Set((emojis || []).map(v => String(v || '').trim()).filter(Boolean))];
    if (key.endsWith('@newsletter') && pool.length) clean[key] = pool;
  }
  const tmp = `${ARC_FILE}.tmp`;
  fs.writeJsonSync(tmp, clean, { spaces: 2 });
  fs.moveSync(tmp, ARC_FILE, { overwrite: true });
  return clean;
}
function extractArcEmojis(text) {
  return (String(text || '').match(/(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)/gu) || []);
}

async function arcCommand(conn, from, msg, q, command = 'arc') {
  const userId = conn.__sigmaUserId || '';
  if (!settingsCommands.isOwnerMessage(msg, conn, userId) && !msg?.key?.fromMe) {
    return conn.sendMessage(from, { text: '❌ Only the bot owner can use .arc.' }, { quoted: msg });
  }

  const input = String(q || '').trim();
  if (command === 'arclist') {
    const channels = loadArcChannels(); const links = loadArcLinks();
    const rows = Object.entries(channels);
    if (!rows.length) return conn.sendMessage(from, { text: '📭 ARC list empty hai. Pehle .arc <channel link> ❤️ 🔥 add karein.' }, { quoted: msg });
    const lines = rows.map(([jid, emojis], i) => `${i + 1}. ${links[jid]?.link || `https://whatsapp.com/channel/${jid.replace(/@newsletter$/, '')}`}\n   Reacts: ${emojis.join(' ')}`);
    return conn.sendMessage(from, { text: `📢 *SAVED ARC CHANNEL LINKS (${rows.length})*\n\n${lines.join('\n\n')}` }, { quoted: msg });
  }
  if (command === 'arcdel') {
    const channels = loadArcChannels(); const links = loadArcLinks();
    if (!Object.keys(channels).length) return conn.sendMessage(from, { text: '📭 Koi ARC channel saved nahi hai.' }, { quoted: msg });
    const match = input.match(/https?:\/\/(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
    if (match) {
      try { const meta = await conn.newsletterMetadata('invite', match[1]); const jid = String(meta?.id || meta?.jid || meta?.newsletterJid || '').trim();
        if (!jid || !channels[jid]) return conn.sendMessage(from, { text: '❌ Yeh channel .arc list mein saved nahi hai.' }, { quoted: msg });
        delete channels[jid]; delete links[jid]; saveArcChannels(channels); saveArcLinks(links);
        return conn.sendMessage(from, { text: `✅ ARC channel delete ho gaya: ${links[jid]?.link || input}` }, { quoted: msg });
      } catch (_) { return conn.sendMessage(from, { text: '❌ Link resolve nahi hua. .arcdel <same channel link> try karein.' }, { quoted: msg }); }
    }
    if (Object.keys(channels).length > 1) return conn.sendMessage(from, { text: 'Ek se zyada links saved hain. Sirf ek delete karne ke liye: .arcdel <channel link>\nSab delete karne ke liye: .arc off' }, { quoted: msg });
    const jid = Object.keys(channels)[0]; delete channels[jid]; delete links[jid]; saveArcChannels(channels); saveArcLinks(links);
    return conn.sendMessage(from, { text: '✅ Saved ARC channel link delete ho gaya.' }, { quoted: msg });
  }
  if (/^(?:off|clear)$/i.test(input)) {
    saveArcChannels({}); saveArcLinks({});
    return conn.sendMessage(from, { text: '*┃  🛑 ARC AUTO-REACT OFF*\n*┃  ❌ STATUS : ᴅɪsᴀʙʟᴇᴅ*' }, { quoted: msg });
  }

  const match = input.match(/https?:\/\/(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
  if (!match) {
    return conn.sendMessage(from, { text: '❌ Usage: .arc <WhatsApp Channel link> <random reacts>\nExample: .arc https://whatsapp.com/channel/xxxx ❤️ 🔥 😂 ✨ 💀' }, { quoted: msg });
  }

  const emojis = extractArcEmojis(input);
  if (!emojis.length) {
    return conn.sendMessage(from, { text: '❌ Channel link ke baad kam az kam 1 emoji/react dein.' }, { quoted: msg });
  }

  try {
    if (typeof conn.newsletterMetadata !== 'function') throw new Error('Channel lookup is not available.');
    const meta = await conn.newsletterMetadata('invite', match[1]);
    const jid = String(meta?.id || meta?.jid || meta?.newsletterJid || '').trim();
    if (!jid.endsWith('@newsletter')) throw new Error('Real channel JID was not returned.');

    const channels = loadArcChannels();
    channels[jid] = [...new Set(emojis)].slice(0, 50);
    saveArcChannels(channels);
    const links = loadArcLinks(); links[jid] = { link: `https://whatsapp.com/channel/${match[1]}`, name: String(meta?.name || meta?.subject || 'WhatsApp Channel') }; saveArcLinks(links);

    const name = String(meta?.name || meta?.subject || 'WhatsApp Channel').trim();
    return conn.sendMessage(from, {
      text: `*┃  ✅ ARC ADDED*\n*┃  📢 CHANNEL : ${name}*\n*┃  🎭 REACTS : ${channels[jid].join(' ')}*\n*┃  ⚡ NEW POSTS : AUTO REACT*\n*┃  ⏱️ CHECK : 4s*`
    }, { quoted: msg });
  } catch (e) {
    return conn.sendMessage(from, { text: `❌ ARC failed: ${e.message || 'Invalid channel link.'}` }, { quoted: msg });
  }
}
const MAGIC_COMMANDS = ['tomp3','arc','arcdel','arclist','jid','removebg','pintrest','imglink','audiolink','videolink','tiktok','fbs','ings','apk','sticker','s','spam'];

async function localInstagramVideo(url, outputPath) {
  if (!ytdl) throw new Error('YouTube/Instagram downloader engine is not installed.');
  const opts = {
    noWarnings: true,
    noPlaylist: true,
    noCallHome: true,
    noCheckCertificates: true,
    output: outputPath,
    // Public Instagram reels/posts normally expose a ready MP4 stream.
    // Prefer MP4 with both audio/video so no post-processing is needed.
    format: 'best[ext=mp4][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
    jsRuntimes: 'node',
    remoteComponents: 'ejs:github'
  };
  if (ffmpegPath) opts.ffmpegLocation = ffmpegPath;
  await ytdl(url, opts, { timeout: 120000, killSignal: 'SIGKILL' });
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 8192) {
    throw new Error('Instagram returned an empty video.');
  }
}

async function localYtVideo(url, outputPath) {
  if (!ytdl) throw new Error('YouTube downloader engine is not installed.');
  const opts = {
    noWarnings: true,
    noPlaylist: true,
    noCallHome: true,
    noCheckCertificates: true,
    output: outputPath,
    // Prefer a single MP4 stream first; fall back to the best available video.
    // Node is also supplied as the JS runtime for current YouTube extraction.
    format: 'best[ext=mp4][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
    jsRuntimes: 'node',
    remoteComponents: 'ejs:github'
  };
  if (ffmpegPath) opts.ffmpegLocation = ffmpegPath;
  await ytdl(url, opts, { timeout: 180000, killSignal: 'SIGKILL' });
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 4096) throw new Error('YouTube returned an empty video.');
}

async function resolveYouTubeInput(input) {
  const text = String(input || '').trim();
  const direct = extractUrl(text);
  if (direct && /(?:youtube\.com|youtu\.be)\//i.test(direct)) {
    const id = getYouTubeId(direct);
    if (!id) throw new Error('Invalid YouTube URL.');
    return { url: `https://www.youtube.com/watch?v=${id}`, title: '' };
  }
  if (!text) throw new Error('YouTube link or video name is required.');
  const results = await yts(text);
  const video = results?.videos?.[0];
  if (!video?.url) throw new Error('YouTube video not found.');
  return { url: video.url, title: video.title || '' };
}

function unwrap(message) {
  let m = message || {};
  for (let i = 0; i < 4; i++) {
    if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else break;
  }
  return m;
}

function quotedMessage(msg) {
  return msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
}

async function getMedia(msg, wanted) {
  const direct = unwrap(msg?.message);
  const quoted = unwrap(quotedMessage(msg));
  const candidates = [direct, quoted].filter(Boolean);
  for (const m of candidates) {
    const type = wanted === 'video' ? 'videoMessage' : 'imageMessage';
    if (m[type]) {
      const stream = await downloadContentFromMessage(m[type], wanted);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      return { buffer: Buffer.concat(chunks), media: m[type] };
    }
  }
  return null;
}



async function getLinkMedia(msg, wanted) {
  const direct = unwrap(msg?.message);
  const quoted = unwrap(quotedMessage(msg));
  const candidates = [direct, quoted].filter(Boolean);
  const typeMap = { image: 'imageMessage', audio: 'audioMessage', video: 'videoMessage' };
  const nodeType = typeMap[wanted];
  for (const m of candidates) {
    const node = m[nodeType];
    if (!node) continue;
    const stream = await downloadContentFromMessage(node, wanted);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    if (!buffer.length) continue;
    const mime = String(node.mimetype || (wanted === 'image' ? 'image/jpeg' : wanted === 'audio' ? 'audio/mpeg' : 'video/mp4')).split(';')[0];
    return { buffer, mime };
  }
  return null;
}

async function uploadToCatbox(buffer, mime) {
  return uploadAny(buffer, mime);
}

async function mediaLink(conn, from, msg, wanted, commandName) {
  try {
    const media = await getLinkMedia(msg, wanted);
    if (!media) return conn.sendMessage(from, { text: `❌ Reply to or send a ${wanted} with .${commandName}` }, { quoted: msg });
    if (media.buffer.length > 200 * 1024 * 1024) return conn.sendMessage(from, { text: '❌ Media is too large (max 200MB).' }, { quoted: msg });
    const url = await uploadToCatbox(media.buffer, media.mime);
    return conn.sendMessage(from, { text: `🔗 ${url}` }, { quoted: msg });
  } catch (e) {
    return conn.sendMessage(from, { text: `❌ ${commandName} failed: ${e.message || 'upload failed'}` }, { quoted: msg });
  }
}

async function imageToSticker(conn, from, msg, commandName) {
  const media = await getMedia(msg, 'image');
  if (!media) {
    return conn.sendMessage(from, { text: `❌ Reply to a picture with .${commandName}` }, { quoted: msg });
  }
  try {
    // WhatsApp stickers are WebP. Resize to the standard sticker canvas while
    // preserving the image and transparency where available.
    const sticker = await sharp(media.buffer, { animated: false })
      .rotate()
      .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 82 })
      .toBuffer();

    if (!sticker.length) throw new Error('Sticker conversion returned empty data.');
    return conn.sendMessage(from, { sticker }, { quoted: msg });
  } catch (e) {
    console.error(`❌ ${commandName} error:`, e?.message || e);
    return conn.sendMessage(from, { text: `❌ ${commandName} failed: ${e?.message || 'Image could not be converted.'}` }, { quoted: msg });
  }
}

async function convertVideo(conn, from, msg) {
  const media = await getMedia(msg, 'video');
  if (!media) return conn.sendMessage(from, { text: '❌ Reply to a video with .tomp3' }, { quoted: msg });
  try {
    const ext = (media.media.mimetype || 'video/mp4').split('/')[1]?.split(';')[0] || 'mp4';
    const audio = await toAudio(media.buffer, ext);
    return conn.sendMessage(from, { audio, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
  } catch (e) {
    return conn.sendMessage(from, { text: `❌ Video to audio conversion failed: ${e.message}` }, { quoted: msg });
  }
}

async function getChannelJid(conn, from, msg, q) {
  const input = String(q || '').trim();
  const match = input.match(/https?:\/\/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)\/?(?:\D*(\d+))?/i);
  if (!match) return conn.sendMessage(from, { text: '❌ Usage: .jid <WhatsApp Channel link>' }, { quoted: msg });
  const invite = match[1];
  try {
    let meta = null;
    if (typeof conn.newsletterMetadata === 'function') {
      meta = await conn.newsletterMetadata('invite', invite);
    }
    const jid = meta?.id || meta?.jid || meta?.newsletterJid;
    if (!jid) throw new Error('Channel JID not returned by WhatsApp.');
    const realJid = String(jid).trim();
    if (!realJid.endsWith('@newsletter')) throw new Error('Real channel JID was not returned by WhatsApp.');
    const text = `🆔 ${realJid}\n\n> powered by Sigma-TechX`;
    return conn.sendMessage(from, { text }, { quoted: msg });
  } catch (e) {
    return conn.sendMessage(from, { text: `❌ Could not fetch the real channel JID: ${e.message}` }, { quoted: msg });
  }
}

function looksLikeImage(buf) {
  if (!buf || buf.length < 16) return false;
  const b = buf;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47;
  const jpg = b[0] === 0xFF && b[1] === 0xD8;
  const webp = b.slice(0, 4).toString() === 'RIFF';
  return png || jpg || webp;
}

async function uploadCatbox(buffer, filename = 'sigma.jpg') {
  // Name kept for older callers; it now tries several hosts because catbox alone often answers 412.
  const ext = String(filename).split('.').pop().toLowerCase();
  const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', mp3: 'audio/mpeg' }[ext] || 'application/octet-stream';
  return uploadAny(buffer, mime, filename);
}

async function fetchRemovedBg(url) {
  const endpoints = [
    `https://api.nexoracle.com/imageprocessing/remove-bg?apikey=${encodeURIComponent('free_key@maher_apis')}&url=${encodeURIComponent(url)}`,
    `https://api.nexoracle.com/misc/remove-bg?apikey=${encodeURIComponent('free_key@maher_apis')}&url=${encodeURIComponent(url)}`,
    `https://api.nexoracle.com/ai/removebg?apikey=${encodeURIComponent('free_key@maher_apis')}&url=${encodeURIComponent(url)}`,
    `https://api.siputzx.my.id/api/iloveimg/removebg?url=${encodeURIComponent(url)}`,
    `https://api.siputzx.my.id/api/tools/removebg?url=${encodeURIComponent(url)}`
  ];
  for (const endpoint of endpoints) {
    try {
      const res = await axios.get(endpoint, {
        timeout: 35000,
        responseType: 'arraybuffer',
        headers: { 'User-Agent': 'Mozilla/5.0 SIGMA-MD', Accept: '*/*' },
        maxContentLength: 20 * 1024 * 1024
      });
      const ctype = String(res.headers['content-type'] || '');
      const buf = Buffer.from(res.data || []);
      if (looksLikeImage(buf)) return buf;
      if (ctype.includes('json') || buf.slice(0, 1).toString() === '{') {
        const data = JSON.parse(buf.toString('utf8'));
        const out = data.result?.url || data.result || data.url || data.image || data.data?.url;
        if (/^https?:\/\//i.test(String(out || ''))) {
          const img = await axios.get(out, { responseType: 'arraybuffer', timeout: 30000 });
          const outBuf = Buffer.from(img.data || []);
          if (looksLikeImage(outBuf)) return outBuf;
        }
      }
    } catch (_) {}
  }
  return null;
}

async function removeBg(conn, from, msg) {
  const media = await getMedia(msg, 'image');
  if (!media) return conn.sendMessage(from, { text: '❌ Reply to a picture with .removebg' }, { quoted: msg });
  try {
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    let work = media.buffer;
    try {
      work = await sharp(media.buffer).rotate().resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    } catch (_) {}

    const key = process.env.REMOVE_BG_API_KEY;
    if (key) {
      try {
        const form = new (require('form-data'))();
        form.append('image_file', work, { filename: 'image.jpg', contentType: 'image/jpeg' });
        form.append('size', 'auto');
        const res = await axios.post('https://api.remove.bg/v1.0/removebg', form, {
          headers: { ...form.getHeaders(), 'X-Api-Key': key },
          responseType: 'arraybuffer',
          timeout: 30000,
          maxContentLength: 15 * 1024 * 1024
        });
        const buf = Buffer.from(res.data || []);
        if (looksLikeImage(buf)) {
          await conn.sendMessage(from, { image: buf, mimetype: 'image/png', caption: '✨ Background removed\n⚡ POWERED BY SIGMA-TECH' }, { quoted: msg });
          return conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
        }
      } catch (_) {}
    }

    const publicUrl = await uploadCatbox(work, `sigma-${Date.now()}.jpg`);
    const buf = await fetchRemovedBg(publicUrl);
    if (buf && looksLikeImage(buf)) {
      await conn.sendMessage(from, { image: buf, mimetype: 'image/png', caption: '✨ Background removed\n⚡ POWERED BY SIGMA-TECH' }, { quoted: msg });
      return conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
    }
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    return conn.sendMessage(from, { text: '❌ Background removal failed. Clear photo reply karke dubara try karo.' }, { quoted: msg });
  } catch (e) {
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    return conn.sendMessage(from, { text: '❌ Background removal failed. Try another clear photo.' }, { quoted: msg });
  }
}





function extractUrl(value) {
  const text = String(value || '').trim();
  const match = text.match(/(?:https?:\/\/|www\.)[^\s<>]+/i);
  if (!match) return '';
  const url = match[0].replace(/[),.!]+$/, '');
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

function apiMediaUrl(data, platform) {
  if (!data) return '';
  if (platform === 'tiktok') return data?.data?.hdplay || data?.data?.play || data?.download_url || data?.noWatermarkDownloadUrl || data?.data?.meta?.media?.[0]?.hd || data?.data?.meta?.media?.[0]?.org || '';
  if (platform === 'facebook') {
    const list = Array.isArray(data?.result) ? data.result : Array.isArray(data?.data) ? data.data : [];
    const downloads = Array.isArray(data?.data?.downloads) ? data.data.downloads : [];
    const picked = downloads.find(v => /HD|720|1080/i.test(String(v?.quality || ''))) || downloads.find(v => /SD|360|480/i.test(String(v?.quality || ''))) || downloads[0] || list.find(v => /HD/i.test(String(v?.quality || ''))) || list[0];
    return picked?.url || data?.result?.hd || data?.result?.HD || data?.data?.hd || data?.data?.url || '';
  }
  if (platform === 'instagram') {
    const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.result) ? data.result : Array.isArray(data?.medias) ? data.medias : [];
    const picked = list.find(v => /video|mp4/i.test(String(v?.type || v?.mime || v?.url || ''))) || list[0];
    return data?.url || data?.download_url || data?.data?.url || data?.data?.video || data?.result?.url || data?.result?.video || picked?.url || picked?.download_url || '';
  }
  if (platform === 'youtube') return data?.videos?.['720'] || data?.videos?.['480'] || data?.videos?.['360'] || data?.result?.mp4 || data?.result?.download || data?.result?.url || data?.download_url || data?.url || '';
  return '';
}

function getYouTubeId(url) {
  const match = String(url).match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/);
  return match ? match[1] : null;
}

function pickAnyMediaUrl(data) {
  const raw = JSON.stringify(data || '');
  const matches = raw.match(/https?:\\\/\\\/[^"\\]+|https?:\/\/[^"\s]+/g) || [];
  for (const item of matches) {
    const url = String(item).replace(/\\\//g, '/');
    if (/\.(mp4|m3u8)(\?|$)/i.test(url) || /tiktokcdn|aweme|byteicdn|snssdk|fbcdn|video/i.test(url)) return url;
  }
  return '';
}

async function fetchMediaBuffer(url, kind = 'video') {
  const res = await axios.get(url, {
    responseType: 'arraybuffer', timeout: 90000,
    maxContentLength: 95 * 1024 * 1024, maxBodyLength: 95 * 1024 * 1024,
    headers: { 'User-Agent': 'Mozilla/5.0 SIGMA-MD', Accept: '*/*' }
  });
  const type = String(res.headers?.['content-type'] || '').toLowerCase();
  const buffer = Buffer.from(res.data || []);
  const head = buffer.subarray(0, 64).toString('utf8').toLowerCase();
  if (type.includes('text/html') || type.includes('application/json') || /^\s*(<html|<!doctype|\{|\[)/.test(head)) {
    throw new Error(`Resolver returned ${type || 'non-media'} content`);
  }
  if (buffer.length < 8192) throw new Error(`${kind} media is empty`);
  return buffer;
}

async function expandTikTokShortUrl(url) {
  const original = String(url || '').trim();
  if (!/^https?:\/\/(?:vt|vm)\.tiktok\.com\//i.test(original)) return original;
  // Short TikTok links often fail when sent directly to download resolvers.
  // Resolve redirects first, without downloading the video page body in full.
  try {
    const response = await axios.get(original, {
      timeout: 15000,
      maxRedirects: 8,
      responseType: 'text',
      maxContentLength: 2 * 1024 * 1024,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/122.0.0.0 Mobile Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    });
    const finalUrl = response?.request?.res?.responseUrl || response?.request?._redirectable?._currentUrl || '';
    if (/^https?:\/\/(?:www\.)?tiktok\.com\//i.test(finalUrl)) return finalUrl;
    const canonical = String(response?.data || '').match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)/i);
    if (canonical?.[1] && /tiktok\.com\//i.test(canonical[1])) return canonical[1].replace(/&amp;/g, '&');
  } catch (err) {
    console.warn('[MAGIC:tiktok] short-link expansion failed; trying original link:', err?.message || err);
  }
  return original;
}

// ───────── TikTok: shared resolver (fixes "works for some users in a group, errors for others") ─────────
// When 3-4 bots in one group get the same .tiktok link they all hit the resolver from the SAME server IP at the same
// moment. tikwm.com allows about 1 request per second, so only the first bot succeeded and the rest got a rate-limit
// error. Now: all sessions share ONE queue (>=1.3 s between calls), identical links are resolved only once and the
// answer is reused (each bot still sends the video from its own account), and a rate-limit answer is retried.
const TT_GAP_MS = Number(process.env.TIKTOK_GAP_MS || 1300);
const TT_TTL_MS = 10 * 60 * 1000;
const ttCache = new Map();          // url -> { at, p }
let ttChain = Promise.resolve();
let ttLastCall = 0;
const ttSleep = (ms) => new Promise((r) => setTimeout(r, ms));
function ttQueued(fn) {
  const run = ttChain.then(async () => {
    const wait = TT_GAP_MS - (Date.now() - ttLastCall);
    if (wait > 0) await ttSleep(wait);
    ttLastCall = Date.now();
    return fn();
  });
  ttChain = run.catch(() => {});
  return run;
}
async function tikwmResolve(url) {
  let lastErr = 'tikwm failed';
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await ttQueued(() => axios.post('https://www.tikwm.com/api/', new URLSearchParams({ url, hd: '1' }).toString(), {
        timeout: 30000,
        headers: { 'User-Agent': 'Mozilla/5.0', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }
      }));
      const media = res.data?.data?.hdplay || res.data?.data?.play || res.data?.data?.wmplay;
      if (/^https?:\/\//i.test(String(media || ''))) return { url: media, data: res.data };
      lastErr = String(res.data?.msg || 'no media in response');
      if (!/limit|frequen|too many|try again/i.test(lastErr)) break;   // real failure (private / removed video): do not retry
    } catch (e) {
      lastErr = e?.response?.status === 429 ? 'rate limited' : (e?.message || lastErr);
    }
    await ttSleep(1500 * (attempt + 1));
  }
  throw new Error(lastErr);
}
function resolveTikTok(url) {
  const hit = ttCache.get(url);
  if (hit && Date.now() - hit.at < TT_TTL_MS) return hit.p;
  for (const [k, v] of ttCache) if (Date.now() - v.at > TT_TTL_MS) ttCache.delete(k);
  const p = (async () => {
    try { return await tikwmResolve(url); } catch (e1) { console.log('[MAGIC:tiktok] tikwm failed:', e1?.message || e1); }
    return fetchApiVideo(url, 'tiktok');   // second resolver (ruhend)
  })();
  ttCache.set(url, { at: Date.now(), p });
  p.catch(() => { if (ttCache.get(url)?.p === p) ttCache.delete(url); });   // never cache a failure
  return p;
}

async function fetchApiVideo(url, platform) {
  // Keep one proven-style resolver per platform. If it fails, socialSaver()
  // falls back to SaveFrom/local yt-dlp instead of trying a long API chain.
  if (platform === 'tiktok') {
    try {
      const res = await axios.post('https://www.tikwm.com/api/', new URLSearchParams({ url, hd: '1' }).toString(), {
        timeout: 30000,
        headers: {
          'User-Agent': 'Mozilla/5.0',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
        }
      });
      const media = res.data?.data?.hdplay || res.data?.data?.play || res.data?.data?.wmplay;
      if (/^https?:\/\//i.test(String(media || ''))) return { url: media, data: res.data };
    } catch (_) {}

    try {
      const scraper = ruhendTiktok?.tiktok || ruhendTiktok?.ttdl || ruhendTiktok;
      if (typeof scraper === 'function') {
        const data = await scraper(url);
        const media = data?.video || data?.data?.video || data?.download || data?.url || data?.no_watermark;
        if (/^https?:\/\//i.test(String(media || ''))) return { url: media, data };
      }
    } catch (_) {}
  }

  if (platform === 'facebook') {
    try {
      const fbdl = ruhendTiktok?.fbdl || ruhendTiktok?.facebook || ruhendTiktok?.fb;
      if (typeof fbdl === 'function') {
        const data = await fbdl(url);
        const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.result) ? data.result : [];
        const media = data?.hd || data?.video || data?.url ||
          list.find(v => /hd|720|1080/i.test(String(v?.quality || v?.resolution || '')))?.url ||
          list.find(v => v?.url)?.url ||
          apiMediaUrl(data, 'facebook') || pickAnyMediaUrl(data);
        if (/^https?:\/\//i.test(String(media || ''))) return { url: media, data };
      }
    } catch (_) {}

    try {
      const res = await axios.get(`https://weirddl.sbs/api/info?url=${encodeURIComponent(url)}`, {
        timeout: 25000,
        headers: { 'User-Agent': 'Mozilla/5.0 SIGMA-MD', Accept: 'application/json' }
      });
      const mediaList = Array.isArray(res.data?.media) ? res.data.media : [];
      const picked = mediaList.find(v => /video/i.test(String(v?.type || '')) && /mp4/i.test(String(v?.ext || v?.url || ''))) || mediaList[0];
      const media = res.data?.downloadUrl || picked?.url || pickAnyMediaUrl(res.data);
      if (/^https?:\/\//i.test(String(media || ''))) return { url: media, data: res.data };
    } catch (_) {}
  }

  throw new Error(`No ${platform} API resolver returned media`);
}

async function eliteInstagram(url) {
  const encoded = encodeURIComponent(url);
  const endpoints = [
    `https://eliteprotech-apis.zone.id/instagram?url=${encoded}`,
    `https://eliteprotech-apis.zone.id/download/instagram?url=${encoded}`
  ];
  let lastError = 'No media found';
  for (const endpoint of endpoints) {
    try {
      const res = await axios.get(endpoint, {
        timeout: 45000,
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 SIGMA-MD' }
      });
      const data = res.data || {};
      if (data.status === true || data.success === true) return data;
      lastError = data.message || lastError;
    } catch (err) {
      lastError = err?.response?.data?.message || err.message || lastError;
    }
  }
  throw new Error(lastError);
}

async function sendInstaMedia(conn, from, msg, mediaUrl, kind, fileName, caption) {
  try {
    const buffer = await fetchMediaBuffer(mediaUrl, kind);
    if (kind === 'image') {
      await conn.sendMessage(from, { image: buffer, caption, mimetype: 'image/jpeg' }, { quoted: msg });
      return;
    }
    await conn.sendMessage(from, { video: buffer, mimetype: 'video/mp4', fileName, caption }, { quoted: msg });
  } catch (_) {
    // Keep it a real VIDEO message; document is only the very last resort.
    if (kind === 'image') return conn.sendMessage(from, { image: { url: mediaUrl }, caption }, { quoted: msg });
    try { await conn.sendMessage(from, { video: { url: mediaUrl }, mimetype: 'video/mp4', fileName, caption }, { quoted: msg }); }
    catch (_e) { await conn.sendMessage(from, { document: { url: mediaUrl }, mimetype: 'video/mp4', fileName, caption }, { quoted: msg }); }
  }
}

async function instagramSaver(conn, from, msg, q) {
  const rawInput = String(q || '').trim();
  const input = extractUrl(rawInput);
  if (!input || !/(?:instagram\.com\/(?:p|reel|tv)\/|instagr\.am\/)/i.test(input)) {
    return conn.sendMessage(from, { text: '❌ Send a public Instagram post/reel link with .ings <Instagram link>' }, { quoted: msg });
  }

  try {
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    let data = null;
    try { data = await eliteInstagram(input); }
    catch (apiErr) { console.error('[MAGIC:ings] api failed, trying yt-dlp:', apiErr?.message || apiErr); }
    const hasMedia = data && ((data.video && /^https?:\/\//i.test(String(data.video))) || (Array.isArray(data.images) && data.images.length));
    if (!hasMedia) {
      // Fallback: local yt-dlp, so the video still arrives as a normal video when the API is down.
      let dl = null;
      try {
        dl = await require('../lib/selfMediaApi').downloadToFile(input, 'video', { maxHeight: 720, maxMB: 90, timeout: 4 * 60 * 1000, noCompat: false });
        await conn.sendMessage(from, { video: { url: dl.file }, mimetype: 'video/mp4', fileName: `Instagram-${Date.now()}.mp4`, caption: `📸 ${dl.title || 'Instagram Video'}` }, { quoted: msg });
        await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
        return;
      } finally { if (dl?.cleanup) await dl.cleanup().catch(() => {}); }
    }
    const username = String(data.username || 'Instagram User').replace(/\s+/g, ' ').trim();
    const caption = `📸 ${username}`;
    let sent = false;

    if (data.video && /^https?:\/\//i.test(String(data.video))) {
      await sendInstaMedia(conn, from, msg, data.video, 'video', `Instagram-${Date.now()}.mp4`, caption);
      sent = true;
    }

    const images = Array.isArray(data.images) ? data.images.filter(u => /^https?:\/\//i.test(String(u))) : [];
    for (let i = 0; i < Math.min(images.length, 6); i++) {
      await sendInstaMedia(conn, from, msg, images[i], 'image', `Instagram-${i + 1}.jpg`, `${caption} (${i + 1}/${images.length})`);
      sent = true;
    }

    if (!sent) throw new Error('No media found. Check the URL or try a different post.');
    await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
  } catch (e) {
    console.error('[MAGIC:insta] download failed:', e?.message || e);
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
    await conn.sendMessage(from, { text: '❌ Instagram download failed. Public post/reel link use karo.' }, { quoted: msg }).catch(() => {});
  }
}

async function localSocialVideo(url, outputPath) {
  if (!ytdl) throw new Error('Social video downloader engine is not installed.');
  const opts = {
    noWarnings: true,
    noPlaylist: true,
    noCallHome: true,
    noCheckCertificates: true,
    output: outputPath,
    format: 'best[ext=mp4][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
    jsRuntimes: 'node',
    remoteComponents: 'ejs:github'
  };
  if (ffmpegPath) opts.ffmpegLocation = ffmpegPath;
  await ytdl(url, opts, { timeout: 180000, killSignal: 'SIGKILL' });
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 8192) {
    throw new Error('Social video returned an empty file.');
  }
}

async function instagramApiVideo(url) {
  const encoded = encodeURIComponent(url);
  const apiEndpoint = `https://api.siputzx.my.id/api/d/igdl?url=${encoded}`;
  try {
    const res = await axios.get(apiEndpoint, {
      timeout: 18000, maxContentLength: 4 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0 SIGMA-MD', Accept: 'application/json,text/plain,*/*' }
    });
    const media = apiMediaUrl(res.data, 'instagram') || pickAnyMediaUrl(res.data);
    if (/^https?:\/\//i.test(String(media || ''))) return media;
  } catch (_) {}

  // Direct page metadata is a non-API fallback for public posts/reels.
  const res = await axios.get(url, {
    timeout: 18000, maxContentLength: 8 * 1024 * 1024,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36',
      Accept: 'text/html'
    }
  });
  const html = String(res.data || '').replace(/\\u0026/g, '&').replace(/\\\//g, '/');
  const matches = [
    html.match(/"video_url"\s*:\s*"([^"]+)"/i)?.[1],
    html.match(/property=["']og:video(?::secure_url)?["'][^>]+content=["']([^"']+)/i)?.[1],
    html.match(/content=["']([^"']+)["'][^>]+property=["']og:video(?::secure_url)?["']/i)?.[1]
  ].filter(Boolean);
  const media = matches.find(v => /^https?:\/\//i.test(v));
  if (!media) throw new Error('Instagram page did not expose a video URL');
  return media.replace(/&amp;/g, '&');
}

async function saveFromResolve(input) {
  const source = String(input || '').trim();
  if (!/^https?:\/\//i.test(source)) throw new Error('A direct public video URL is required.');

  const endpoints = [
    `https://en1.savefrom.net/?url=${encodeURIComponent(source)}`
  ];

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9'
  };

  const unescapeHtml = (value) => String(value || '')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>');

  const score = (url) => {
    const u = String(url || '').toLowerCase();
    let n = 0;
    if (/\.mp4(?:[?#]|$)/.test(u)) n += 10;
    if (/download|media|video|mp4|hd|720|1080/.test(u)) n += 3;
    if (/\.m3u8(?:[?#]|$)/.test(u)) n += 1;
    if (/savefrom\.net|googleadservices|doubleclick|facebook\.com\/sharer|twitter\.com\/share/.test(u)) n -= 20;
    return n;
  };

  for (const endpoint of endpoints) {
    try {
      const res = await axios.get(endpoint, { timeout: 25000, headers, maxContentLength: 8 * 1024 * 1024 });
      const html = String(res.data || '');
      if (!html) continue;

      const candidates = [];
      const add = (v) => {
        if (!v) return;
        let u = unescapeHtml(v).replace(/\\\//g, '/').trim();
        try { u = decodeURIComponent(u); } catch (_) {}
        if (/^https?:\/\//i.test(u)) candidates.push(u);
      };

      const attrRe = /(?:href|data-url|data-link|data-video|data-src|data-download-url)\s*=\s*["']([^"']+)["']/gi;
      let m;
      while ((m = attrRe.exec(html))) add(m[1]);

      const urlRe = /https?:\/\/[^\s"'<>\\]+/gi;
      while ((m = urlRe.exec(html))) add(m[0]);

      const unique = [...new Set(candidates)]
        .filter(u => !/savefrom\.net/i.test(u) || /\.mp4(?:[?#]|$)/i.test(u))
        .sort((a, b) => score(b) - score(a));

      const direct = unique.find(u => /\.mp4(?:[?#]|$)/i.test(u)) || unique.find(u => /\.m3u8(?:[?#]|$)/i.test(u)) || unique[0];
      if (direct) return direct;
    } catch (e) {
      console.error('[SAVEFROM] resolver failed:', e?.message || e);
    }
  }
  throw new Error('SaveFrom did not return a downloadable media link.');
}

async function saveFromVideoToFile(input, outputPath) {
  const mediaUrl = await saveFromResolve(input);
  const res = await axios.get(mediaUrl, {
    responseType: 'arraybuffer',
    timeout: 90000,
    maxContentLength: 80 * 1024 * 1024,
    maxBodyLength: 80 * 1024 * 1024,
    headers: { 'User-Agent': 'Mozilla/5.0 SIGMA-MD', Referer: 'https://en1.savefrom.net/' }
  });
  const buffer = Buffer.from(res.data || []);
  if (buffer.length < 8192) throw new Error('SaveFrom returned an empty media file.');
  fs.writeFileSync(outputPath, buffer);
  return outputPath;
}

async function eliteYtDown(videoUrl, format = 'mp4') {
  const encoded = encodeURIComponent(videoUrl);
  const endpoints = [
    `https://eliteprotech-apis.zone.id/ytdown?format=${format}&url=${encoded}`,
    `https://eliteprotech-apis.zone.id/download/ytdown?format=${format}&url=${encoded}`,
    format === 'mp4'
      ? `https://eliteprotech-apis.zone.id/download/ytmp4?url=${encoded}`
      : `https://eliteprotech-apis.zone.id/download/ytmp3?url=${encoded}`
  ];
  let lastError = 'Download link not available';
  for (const endpoint of endpoints) {
    try {
      const res = await axios.get(endpoint, {
        timeout: 45000,
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 SIGMA-MD' }
      });
      const data = res.data || {};
      const downloadURL = data.downloadURL || data.downloadUrl || data.result?.url || data.result?.downloadURL || data.url;
      if ((data.success === true || data.status === true) && /^https?:\/\//i.test(String(downloadURL || ''))) {
        return { url: downloadURL, title: data.title || data.result?.title || '' };
      }
      lastError = data.message || lastError;
    } catch (err) {
      lastError = err?.response?.data?.message || err.message || lastError;
    }
  }
  return { url: '', title: '', error: lastError };
}

function resolveTikwmUrl(value) {
  const u = String(value || '').trim();
  if (!u) return '';
  if (/^https?:\/\//i.test(u)) return u;
  return `https://www.tikwm.com${u.startsWith('/') ? u : `/${u}`}`;
}

async function eliteTikwm(videoUrl) {
  const encoded = encodeURIComponent(videoUrl);
  const endpoints = [
    `https://www.tikwm.com/api/?url=${encoded}&hd=1`,
    `https://www.tikwm.com/api/?url=${encoded}`
  ];
  let lastError = 'Download link not available';
  for (const endpoint of endpoints) {
    try {
      const res = await axios.get(endpoint, {
        timeout: 30000,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 SIGMA-MD',
          Referer: 'https://www.tikwm.com/'
        }
      });
      const data = res.data || {};
      if (!((data.code === 0 || data.success === true) && data.data)) {
        lastError = data.msg || data.message || lastError;
        continue;
      }
      const info = data.data;
      const video = resolveTikwmUrl(info.hdplay || info.play || info.wmplay);
      if (!video) {
        lastError = 'Download link not available';
        continue;
      }
      return { url: video, title: info.title || 'TikTok Video' };
    } catch (err) {
      lastError = err?.response?.data?.msg || err.message || lastError;
    }
  }
  return { url: '', title: '', error: lastError };
}

function qualityScore(quality) {
  const q = String(quality || '').toLowerCase();
  if (q.includes('1080')) return 1080;
  if (q.includes('960')) return 960;
  if (q.includes('840')) return 840;
  if (q.includes('720')) return 720;
  if (q.includes('480')) return 480;
  if (q.includes('360')) return 360;
  return 1;
}

async function eliteFacebook(videoUrl) {
  const encoded = encodeURIComponent(videoUrl);
  const endpoints = [
    `https://eliteprotech-apis.zone.id/facebook1?url=${encoded}`,
    `https://eliteprotech-apis.zone.id/download/facebook1?url=${encoded}`,
    `https://eliteprotech-apis.zone.id/download/facebook?url=${encoded}`
  ];
  let lastError = 'No video found';
  for (const endpoint of endpoints) {
    try {
      const res = await axios.get(endpoint, {
        timeout: 45000,
        headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 SIGMA-MD' }
      });
      const data = res.data || {};
      const results = Array.isArray(data.results) ? data.results
        : Array.isArray(data.result) ? data.result
        : Array.isArray(data.data) ? data.data
        : [];
      const urls = results
        .map((item) => ({
          url: item?.url || item?.download || item?.hd || item?.sd,
          quality: item?.quality || item?.resolution || ''
        }))
        .filter((item) => /^https?:\/\//i.test(String(item.url || '')))
        .sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality));
      const direct = data.hd || data.video || data.url;
      const picked = urls[0]?.url || (/^https?:\/\//i.test(String(direct || '')) ? direct : '');
      if ((data.success === true || data.status === true) && picked) {
        return { url: picked, title: data.title || 'Facebook Video', quality: urls[0]?.quality || '' };
      }
      lastError = data.message || lastError;
    } catch (err) {
      lastError = err?.response?.data?.message || err.message || lastError;
    }
  }
  return { url: '', title: '', quality: '', error: lastError };
}

async function socialSaver(conn, from, msg, q, platform, commandName) {
  const rawInput = String(q || '').trim();
  const patterns = {
    tiktok: /(?:tiktok\.com|vt\.tiktok\.com|vm\.tiktok\.com)\//i,
    facebook: /(?:facebook\.com|fb\.watch|fb\.com)\//i,
    youtube: /(?:youtube\.com|youtu\.be)\//i
  };
  const names = { tiktok: 'TikTok', facebook: 'Facebook', youtube: 'YouTube' };
  if (!rawInput) {
    return conn.sendMessage(from, { text: `❌ Send a ${names[platform]} video link or name with .${commandName}` }, { quoted: msg });
  }

  let input = extractUrl(rawInput);
  if (platform !== 'youtube') {
    if (!input || !patterns[platform].test(input)) {
      return conn.sendMessage(from, { text: `❌ Send a valid ${names[platform]} video link with .${commandName}` }, { quoted: msg });
    }
  }

  let temp = '';
  try {
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    let buffer = null;
    let title = '';

    if (platform === 'youtube') {
      const resolved = await resolveYouTubeInput(rawInput);
      input = resolved.url;
      title = resolved.title || 'YouTube Video';
      const elite = await eliteYtDown(input, 'mp4');
      if (elite?.title) title = elite.title;
      if (elite?.url) {
        try { buffer = await fetchMediaBuffer(elite.url, 'YouTube'); }
        catch (bufErr) {
          console.error('[MAGIC:ytsaver] elite buffer failed:', bufErr?.message || bufErr);
        }
        if ((!buffer || buffer.length < 8192) && elite.url) {
          try {
            await conn.sendMessage(from, {
              document: { url: elite.url },
              mimetype: 'video/mp4',
              fileName: `${cleanFileName(title)}.mp4`,
              caption: `🎬 ${title}`
            }, { quoted: msg });
            await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
            return;
          } catch (urlErr) {
            console.error('[MAGIC:ytsaver] elite url send failed:', urlErr?.message || urlErr);
          }
        }
      }
      if (!buffer || buffer.length < 8192) throw new Error(elite?.error || 'EliteProTech ytdown did not return a download URL');
    } else if (platform === 'facebook') {
      const elite = await eliteFacebook(input);
      if (elite?.title) title = elite.title;
      if (elite?.url) {
        try { buffer = await fetchMediaBuffer(elite.url, 'Facebook'); }
        catch (bufErr) {
          console.error('[MAGIC:fbs] elite buffer failed:', bufErr?.message || bufErr);
        }
        if ((!buffer || buffer.length < 8192) && elite.url) {
          try {
            await conn.sendMessage(from, {
              document: { url: elite.url },
              mimetype: 'video/mp4',
              fileName: `${cleanFileName(title || 'Facebook Video')}.mp4`,
              caption: `📘 ${title || 'Facebook Video'}${elite.quality ? `\n📺 ${elite.quality}` : ''}`
            }, { quoted: msg });
            await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
            return;
          } catch (urlErr) {
            console.error('[MAGIC:fbs] elite url send failed:', urlErr?.message || urlErr);
          }
        }
      }
      if (!buffer || buffer.length < 8192) throw new Error(elite?.error || 'No video found. Check the URL or try a different video.');
    } else if (platform === 'tiktok') {
      // Fast path: resolve TikTok with the existing direct resolver and let
      // Baileys fetch the media URL directly instead of buffering the whole
      // video inside Node first. This keeps .tiktok focused on speed only.
      const resolvedInput = await expandTikTokShortUrl(input);
      let elite = null;
      try { elite = await resolveTikTok(resolvedInput); }
      catch (resErr) { console.error('[MAGIC:tiktok] all resolvers failed:', resErr?.message || resErr); }
      if (!elite?.url) {
        // Last resort: local yt-dlp (no third-party API, so no shared rate limit).
        let dl = null;
        try {
          dl = await require('../lib/selfMediaApi').downloadToFile(resolvedInput, 'video', { maxHeight: 720, maxMB: 90, timeout: 4 * 60 * 1000, noCompat: false });
          await conn.sendMessage(from, { video: { url: dl.file }, mimetype: 'video/mp4', fileName: `${cleanFileName(dl.title || 'TikTok')}.mp4`, caption: `🎵 ${dl.title || 'TikTok Video'}` }, { quoted: msg });
          await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
          return;
        } catch (dlErr) {
          console.error('[MAGIC:tiktok] yt-dlp fallback failed:', dlErr?.message || dlErr);
        } finally { if (dl?.cleanup) await dl.cleanup().catch(() => {}); }
      }
      if (elite?.url) {
        title = elite?.data?.data?.title || elite?.data?.title || elite?.data?.title_en || 'TikTok Video';
        // Send as a real VIDEO message (not a document). Fast path: let Baileys fetch the media URL directly;
        // if that fails, buffer it locally and use the normal video send below (document only as last resort there).
        try {
          await conn.sendMessage(from, {
            video: { url: elite.url },
            mimetype: 'video/mp4',
            fileName: `${cleanFileName(title)}.mp4`,
            caption: `🎵 ${title}`
          }, { quoted: msg });
          await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
          return;
        } catch (urlErr) {
          console.error('[MAGIC:tiktok] direct video send failed:', urlErr?.message || urlErr);
          try { buffer = await fetchMediaBuffer(elite.url, 'TikTok'); }
          catch (bufErr) {
            console.error('[MAGIC:tiktok] fallback buffer failed:', bufErr?.message || bufErr);
          }
        }
      }
      if (!buffer || buffer.length < 8192) throw new Error(elite?.error || 'TikTok resolver did not return a usable download link');
    }

    if (!buffer || buffer.length < 8192) throw new Error('empty video');
    const label = title || names[platform] || 'Video';
    try {
      await conn.sendMessage(from, {
        video: buffer,
        mimetype: 'video/mp4',
        fileName: `${cleanFileName(label)}.mp4`,
        caption: `🎬 ${label}`
      }, { quoted: msg });
    } catch (sendErr) {
      console.error(`[MAGIC:${commandName}] video send failed, using document:`, sendErr?.message || sendErr);
      await conn.sendMessage(from, {
        document: buffer,
        mimetype: 'video/mp4',
        fileName: `${cleanFileName(label)}.mp4`,
        caption: `🎬 ${label}`
      }, { quoted: msg });
    }
    await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
  } catch (e) {
    console.error(`❌ ${commandName} error:`, e?.message || e);
    await conn.sendMessage(from, { text: `❌ ${commandName} download failed. Please try a public video link again.` }, { quoted: msg }).catch(() => {});
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
  } finally { if (temp) fs.promises.unlink(temp).catch(() => {}); }
}

function cleanFileName(value) { return String(value || 'SIGMA-MD').replace(/[\\/:*?"<>|\x00-\x1F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100) || 'SIGMA-MD'; }

function unescapePin(value) {
  return String(value || '').replace(/\\u002F/g, '/').replace(/\\\//g, '/').replace(/\\u0026/g, '&');
}

async function resolvePinterestUrl(input) {
  let url = extractUrl(input);
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (/pin\.it\//i.test(url)) {
    try {
      const res = await axios.get(url, {
        timeout: 15000,
        maxRedirects: 5,
        headers: { 'User-Agent': 'Mozilla/5.0 SIGMA-MD' },
        validateStatus: () => true
      });
      const finalUrl = res.request?.res?.responseUrl || res.headers?.location || url;
      if (/pinterest\.com|pin\.it/i.test(String(finalUrl))) return String(finalUrl);
    } catch (_) {}
  }
  return url;
}

function collectPinMedia(html) {
  const text = unescapePin(html || '');
  const videos = [...text.matchAll(/https:\/\/v\d+\.pinimg\.com\/videos\/[^\s"'\\<>]+/gi)].map(m => m[0].replace(/[),.]+$/, ''));
  const images = [...text.matchAll(/https:\/\/i\.pinimg\.com\/(?:originals|736x|564x)\/[^\s"'\\<>]+/gi)].map(m => m[0].replace(/[),.]+$/, ''));
  const uniqueVideos = [...new Set(videos)].sort((a, b) => {
    const score = (u) => (/720p|1080|orig/i.test(u) ? 3 : /480p|640/i.test(u) ? 2 : 1);
    return score(b) - score(a);
  });
  return { video: uniqueVideos[0] || '', image: [...new Set(images)][0] || '' };
}

async function pinterestYtdl(url, outputPath) {
  if (!ytdl) throw new Error('yt-dlp missing');
  await ytdl(url, {
    output: outputPath,
    noCheckCertificates: true,
    noWarnings: true,
    restrictFilenames: true,
    format: 'mp4/best'
  });
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 8000) throw new Error('empty ytdl file');
}

async function pinterestDownload(conn, from, msg, q) {
  try {
    const raw = String(q || '').trim();
    const input = await resolvePinterestUrl(raw);
    if (!input || (!/pinterest\.com/i.test(input) && !/pin\.it/i.test(input))) {
      return conn.sendMessage(from, { text: '📌 Pinterest video/image link bhejo.\nExample: `.pinterest https://pin.it/xxxx`' }, { quoted: msg });
    }

    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    let videoUrl = '';
    let imageUrl = '';
    let title = 'Pinterest Media';

    try {
      const page = await axios.get(input, {
        timeout: 20000,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', Accept: 'text/html' }
      });
      const found = collectPinMedia(String(page.data || ''));
      videoUrl = found.video;
      imageUrl = found.image;
      const titleMatch = String(page.data || '').match(/<title>([^<]+)<\/title>/i);
      if (titleMatch) title = titleMatch[1].replace(/\s+\|\s+Pinterest.*/i, '').trim() || title;
    } catch (err) {
      console.error('[MAGIC:pinterest] scrape failed:', err.message);
    }

    const apiList = [
      `https://jawad-tech.vercel.app/download/pinterest?url=${encodeURIComponent(input)}`,
      `https://api.siputzx.my.id/api/d/pinterest?url=${encodeURIComponent(input)}`
    ];
    for (const apiUrl of apiList) {
      if (videoUrl) break;
      try {
        const res = await axios.get(apiUrl, { timeout: 25000, headers: { 'User-Agent': 'SIGMA-MD/1.0', Accept: 'application/json' } });
        const data = res.data || {};
        const result = data.result || data.data || data;
        const list = Array.isArray(result) ? result : [result];
        for (const item of list) {
          const url = item?.url || item?.video || item?.media || item?.download;
          const type = String(item?.type || item?.media_type || '').toLowerCase();
          if (/^https?:\/\//i.test(String(url || '')) && (type.includes('video') || /\.mp4($|\?)/i.test(url) || /pinimg\.com\/videos/i.test(url))) {
            videoUrl = url;
            title = item.title || title;
            break;
          }
          if (!imageUrl && /^https?:\/\//i.test(String(url || ''))) imageUrl = url;
        }
      } catch (_) {}
    }

    const caption = `╭━━━〔 *📌 PINS DOWNLOADER* 〕━━━╮\n┃▸ *Title:* ${title}\n┃▸ *Type:* ${videoUrl ? 'Video' : 'Image'}\n┃▸ *Platform:* Pinterest\n╰━━━━━━━━━━━━━━━━━━━━╯`;

    if (videoUrl) {
      let sent = false;
      try {
        const buffer = await fetchMediaBuffer(videoUrl, 'Pinterest');
        if (buffer && buffer.length > 8000 && buffer.slice(4, 8).toString() === 'ftyp') {
          await conn.sendMessage(from, { document: buffer, fileName: `${cleanFileName(title)}.mp4`, mimetype: 'video/mp4', caption }, { quoted: msg });
          sent = true;
        }
      } catch (_) {}
      if (!sent) {
        await conn.sendMessage(from, { document: { url: videoUrl }, fileName: `${cleanFileName(title)}.mp4`, mimetype: 'video/mp4', caption }, { quoted: msg });
        sent = true;
      }
      if (sent) {
        await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
        return;
      }
    }

    if (ytdl) {
      const temp = path.join(os.tmpdir(), `sigma-pin-${Date.now()}.mp4`);
      try {
        await pinterestYtdl(input, temp);
        const file = fs.readFileSync(temp);
        if (file.length > 8000) {
          await conn.sendMessage(from, { document: file, fileName: `${cleanFileName(title)}.mp4`, mimetype: 'video/mp4', caption }, { quoted: msg });
          await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
          return;
        }
      } catch (err) {
        console.error('[MAGIC:pinterest] ytdl failed:', err.message);
      } finally {
        fs.promises.unlink(temp).catch(() => {});
      }
    }

    if (imageUrl) {
      await conn.sendMessage(from, { document: { url: imageUrl }, fileName: `${cleanFileName(title)}.jpg`, mimetype: 'image/jpeg', caption }, { quoted: msg });
      await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
      return;
    }
    throw new Error('Pinterest video/image nahi mili.');
  } catch (e) {
    console.error('❌ Error in .pintrest:', e);
    await conn.sendMessage(from, { text: `⚠️ *Pinterest download failed!*\n\n${e.message || 'Please try again with a different Pinterest URL.'}` }, { quoted: msg }).catch(() => {});
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
  }
}

async function apkDownload(conn, from, msg, q) {
  const appName = String(q || '').trim();
  if (!appName) {
    return conn.sendMessage(from, { text: '⚠️ Please provide an app name. Example: `.apk whatsapp`' }, { quoted: msg });
  }

  try {
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    const res = await axios.get('https://api.nexoracle.com/downloader/apk', {
      params: { apikey: 'free_key@maher_apis', q: appName },
      timeout: 25000,
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 SIGMA-MD' }
    });
    const data = res.data || {};
    if (Number(data.status) !== 200 || !data.result) {
      throw new Error('Unable to find the APK.');
    }

    const { name, lastup, package: pkg, size, icon, dllink } = data.result;
    if (!dllink) throw new Error('APK download link missing.');

    const details =
      `📦 *APK Details* 📦\n\n` +
      `🔖 *Name*: ${name || appName}\n` +
      `📅 *Last Update*: ${lastup || 'N/A'}\n` +
      `📦 *Package*: ${pkg || 'N/A'}\n` +
      `📏 *Size*: ${size || 'N/A'}\n\n` +
      `> © ᴘᴏᴡᴇʀ ʙʏ ꜱɪɢᴍᴀ-ᴛᴇᴄʜ`;

    if (icon) {
      await conn.sendMessage(from, {
        image: { url: icon },
        caption: `📦 *Downloading ${name || appName}... Please wait.*`
      }, { quoted: msg }).catch(() => {});
    }

    const apkRes = await axios.get(dllink, {
      responseType: 'arraybuffer',
      timeout: 120000,
      maxContentLength: 95 * 1024 * 1024,
      maxBodyLength: 95 * 1024 * 1024,
      headers: { 'User-Agent': 'Mozilla/5.0 SIGMA-MD', Accept: 'application/vnd.android.package-archive,*/*' }
    });
    const apkBuffer = Buffer.from(apkRes.data || []);
    if (apkBuffer.length < 10000) throw new Error('Failed to download the APK.');

    await conn.sendMessage(from, {
      document: apkBuffer,
      mimetype: 'application/vnd.android.package-archive',
      fileName: `${cleanFileName(name || appName)}.apk`,
      caption: details
    }, { quoted: msg });
    await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
  } catch (error) {
    console.error('❌ Error in apkCommand:', error?.message || error);
    const tooBig = /maxcontentlength|content length/i.test(String(error?.message || ''));
    await conn.sendMessage(from, {
      text: tooBig
        ? '❌ APK file is too large for WhatsApp. Try a smaller app name.'
        : '❌ Unable to fetch APK details. Please try again later.'
    }, { quoted: msg }).catch(() => {});
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
  }
}

// ───────── .spam (OWNER ONLY): repeat a text / link N times, fast ─────────
// Usage: .spam 5 hello   |   .spam hello 5   |   .spam https://link.com 10   |   reply to a message with .spam 5
const LOOP_MAX = Math.max(1, Number(process.env.LOOP_MAX || 200));            // hard cap (protects the number from WhatsApp spam bans)
const LOOP_DELAY_MS = Math.max(100, Number(process.env.LOOP_DELAY_MS || 300)); // gap between messages (~4x faster than the usual 1.2s)
const LOOP_GIVEUP_MS = Math.max(10000, Number(process.env.LOOP_GIVEUP_MS || 180000)); // keep retrying one message up to 3 min
const LOOP_BREATH_EVERY = Math.max(5, Number(process.env.LOOP_BREATH_EVERY || 30));   // tiny pause every N messages
const LOOP_BREATH_MS = Math.max(0, Number(process.env.LOOP_BREATH_MS || 800));
const LOOP_FINAL_TEXT = '> *CONNECT BOT AND ENJOY😁*\n> https://whatsapp.com/channel/0029Vb7tvH3LI8YaTrqSlJ1u';
const loopRunning = new Set();

function parseLoopInput(raw) {
  const text = String(raw || '').trim();
  let m = text.match(/^(\d{1,4})\s+([\s\S]+)$/);          // count first
  if (m) return { count: Number(m[1]), body: m[2].trim() };
  m = text.match(/^([\s\S]+?)\s+(\d{1,4})$/);              // count last
  if (m) return { count: Number(m[2]), body: m[1].trim() };
  m = text.match(/^(\d{1,4})$/);                            // only a count (use replied message)
  if (m) return { count: Number(m[1]), body: '' };
  return null;
}

async function loopCommand(conn, from, msg, args, q, session) {
  const userId = session?.userId || conn?.__sigmaUserId || '';
  if (!settingsCommands.isOwnerMessage(msg, conn, userId)) {
    return conn.sendMessage(from, { text: '❌ Only the bot owner can use this command.' }, { quoted: msg }).catch(() => {});
  }
  const usage = `🔁 *Usage:*\n.spam 5 hello\n.spam hello 5\n.spam https://example.com 10\n(or reply to a message with .spam 5)\n\nMax: ${LOOP_MAX}`;
  const parsed = parseLoopInput(q || (args || []).join(' '));
  if (!parsed || !parsed.count) return conn.sendMessage(from, { text: usage }, { quoted: msg }).catch(() => {});

  let body = parsed.body;
  if (!body) {
    const ctx = msg?.message?.extendedTextMessage?.contextInfo;
    const qm = ctx?.quotedMessage || {};
    body = String(qm.conversation || qm.extendedTextMessage?.text || qm.imageMessage?.caption || qm.videoMessage?.caption || '').trim();
  }
  if (!body) return conn.sendMessage(from, { text: usage }, { quoted: msg }).catch(() => {});

  if (loopRunning.has(from)) {
    return conn.sendMessage(from, { text: '⏳ A spam run is already running in this chat.' }, { quoted: msg }).catch(() => {});
  }
  const count = Math.min(parsed.count, LOOP_MAX);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // After a reconnect the bot builds a NEW socket; always use the current one, never the stale one.
  const getSock = () => session?.sock || conn;
  loopRunning.add(from);
  let sent = 0;
  let delay = LOOP_DELAY_MS;
  let failedForGood = '';
  try {
    while (sent < count) {
      // Send one message. On ANY error: wait, back off, pick the fresh socket, try again.
      // The loop only gives up if one single message cannot be sent for LOOP_GIVEUP_MS.
      let ok = false;
      let wait = 600;
      const started = Date.now();
      let lastErr = '';
      while (!ok && Date.now() - started < LOOP_GIVEUP_MS) {
        try {
          await getSock().sendMessage(from, { text: body });
          ok = true;
        } catch (err) {
          lastErr = String(err?.message || err);
          delay = Math.min(Math.max(delay * 2, 600), 3000);   // slow down, WhatsApp is pushing back
          await sleep(wait);
          wait = Math.min(wait * 2, 8000);
        }
      }
      if (!ok) { failedForGood = lastErr; break; }
      sent++;
      if (delay > LOOP_DELAY_MS) delay = Math.max(LOOP_DELAY_MS, Math.floor(delay * 0.85));  // speed up again
      if (sent < count) {
        await sleep(delay);
        if (sent % LOOP_BREATH_EVERY === 0) await sleep(LOOP_BREATH_MS);  // short breather so WhatsApp does not throttle
      }
    }
  } finally {
    loopRunning.delete(from);
  }
  if (failedForGood) {
    console.error('[LOOP] gave up after', sent, 'messages:', failedForGood);
    await getSock().sendMessage(from, { text: `⚠️ Connection problem: ${sent}/${count} messages sent.` }, { quoted: msg }).catch(() => {});
    return;
  }
  if (parsed.count > LOOP_MAX) {
    await getSock().sendMessage(from, { text: `ℹ️ Limited to ${LOOP_MAX} messages.` }).catch(() => {});
  }
  // Count finished: the LAST message of every loop is the channel promo (retried a few times if needed).
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      await getSock().sendMessage(from, { text: LOOP_FINAL_TEXT });
      break;
    } catch (_) {
      await sleep(Math.min(600 * 2 ** attempt, 5000));
    }
  }
  await getSock().sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
}

async function runMagic(conn, from, msg, args, q, command, session) {
  if (command === 'spam') return loopCommand(conn, from, msg, args, q, session);
  if (command === 'tomp3') return convertVideo(conn, from, msg);
  if (command === 'sticker' || command === 's') return imageToSticker(conn, from, msg, command);
  if (['arc', 'arcdel', 'arclist'].includes(command)) return arcCommand(conn, from, msg, q, command);
  if (command === 'jid') return getChannelJid(conn, from, msg, q);
  if (command === 'removebg') return removeBg(conn, from, msg);
  if (command === 'pintrest') return pinterestDownload(conn, from, msg, q);
  if (command === 'tiktok') return socialSaver(conn, from, msg, q, 'tiktok', 'tiktok');
  if (command === 'fbs') return socialSaver(conn, from, msg, q, 'facebook', 'fbs');
  if (command === 'ings') return instagramSaver(conn, from, msg, q);
  if (command === 'apk') return apkDownload(conn, from, msg, q);
  if (command === 'imglink') return mediaLink(conn, from, msg, 'image', 'imglink');
  if (command === 'audiolink') return mediaLink(conn, from, msg, 'audio', 'audiolink');
  if (command === 'videolink') return mediaLink(conn, from, msg, 'video', 'videolink');
}

const REACTIONS = { tomp3: '🎵', arc: '📢', arcdel: '🗑️', arclist: '📋', sticker: '🖼️', s: '🖼️', jid: '🆔', removebg: '🪄', pintrest: '📌', imglink: '🔗', audiolink: '🔗', videolink: '🔗', tiktok: '🎵', fbs: '📘', ings: '📸', apk: '📦', spam: '🔁' };
const MAGIC_HANDLERS = {};
for (const name of MAGIC_COMMANDS) {
  MAGIC_HANDLERS[name] = (conn, from, msg, args, q, session) => runMagic(conn, from, msg, args, q, name, session);
  const aliases = name === 'pintrest' ? ['pinterest', 'pin', 'pindl'] : [];
  cmd({ pattern: name, alias: aliases, desc: name === 'pintrest' ? 'Download Pinterest videos/images.' : name === 'tiktok' ? 'Download TikTok videos without watermark.' : name === 'fbs' ? 'Download Facebook videos.' : name === 'ings' ? 'Download public Instagram videos.' : name === 'spam' ? 'Owner only: repeat a text/link N times fast. Usage: .spam 5 hello' : `Magic command: ${name}.`, category: 'magic', react: REACTIONS[name], filename: __filename }, async (conn, mek, m, ctx) => runMagic(conn, m, mek, ctx?.args || [], ctx?.q || '', name, null));
}

module.exports = { MAGIC_COMMANDS, MAGIC_HANDLERS, REACTIONS, uploadCatbox, fetchRemovedBg };
