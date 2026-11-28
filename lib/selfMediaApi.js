const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { ytdl } = require('./ytdlp');
const { updateBinary, hasCookies } = require('./ytdlp');
const alt = require('./altSources');

let ffmpegStaticPath = null;
try {
  const p = require('ffmpeg-static');
  if (p && fs.existsSync(p)) ffmpegStaticPath = p;
} catch (_) {}

// Pick an ffmpeg that really works (encodes a tiny test clip). A broken/crashing ffmpeg is what
// produces yt-dlp's "Postprocessing: libpostproc..." error, so a bad candidate is skipped.
let ffmpegChoice = null;   // { bin, flag } | { bin: null, flag: null }
async function pickFfmpeg() {
  if (ffmpegChoice) return ffmpegChoice;
  const cands = [];
  if (process.env.FFMPEG_PATH) cands.push({ bin: process.env.FFMPEG_PATH, flag: process.env.FFMPEG_PATH });
  if (ffmpegStaticPath) cands.push({ bin: ffmpegStaticPath, flag: ffmpegStaticPath });
  cands.push({ bin: 'ffmpeg', flag: null });   // system ffmpeg: yt-dlp finds it in PATH itself
  for (const c of cands) {
    const r = await runFfmpegWith(c.bin, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=5:duration=0.4', '-pix_fmt', 'yuv420p', '-f', 'null', '-'], 30000);
    if (r.ok) { ffmpegChoice = c; console.log('[media] ffmpeg ok:', c.bin); return c; }
    console.log('[media] ffmpeg rejected:', c.bin, String(r.err || '').split('\n').filter(Boolean).slice(-1)[0] || '');
  }
  ffmpegChoice = { bin: null, flag: null };
  console.log('[media] no working ffmpeg found');
  return ffmpegChoice;
}

// Leftover temp folders from crashed / restarted / killed downloads fill the disk over time and make later downloads
// fail ("works for a while, then everything fails"). Cleaned at start AND every 30 minutes. A folder is only removed
// when nothing inside it changed for 3 hours, so a running movie download is never touched.
function newestMtime(dir) {
  let newest = 0;
  try {
    newest = fs.statSync(dir).mtimeMs;
    for (const n of fs.readdirSync(dir)) {
      try { newest = Math.max(newest, fs.statSync(path.join(dir, n)).mtimeMs); } catch (_) {}
    }
  } catch (_) {}
  return newest;
}
function cleanStaleTemp() {
  try {
    const tmp = os.tmpdir();
    for (const n of fs.readdirSync(tmp)) {
      if (!/^sigma-(dl-|ck-)/.test(n)) continue;
      const full = path.join(tmp, n);
      try { if (Date.now() - newestMtime(full) > 3 * 60 * 60 * 1000) fs.removeSync(full); } catch (_) {}
    }
  } catch (_) {}
}
cleanStaleTemp();
setInterval(cleanStaleTemp, 30 * 60 * 1000).unref();

const MAX_BYTES = 100 * 1024 * 1024;
const TIMEOUT = 180000;
const CACHE_TTL = 10 * 60 * 1000;
const CACHE_MAX = 8;
const MAX_JOBS = Math.max(1, Number(process.env.MEDIA_CONCURRENCY || 2));

const lastGoodClient = { audio: null, video: null };
let ytBlockedUntil = 0;
let ytWasBlocked = false;   // set when YouTube bot-check hits; we stop hammering it for a while
const YT_BLOCK_MS = Math.max(1, Number(process.env.YT_BLOCK_MINUTES || 5)) * 60 * 1000;
function ytBlocked() { return Date.now() < ytBlockedUntil; }
const mediaCache = new Map();
const inflight = new Map();

// Small semaphore so several users cannot start a dozen heavy downloads at once.
let activeJobs = 0;
const waiting = [];
async function acquire() {
  if (activeJobs < MAX_JOBS) { activeJobs++; return; }
  await new Promise((resolve) => waiting.push(resolve));
  activeJobs++;
}
function release() {
  activeJobs--;
  const next = waiting.shift();
  if (next) next();
}

function safeName(value) {
  return String(value || 'media').replace(/[^a-z0-9._-]+/gi, '_').slice(0, 80) || 'media';
}

function cacheKey(url, kind, profileSet) {
  return `${kind}:${profileSet}:${String(url).trim()}`;
}

function pruneCache() {
  const now = Date.now();
  for (const [key, item] of mediaCache) {
    if (now - item.at > CACHE_TTL) mediaCache.delete(key);
  }
  while (mediaCache.size > CACHE_MAX) {
    const first = mediaCache.keys().next().value;
    if (first) mediaCache.delete(first); else break;
  }
}

function cloneResult(item) {
  return item ? { ...item, buffer: Buffer.from(item.buffer) } : item;
}

// Player clients are tried in order. The first one that works wins.
const CLIENTS = [
  // "tv + web_safari" together is the combo that clears YouTube's bot-check most often on server IPs.
  { name: 'tv_safari', extractorArgs: 'youtube:player_client=tv,web_safari' },
  { name: 'android_vr', extractorArgs: 'youtube:player_client=android_vr' },
  { name: 'default', extractorArgs: null },
  { name: 'tv_mweb', extractorArgs: 'youtube:player_client=tv,mweb' },
  { name: 'mweb', extractorArgs: 'youtube:player_client=mweb' },
  { name: 'web_safari', extractorArgs: 'youtube:player_client=web_safari' }
];

function videoFormat(maxHeight, maxMB, canMerge = true) {
  const h = Number(maxHeight) || 720;
  // Biggest video that still fits the WhatsApp size budget (video stream only, 7% margin for audio).
  // "<?" keeps formats whose size is unknown. A too-big 720p is skipped automatically -> next best resolution.
  const sz = maxMB ? `[filesize_approx<?${Math.floor(maxMB * 0.93)}M]` : '';
  // H.264 + AAC first: the only combo every WhatsApp can play without converting. VP9/AV1 are last resorts.
  const merge = [
    `bv*[vcodec^=avc][height<=${h}]${sz}+ba[acodec^=mp4a]`,
    `bv*[vcodec^=avc][height<=${h}]${sz}+ba[ext=m4a]`
  ];
  const muxed = [
    `best[ext=mp4][vcodec^=avc][acodec^=mp4a][height<=${h}]`,
    `best[ext=mp4][height<=${h}]`
  ];
  const rest = [`bv*[height<=${h}]${sz}+ba`, `best[height<=${h}]${sz}`, 'best'];
  // No working ffmpeg on this host => it cannot merge video+audio, so use single-file (muxed) formats first.
  return (canMerge ? [...merge, ...muxed, ...rest] : [...muxed, `best[height<=${h}]`, 'best']).join('/');
}

// Small AAC stream (~3-5 MB per song) = fastest possible audio download.
const AUDIO_FORMAT = 'ba[ext=m4a][abr<=130]/ba[ext=m4a]/ba[abr<=130]/ba/best';

function runFfmpegWith(bin, args, timeoutMs, watch = null) {
  return new Promise((resolve) => {
    let err = '';
    let c;
    try { c = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] }); }
    catch (e) { return resolve({ ok: false, missing: true, err: String(e.message) }); }
    const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch (_) {} }, timeoutMs);
    // Optional stall watchdog: kill ffmpeg when its output directory stops growing.
    let w = null;
    if (watch?.stallDir) {
      const limit = Math.max(20000, watch.stallMs || Number(process.env.DL_STALL_SECONDS || 120) * 1000);
      const sig = () => { try { return fs.readdirSync(watch.stallDir).map((n) => { const st = fs.statSync(path.join(watch.stallDir, n)); return `${st.size}`; }).join(','); } catch (_) { return ''; } };
      let last = sig(); let at = Date.now();
      w = setInterval(() => {
        const cur = sig();
        if (cur !== last) { last = cur; at = Date.now(); }
        else if (Date.now() - at > limit + 60000) { err += '\nstalled (no progress)'; try { c.kill('SIGKILL'); } catch (_) {} }
      }, 5000);
    }
    c.stderr.on('data', (d) => { if (err.length < 100000) err += d; });
    c.on('error', (e) => { clearTimeout(t); if (w) clearInterval(w); resolve({ ok: false, missing: e.code === 'ENOENT', err: String(e.message) }); });
    c.on('close', (code) => { clearTimeout(t); if (w) clearInterval(w); resolve({ ok: code === 0, err }); });
  });
}

async function runFfmpeg(args, timeoutMs) {
  const ff = await pickFfmpeg();
  if (!ff.bin) return { ok: false, missing: true, err: 'no ffmpeg' };
  return runFfmpegWith(ff.bin, args, timeoutMs);
}

// Make sure the file is H.264 + AAC in an .mp4 so WhatsApp can open it.
async function ensureWhatsAppCompatible(info) {
  try {
    const probe = await runFfmpeg(['-hide_banner', '-i', info.file], 30000);
    if (probe.missing) return info;
    const v = (probe.err.match(/Video: (\w+)/) || [])[1];
    const a = (probe.err.match(/Audio: (\w+)/) || [])[1];
    const vOk = v === 'h264';
    const aOk = !a || a === 'aac';
    if (vOk && aOk && info.ext === 'mp4') return info;

    const out = path.join(info.dir, 'compat.mp4');
    const args = ['-y', '-i', info.file];
    if (vOk) args.push('-c:v', 'copy');
    else args.push('-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p');
    if (a) { if (aOk) args.push('-c:a', 'copy'); else args.push('-c:a', 'aac', '-b:a', '128k'); }
    args.push('-movflags', '+faststart', out);

    const r = await runFfmpeg(args, 60 * 60 * 1000);
    if (r.ok && fs.existsSync(out) && fs.statSync(out).size > 4096) {
      await fs.remove(info.file).catch(() => {});
      return { ...info, file: out, ext: 'mp4' };
    }
    console.log('[media] compat convert failed:', String(r.err).split('\n').slice(-2).join(' '));
  } catch (e) {
    console.log('[media] compat check skipped:', e.message);
  }
  return info;
}

let ariaChecked = null;
function hasAria() {
  if (ariaChecked) return ariaChecked;
  ariaChecked = new Promise((resolve) => {
    try {
      const c = spawn('aria2c', ['--version'], { stdio: 'ignore' });
      c.on('error', () => resolve(false));
      c.on('close', (code) => resolve(code === 0));
    } catch (_) { resolve(false); }
  });
  return ariaChecked;
}

function isYoutube(url) { return /youtube\.com|youtu\.be/i.test(String(url)); }

async function runProfile(url, kind, client, o) {
  if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('Invalid media URL');
  const dir = path.join(os.tmpdir(), `sigma-dl-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`);
  await fs.ensureDir(dir);

  const ff = await pickFfmpeg();
  const args = {
    noWarnings: true,
    noPlaylist: true,
    noCheckCertificates: true,
    forceIpv4: true,           // YouTube trusts IPv4 server IPs more than IPv6 ones
    output: path.join(dir, '%(id)s.%(ext)s'),
    format: o.format || (kind === 'audio' ? AUDIO_FORMAT : videoFormat(o.maxHeight, o.maxMB, !!ff.bin)),
    jsRuntimes: 'node',
    remoteComponents: 'ejs:github',
    concurrentFragments: o.fragments || 16,
    httpChunkSize: '10M',      // avoids YouTube's single-connection throttling
    throttledRate: '100K',     // was 300K: on slower hosts that restarted the download over and over until it failed
    bufferSize: '1M',
    retries: 3,
    fragmentRetries: 3,
    socketTimeout: 25,
    ...(o.aria ? { downloader: 'aria2c', downloaderArgs: 'aria2c:-x16 -s16 -k1M --summary-interval=0 --file-allocation=none --auto-save-interval=10 --max-tries=5 --retry-wait=2 --timeout=30' } : {}),
    ...(kind === 'video' ? { mergeOutputFormat: 'mp4' } : {}),
    ...(o.maxMB ? { maxFilesize: `${o.maxMB}M` } : {}),
    ...(ff.flag ? { ffmpegLocation: ff.flag } : {})
  };
  if (client.extractorArgs && isYoutube(url)) args.extractorArgs = client.extractorArgs;
  // The JS-challenge solver is only needed for YouTube; skipping it removes a network round trip on other sites.
  if (!isYoutube(url)) { delete args.jsRuntimes; delete args.remoteComponents; args.geoBypassCountry = process.env.GEO_COUNTRY || 'PK'; }

  try {
    try {
      await ytdl(url, args, { timeout: o.timeout || TIMEOUT, killSignal: 'SIGKILL', signal: o.signal, stallDir: dir, stallMs: o.stallMs });
    } catch (ppErr) {
      // ffmpeg post-processing (merge / m3u8 fix) failed: retry once without the fix-up step,
      // our own ffmpeg step below makes the file WhatsApp-safe anyway.
      if (!/Postprocessing|libpostproc|ffmpeg/i.test(String(ppErr?.message || ''))) throw ppErr;
      console.log('[media] postprocessing failed, retrying without fixup');
      await fs.emptyDir(dir).catch(() => {});
      await ytdl(url, { ...args, fixup: 'never' }, { timeout: o.timeout || TIMEOUT, killSignal: 'SIGKILL', signal: o.signal, stallDir: dir, stallMs: o.stallMs });
    }
    const files = (await fs.readdir(dir))
      .filter((n) => !/\.(part|ytdl|temp)$/i.test(n))
      .map((n) => path.join(dir, n))
      .filter((f) => fs.statSync(f).isFile())
      .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
    if (!files.length) throw new Error(`No ${kind} file was produced (file too large or unavailable)`);
    let cur = {
      file: files[0],
      dir,
      ext: path.extname(files[0]).slice(1).toLowerCase() || (kind === 'audio' ? 'm4a' : 'mp4')
    };
    if (fs.statSync(cur.file).size < 4096) throw new Error(`${kind} file is empty`);
    // noCompat: the file is sent as a document, so any container works; skipping a re-encode of a
    // 2-hour movie saves many minutes and avoids ffmpeg failures.
    if (kind === 'video' && !o.noCompat) cur = await ensureWhatsAppCompatible(cur);
    const file = cur.file;
    const size = fs.statSync(file).size;
    const ext = cur.ext;
    return {
      file,
      dir,
      ext,
      size,
      title: safeName(path.basename(file, path.extname(file))),
      profile: client.name,
      cleanup: () => fs.remove(dir).catch(() => {})
    };
  } catch (err) {
    await fs.remove(dir).catch(() => {});
    throw err;
  }
}

const BOT_CHECK = /not a bot|confirm you.re not|--cookies/i;

function friendly(err) {
  const msg = String(err?.message || err || '');
  if (BOT_CHECK.test(msg)) {
    const e = new Error(hasCookies()
      ? 'YouTube ne cookies bhi reject kar di. Nayi cookies.txt export karke YT_COOKIES_B64 update karo.'
      : 'YouTube ne server ko bot samajh kar block kiya. Fix: YouTube cookies set karo (YT_COOKIES_B64 ya cookies.txt).');
    e.botCheck = true;
    return e;
  }
  if (/No video formats found|Unable to extract|Unsupported URL/i.test(msg)) return new Error('Is source par video formats nahi mile (geo-block ya source kharab).');
  if (/Postprocessing|libpostproc|ffmpeg/i.test(msg)) return new Error('Server par ffmpeg theek nahi chal raha.');
  return err;
}

// Dailymotion without yt-dlp's extractor: read the player metadata ourselves and let ffmpeg copy the HLS stream.
async function downloadDailymotionDirect(url, o = {}) {
  const id = alt.dailymotionId(url);
  if (!id) throw new Error('Invalid Dailymotion URL');
  const ff = await pickFfmpeg();
  if (!ff.bin) throw new Error('Server par ffmpeg theek nahi chal raha.');
  const st = await alt.getDailymotionStream(id);
  const variant = await alt.pickHlsVariant(st.m3u8, Number(o.maxHeight) || 480);
  const dir = path.join(os.tmpdir(), `sigma-dl-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`);
  await fs.ensureDir(dir);
  const out = path.join(dir, `${id}.mp4`);
  const args = [
    '-y', '-loglevel', 'error',
    '-headers', `Referer: ${alt.DM_BASE}/\r\nOrigin: ${alt.DM_BASE}\r\nUser-Agent: ${alt.UA}\r\n`,
    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '8', '-rw_timeout', '30000000',
    '-i', variant, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', out
  ];
  const r = await runFfmpegWith(ff.bin, args, o.timeout || 30 * 60 * 1000, { stallDir: dir, stallMs: o.stallMs });
  if (!r.ok || !fs.existsSync(out) || fs.statSync(out).size < 4096) {
    await fs.remove(dir).catch(() => {});
    throw new Error('Dailymotion stream download failed');
  }
  let cur = o.noCompat ? { file: out, dir, ext: 'mp4' } : await ensureWhatsAppCompatible({ file: out, dir, ext: 'mp4' });
  const size = fs.statSync(cur.file).size;
  if (o.maxMB && size > o.maxMB * 1048576) {
    await fs.remove(dir).catch(() => {});
    throw new Error(`File is ${(size / 1048576).toFixed(0)}MB, above the ${o.maxMB}MB limit`);
  }
  return { file: cur.file, dir, ext: cur.ext, size, title: safeName(st.title || id), profile: 'dm-direct', cleanup: () => fs.remove(dir).catch(() => {}) };
}

const FATAL = /Video unavailable|Private video|has been removed|not available in your country|Sign in to confirm your age|copyright/i;

// True when retrying the same video at another quality cannot help (blocked, removed, private, geo-blocked...).
function isHardFail(err) {
  const msg = String(err?.message || err || '');
  return !!(err?.botCheck || err?.explicit || FATAL.test(msg) || BOT_CHECK.test(msg) || /\bbot\b|blocked|formats nahi/i.test(msg));
}

// Run several clients at the same time (audio only: tiny files). First success wins, the others are killed.
async function raceClients(url, kind, group, o) {
  const ctrls = group.map(() => new AbortController());
  const runs = group.map((client, i) =>
    runProfile(url, kind, client, { ...o, aria: false, signal: ctrls[i].signal }).then((r) => ({ r, i, client })));
  let win;
  try {
    win = await Promise.any(runs);
  } catch (agg) {
    const errs = agg.errors || [agg];
    const fatal = errs.find((e) => FATAL.test(e?.message || ''));
    throw fatal || errs.find((e) => e?.message !== 'aborted') || errs[0];
  }
  ctrls.forEach((c, j) => { if (j !== win.i) c.abort(); });
  runs.forEach((p, j) => { if (j !== win.i) p.then((x) => x.r.cleanup()).catch(() => {}); });
  lastGoodClient[kind] = win.client.name;
  ytWasBlocked = false;
  return win.r;
}

// Download to a temp FILE (good for big movies/dramas: no RAM spike).
// Caller must call result.cleanup() after sending.
async function downloadToFile(url, kind = 'video', o = {}) {
  if (/dailymotion\.com/i.test(String(url)) && kind === 'video') {
    try {
      return await downloadToFileCore(url, kind, o);
    } catch (e1) {
      console.log('[media] yt-dlp failed on Dailymotion, trying direct stream:', e1?.message || e1);
      await acquire();
      try { return await downloadDailymotionDirect(url, o); }
      catch (e2) { throw e2.explicit ? e2 : friendly(e1); }
      finally { release(); }
    }
  }
  return downloadToFileCore(url, kind, o);
}

async function downloadToFileCore(url, kind = 'video', o = {}) {
  const yt = isYoutube(url);
  if (yt && ytBlocked()) throw friendly(new Error('Sign in to confirm you\u2019re not a bot (cached block)'));
  await acquire();
  try {
    let lastError;
    const aria = kind === 'video' && (await hasAria()) && !process.env.NO_ARIA;
    const raceSize = kind === 'audio' && yt ? 2 : 1;
    // A stalled download means this connection/video is bad, not that one player client is: after 2 stalls
    // stop cycling through every client (that wasted many minutes) and let the caller try another source.
    let stalls = 0;
    const MAX_STALLS = 2;
    const noteStall = (e) => { if (e && e.__stallCounted) return stalls >= MAX_STALLS; if (e && /stalled \(no download progress\)|stalled \(no progress\)/i.test(String(e?.message || ''))) { stalls++; e.__stallCounted = true; } return stalls >= MAX_STALLS; };
    for (let round = 0; round < 2; round++) {
      // Other sites (Dailymotion, SoundCloud...) have no 'client' concept: one plain attempt is enough.
      let ordered = yt ? [...CLIENTS] : [CLIENTS.find((c) => c.name === 'default')];
      if (yt && ytWasBlocked) ordered = ordered.slice(0, 3);   // light probe after a block
      const good = lastGoodClient[kind];
      if (good) ordered.sort((x, y) => (y.name === good) - (x.name === good));
      for (let idx = 0; idx < ordered.length; idx += raceSize) {
        const group = ordered.slice(idx, idx + raceSize);
        try {
          if (group.length > 1) return await raceClients(url, kind, group, o);
          const client = group[0];
          try {
            const res = await runProfile(url, kind, client, { ...o, aria });
            lastGoodClient[kind] = client.name;
            if (yt) ytWasBlocked = false;
            return res;
          } catch (err) {
            lastError = err;
            if (FATAL.test(err.message)) throw err;
            if (noteStall(err)) throw friendly(err);
            // aria2c can fail where the built-in downloader works: retry same client without it.
            if (aria) {
              const res = await runProfile(url, kind, client, { ...o, aria: false });
              lastGoodClient[kind] = client.name;
              return res;
            }
          }
        } catch (err) {
          lastError = err;
          if (FATAL.test(err.message)) throw err;
          if (stalls >= MAX_STALLS || noteStall(err) ) throw friendly(err);
        }
      }
      // Every client failed. A bot-check is about the server IP (a newer yt-dlp cannot fix it): stop at once.
      // Anything else: YouTube probably changed something, so pull the newest yt-dlp once and retry.
      if (round === 0) {
        if (BOT_CHECK.test(String(lastError?.message || ''))) break;
        if (stalls > 0) break;   // slow/dead connection: a newer yt-dlp will not fix it
        const updated = await updateBinary().catch(() => false);
        if (!updated) break;
      }
    }
    if (yt && BOT_CHECK.test(String(lastError?.message || ''))) { ytBlockedUntil = Date.now() + YT_BLOCK_MS; ytWasBlocked = true; }
    throw friendly(lastError) || new Error('media download failed');
  } finally {
    release();
  }
}

async function downloadFast(url, kind, profileSet = 'default', o = {}) {
  const key = cacheKey(url, kind, profileSet);
  pruneCache();

  const cached = mediaCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cloneResult(cached.value);
  if (inflight.has(key)) return cloneResult(await inflight.get(key));

  const job = (async () => {
    const r = await downloadToFile(url, kind, o);
    try {
      if (r.size > MAX_BYTES) throw new Error(`${kind} file is larger than 100 MB`);
      const buffer = await fs.readFile(r.file);
      const result = { buffer, ext: r.ext, title: r.title, size: r.size, profile: r.profile };
      mediaCache.set(key, { at: Date.now(), value: result });
      pruneCache();
      return result;
    } finally {
      await r.cleanup();
    }
  })();

  inflight.set(key, job);
  try {
    return cloneResult(await job);
  } finally {
    inflight.delete(key);
  }
}

async function downloadAudio(url) { return downloadFast(url, 'audio', 'song'); }
async function downloadVideo(url) { return downloadFast(url, 'video', 'default', { maxHeight: 480 }); }
async function downloadDramaVideo(url) { return downloadFast(url, 'video', 'drama', { maxHeight: 480 }); }
async function downloadIslamicVideo(url) { return downloadFast(url, 'video', 'islamic', { maxHeight: 360 }); }

// YouTube search through yt-dlp (fallback when yt-search is blocked).
async function searchYoutube(query, count = 8) {
  const data = await ytdl(`ytsearch${count}:${query}`, {
    dumpSingleJson: true,
    flatPlaylist: true,
    noWarnings: true,
    noCheckCertificates: true
  }, { timeout: 45000, killSignal: 'SIGKILL' });
  return (data?.entries || []).filter((e) => e && e.id).map((e) => ({
    title: e.title || '',
    url: `https://www.youtube.com/watch?v=${e.id}`,
    seconds: Number(e.duration || 0),
    views: Number(e.view_count || 0),
    channel: e.channel || e.uploader || '',
    thumbnail: e.thumbnails?.[e.thumbnails.length - 1]?.url || `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`
  }));
}

function nameTokens(q) {
  return String(q || '').toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/)
    .filter((t) => t.length > 1 && !['official', 'video', 'song', 'audio', 'lyrical', 'lyrics', 'full', 'hd', 'new', 'the'].includes(t));
}

// SoundCloud backup for songs (works from server IPs). Picks a result whose title matches the request.
async function downloadFromSoundcloud(query) {
  const data = await ytdl(`scsearch10:${query}`, {
    dumpSingleJson: true, flatPlaylist: true, noWarnings: true, noCheckCertificates: true, forceIpv4: true
  }, { timeout: 45000, killSignal: 'SIGKILL' });
  const toks = nameTokens(query);
  const cands = (data?.entries || [])
    .map((e) => ({ url: e.webpage_url || e.url, title: String(e.title || ''), seconds: Number(e.duration || 0) }))
    .filter((e) => /^https?:\/\//.test(e.url || '') && (!e.seconds || (e.seconds >= 60 && e.seconds <= 900)))
    .map((e) => {
      const t = e.title.toLowerCase();
      const hit = toks.length ? toks.filter((x) => t.includes(x)).length / toks.length : 0;
      return { ...e, hit };
    })
    .filter((e) => e.hit >= 0.5)
    .sort((a, b) => b.hit - a.hit);
  if (!cands.length) throw new Error('SoundCloud: no matching track');
  let lastErr;
  for (const c of cands.slice(0, 2)) {
    try {
      const r = await downloadFast(c.url, 'audio', 'sc', { format: 'ba[ext=mp3]/ba[acodec=mp3]/ba[protocol^=http]/ba[ext=m4a]/ba/best', fragments: 16 });
      return { ...r, title: '' };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('SoundCloud download failed');
}

function clearCache() {
  mediaCache.clear();
}

module.exports = {
  downloadAudio,
  downloadVideo,
  downloadDramaVideo,
  downloadIslamicVideo,
  downloadToFile,
  isHardFail,
  downloadFromSoundcloud,
  ytBlocked,
  searchYoutube,
  clearCache,
  MAX_BYTES,
  TIMEOUT,
  CACHE_TTL
};
