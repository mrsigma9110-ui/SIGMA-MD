// Drop-in replacement for `youtube-dl-exec`.
// Problem it fixes: youtube-dl-exec runs the *python* yt-dlp script, which dies with
//   env: 'python3': No such file or directory
// on hosts without Python. This module uses a standalone yt-dlp binary (no Python
// needed), downloads it automatically on first start, keeps it fresh, and only falls
// back to the python script if the standalone binary cannot run on this machine.
//
// Same call style as before:  await ytdl(url, { format: '...', output: '...' }, { timeout, killSignal })

const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { spawn } = require('child_process');

const BIN_DIR = process.env.YTDLP_DIR || path.join(__dirname, '..', 'bin');
const BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/';
const MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000; // refresh binary every 2 days (YouTube breaks old versions)
const UPDATE_COOLDOWN_MS = 30 * 60 * 1000;

let resolved = null;          // { cmd, pre }
let resolving = null;
let lastUpdateAt = 0;
let updating = null;

function assetName() {
  const p = process.platform;
  const a = process.arch;
  if (p === 'win32') return 'yt-dlp.exe';
  if (p === 'darwin') return 'yt-dlp_macos';
  if (p === 'linux') {
    if (a === 'x64') return 'yt-dlp_linux';
    if (a === 'arm64') return 'yt-dlp_linux_aarch64';
    if (a === 'arm') return 'yt-dlp_linux_armv7l';
  }
  return null; // android/termux, musl-only etc. -> python script / system binary
}

function run(cmd, args, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    let child;
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ ok: false, out: '', err: String(e.message || e) }); }
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    const finish = (ok) => { if (done) return; done = true; clearTimeout(t); resolve({ ok, out, err }); };
    child.on('error', (e) => { err += String(e.message || e); finish(false); });
    child.on('close', (code) => finish(code === 0));
  });
}

async function probe(cmd, pre = []) {
  const r = await run(cmd, [...pre, '--version']);
  return r.ok && /\d{4}\.\d{1,2}\.\d{1,2}/.test(r.out) ? r.out.trim() : null;
}

async function downloadTo(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  const res = await axios.get(url, {
    responseType: 'stream',
    timeout: 180000,
    maxRedirects: 8,
    headers: { 'User-Agent': 'sigma-md' }
  });
  await new Promise((resolve, reject) => {
    const w = fs.createWriteStream(tmp);
    res.data.pipe(w);
    w.on('finish', resolve);
    w.on('error', reject);
    res.data.on('error', reject);
  });
  if (fs.statSync(tmp).size < 100000) { fs.unlinkSync(tmp); throw new Error('yt-dlp download too small'); }
  try { fs.chmodSync(tmp, 0o755); } catch (_) {}
  fs.renameSync(tmp, dest);
}

function binPath(name) { return path.join(BIN_DIR, name); }

async function resolveBinary(force = false) {
  // 1) explicit override
  if (process.env.YTDLP_PATH && await probe(process.env.YTDLP_PATH)) {
    return { cmd: process.env.YTDLP_PATH, pre: [] };
  }

  // 2) standalone binary in ./bin (download if missing / stale / forced)
  const asset = assetName();
  if (asset) {
    const file = binPath(asset);
    const exists = fs.existsSync(file);
    const stale = exists && Date.now() - fs.statSync(file).mtimeMs > MAX_AGE_MS;
    if (!exists || force || stale) {
      try { await downloadTo(BASE + asset, file); }
      catch (e) { console.log('[ytdlp] binary download failed:', e.message); }
    }
    if (fs.existsSync(file) && await probe(file)) return { cmd: file, pre: [] };
  }

  // 3) yt-dlp already installed on the system
  if (await probe('yt-dlp')) return { cmd: 'yt-dlp', pre: [] };

  // 4) python zipapp (only if python exists)
  for (const py of ['python3', 'python']) {
    const script = binPath('yt-dlp.py');
    if (!(await run(py, ['--version'])).ok) continue;
    if (!fs.existsSync(script) || force) {
      try { await downloadTo(BASE + 'yt-dlp', script); }
      catch (e) { console.log('[ytdlp] script download failed:', e.message); }
    }
    if (fs.existsSync(script) && await probe(py, [script])) return { cmd: py, pre: [script] };
  }

  throw new Error(
    'yt-dlp engine unavailable (no standalone binary, no python). ' +
    'Termux: run "pkg install python yt-dlp ffmpeg". Or set YTDLP_PATH to a yt-dlp binary.'
  );
}

async function ensureBinary() {
  if (resolved) return resolved;
  if (!resolving) {
    resolving = resolveBinary().then((r) => { resolved = r; return r; })
      .finally(() => { resolving = null; });
  }
  return resolving;
}

// Re-download the newest yt-dlp (used automatically when YouTube extraction breaks).
async function updateBinary() {
  if (Date.now() - lastUpdateAt < UPDATE_COOLDOWN_MS) return false;
  lastUpdateAt = Date.now();
  if (!updating) {
    updating = resolveBinary(true).then((r) => { resolved = r; return true; })
      .catch(() => false).finally(() => { updating = null; });
  }
  return updating;
}

const DROP_FLAGS = new Set(['noCallHome', 'callHome']); // removed in modern yt-dlp
const OPTIONAL_FLAGS = ['jsRuntimes', 'remoteComponents'];  // missing in old yt-dlp builds

function toArgs(flags) {
  const out = [];
  for (const [k, v] of Object.entries(flags || {})) {
    if (v === undefined || v === null || DROP_FLAGS.has(k)) continue;
    const name = '--' + k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
    if (v === true) out.push(name);
    else if (v === false) out.push(name.replace(/^--/, '--no-'));
    else if (Array.isArray(v)) v.forEach((x) => out.push(name, String(x)));
    else out.push(name, String(v));
  }
  return out;
}

// Kill the whole process group: the standalone yt-dlp binary runs its worker as a child process.
function killTree(child, signal = 'SIGKILL') {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch (_) {
    try { child.kill(signal); } catch (_) {}
  }
}

// Progress signature of a download directory: total bytes + newest mtime. aria2c pre-allocates the full file
// (size never changes) but its writes still bump the mtime, so both together detect real activity.
function dirSignature(dir) {
  let bytes = 0;
  let newest = 0;
  try {
    for (const n of fs.readdirSync(dir)) {
      try {
        const st = fs.statSync(path.join(dir, n));
        if (!st.isFile()) continue;
        bytes += st.size;
        if (st.mtimeMs > newest) newest = st.mtimeMs;
      } catch (_) {}
    }
  } catch (_) {}
  return `${bytes}:${Math.floor(newest / 1000)}`;
}

const STALL_MS = Math.max(20000, Number(process.env.DL_STALL_SECONDS || 120) * 1000);

function execOnce(bin, url, flags, opts) {
  return new Promise((resolve, reject) => {
    const args = [...bin.pre, ...toArgs(flags), '--', url];
    const child = spawn(bin.cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let out = '';
    let err = '';
    let killed = false;
    let aborted = false;
    if (opts.signal) {
      const onAbort = () => { aborted = true; killTree(child); };
      if (opts.signal.aborted) onAbort(); else opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = opts.timeout
      ? setTimeout(() => { killed = true; killTree(child, opts.killSignal || 'SIGKILL'); }, opts.timeout)
      : null;
    // Stall watchdog: a long movie may legitimately take an hour, but a download whose files stop changing
    // for STALL_MS is dead (throttled / dropped connection) and is killed early so the next source can start.
    let stallTimer = null;
    let stalled = false;
    if (opts.stallDir) {
      const stallMs = opts.stallMs || STALL_MS;
      let lastSig = dirSignature(opts.stallDir);
      let lastChange = Date.now();
      let sawFile = false;
      stallTimer = setInterval(() => {
        const sig = dirSignature(opts.stallDir);
        if (sig !== lastSig) { lastSig = sig; lastChange = Date.now(); sawFile = true; return; }
        // Before the first byte yt-dlp is extracting (YouTube JS challenge etc.): allow extra time.
        const limit = sawFile ? stallMs : stallMs + 120000;
        if (Date.now() - lastChange > limit) { stalled = true; killTree(child, 'SIGKILL'); }
      }, 5000);
    }
    child.stdout.on('data', (d) => { if (out.length < 50 * 1024 * 1024) out += d; });
    child.stderr.on('data', (d) => { if (err.length < 200000) err += d; });
    child.on('error', (e) => { if (timer) clearTimeout(timer); if (stallTimer) clearInterval(stallTimer); reject(e); });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (stallTimer) clearInterval(stallTimer);
      if (aborted) return reject(new Error('aborted'));
      if (stalled) return reject(new Error('yt-dlp stalled (no download progress)'));
      if (killed) return reject(new Error('yt-dlp timed out'));
      if (code !== 0) {
        const lines = err.split('\n').map((s) => s.trim()).filter(Boolean);
        const errLine = [...lines].reverse().find((l) => /^ERROR/i.test(l)) || lines.slice(-2).join(' ') || `exit ${code}`;
        const e = new Error(errLine.replace(/^ERROR:\s*/i, '').slice(0, 400));
        e.stderr = err;
        return reject(e);
      }
      const text = out.trim();
      if ((flags.dumpSingleJson || flags.dumpJson) && text) {
        try { return resolve(JSON.parse(flags.dumpJson ? text.split('\n')[0] : text)); } catch (_) {}
      }
      resolve(text);
    });
  });
}

let envCookiePath = null;
function cookiesFromEnv() {
  if (envCookiePath && fs.existsSync(envCookiePath)) return envCookiePath;
  let text = '';
  try {
    if (process.env.YT_COOKIES_B64) text = Buffer.from(process.env.YT_COOKIES_B64.trim(), 'base64').toString('utf8');
    else if (process.env.YT_COOKIES_TEXT) text = process.env.YT_COOKIES_TEXT.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
  } catch (_) {}
  if (!text || !/youtube\.com|google\.com/i.test(text)) return null;
  if (!/^# (Netscape )?HTTP Cookie File/m.test(text)) text = '# Netscape HTTP Cookie File\n' + text;
  try {
    // yt-dlp rewrites its cookie file, so give it a private copy.
    envCookiePath = path.join(require('os').tmpdir(), `sigma-yt-cookies-${process.pid}.txt`);
    fs.writeFileSync(envCookiePath, text, { mode: 0o600 });
    return envCookiePath;
  } catch (_) { return null; }
}

function cookieFlags() {
  const flags = {};
  const file = [process.env.YT_COOKIES, cookiesFromEnv(), path.join(__dirname, '..', 'cookies.txt')]
    .find((f) => f && fs.existsSync(f));
  if (file) flags.cookies = file;
  if (process.env.YT_PROXY) flags.proxy = process.env.YT_PROXY;
  return flags;
}

function hasCookies() { return !!cookieFlags().cookies; }

// yt-dlp REWRITES its cookie file when it finishes. With 2+ downloads running at once (movie + drama, or the
// audio client race) they overwrite the same cookies.txt at the same time and corrupt it, so the login that worked
// an hour ago suddenly "fails". Every run now gets its own private copy, deleted afterwards.
function privateCookieCopy(src) {
  try {
    const dst = path.join(require('os').tmpdir(), `sigma-ck-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
    fs.copyFileSync(src, dst);
    try { fs.chmodSync(dst, 0o600); } catch (_) {}
    return dst;
  } catch (_) { return null; }
}

async function ytdl(url, flags = {}, opts = {}) {
  const bin = await ensureBinary();
  const base = { ...cookieFlags(), ...flags };
  let cookieCopy = null;
  if (base.cookies) {
    cookieCopy = privateCookieCopy(base.cookies);
    if (cookieCopy) base.cookies = cookieCopy;
  }
  if (base.jsRuntimes === 'node') base.jsRuntimes = `node:${process.execPath}`;
  try {
    try {
      return await execOnce(bin, url, base, opts);
    } catch (err) {
      const msg = `${err.message}\n${err.stderr || ''}`;
      if (/no such option|unrecognized arguments|unknown option/i.test(msg)) {
        const slim = { ...base };
        OPTIONAL_FLAGS.forEach((k) => delete slim[k]);
        return await execOnce(bin, url, slim, opts);
      }
      throw err;
    }
  } finally {
    if (cookieCopy) { try { fs.unlinkSync(cookieCopy); } catch (_) {} }
  }
}

// Start fetching the binary right away so the first command is already fast.
function warmup() { ensureBinary().then((b) => console.log('[ytdlp] engine ready:', path.basename(b.cmd))).catch((e) => console.log('[ytdlp]', e.message)); }
if (!process.env.YTDLP_NO_WARMUP) setImmediate(warmup);

// YouTube changes its player every few days and an old yt-dlp starts failing. The binary used to be refreshed only
// at startup or after a failure; a bot that stays online for days kept the stale one. Refresh it quietly every 12 h.
const REFRESH_MS = Math.max(1, Number(process.env.YTDLP_REFRESH_HOURS || 12)) * 3600 * 1000;
if (!process.env.YTDLP_NO_WARMUP) {
  const t = setInterval(() => {
    lastUpdateAt = 0;   // scheduled refresh ignores the failure cool-down
    updateBinary().then((ok) => { if (ok) console.log('[ytdlp] scheduled refresh done'); }).catch(() => {});
  }, REFRESH_MS);
  if (t.unref) t.unref();
}

module.exports = { ytdl, ensureBinary, updateBinary, toArgs, hasCookies };
module.exports.default = ytdl;
