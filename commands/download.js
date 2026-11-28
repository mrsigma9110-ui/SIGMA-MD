const axios = require('axios');
const fs = require('fs');
const path = require('path');
const yts = require('yt-search');
const http = require('http');
const https = require('https');
const {
  getAudioBuffer,
  getVideoBuffer,
  getDramaBuffer
} = require('../lib/mediaFetch');
const { toAudio } = require('../lib/converter');

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 10 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 10 });

const AXIOS_DEFAULTS = {
  timeout: 12000,
  httpAgent: httpAgent,
  httpsAgent: httpsAgent,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    'Accept-Encoding': 'gzip, deflate, br',
    Connection: 'keep-alive'
  }
};

async function tryRequest(getter, attempts = 1) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try { return await getter(); }
    catch (err) {
      lastError = err;
      if (attempt < attempts) await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw lastError;
}

const API = 'https://api.alquran.cloud/v1';
const CDN = 'https://cdn.islamic.network';
const FOOTER = '> Powered by SIGMA-MD 🍿';

let surahCache = null;
let surahCacheAt = 0;

function cleanName(value, fallback = 'SIGMA-MD') {
  return String(value || fallback).replace(/[\\/:*?"<>|\x00-\x1F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120) || fallback;
}

function getYouTubeId(url) {
  const match = String(url).match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/);
  return match ? match[1] : null;
}

async function getSurahs() {
  if (surahCache && Date.now() - surahCacheAt < 6 * 60 * 60 * 1000) return surahCache;
  const { data } = await axios.get(`${API}/surah`, { timeout: 12000 });
  if (!data?.data?.length) throw new Error('Unable to load surah list');
  surahCache = data.data;
  surahCacheAt = Date.now();
  return surahCache;
}

async function resolveSurah(query) {
  const list = await getSurahs();
  const q = String(query || '').trim().toLowerCase();
  if (!q) throw new Error('Surah name or number is required');
  if (/^\d{1,3}$/.test(q)) {
    const n = Number(q);
    if (n >= 1 && n <= 114) return list[n - 1];
    throw new Error('Surah number must be between 1 and 114');
  }
  const normalized = q.replace(/[’'`-]/g, ' ').replace(/\s+/g, ' ').trim();
  const exact = list.find(s => [s.englishName, s.name, s.englishNameTranslation]
    .filter(Boolean)
    .some(v => String(v).toLowerCase().replace(/[’'`-]/g, ' ').replace(/\s+/g, ' ').trim() === normalized));
  if (exact) return exact;
  const partial = list.find(s => [s.englishName, s.name, s.englishNameTranslation]
    .filter(Boolean)
    .some(v => String(v).toLowerCase().includes(normalized)));
  if (partial) return partial;
  throw new Error('Surah not found. Use its number or English name.');
}

async function sendSurah(conn, from, msg, q) {
  const surah = await resolveSurah(q);
  const number = surah.number;
  const caption =
    `╭━━━〔 𝗦𝗨𝗥𝗔𝗛 〕━━━┈⊷\n` +
    `┃ 📖 ${surah.name}\n` +
    `┃ 🔢 Number: ${number}\n` +
    `┃ 📝 ${surah.englishName}\n` +
    `┃ 🌐 ${surah.englishNameTranslation}\n` +
    `┃ 📚 Ayahs: ${surah.numberOfAyahs}\n` +
    `┃ 🕌 Revelation: ${surah.revelationType}\n` +
    `┃ 🎙️ Reciter: Mishary Rashid Alafasy\n` +
    `╰━━━━━━━━━━━━━━━━━━┈⊷\n\n` + FOOTER;
  const imageUrl = `${CDN}/quran/images/high-resolution/${number}_1.png`;
  await conn.sendMessage(from, { image: { url: imageUrl }, caption }, { quoted: msg });
  const audioUrl = `${CDN}/quran/audio-surah/128/ar.alafasy/${number}.mp3`;
  await conn.sendMessage(from, {
    audio: { url: audioUrl },
    mimetype: 'audio/mpeg',
    fileName: `${surah.englishName.replace(/[^a-z0-9]+/gi, '_')}.mp3`,
    ptt: false
  }, { quoted: msg });
}

async function surah(conn, from, msg, args, q) {
  try { await sendSurah(conn, from, msg, q || args.join(' ')); }
  catch (err) {
    console.error('[DOWNLOAD:surah]', err.message);
    await conn.sendMessage(from, { text: `❌ ${err.message}` }, { quoted: msg });
  }
}

async function resolveYtList(q) {
  let videoUrl = String(q || '').trim();
  const extracted = String(videoUrl).match(/(?:https?:\/\/)?(?:www\.)?(?:youtube\.com|youtu\.be)\/[^\s]+/i);
  if (extracted) videoUrl = extracted[0].startsWith('http') ? extracted[0] : `https://${extracted[0]}`;
  const isYouTubeUrl = /^(?:https?:\/\/)?(?:www\.)?(?:youtube\.com|youtu\.be)\//i.test(videoUrl);
  if (isYouTubeUrl) {
    const videoId = getYouTubeId(videoUrl);
    if (!videoId) throw new Error('Invalid YouTube URL');
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    let vid = { title: '', author: { name: '' }, timestamp: '', views: '', thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, url };
    try {
      const meta = await yts({ videoId });
      if (meta) vid = meta;
    } catch (_) {}
    return [{ videoUrl: url, vid }];
  }

  // Search every provider at the same time. Take the first answer immediately, give the others a short
  // grace period, then rank the merged list so the real song (not a remix / slowed / status clip) is first.
  const videos = await searchSongCandidates(videoUrl);
  const list = videos.slice(0, 5).map((vid) => ({ videoUrl: vid.url, vid }));
  if (!list.length) throw new Error('No result found');
  return list;
}


// ───────── Song search helpers (.play / .song / .play2 / .song2) ─────────
const SONG_JUNK = /\b(slowed|reverb|sped\s*up|nightcore|8d|mashup|remix|cover|karaoke|instrumental|status|shorts?|reaction|tutorial|lesson|jukebox|non\s*stop|nonstop|playlist|compilation|mix|dj|lofi|lo-fi|ringtone|whatsapp|loop|hour|hours|1\s*hr|10\s*hr|full\s*album|interview|live\s*concert|trailer|teaser|scene|dialogue)\b/i;
const OFFICIAL_MUSIC = /(t-?series|sony music|zee music|saregama|tips (official|music)|speed records|white hill|desi melodies|coke studio|nescafe basement|ary musik|hum music|geo music|vevo|lyrical|official|music company|records|studio|entertainment)/i;

function songTokens(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9\u0600-\u06ff\u0900-\u097f]+/).filter((t) => t.length > 1);
}

function scoreSong(v, query, rank) {
  const qTok = songTokens(query).filter((t) => !['song', 'full', 'video', 'audio', 'official', 'lyrics', 'lyrical', 'new'].includes(t));
  const title = String(v.title || '').toLowerCase();
  const hit = qTok.length ? qTok.filter((t) => title.includes(t)).length / qTok.length : 0.5;
  let score = hit * 60;
  score += Math.max(0, 30 - rank * 4);                          // keep YouTube's own relevance order as a hint
  if (SONG_JUNK.test(title) && !SONG_JUNK.test(String(query).toLowerCase())) score -= 70;
  const sec = Number(v.seconds || 0);
  if (sec >= 120 && sec <= 480) score += 25;                    // a normal song length
  else if (sec > 480 && sec <= 900) score += 5;
  else if (sec > 900) score -= 60;
  else if (sec > 0 && sec < 60) score -= 40;
  if (/official\s*(video|audio|music)|\(official\)|lyrical|full\s*song/i.test(title)) score += 10;
  if (OFFICIAL_MUSIC.test(v.author?.name || v.channel || '')) score += 8;
  score += Math.min(Math.log10(Number(v.views || 0) + 1), 9) * 2;
  return score;
}

async function searchSongCandidates(query) {
  const normalize = (arr, mapper) => (arr || []).filter((v) => v?.url).map(mapper);
  const jobs = [
    yts(query).then((r) => normalize(r?.videos, (v) => ({ ...v, channel: v.author?.name || '' }))),
    yts(`${query} song`).then((r) => normalize(r?.videos, (v) => ({ ...v, channel: v.author?.name || '' }))),
    selfMedia.searchYoutube(query, 10).then((arr) => normalize(arr, (v) => ({ ...v, author: { name: v.channel }, timestamp: '' })))
  ].map((p) => p.catch(() => []));
  // First non-empty answer wins the race; the slower providers get 1.2 s more to join.
  // The last racer resolves [] once EVERY provider has finished empty, so this can never hang.
  const first = await Promise.race([
    ...jobs.map((p) => p.then((r) => (r.length ? r : new Promise(() => {})))),
    Promise.all(jobs).then(() => [])
  ]);
  const rest = await Promise.race([
    Promise.all(jobs),
    new Promise((res) => setTimeout(() => res(null), 1200))
  ]);
  const seen = new Set();
  const merged = [];
  let rank = 0;
  for (const list of [first, ...(rest || [])]) {
    for (const v of list || []) {
      if (!v?.url || seen.has(v.url)) continue;
      seen.add(v.url);
      merged.push({ v, rank: rank++ });
    }
  }
  return merged
    .map(({ v, rank: r }) => ({ v, s: scoreSong(v, query, r) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.v);
}

// "Pal Pal Dil Ke Paas (Official Video) | Arijit Singh" -> "Pal Pal Dil Ke Paas Arijit Singh": a clean search text for SoundCloud.
function cleanSongTitle(title) {
  return String(title || '')
    .replace(/[\[(][^\])]*(official|video|audio|lyric|lyrics|hd|4k|full|song|music)[^\])]*[\])]/gi, ' ')
    .replace(/\b(official|video|audio|lyrical|lyrics|full song|hd|4k|music video|song)\b/gi, ' ')
    .replace(/[|•·–—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickAudioLink(data) {
  if (!data || typeof data !== 'object') return '';
  const pack = data.download || data.result || data.data || {};
  const candidates = [
    pack.downloadUrl, pack.downloadURL, pack.url, pack.link, pack.audio, pack.mp3,
    data.downloadURL, data.downloadUrl, data.url, data.audio, data.mp3
  ];
  return candidates.find((u) => /^https?:\/\//i.test(String(u || ''))) || '';
}

async function getEliteMp3(youtubeUrl) {
  const urls = [
    `https://eliteprotech-apis.zone.id/download/ytmp3?url=${encodeURIComponent(youtubeUrl)}`,
    `https://eliteprotech-apis.zone.id/download/ytdown?url=${encodeURIComponent(youtubeUrl)}&format=mp3`
  ];
  let lastError = 'EliteProTech returned no download';
  for (const apiUrl of urls) {
    try {
      const res = await tryRequest(() => axios.get(apiUrl, { ...AXIOS_DEFAULTS, timeout: 10000 }));
      const data = res?.data || {};
      const download = pickAudioLink(data);
      if ((data.success === true || data.status === true || Number(data.status) === 200) && download) {
        return {
          download,
          title: data.download?.title || data.title || data.result?.title || ''
        };
      }
      lastError = data.message || lastError;
    } catch (err) {
      lastError = err.message || lastError;
    }
  }
  throw new Error(lastError);
}

async function getYupraDownloadByUrl(youtubeUrl) {
  const apiUrl = `https://api.yupra.my.id/api/downloader/ytmp3?url=${encodeURIComponent(youtubeUrl)}`;
  const res = await tryRequest(() => axios.get(apiUrl, AXIOS_DEFAULTS));
  if (res?.data?.success && res?.data?.data?.download_url) {
    return { download: res.data.data.download_url, title: res.data.data.title, thumbnail: res.data.data.thumbnail };
  }
  throw new Error('Yupra returned no download');
}

async function getOkatsuDownloadByUrl(youtubeUrl) {
  const apiUrl = `https://okatsu-rolezapiiz.vercel.app/downloader/ytmp3?url=${encodeURIComponent(youtubeUrl)}`;
  const res = await tryRequest(() => axios.get(apiUrl, AXIOS_DEFAULTS));
  if (res?.data?.dl) {
    return { download: res.data.dl, title: res.data.title, thumbnail: res.data.thumb };
  }
  throw new Error('Okatsu returned no download');
}

async function fetchAudioFile(url) {
  const maxRetries = 2;
  let lastError = null;
  
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 40000,
        maxContentLength: 40 * 1024 * 1024,
        maxBodyLength: 40 * 1024 * 1024,
        httpAgent,
        httpsAgent,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Accept: 'audio/mpeg,audio/*,*/*',
          'Accept-Encoding': 'gzip, deflate, br',
          Referer: 'https://www.youtube.com/',
          Connection: 'keep-alive'
        }
      });
      const buf = Buffer.from(res.data || []);
      const type = String(res.headers['content-type'] || '');
      if (buf.length < 4000 || type.includes('text/html')) throw new Error('empty audio');
      return buf;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) await new Promise(r => setTimeout(r, 250));
    }
  }
  throw lastError || new Error('Download failed after retries');
}

async function downloadSongSource(videoUrl, searchText = '') {
  const apiMethods = [
    { name: 'EliteProTech', method: () => getEliteMp3(videoUrl) },
    { name: 'Yupra', method: () => getYupraDownloadByUrl(videoUrl) },
    { name: 'Okatsu', method: () => getOkatsuDownloadByUrl(videoUrl) }
  ];
  try {
    // Local engine and the web APIs run at the same time; whoever finishes first wins.
    const racers = apiMethods.map(async (apiMethod) => {
      const audioData = await apiMethod.method();
      if (!audioData?.download) throw new Error(`${apiMethod.name}: no download link`);
      const buffer = await fetchAudioFile(audioData.download);
      return { buffer, title: audioData.title || '' };
    });
    // YouTube racer (local engine)
    racers.push((async () => {
      const r = await selfMedia.downloadAudio(videoUrl);
      if (!r?.buffer || r.buffer.length < 4000) throw new Error('local: empty audio');
      return { buffer: r.buffer, title: '', ext: r.ext };
    })());
    // SoundCloud racer: starts instantly while YouTube is blocked, otherwise gives YouTube a 3s head start.
    if (searchText) {
      racers.push((async () => {
        if (!selfMedia.ytBlocked()) await new Promise((res) => setTimeout(res, 3000));
        const sc = await selfMedia.downloadFromSoundcloud(searchText);
        if (!sc?.buffer || sc.buffer.length < 4000) throw new Error('soundcloud: empty audio');
        console.log('[DOWNLOAD:song] using SoundCloud for:', searchText);
        return { buffer: sc.buffer, title: '', ext: sc.ext };
      })());
    }
    const source = await Promise.any(racers);
    return source;
  } catch (err) {
    console.log('[DOWNLOAD:song] all fast sources failed:', err?.message || err);
  }
  // The old slow fallback chain (dead third-party endpoints) is pointless while YouTube is blocked: fail fast instead.
  if (!selfMedia.ytBlocked()) {
    try {
      const fallback = await getAudioBuffer(videoUrl);
      if (fallback?.buffer && fallback.buffer.length > 4000) {
        return { buffer: fallback.buffer, title: fallback.title || '', ext: fallback.ext };
      }
    } catch (err) {
      console.log('[DOWNLOAD:song] fallback failed:', err.message);
    }
  }
  throw new Error('Audio source not found');
}

async function song(conn, from, msg, args, q) {
  try {
    const query = String(q || args.join(' ') || '').trim();
    if (!query) {
      return await conn.sendMessage(from, { text: 'Usage: .play <song name>\\nOr: .song <song name>' }, { quoted: msg });
    }

    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});

    // SIGMATECHX is the only search/download source for .play and .song.
    const apiUrl = `https://song-api-gilt.vercel.app/api/song?query=${encodeURIComponent(query)}`;
    const apiResponse = await axios.get(apiUrl, {
      ...AXIOS_DEFAULTS,
      timeout: 30000,
      maxContentLength: 2 * 1024 * 1024
    });
    const payload = apiResponse?.data || {};
    const results = Array.isArray(payload.results) ? payload.results : [];
    const track = results.find(item =>
      item && /^https?:\/\//i.test(String(item.download || '')) &&
      /^https:\/\/creativecommons\.org\/(licenses|publicdomain)\//i.test(String(item.license || ''))
    );

    if (!payload.status || !track) {
      throw new Error(payload.message || 'SIGMATECHX par is naam ka openly licensed downloadable song nahi mila.');
    }

    const title = cleanName(track.title || query, 'Song');
    const artist = cleanName(track.artist || 'Unknown artist', 'Unknown artist');
    const details = `╭━━━〔 𝗦𝗜𝗚𝗠𝗔𝗧𝗘𝗖𝗛𝗫 〕━━━┈⊷
┃ 🎵 ${title}
┃ 🎤 ${artist}
┃ 🎼 Format: ${String(track.format || 'audio').toUpperCase()}
┃ 📜 License: ${track.license}
╰━━━━━━━━━━━━━━━━━━┈⊷

${FOOTER}`;

    await conn.sendMessage(from, { text: details }, { quoted: msg });

    // Fetch the exact file URL returned by SIGMATECHX; reject HTML/error pages and empty responses.
    const audioResponse = await axios.get(track.download, {
      responseType: 'arraybuffer',
      timeout: 90000,
      maxContentLength: 40 * 1024 * 1024,
      maxBodyLength: 40 * 1024 * 1024,
      headers: { 'User-Agent': 'SIGMATECHX-SIGMA-MD/1.0', Accept: 'audio/*, application/octet-stream, */*' }
    });
    let audioBuffer = Buffer.from(audioResponse.data || []);
    const contentType = String(audioResponse.headers?.['content-type'] || '').toLowerCase();
    if (audioBuffer.length < 4000 || contentType.includes('text/html') || contentType.includes('application/json')) {
      throw new Error('SIGMATECHX source ne valid audio file return nahi ki.');
    }

    const ext = String(track.format || '').toLowerCase();
    let mimetype = 'audio/mpeg';
    let outExt = ext || 'mp3';
    if (['m4a', 'mp4', 'aac'].includes(ext)) {
      mimetype = 'audio/mp4';
      outExt = 'm4a';
    } else if (['ogg', 'oga'].includes(ext)) {
      mimetype = 'audio/ogg';
      outExt = 'ogg';
    } else if (ext === 'wav') {
      mimetype = 'audio/wav';
      outExt = 'wav';
    } else if (ext === 'flac') {
      mimetype = 'audio/flac';
      outExt = 'flac';
    } else if (ext && !['mp3', 'mpeg'].includes(ext)) {
      try {
        audioBuffer = await toAudio(audioBuffer, ext);
        mimetype = 'audio/mpeg';
        outExt = 'mp3';
      } catch (_) {
        throw new Error(`Unsupported audio format: ${ext}`);
      }
    }

    await conn.sendMessage(from, {
      audio: audioBuffer,
      mimetype,
      fileName: `${title}.${outExt}`,
      ptt: false
    }, { quoted: msg });

    await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
  } catch (err) {
    console.error('[DOWNLOAD:SIGMATECHX song]', err?.message || err);
    await conn.sendMessage(from, {
      text: `❌ SIGMATECHX Song Download Failed.
${String(err?.message || 'Try another song name.').slice(0, 250)}`
    }, { quoted: msg }).catch(() => {});
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
  }
}

async function getEliteMp4(youtubeUrl) {
  const urls = [
    `https://eliteprotech-apis.zone.id/ytdown?url=${encodeURIComponent(youtubeUrl)}&format=mp4`,
    `https://eliteprotech-apis.zone.id/download/ytdown?url=${encodeURIComponent(youtubeUrl)}&format=mp4`,
    `https://eliteprotech-apis.zone.id/download/ytmp4?url=${encodeURIComponent(youtubeUrl)}`
  ];
  let lastError = 'EliteProTech failed';
  for (const apiUrl of urls) {
    try {
      const res = await tryRequest(() => axios.get(apiUrl, AXIOS_DEFAULTS));
      const data = res?.data || {};
      const pack = data.result || data.data || data.download || {};
      const download = data.downloadURL || data.downloadUrl || data.url || pack.downloadURL || pack.downloadUrl || pack.download_url || pack.url || pack.mp4 || pack.video || pack.link || data.dl;
      if (download && /^https?:\/\//i.test(String(download || ''))) {
        return { download, title: data.title || data.result?.title || '' };
      }
      lastError = data.message || lastError;
    } catch (err) {
      lastError = err.message || lastError;
    }
  }
  throw new Error(lastError);
}

async function getYupraVideoByUrl(youtubeUrl) {
  const apiUrl = `https://api.yupra.my.id/api/downloader/ytmp4?url=${encodeURIComponent(youtubeUrl)}`;
  const res = await tryRequest(() => axios.get(apiUrl, AXIOS_DEFAULTS));
  const d = res?.data || {}; const pack = d.data || d.result || d.download || {};
  const download = pack.download_url || pack.downloadUrl || pack.downloadURL || pack.mp4 || pack.url || d.download_url || d.downloadUrl || d.downloadURL || d.dl || d.url;
  if (download && /^https?:\/\//i.test(String(download))) return { download, title: pack.title || d.title || '' };
  throw new Error('Yupra failed: no downloadable video URL');
}

async function getOkatsuVideoByUrl(youtubeUrl) {
  const apiUrl = `https://okatsu-rolezapiiz.vercel.app/downloader/ytmp4?url=${encodeURIComponent(youtubeUrl)}`;
  const res = await tryRequest(() => axios.get(apiUrl, AXIOS_DEFAULTS));
  const d = res?.data || {}; const pack = d.result || d.data || d.download || {};
  const download = pack.mp4 || pack.download_url || pack.downloadUrl || pack.url || pack.link || d.dl || d.mp4 || d.url;
  if (download && /^https?:\/\//i.test(String(download))) return { download, title: pack.title || d.title || '' };
  throw new Error('Okatsu failed: no downloadable video URL');
}


// ───────── Shared helpers for .movie / .video / .drama (python-free yt-dlp engine) ─────────
const selfMedia = require('../lib/selfMediaApi');
const altSources = require('../lib/altSources');
const MAX_SEND_MB = Number(process.env.MAX_SEND_MB || 1500);     // WhatsApp document limit is ~2 GB
const VIDEO_HEIGHT = Number(process.env.VIDEO_HEIGHT || 480);    // Faster default; override with VIDEO_HEIGHT=720 for HD
const LONG_HEIGHT = Number(process.env.LONG_HEIGHT || 480);      // .movie / .pogo default; override with LONG_HEIGHT=720 for HD
const DRAMA_HEIGHT = Number(process.env.DRAMA_HEIGHT || 720);    // .drama is HD by default (falls back to 480 / 360 automatically)
const LONG_FRAGMENTS = Math.max(4, Number(process.env.LONG_FRAGMENTS || 16));   // parallel connections per download
const INLINE_VIDEO_MB = Number(process.env.INLINE_VIDEO_MB || 64);              // bigger than this is sent as a document, not as a video message
const LONG_TIMEOUT = Math.max(5, Number(process.env.LONG_TIMEOUT_MINUTES || 120)) * 60 * 1000; // safety cap only; stalled downloads are killed much earlier

function normQuery(s) {
  return String(s || '').toLowerCase()
    .replace(/episode\s*[-#:]?\s*(\d+)/g, 'ep$1')
    .replace(/\bep[\s._#-]+(\d+)/g, 'ep$1')
    .replace(/\bep0+(\d)/g, 'ep$1');     // "ep03" == "ep3"
}

// Words that describe the upload, not the title of the show.
const NAME_NOISE = new Set(['full', 'episode', 'ep', 'hd', 'drama', 'movie', 'urdu', 'hindi', 'english', 'new', 'latest', 'official', 'last', 'final', 'complete', 'tv', 'hum', 'ary', 'geo', 'digital', 'hq', '4k', '1080p', '720p', 'watch', 'online', 'part', 'series']);

const STATUS_WORDS = /\b(status|shorts?|reels?)\b/;
const BAD_WORDS = /\b(trailer|teaser|promo|shorts?|status|reaction|ost|clip|clips|scene|scenes|highlights?|best moments?|review|explained|song|songs|making|bts|behind the scenes|part\s*\d+|pt\s*\d+|cut|recap|summary)\b/;
// .video (no kind): trailers / reactions / status clips are wrong, but "song", "clip", "part 2" are fine.
const BAD_WORDS_VIDEO = /\b(trailer|teaser|promo|shorts?|status|reaction|review|explained|making|bts|behind the scenes|recap|summary)\b/;
// Extra "not the real thing" words, used for drama/movie requests only.
const FAKE_WORDS = /\b(edit|edited|fan\s*made|fanmade|parody|mashup|slowed|reverb|compilation|interview|whatsapp|audio only|lyrics?|full\s*story|story\s*explained|sped\s*up|cartoon|ai\s*generated|ai\s*voice|jukebox|non\s*stop|nonstop|mix|playlist)\b/;

// Languages we can recognise in a query or a title.
const LANGS = {
  urdu: /\burdu\b|اردو/, hindi: /\bhindi\b|हिंदी|हिन्दी/, english: /\benglish\b/, punjabi: /\bpunjabi\b|پنجابی/,
  pashto: /\bpashto\b|\bpakhto\b/, sindhi: /\bsindhi\b/, tamil: /\btamil\b/, telugu: /\btelugu\b/,
  bangla: /\bbangla\b|\bbengali\b/, turkish: /\bturkish\b|\bturk\b/, korean: /\bkorean\b/, arabic: /\barabic\b/,
  malayalam: /\bmalayalam\b/, kannada: /\bkannada\b/
};
function langsIn(text) {
  // "English Sub" / "Subtitles in Urdu" describe subtitles, not the spoken language.
  const t = String(text || '').toLowerCase()
    .replace(/\b(english|eng|urdu|hindi|arabic|turkish|bangla|bengali|spanish|french|malay|indonesian)\s*(sub|subs|subtitle|subtitles|cc)\b/g, ' ')
    .replace(/\b(sub|subs|subtitle|subtitles|cc)\s*(in|:)?\s*(english|urdu|hindi|arabic|turkish|bangla|bengali)\b/g, ' ');
  return Object.keys(LANGS).filter((k) => LANGS[k].test(t));
}

// For cartoons "compilation" and "cartoon" are normal words, so they get a lighter list.
const FAKE_WORDS_CARTOON = /\b(edit|edited|fan\s*made|fanmade|parody|slowed|reverb|whatsapp|sped\s*up|ai\s*generated|ai\s*voice|lyrics?|jukebox|reaction|review|explained|status|shorts?|trailer|teaser|promo|making|bts|song|songs)\b/;

// Official Pakistani / Indian TV and film channels: the "real" uploads.
const OFFICIAL_CHANNELS = /(pogo|green gold|cartoon network|nickelodeon|nick india|disney|hungama|sony yay|discovery kids|wow kidz|chhota bheem|kidsone|ary digital|ary zindagi|ary films|ary musik|hum tv|hum films|hum network|hum sitaray|hum masala|geo entertainment|geo tv|geo films|har pal geo|green entertainment|express entertainment|a-?plus|aan tv|tv one|7th sky|\bptv\b|urdu 1|mastiii|shemaroo|goldmines|tips (official|films)|pen movies|eros now|\bzee\b|\bsony\b|yrf|yash raj|t-?series|venus|saregama|\bultra\b|dharma|mx player|aditya movies|sun nxt|lollywood)/i;

function scoreVideo(v, query, minSec, kind = null) {
  const toks = normQuery(query).split(/[^a-z0-9\u0600-\u06ff]+/).filter((t) => t && !['full', 'episode', 'movie', 'hd'].includes(t));
  const title = normQuery(v.title);
  let hit = 0;
  for (const t of toks) if (title.includes(t)) hit++;
  let score = toks.length ? (hit / toks.length) * 100 : 50;
  const sec = Number(v.seconds || 0);
  if (minSec) {
    if (sec >= minSec) score += 60;
    else if (sec >= minSec / 2) score += 10;
    else score -= 80;
  }
  if (/\bfull\b/.test(title)) score += 15;
  const wantEp = toks.find((t) => /^ep\d+$/.test(t));
  if (wantEp) {
    const eps = title.match(/\bep\d+\b/g) || [];
    if (eps.length && !eps.includes(wantEp)) score -= 60;
    if (eps.includes(wantEp)) score += 20;
    if (!eps.length && kind === 'drama') score -= 25;     // asked for one episode but the title names none (full series / wrong upload)
  }
  if (kind === 'drama') {
    // The name that was typed must appear as a phrase, and the title must not start with extra name words
    // ("Meray Humnasheen" is a different drama than "Humnasheen").
    const nameToks = toks.filter((t) => !/^ep\d+$/.test(t) && !NAME_NOISE.has(t));
    if (nameToks.length) {
      const flat = (x) => ' ' + normQuery(x).replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim() + ' ';
      const tFlat = flat(v.title);
      const at = tFlat.indexOf(' ' + nameToks.join(' ') + ' ');
      if (at >= 0) {
        score += 30;
        const lead = tFlat.slice(0, at).trim().split(' ').filter((w) => w && !NAME_NOISE.has(w));
        if (lead.length) score -= 45 * Math.min(lead.length, 2);
      } else {
        score -= 25;
      }
    }
  }
  const q = normQuery(query);
  // .video has no kind: words like "song" / "clip" / "part 2" are normal in a real music video title, so only the
  // clearly-not-the-real-thing words count against it there.
  const BAD = kind ? BAD_WORDS : BAD_WORDS_VIDEO;
  if (BAD.test(title) && !BAD.test(q)) score -= 70;
  const FAKE = kind === 'cartoon' ? FAKE_WORDS_CARTOON : FAKE_WORDS;
  if (kind && FAKE.test(title) && !FAKE.test(q)) score -= 60;

  if (kind) {
    // Language: the result must be in the language that was asked for.
    // Dramas default to Urdu; movies follow the language written in the request.
    let wanted = langsIn(q);
    if (!wanted.length && kind === 'drama') wanted = ['urdu'];
    else if (!wanted.length && kind === 'cartoon') wanted = ['hindi'];   // Pogo shows are Hindi unless another language is asked
    if (wanted.length) {
      const got = langsIn(`${v.title || ''} ${v.channel || ''}`);
      if (got.some((l) => wanted.includes(l))) score += 25;
      else if (got.length) score -= 50;
    }
    // Real = uploaded by the official channel.
    if (OFFICIAL_CHANNELS.test(v.channel || '')) score += 20;
  }
  if (!kind && STATUS_WORDS.test(q) && sec > 0) {
    // "islamic status" / "shorts": the user wants a SHORT clip, never a long upload.
    if (sec <= 60) score += 60;
    else if (sec <= 120) score += 40;
    else if (sec <= 180) score += 10;
    else if (sec <= 300) score -= 40;
    else score -= 120;
  } else if (!kind) {
    // .video: the official video of the song / clip that was asked for, not a 10-hour loop or a jukebox.
    score += Math.max(0, 30 - (Number(v.rank) || 0) * 3);              // YouTube's own relevance order
    if (SONG_JUNK.test(title) && !SONG_JUNK.test(q)) score -= 60;      // slowed / remix / loop / mashup ...
    if (sec >= 120 && sec <= 600) score += 20;
    else if (sec > 1800) score -= 40;
    if (/official\s*(video|music|audio)|\(official\)|full\s*(video|song)/i.test(title)) score += 10;
    if (OFFICIAL_MUSIC.test(v.channel || '')) score += 8;
  } else {
    score += Math.min(sec / 3600, 3) * 3;      // slightly prefer the longer upload
    score += Math.max(0, 15 - (Number(v.rank) || 0) * 2);
  }
  score += Math.log10(Number(v.views || 0) + 1);
  return score;
}

async function searchVideos(query) {
  const byUrl = new Map();
  const out = [];
  const add = (arr) => {
    (arr || []).forEach((v, i) => {
      if (!v?.url) return;
      const have = byUrl.get(v.url);
      if (have) { have.rank = Math.min(have.rank, i); return; }
      const item = { ...v, rank: i };      // rank = position in the provider's own relevance order
      byUrl.set(v.url, item);
      out.push(item);
    });
  };
  // yt-search answers in ~1 s. The yt-dlp search spawns a process (3-6 s), so it only runs when yt-search is
  // slow or returns a thin list; before, up to 6 yt-dlp searches started for every single command.
  const ytsJob = (async () => {
    try {
      const r = await yts(query);
      add((r?.videos || []).map((v) => ({
        title: v.title, url: v.url, seconds: Number(v.seconds || 0),
        views: Number(v.views || 0), thumbnail: v.thumbnail, timestamp: v.timestamp, channel: v.author?.name || ''
      })));
    } catch (_) {}
  })();
  const early = await Promise.race([ytsJob.then(() => 'done'), new Promise((res) => setTimeout(() => res('slow'), 2500))]);
  if (early === 'slow' || out.length < 5) {
    await Promise.all([ytsJob, (async () => { try { add(await selfMedia.searchYoutube(query, 15)); } catch (_) {} })()]);
  }
  return out;
}

// kind: 'drama' => episode >= 25 min, 'movie' => >= 60 min, 0 => anything (for .video)
async function pickVideos(query, minSec, extraQueries = [], kind = null, max = 3) {
  const lists = await Promise.all([query, ...extraQueries].map((x) => searchVideos(x).catch(() => [])));
  const seen = new Set();
  const all = [];
  for (const l of lists) for (const v of l) if (!seen.has(v.url)) { seen.add(v.url); all.push(v); }
  if (!all.length) return [];
  const ranked = all.map((v) => ({ v, s: scoreVideo(v, query, minSec, kind) })).sort((a, b) => b.s - a.s);
  const top = ranked[0].s;
  // The best match is always kept; backups must be long enough and close to it in score,
  // so a failed first upload (removed / blocked / broken) can fall over to a real alternative.
  return ranked.filter((x, i) => i === 0 || ((!minSec || x.v.seconds >= minSec * 0.8) && x.s >= top - 40)).slice(0, max).map((x) => x.v);
}
async function pickVideo(query, minSec, extraQueries = [], kind = null) {
  return (await pickVideos(query, minSec, extraQueries, kind, 1))[0] || null;
}

function fmtDur(sec) {
  sec = Number(sec || 0);
  if (!sec) return 'N/A';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}h ${m}m` : `${m}m ${s}s`;
}

async function sendWithRetry(fn, tries = 3) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      console.log(`[DOWNLOAD] send attempt ${i}/${tries} failed:`, e?.message || e);
      if (i < tries) await new Promise((res) => setTimeout(res, 3000 * i));
    }
  }
  throw last;
}

// Tell the user WHY a download failed (before, only a silent ❌ reaction appeared and nobody knew the reason).
async function reportFail(conn, from, msg, err, label = 'Download') {
  const raw = String(err?.message || err || '');
  let why;
  if (err?.botCheck || /not a bot|cookies/i.test(raw)) why = 'YouTube ne server ko block kiya hua hai (bot check). Owner: nayi YouTube cookies set karo (YT_COOKIES_B64).';
  else if (/stalled|timed out/i.test(raw)) why = 'Download beech mein ruk gaya (slow / dropped connection). Thori dair baad dobara try karo.';
  else if (/No space|ENOSPC/i.test(raw)) why = 'Server ki disk full hai. Owner: temp files saaf karo / restart karo.';
  else if (/Dailymotion/i.test(raw)) why = raw.slice(0, 160);
  else if (/larger than|above the .*limit|File is \d+MB/i.test(raw)) why = raw.slice(0, 160);
  else why = raw.slice(0, 160) || 'Unknown error';
  await conn.sendMessage(from, { text: `❌ ${label} failed\n${why}` }, { quoted: msg }).catch(() => {});
  await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
}

async function sendVideoFile(conn, from, msg, r, title, { asDocument = false, caption = '', explicit = false, autoDoc = false } = {}) {
  const mb = r.size / 1048576;
  if (mb > MAX_SEND_MB) throw new Error(`File is ${mb.toFixed(0)}MB, above the ${MAX_SEND_MB}MB limit`);
  const ext = ['mp4', 'webm', 'mkv'].includes(r.ext) ? r.ext : 'mp4';
  const mimetype = ext === 'webm' ? 'video/webm' : ext === 'mkv' ? 'video/x-matroska' : 'video/mp4';
  // .movie / .drama / .pogo are sent as DOCUMENTS (original quality, no WhatsApp recompression). .video is sent as
  // a normal VIDEO message. SEND_AS_VIDEO=1 turns every document into a video message, SEND_AS_DOCUMENT=1 does the
  // opposite. A non-mp4 file cannot play inline, so it always stays a document.
  const forceVideo = process.env.SEND_AS_VIDEO === '1';
  let wantDoc = explicit ? asDocument : ((asDocument && !forceVideo) || process.env.SEND_AS_DOCUMENT === '1');
  // A big file as a "video message" is often rejected or recompressed by WhatsApp: send it as a document instead.
  // (only for .video / .yts, where the user did not choose a format; drama option 1 always honours the user's choice)
  if (!wantDoc && autoDoc && mb > INLINE_VIDEO_MB) wantDoc = true;
  if (wantDoc || ext !== 'mp4') {
    return sendWithRetry(() => conn.sendMessage(from, { document: { url: r.file }, mimetype, fileName: `${title}.${ext}`, caption }, { quoted: msg }));
  }
  return sendWithRetry(() => conn.sendMessage(from, { video: { url: r.file }, mimetype, fileName: `${title}.${ext}`, caption, gifPlayback: false }, { quoted: msg }));
}

async function resolveLongTarget(q, minSec, fallbackTitle, extraQueries = []) {
  const query = String(q || '').trim();
  if (/^https?:\/\//i.test(query)) {
    const id = getYouTubeId(query);
    if (!id) throw new Error('Invalid YouTube URL.');
    const url = `https://www.youtube.com/watch?v=${id}`;
    let meta = null;
    try { meta = await yts({ videoId: id }); } catch (_) {}
    return {
      url,
      title: meta?.title || fallbackTitle,
      seconds: Number(meta?.seconds || 0),
      thumbnail: meta?.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
    };
  }
  const best = await pickVideo(query, minSec, extraQueries, /drama/i.test(fallbackTitle) ? 'drama' : /movie/i.test(fallbackTitle) ? 'movie' : /cartoon/i.test(fallbackTitle) ? 'cartoon' : null);
  if (!best) throw new Error('Kuch nahi mila. Name thora aur clear likho.');
  return best;
}

const ALT_STOP = new Set(['full', 'episode', 'movie', 'hd', 'new', 'video']);

// Backup search on Dailymotion (works when YouTube blocks the server IP).
async function findAltVideos(query, minSec, extraQueries = [], kind = null) {
  const queries = [query, ...extraQueries].slice(0, 3);
  const lists = await Promise.all(queries.map((x) => altSources.searchDailymotion(x).catch(() => [])));
  const seen = new Set();
  const all = [];
  for (const l of lists) for (const v of l) if (!seen.has(v.url)) { seen.add(v.url); all.push(v); }
  const toks = normQuery(query).split(/[^a-z0-9\u0600-\u06ff]+/).filter((t) => t && !ALT_STOP.has(t));
  const ok = all.filter((v) => {
    const t = normQuery(v.title);
    const hit = toks.length ? toks.filter((x) => t.includes(x)).length / toks.length : 1;
    if (hit < 0.5) return false;
    if (minSec && v.seconds > 0 && v.seconds < minSec * 0.35) return false; // tolerate incomplete duration metadata and shorter regional uploads
    return true;
  });
  return ok.sort((x, y) => scoreVideo(y, query, minSec, kind) - scoreVideo(x, query, minSec, kind));
}

async function findAltVideo(query, minSec, extraQueries = []) {
  return (await findAltVideos(query, minSec, extraQueries))[0] || null;
}

// Keep only Dailymotion videos that really have a stream for this server (no wasted
// thumbnails / minutes-long failed download attempts on dead or geo-blocked videos).
async function pickWorkingAlts(alts, max = 4) {
  const top = alts.slice(0, max);
  if (!top.length || process.env.YT_PROXY) return top;
  const res = await Promise.all(top.map(async (a) => ({ a, p: await altSources.probeDailymotion(a.url).catch(() => ({ ok: false, hard: true })) })));
  const good = res.filter((x) => x.p.ok).map((x) => x.a);
  if (good.length) return good;
  if (res.some((x) => x.p.hard)) return top.slice(0, 2);   // probe itself blocked: not proof the videos are dead
  console.log('[DOWNLOAD] Dailymotion says unavailable here:', res.map((x) => x.p.reason).filter(Boolean).slice(0, 2).join(' | '));
  return [];
}

// ── Card style for .movie / .drama / .pogo / .video ──
const CARD_FOOTER = '> Powered by SIGMA-MD';
function fmtClock(sec) {
  if (typeof sec === 'string' && sec.includes(':')) return sec;   // already "3:45"
  sec = Number(sec || 0);
  if (!sec) return 'N/A';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = Math.floor(sec % 60);
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(x)}` : `${m}:${p(x)}`;
}
function cardLabel(kind) {
  if (/cartoon|pogo/i.test(kind)) return 'CARTOON';
  if (/music|audio|song/i.test(kind)) return 'AUDIO';
  return String(kind || 'VIDEO').toUpperCase();
}
// Card style: "• X DOWNLOADER 🎧" + boxed list. extra = [['Author', 'name'], ['Views', '1,000']]
function buildInfoCard(kind, emoji, title, seconds, extra = [], status = 'Downloading...') {
  const rows = [['Title', title], ['Duration', fmtClock(seconds)], ...extra.filter((e) => e && e[1]), ['Status', status]];
  return [
    `• *${cardLabel(kind)} DOWNLOADER* ${emoji}`,
    '┌──◻─≫',
    ...rows.map(([k, v]) => `│ ⦿ *${k}* - ${v}`),
    '└──◻─≫',
    '',
    CARD_FOOTER
  ].join('\n');
}
function buildDoneCaption(kind, emoji, title) {
  return [
    `• *${cardLabel(kind)} DOWNLOADER* ${emoji}`,
    '┌──◻─≫',
    `│ ⦿ *Title* - ${title}`,
    '│ ⦿ *Status* - Done ✅',
    '└──◻─≫',
    '',
    CARD_FOOTER
  ].join('\n');
}

// ───────── Format selection: reply 1 = Video (MP4), 2 = Video as Document ─────────
const pendingPicks = new Map();
const PICK_TTL = 20 * 60 * 1000;

function jidDigits(j) { return String(j || '').split('@')[0].split(':')[0]; }

function buildSelectCard(kind, emoji, title, seconds, extra = []) {
  const rows = [['Title', title], ['Duration', fmtClock(seconds)], ...extra.filter((e) => e && e[1]), ['Status', 'Select format ⬇️']];
  return [
    `• *${cardLabel(kind)} DOWNLOADER* ${emoji}`,
    '┌──◻─≫',
    ...rows.map(([k, v]) => `│ ⦿ *${k}* - ${v}`),
    '└──◻─≫',
    '',
    '*Reply with a number:*',
    '┌──◻─≫',
    '│ ⦿ *1* 🎥 Video (MP4)',
    '│ ⦿ *2* 📄 Video as Document',
    '└──◻─≫',
    '',
    CARD_FOOTER
  ].join('\n');
}

async function sendCardMessage(conn, from, msg, thumb, caption) {
  let sent = null;
  if (thumb) sent = await conn.sendMessage(from, { image: { url: thumb }, caption }, { quoted: msg }).catch(() => null);
  if (!sent) sent = await conn.sendMessage(from, { text: caption }, { quoted: msg }).catch(() => null);
  return sent;
}

function rememberPick(conn, from, cardId, msg, run) {
  const now = Date.now();
  for (const [k, v] of pendingPicks) if (v.exp < now) pendingPicks.delete(k);
  while (pendingPicks.size > 200) pendingPicks.delete(pendingPicks.keys().next().value);
  pendingPicks.set(`${from}:${cardId}`, {
    exp: now + PICK_TTL,
    busy: false,
    who: jidDigits(msg.key?.participant || msg.key?.remoteJid),
    run
  });
}

// Called from index.js for every incoming message. Returns true when the message was a "1"/"2" reply to a card.
async function handleFormatReply(conn, msg, body) {
  try {
    const text = String(body || '').trim();
    if (!/^[12]$/.test(text)) return false;
    const m = msg.message?.ephemeralMessage?.message || msg.message?.viewOnceMessage?.message || msg.message || {};
    const stanza = m.extendedTextMessage?.contextInfo?.stanzaId;
    if (!stanza) return false;
    const from = msg.key.remoteJid;
    const entry = pendingPicks.get(`${from}:${stanza}`);
    if (!entry) return false;
    if (entry.exp < Date.now()) { pendingPicks.delete(`${from}:${stanza}`); return false; }
    if (!msg.key.fromMe && jidDigits(msg.key.participant || from) !== entry.who) return false;   // only the person who asked
    if (entry.busy) {
      await conn.sendMessage(from, { text: '⏳ Already downloading, please wait...' }, { quoted: msg }).catch(() => {});
      return true;
    }
    entry.busy = true;
    await conn.sendMessage(from, { react: { text: '⬇️', key: msg.key } }).catch(() => {});
    const asDocument = text === '2';
    // Run in the background: a long download must never block the message pipeline.
    (async () => {
      try { await entry.run(asDocument, msg); }
      catch (err) {
        console.error('[DOWNLOAD:pick]', err?.message || err);
        await reportFail(conn, from, msg, err);
      } finally { entry.busy = false; }
    })();
    return true;
  } catch (_) { return false; }
}

async function fetchLongVideoFile(target, noCompat = true, wantHeight = LONG_HEIGHT) {
  // Try the preferred height first (HD for dramas), then 480 and 360. A lower quality only helps when the failure was
  // about size / speed / merging: for blocked, removed or geo-blocked videos it is skipped (no wasted minutes).
  const heights = [...new Set([wantHeight, 480, 360].filter((h) => Number(h) > 0 && Number(h) <= wantHeight))];
  let lastError;
  for (const height of heights) {
    try {
      return await selfMedia.downloadToFile(target.url, 'video', {
        maxHeight: Number(height),
        maxMB: MAX_SEND_MB,
        timeout: LONG_TIMEOUT,
        fragments: LONG_FRAGMENTS,
        retries: 3,
        fragmentRetries: 3,
        // Document: any container is fine, skip the re-encode. Video (MP4): make sure it is H.264 + AAC so it plays inline.
        noCompat
      });
    } catch (err) {
      lastError = err;
      console.log(`[DOWNLOAD:long] ${height}p attempt failed:`, err?.message || err);
      if (selfMedia.isHardFail(err)) break;
    }
  }
  throw lastError || new Error('Download failed after quality retries.');
}

async function sendLongVideoResult(conn, from, quotedMsg, target, kind, emoji, r, asDocument) {
  const title = cleanName(target.title || kind, kind);
  try {
    await sendVideoFile(conn, from, quotedMsg, r, title, {
      asDocument,
      explicit: true,
      caption: buildDoneCaption(kind, emoji, title)
    });
  } finally {
    await r.cleanup();
  }
  await conn.sendMessage(from, { react: { text: '✅', key: quotedMsg.key } }).catch(() => {});
}

// Runs after the user picked 1 or 2.
async function executeLong(conn, from, replyMsg, ctx, asDocument) {
  const { kind, emoji, targets, q, minSec, extraQueries, kindKey } = ctx;
  const wantHeight = kindKey === 'drama' ? DRAMA_HEIGHT : LONG_HEIGHT;
  await conn.sendMessage(from, { react: { text: '⬇️', key: replyMsg.key } }).catch(() => {});

  // Try YouTube first (if not blocked); if the best upload fails, try the next-best real upload
  for (const t of targets) {
    if (selfMedia.ytBlocked()) break;
    let r = null;
    try {
      r = await fetchLongVideoFile(t, asDocument, wantHeight);
      await sendLongVideoResult(conn, from, replyMsg, t, kind, emoji, r, asDocument);
      return;
    } catch (err) {
      if (r?.cleanup) await r.cleanup().catch(() => {});
      console.log(`[DOWNLOAD:${kind}] YouTube failed (${t.url}):`, err?.message || err);
      if (err?.botCheck) break;   // IP-level block: other YouTube videos will fail the same way
    }
  }

  // Fallback: Dailymotion
  const found = ctx.alts?.length ? ctx.alts : await findAltVideos(q, minSec, extraQueries, kindKey).catch(() => []);
  if (!found.length) throw new Error('YouTube block hai aur Dailymotion par bhi content nahi mila.');
  const alts = await pickWorkingAlts(found, 4);
  if (!alts.length) throw new Error('Ye content Dailymotion par is server (region) se nahi khul raha. Thodi dair baad try karo.');
  for (const alt of alts) {
    let r = null;
    try {
      console.log(`[DOWNLOAD:${kind}] trying Dailymotion:`, alt.url);
      r = await fetchLongVideoFile(alt, asDocument, wantHeight);
      await sendLongVideoResult(conn, from, replyMsg, alt, kind, emoji, r, asDocument);
      return;
    } catch (err) {
      if (r?.cleanup) await r.cleanup().catch(() => {});
      console.log(`[DOWNLOAD:${kind}] Dailymotion failed:`, err?.message || err);
    }
  }
  throw new Error('All download sources/quality retries failed. Try again later or use a more specific title/link.');
}

// Step 1: find the real video, show thumbnail + details, wait for the user's 1 / 2 reply.
async function downloadLongVideo(conn, from, msg, q, { kind, minSec, emoji, extraQueries = [], select = false }) {
  const isUrl = /^https?:\/\//i.test(String(q || '').trim());
  const kindKey = /drama/i.test(kind) ? 'drama' : /movie/i.test(kind) ? 'movie' : /cartoon/i.test(kind) ? 'cartoon' : null;
  let targets = [];
  try {
    if (isUrl) targets = [await resolveLongTarget(q, minSec, kind, extraQueries)];
    else targets = await pickVideos(q, minSec, extraQueries, kindKey, 3);
  } catch (e) {
    console.log(`[DOWNLOAD:${kind}] resolve failed:`, e?.message);
  }
  let alts = [];
  let shown = targets[0] || null;
  if (!shown) {
    // YouTube search is blocked / empty: show the best Dailymotion match instead.
    alts = await findAltVideos(q, minSec, extraQueries, kindKey).catch(() => []);
    shown = alts[0] || null;
  }
  if (!shown) throw new Error('Kuch nahi mila. Name thora aur clear likho.');

  const ctx = { kind, emoji, targets, alts, q, minSec, extraQueries, kindKey };
  const title = cleanName(shown.title || kind, kind);
  if (!select) {
    // .movie / .pogo: unchanged behaviour: details card, then straight to a document.
    await sendCardMessage(conn, from, msg, shown.thumbnail, buildInfoCard(kind, emoji, title, shown.seconds));
    await executeLong(conn, from, msg, ctx, true);
    return;
  }
  // .drama: details card + "reply 1 / 2" selection.
  const card = buildSelectCard(kind, emoji, title, shown.seconds);
  const sent = await sendCardMessage(conn, from, msg, shown.thumbnail, card);
  if (!sent?.key?.id) {
    // Card could not be sent: keep the old behaviour (send as document straight away).
    await executeLong(conn, from, msg, ctx, true);
    return;
  }
  rememberPick(conn, from, sent.key.id, msg, (asDocument, replyMsg) => executeLong(conn, from, replyMsg, ctx, asDocument));
}

async function movie(conn, from, msg, args, q) {
  try {
    q = String(q || args.join(' ') || '').trim();
    if (!q) return await conn.sendMessage(from, { text: '🎬 Usage: .movie <movie name>' }, { quoted: msg });
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    await downloadLongVideo(conn, from, msg, q, { kind: 'Movie', minSec: 3600, emoji: '🎬', extraQueries: [`${q} full movie`, `${q} full movie hd`] });
  } catch (error) {
    console.error('[DOWNLOAD:movie]', error?.message || error);
    await reportFail(conn, from, msg, error, 'Movie');
  }
}

const VIDEO_AXIOS_DEFAULTS = {
  timeout: 60000,
  headers: {
    'User-Agent': 'Mozilla/5.0',
    'Accept': 'application/json, text/plain, */*'
  }
};

async function videoTryRequest(getter, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await getter();
    } catch (err) {
      lastError = err;
      if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

async function getEliteProTechVideoByUrl(youtubeUrl) {
  const apiUrl = `https://eliteprotech-apis.zone.id/ytdown?url=${encodeURIComponent(youtubeUrl)}&format=mp4`;
  const res = await videoTryRequest(() => axios.get(apiUrl, VIDEO_AXIOS_DEFAULTS));
  const d = res?.data || {}; const pack = d.result || d.data || d.download || {};
  const download = d.downloadURL || d.downloadUrl || d.url || d.dl || pack.downloadURL || pack.downloadUrl || pack.download_url || pack.mp4 || pack.url || pack.link;
  if (download && /^https?:\/\//i.test(String(download))) return { download, title: d.title || pack.title || '' };
  throw new Error('EliteProTech failed: no downloadable video URL');
}

async function getYupraVideoByUrlForCommand(youtubeUrl) {
  const apiUrl = `https://api.yupra.my.id/api/downloader/ytmp4?url=${encodeURIComponent(youtubeUrl)}`;
  const res = await videoTryRequest(() => axios.get(apiUrl, VIDEO_AXIOS_DEFAULTS));
  const d = res?.data || {}; const pack = d.data || d.result || d.download || {};
  const download = pack.download_url || pack.downloadUrl || pack.downloadURL || pack.mp4 || pack.url || d.download_url || d.downloadUrl || d.downloadURL || d.dl || d.url;
  if (download && /^https?:\/\//i.test(String(download))) return { download, title: pack.title || d.title || '' };
  throw new Error('Yupra failed: no downloadable video URL');
}

async function getOkatsuVideoByUrlForCommand(youtubeUrl) {
  const apiUrl = `https://okatsu-rolezapiiz.vercel.app/downloader/ytmp4?url=${encodeURIComponent(youtubeUrl)}`;
  const res = await videoTryRequest(() => axios.get(apiUrl, VIDEO_AXIOS_DEFAULTS));
  if (res?.data?.result?.mp4) {
    return { download: res.data.result.mp4, title: res.data.result.title };
  }
  throw new Error('Okatsu failed');
}

// Step 2 of .video: runs after the user picked 1 (Video MP4) or 2 (Video as Document).
async function runVideoDownload(conn, from, replyMsg, ctx, asDocument) {
  const { videoUrl, videoTitle, query } = ctx;
  const finalTitleBase = cleanName(videoTitle || 'Video', 'Video');
  const cap = (t) => buildDoneCaption('Video', '🎥', t);
  const done = () => conn.sendMessage(from, { react: { text: '✅', key: replyMsg.key } }).catch(() => {});
  // As a video message the file must stay small (format picker skips resolutions that would not fit); as a document anything goes.
  const opts = { maxMB: asDocument ? MAX_SEND_MB : INLINE_VIDEO_MB, timeout: LONG_TIMEOUT, noCompat: asDocument };
  await conn.sendMessage(from, { react: { text: '⬇️', key: replyMsg.key } }).catch(() => {});
  let localError = '';

  // 1) Local yt-dlp engine (fast, no third-party API needed)
  try {
    const r = await selfMedia.downloadToFile(videoUrl, 'video', { ...opts, maxHeight: VIDEO_HEIGHT });
    try { await sendVideoFile(conn, from, replyMsg, r, finalTitleBase, { asDocument, explicit: true, autoDoc: true, caption: cap(finalTitleBase) }); }
    finally { await r.cleanup(); }
    return await done();
  } catch (err) {
    localError = err?.message || String(err);
    console.log('[DOWNLOAD:video] local engine failed:', localError);
    // Retry once at a lower height (skipped when the video is blocked / removed: lower quality cannot fix that).
    try {
      if (selfMedia.isHardFail(err)) throw err;
      const rLow = await selfMedia.downloadToFile(videoUrl, 'video', { ...opts, maxHeight: 360, fragments: 16 });
      try { await sendVideoFile(conn, from, replyMsg, rLow, finalTitleBase, { asDocument, explicit: true, autoDoc: true, caption: cap(finalTitleBase) }); }
      finally { await rLow.cleanup(); }
      return await done();
    } catch (lowErr) {
      localError = `${localError}; low-quality retry: ${lowErr?.message || lowErr}`;
      console.log('[DOWNLOAD:video] low-quality retry failed:', lowErr?.message || lowErr);
    }
  }

  // 1b) Backup: Dailymotion when YouTube blocks the server IP
  const altQuery = /^https?:\/\//i.test(query) ? (videoTitle !== 'Video' ? videoTitle : '') : query;
  if (altQuery) {
    try {
      const alts = await pickWorkingAlts(await findAltVideos(altQuery, 0), 3);
      for (const alt of alts) {
        try {
          console.log('[DOWNLOAD:video] using Dailymotion:', alt.url);
          const r2 = await selfMedia.downloadToFile(alt.url, 'video', { ...opts, maxHeight: VIDEO_HEIGHT });
          try {
            const t2 = cleanName(alt.title || finalTitleBase, finalTitleBase);
            await sendVideoFile(conn, from, replyMsg, r2, t2, { asDocument, explicit: true, autoDoc: true, caption: cap(t2) });
          } finally { await r2.cleanup(); }
          return await done();
        } catch (altErr) {
          console.log('[DOWNLOAD:video] Dailymotion failed:', altErr?.message);
        }
      }
    } catch (_) {}
  }

  // 2) Third-party APIs, only as a last resort
  let videoData = null;
  const apiMethods = [
    { name: 'EliteProTech', method: () => getEliteProTechVideoByUrl(videoUrl) },
    { name: 'Yupra', method: () => getYupraVideoByUrlForCommand(videoUrl) },
    { name: 'Okatsu', method: () => getOkatsuVideoByUrlForCommand(videoUrl) }
  ];
  for (const apiMethod of apiMethods) {
    try {
      const d = await apiMethod.method();
      if (d?.download) { videoData = d; break; }
    } catch (err) {
      console.log(`${apiMethod.name} failed:`, err.message);
    }
  }
  if (!videoData) throw new Error(`Download failed (${localError || 'all sources failed'})`);

  const finalTitle = cleanName(videoData.title || videoTitle || 'Video', 'Video');
  const mediaResponse = await videoTryRequest(() => axios.get(videoData.download, {
    responseType: 'arraybuffer',
    timeout: 120000,
    maxContentLength: 100 * 1024 * 1024,
    maxBodyLength: 100 * 1024 * 1024,
    headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': '*/*' }
  }), 2);
  const mediaBuffer = Buffer.from(mediaResponse.data || []);
  const mediaType = String(mediaResponse.headers?.['content-type'] || '').toLowerCase();
  if (mediaBuffer.length < 8000 || mediaType.includes('text/html') || mediaType.includes('application/json')) throw new Error('Source returned an error page instead of a video file.');
  if (asDocument) {
    await conn.sendMessage(from, { document: mediaBuffer, mimetype: 'video/mp4', fileName: `${finalTitle}.mp4`, caption: cap(finalTitle) }, { quoted: replyMsg });
  } else {
    await conn.sendMessage(from, { video: mediaBuffer, mimetype: 'video/mp4', fileName: `${finalTitle}.mp4`, caption: cap(finalTitle) }, { quoted: replyMsg });
  }
  await done();
}

async function video(conn, from, msg, args, q) {
  try {
    for (const emoji of ['📥', '⏳', '🎥']) {
      await conn.sendMessage(from, { react: { text: emoji, key: msg.key } }).catch(() => {});
    }

    const messageContent = msg.message?.ephemeralMessage?.message ||
      msg.message?.viewOnceMessage?.message ||
      msg.message?.viewOnceMessageV2?.message || msg.message || {};
    const messageText = (messageContent.conversation ||
      messageContent.extendedTextMessage?.text ||
      messageContent.imageMessage?.caption ||
      messageContent.videoMessage?.caption || '').trim();
    const query = String(q || messageText.replace(/^\.\s*video\s*/i, '')).trim();

    if (!query || query.toLowerCase() === '.video') {
      await conn.sendMessage(from, { text: 'Usage: .video <name or link>' }, { quoted: msg });
      return;
    }

    let videoUrl = '';
    let videoTitle = '';
    let videoThumbnail = '';
    let videoDetails = { seconds: 0, views: 0, author: '' };

    if (/^https?:\/\//i.test(query)) {
      videoUrl = query;
      videoTitle = 'Video';
      const videoId = getYouTubeId(query);
      if (videoId) {
        videoThumbnail = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
        videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
        try { const meta = await yts({ videoId }); if (meta?.title) videoTitle = meta.title; if (meta) videoDetails = { seconds: Number(meta.seconds || 0), views: Number(meta.views || 0), author: meta.author?.name || '' }; } catch (_) {}
      }
    } else {
      // Status / shorts requests also search for short clips explicitly.
      const isStatus = STATUS_WORDS.test(normQuery(query));
      const shortExtra = isStatus ? [`${query} shorts`, `${query} short video`] : [`${query} official video`];
      const best = await pickVideo(query, 0, shortExtra);
      if (!best) {
        await conn.sendMessage(from, { text: 'No videos found!' }, { quoted: msg });
        return;
      }
      videoUrl = best.url;
      videoTitle = best.title;
      videoThumbnail = best.thumbnail;
      videoDetails = { seconds: Number(best.seconds || 0), views: Number(best.views || 0), author: best.channel || best.author?.name || best.author || '' };
    }

    const extra = [
      videoDetails.views ? ['Views', Number(videoDetails.views).toLocaleString()] : null,
      videoDetails.author ? ['Author', videoDetails.author] : null
    ].filter(Boolean);
    // The details card and the download start at the same moment (before, the download waited for the card).
    const cardJob = sendCardMessage(conn, from, msg, videoThumbnail || 'https://i.postimg.cc/y6GV9P3H/file-000000004c307206bc366893b817568c-(1).png',
      buildInfoCard('Video', '🎥', cleanName(videoTitle || 'Video', 'Video'), videoDetails.seconds, extra));
    try {
      // false = a normal playable VIDEO message (big files fall back to a document automatically).
      await runVideoDownload(conn, from, msg, { videoUrl, videoTitle, query }, false);
    } finally { await cardJob.catch(() => {}); }
  } catch (error) {
    console.error('Video error:', error);
    await reportFail(conn, from, msg, error, 'Video');
  }
}

async function yt(conn, from, msg, args, q) {
  try {
    if (!q) return await conn.sendMessage(from, { text: '❌ Send a YouTube link or name with .yt' }, { quoted: msg });
    await conn.sendMessage(from, { react: { text: '▶️', key: msg.key } }).catch(() => {});
    const { videoUrl, vid } = await resolveYt(q);
    const title = cleanName(vid.title || 'YouTube Video', 'YouTube Video');
    const result = await getVideoBuffer(videoUrl);
    const video = result?.buffer;
    if (!video) throw new Error('video unavailable');
    await conn.sendMessage(from, { video, mimetype: 'video/mp4', fileName: `${title}.mp4`, caption: `🎬 ${title}\n${FOOTER}` }, { quoted: msg });
    await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
  } catch (err) {
    console.error('[DOWNLOAD:yt]', err?.message || err);
    await conn.sendMessage(from, { text: '❌ YouTube download failed. Send a public video link/name.' }, { quoted: msg }).catch(() => {});
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
  }
}


async function drama(conn, from, msg, args, q) {
  try {
    let query = String(q || args.join(' ') || '').trim();
    if (!query) {
      return await conn.sendMessage(from, {
        text: `❌ Use: .drama Humnasheen ep3\nOr: .drama2 Humnasheen ep3\n\n${FOOTER}`
      }, { quoted: msg });
    }
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    // "humnasheen 3" / "humnasheen episode 3" / "humnasheen ep03" all mean episode 3.
    const bare = query.match(/^(.*[^\d\s])\s+(\d{1,3})$/);
    if (bare && !/\b(ep|episode)\b/i.test(query) && !/^https?:/i.test(query)) query = `${bare[1]} ep${Number(bare[2])}`;
    console.log(`[DOWNLOAD:drama] Searching: ${query}`);
    await downloadLongVideo(conn, from, msg, query, { kind: 'Drama', minSec: 1500, emoji: '🎬', select: true, extraQueries: [`${query} full episode`, `${query} urdu drama full episode`] });
  } catch (err) {
    console.error('[DOWNLOAD:drama]', err?.message || err);
    await reportFail(conn, from, msg, err, 'Drama');
  }
}

async function pogo(conn, from, msg, args, q) {
  try {
    const query = String(q || args.join(' ') || '').trim();
    if (!query) {
      return await conn.sendMessage(from, {
        text: `🧸 Use: .pogo <cartoon name>\nExample: .pogo chhota bheem\n.pogo mighty raju ep5\n\n${FOOTER}`
      }, { quoted: msg });
    }
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    console.log(`[DOWNLOAD:pogo] Searching: ${query}`);
    // 10+ minutes = a real episode (not a clip / song / promo). Sent as a document, like .movie and .drama.
    await downloadLongVideo(conn, from, msg, query, {
      kind: 'Cartoon', minSec: 600, emoji: '🧸',
      extraQueries: [`${query} full episode`, `${query} pogo`]
    });
  } catch (err) {
    console.error('[DOWNLOAD:pogo]', err?.message || err);
    await reportFail(conn, from, msg, err, 'Pogo');
  }
}

// .yts <YouTube link>: downloads the video and sends it as a real VIDEO message (not a document).
async function ytsCommand(conn, from, msg, args, q) {
  try {
    const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const quotedText = quoted?.conversation || quoted?.extendedTextMessage?.text || '';
    const text = `${q || ''} ${(args || []).join(' ')} ${quotedText}`;
    const link = (text.match(/https?:\/\/[^\s<>]+/i) || [])[0] || '';
    const id = getYouTubeId(link);
    if (!id) {
      return await conn.sendMessage(from, { text: '▶️ Usage: .yts <YouTube link>\nExample: .yts https://youtu.be/xxxxxxxxxxx\n\nVideo normal video ki surat mein aayegi (document nahi).' }, { quoted: msg });
    }
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    const videoUrl = `https://www.youtube.com/watch?v=${id}`;
    let videoTitle = 'Video';
    let meta = null;
    try { meta = await yts({ videoId: id }); if (meta?.title) videoTitle = meta.title; } catch (_) {}
    await sendCardMessage(conn, from, msg, meta?.thumbnail || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      buildInfoCard('Video', '🎥', cleanName(videoTitle, 'Video'), Number(meta?.seconds || 0), meta?.author?.name ? [['Author', meta.author.name]] : []));
    // asDocument = false -> sent as a playable video message; the file is converted to H.264/AAC if needed.
    await runVideoDownload(conn, from, msg, { videoUrl, videoTitle, query: videoUrl }, false);
  } catch (err) {
    console.error('[DOWNLOAD:yts]', err?.message || err);
    await reportFail(conn, from, msg, err, 'YouTube video');
  }
}

async function play(conn, from, msg, args, q) {
  return song(conn, from, msg, args, q);
}

module.exports = {
  handleFormatReply,
  surah,
  movie,
  video,
  drama,
  pogo,
  yts: ytsCommand,
  song,
  play,
  DOWNLOAD_COMMANDS: ['surah', 'movie', 'movie2', 'video', 'drama', 'drama2', 'pogo', 'yts', 'song', 'song2', 'play', 'play2']
};
