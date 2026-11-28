const axios = require('axios');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');

let ytdl = null;
try { ytdl = require('./ytdlp').ytdl; } catch (_) {}
let ffmpegPath = null;
try { ffmpegPath = require('ffmpeg-static'); } catch (_) {}
let ruhend = null;
try { ruhend = require('ruhend-scraper'); } catch (_) {}
let selfMedia = null;
try { selfMedia = require('./selfMediaApi'); } catch (_) {}

const WEIRDDL = 'https://weirddl.sbs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const axiosInstance = axios.create({
  timeout: 25000,
  maxRedirects: 5,
  httpAgent: new http.Agent({ keepAlive: true, maxSockets: 10 }),
  httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 10 })
});

function looksLikeMedia(buf, contentType = '') {
  if (!buf || buf.length < 2500) return false;
  const type = String(contentType || '').toLowerCase();
  if (type.includes('text/html') || type.includes('text/plain')) return false;
  const head = buf.subarray(0, 16);
  const ascii = head.toString('utf8').toLowerCase();
  if (/^\s*(<html|<!doctype)/.test(ascii)) return false;
  if (type.includes('application/json') && /^\s*[{\[]/.test(ascii)) return false;
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) return true;
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return true;
  if (head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70) return true;
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true;
  if (head[0] === 0x4f && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53) return true;
  if (type.includes('audio') || type.includes('video') || type.includes('octet-stream')) return true;
  return buf.length > 12000;
}

function pickUrl(obj, depth = 0) {
  if (!obj || depth > 7) return '';
  if (typeof obj === 'string') {
    const s = obj.trim();
    if (/^https?:\/\//i.test(s) && !/youtube\.com\/watch|youtu\.be\//i.test(s)) return s;
    return '';
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = pickUrl(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  if (typeof obj === 'object') {
    for (const key of ['audio', 'mp3', 'video', 'mp4', 'downloadUrl', 'download_url', 'download', 'hd', 'url', 'link', 'result', 'data']) {
      if (obj[key] != null) {
        const found = pickUrl(obj[key], depth + 1);
        if (found) return found;
      }
    }
  }
  return '';
}

async function fetchBuffer(url, extraHeaders = {}) {
  const res = await axiosInstance.get(url, {
    responseType: 'arraybuffer',
    timeout: 120000,
    maxContentLength: 90 * 1024 * 1024,
    maxBodyLength: 90 * 1024 * 1024,
    headers: { 'User-Agent': UA, Accept: '*/*', Referer: 'https://www.youtube.com/', ...extraHeaders }
  });
  const buf = Buffer.from(res.data || []);
  const type = String(res.headers?.['content-type'] || '');
  if (!looksLikeMedia(buf, type)) throw new Error(`resolver returned ${type || 'non-media'} content`);
  return buf;
}

async function fetchBufferRetry(url, extraHeaders = {}, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fetchBuffer(url, extraHeaders); }
    catch (err) { last = err; }
  }
  throw last || new Error('media fetch failed');
}

async function weirdDlDownload(videoUrl) {
  const endpoint = `${WEIRDDL}/api/download?url=${encodeURIComponent(videoUrl)}`;
  const res = await axiosInstance.get(endpoint, {
    responseType: 'arraybuffer',
    timeout: 120000,
    maxContentLength: 90 * 1024 * 1024,
    maxBodyLength: 90 * 1024 * 1024,
    headers: { 'User-Agent': UA, Accept: 'video/mp4,audio/mpeg,audio/mp4,application/octet-stream,*/*' }
  });
  const buf = Buffer.from(res.data || []);
  const type = String(res.headers?.['content-type'] || '').toLowerCase();
  if (!looksLikeMedia(buf, type)) throw new Error(`WeirdDL returned ${type || 'non-media'} content`);
  if (buf.length < 8000) throw new Error('WeirdDL returned empty file');
  return { buffer: buf, contentType: type };
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('ffmpeg unavailable'));
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(err.split('\n').slice(-3).join(' ') || `ffmpeg exit ${code}`));
    });
  });
}

async function extractAudio(buffer) {
  const input = path.join(os.tmpdir(), `sigma-in-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp4`);
  const outMp3 = path.join(os.tmpdir(), `sigma-out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp3`);
  const outM4a = path.join(os.tmpdir(), `sigma-out-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.m4a`);
  await fs.writeFile(input, buffer);
  try {
    try {
      await runFfmpeg(['-y', '-i', input, '-vn', '-acodec', 'libmp3lame', '-b:a', '128k', outMp3]);
      const out = await fs.readFile(outMp3);
      if (out && out.length >= 4000) return { buffer: out, ext: 'mp3' };
    } catch (_) {}
    await runFfmpeg(['-y', '-i', input, '-vn', '-acodec', 'aac', '-b:a', '128k', '-movflags', '+faststart', outM4a]);
    const out = await fs.readFile(outM4a);
    if (!out || out.length < 4000) throw new Error('empty audio extract');
    return { buffer: out, ext: 'm4a' };
  } finally {
    fs.unlink(input).catch(() => {});
    fs.unlink(outMp3).catch(() => {});
    fs.unlink(outM4a).catch(() => {});
  }
}

async function downloadWithYtdlp(url, outputPath, format, extra = {}) {
  if (!ytdl) throw new Error('downloader unavailable');
  const args = {
    noWarnings: true,
    noPlaylist: true,
    noCallHome: true,
    noCheckCertificates: true,
    output: outputPath,
    format: format || 'best[ext=mp4]/best',
    jsRuntimes: 'node',
    remoteComponents: 'ejs:github',
    ...extra
  };
  if (ffmpegPath) args.ffmpegLocation = ffmpegPath;
  await ytdl(url, args, { timeout: 180000, killSignal: 'SIGKILL' });
  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 4096) {
    throw new Error('Downloader returned an empty file.');
  }
  return outputPath;
}

async function downloadAudioWithYtdlp(url) {
  if (!ytdl) throw new Error('downloader unavailable');
  const base = path.join(os.tmpdir(), `sigma-audio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const template = `${base}.%(ext)s`;
  const args = {
    noWarnings: true,
    noPlaylist: true,
    noCallHome: true,
    noCheckCertificates: true,
    output: template,
    format: 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best',
    preferFreeFormats: true,
    jsRuntimes: 'node',
    remoteComponents: 'ejs:github',
    ...(ffmpegPath ? { ffmpegLocation: ffmpegPath } : {})
  };
  await ytdl(url, args, { timeout: 180000, killSignal: 'SIGKILL' });
  const files = await fs.readdir(os.tmpdir());
  const matches = files
    .filter((name) => name.startsWith(path.basename(base) + '.'))
    .map((name) => path.join(os.tmpdir(), name))
    .filter((file) => fs.existsSync(file) && fs.statSync(file).size >= 4096);
  if (!matches.length) throw new Error('Audio downloader returned an empty file.');
  const file = matches.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
  const ext = path.extname(file).slice(1).toLowerCase() || 'm4a';
  return { file, ext };
}

async function fromRuhend(videoUrl, kind) {
  if (!ruhend) throw new Error('ruhend unavailable');
  const fn = kind === 'audio' ? (ruhend.ytmp3 || ruhend.yta) : (ruhend.ytmp4 || ruhend.ytv);
  if (typeof fn !== 'function') throw new Error('ruhend method missing');
  const data = await fn(videoUrl);
  const mediaUrl = kind === 'audio'
    ? (data?.audio || data?.result?.audio || pickUrl(data))
    : (data?.video || data?.result?.video || data?.mp4 || pickUrl(data));
  if (!mediaUrl) throw new Error('ruhend returned no url');
  try {
    const buffer = await fetchBuffer(mediaUrl);
    return { buffer, ext: kind === 'audio' ? 'mp3' : 'mp4', title: data?.title || '', url: '' };
  } catch (_) {
    return { buffer: null, ext: kind === 'audio' ? 'mp3' : 'mp4', title: data?.title || '', url: mediaUrl };
  }
}

async function getAudioBuffer(videoUrl) {
  const errors = [];

  // Local yt-dlp engine first: small m4a stream, fastest + most reliable.
  if (selfMedia?.downloadAudio) {
    try {
      const result = await selfMedia.downloadAudio(videoUrl);
      if (result?.buffer) return { buffer: result.buffer, ext: result.ext || 'm4a', title: '', url: '' };
    } catch (err) {
      errors.push(`self: ${err.message}`);
    }
  }

  try {
    const result = await fromRuhend(videoUrl, 'audio');
    if (result.buffer || result.url) return result;
  } catch (err) {
    errors.push(`ruhend: ${err.message}`);
  }

  try {
    const file = await weirdDlDownload(videoUrl);
    try {
      const audio = await extractAudio(file.buffer);
      return { buffer: audio.buffer, ext: audio.ext, title: '', url: '' };
    } catch (ffErr) {
      errors.push(`ffmpeg: ${ffErr.message}`);
      return { buffer: file.buffer, ext: 'mp4', title: '', url: '' };
    }
  } catch (err) {
    errors.push(`weirddl: ${err.message}`);
  }

  if (selfMedia?.downloadAudio) {
    try {
      const result = await selfMedia.downloadAudio(videoUrl);
      if (result?.buffer) return { buffer: result.buffer, ext: result.ext || 'm4a', title: result.title || '', url: '' };
    } catch (err) {
      errors.push(`self: ${err.message}`);
    }
  }

  try {
    const result = await downloadAudioWithYtdlp(videoUrl);
    const buffer = fs.readFileSync(result.file);
    fs.promises.unlink(result.file).catch(() => {});
    return { buffer, ext: result.ext || 'm4a', title: '', url: '' };
  } catch (err) {
    errors.push(`ytdlp: ${err.message}`);
  }

  throw new Error(errors.slice(0, 3).join(' | ') || 'audio download failed');
}

async function getVideoBuffer(videoUrl) {
  const errors = [];

  // Local yt-dlp engine first (python-free binary). Third-party APIs are only a fallback.
  if (selfMedia?.downloadVideo) {
    try {
      const result = await selfMedia.downloadVideo(videoUrl);
      if (result?.buffer) return { buffer: result.buffer, ext: result.ext || 'mp4', title: result.title || '', url: '', urls: [] };
    } catch (err) {
      errors.push(`local: ${err.message}`);
    }
  }

  // Keep the old resolvers only as a last-resort fallback for non-drama
  // callers that reach this shared helper.
  try {
    const result = await fromRuhend(videoUrl, 'video');
    if (result.buffer || result.url) return { ...result, urls: result.url ? [result.url] : [] };
  } catch (err) {
    errors.push(`ruhend: ${err.message}`);
  }

  try {
    const file = await weirdDlDownload(videoUrl);
    return { buffer: file.buffer, title: '', ext: 'mp4', url: '', urls: [] };
  } catch (err) {
    errors.push(`weirddl: ${err.message}`);
  }

  const temp = path.join(os.tmpdir(), `sigma-vid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp4`);
  try {
    await downloadWithYtdlp(
      videoUrl,
      temp,
      'best[ext=mp4][height<=360][acodec!=none][vcodec!=none]/best[ext=mp4][height<=480]/best[ext=mp4]/best',
      { extractorArgs: 'youtube:player_client=web_safari,android,web_embedded', concurrentFragments: 4 }
    );
    return { buffer: fs.readFileSync(temp), title: '', ext: 'mp4', url: '', urls: [] };
  } catch (err) {
    errors.push(`ytdlp: ${err.message}`);
  } finally {
    fs.promises.unlink(temp).catch(() => {});
  }

  throw new Error(errors.slice(0, 3).join(' | ') || 'video download failed');
}

async function getDramaBuffer(videoUrl) {
  // Drama gets one dedicated downloader path only. Do not cascade through
  // unrelated MP3/MP4 APIs for the same request. The self-media layer handles
  // a single profile at a time and only tries its fallback if needed.
  if (!selfMedia?.downloadDramaVideo) {
    throw new Error('Drama downloader is unavailable');
  }
  const result = await selfMedia.downloadDramaVideo(videoUrl);
  if (!result?.buffer || !result.buffer.length) {
    throw new Error('Drama video download failed');
  }
  return {
    buffer: result.buffer,
    ext: result.ext || 'mp4',
    title: result.title || '',
    url: '',
    urls: []
  };
}

async function getYoutubeStreams(videoUrl) {
  try {
    const result = await getVideoBuffer(videoUrl);
    return { title: result.title || '', audio: '', videos: result.urls || [], info: result };
  } catch (_) {
    return { title: '', audio: '', videos: [], info: null };
  }
}

module.exports = {
  UA,
  pickUrl,
  fetchBuffer,
  fetchBufferRetry,
  getAudioBuffer,
  getVideoBuffer,
  getDramaBuffer,
  getYoutubeStreams,
  looksLikeMedia,
  downloadWithYtdlp,
  downloadAudioWithYtdlp
};
