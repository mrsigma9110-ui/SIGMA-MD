// Backup sources used when YouTube blocks the server IP ("Sign in to confirm you're not a bot").
// Dailymotion's public API needs no key/login and is not bot-walled for server IPs.
const axios = require('axios');

const DM_BASE = process.env.DM_BASE || 'https://www.dailymotion.com';
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

async function searchDailymotion(query, limit = 15) {
  const res = await axios.get('https://api.dailymotion.com/videos', {
    params: {
      search: query,
      limit,
      sort: 'relevance',
      fields: 'id,title,duration,thumbnail_360_url,views_total,owner.screenname'
    },
    timeout: 15000,
    headers: { 'User-Agent': 'Mozilla/5.0' }
  });
  return (res.data?.list || []).map((v) => ({
    title: v.title || '',
    url: `https://www.dailymotion.com/video/${v.id}`,
    seconds: Number(v.duration || 0),
    views: Number(v.views_total || 0),
    thumbnail: v.thumbnail_360_url || '',
    channel: v['owner.screenname'] || '',
    source: 'dailymotion'
  })).filter((v) => v.title);
}

function dailymotionId(url) {
  const m = String(url || '').match(/dailymotion\.com\/(?:embed\/)?(?:video|swf\/video)\/([a-z0-9]+)/i);
  return m ? m[1] : null;
}

// The metadata endpoint now wants a warmed-up session (cookies from the home page).
async function dmCookies() {
  try {
    const r = await axios.get(`${DM_BASE}/`, { timeout: 10000, headers: { 'User-Agent': UA, Accept: 'text/html' }, validateStatus: () => true });
    const sc = r.headers?.['set-cookie'];
    if (Array.isArray(sc)) return sc.map((c) => String(c).split(';')[0]).join('; ');
  } catch (_) {}
  return '';
}

// Returns { m3u8, title, duration } or throws. err.explicit = true when Dailymotion itself says "not available".
async function getDailymotionStream(id) {
  const cookie = await dmCookies();
  let res;
  try {
    res = await axios.get(`${DM_BASE}/player/metadata/video/${id}`, {
      timeout: 15000,
      headers: {
        'User-Agent': UA,
        Accept: 'application/json',
        Referer: `${DM_BASE}/`,
        Origin: DM_BASE,
        ...(cookie ? { Cookie: cookie } : {})
      }
    });
  } catch (e) {
    const err = new Error(`Dailymotion metadata request failed (${e.response?.status || e.code || e.message})`);
    err.explicit = false;
    throw err;
  }
  const meta = res.data || {};
  if (meta.error) {
    const err = new Error(meta.error.title || meta.error.message || 'Dailymotion: video not available');
    err.explicit = true;
    throw err;
  }
  const list = meta.qualities?.auto || [];
  const hls = list.find((q) => /mpegurl/i.test(q.type || '') || /\.m3u8/i.test(q.url || ''));
  if (!hls?.url) {
    const err = new Error('Dailymotion: no stream in metadata');
    err.explicit = true;
    throw err;
  }
  return { m3u8: hls.url, title: meta.title || '', duration: Number(meta.duration || 0) };
}

// Does this Dailymotion video really have a stream for this server? ok=false+hard=false => explicitly unavailable here.
async function probeDailymotion(url) {
  const id = dailymotionId(url);
  if (!id) return { ok: false, hard: true };
  try {
    await getDailymotionStream(id);
    return { ok: true, hard: false };
  } catch (e) {
    return { ok: false, hard: e.explicit === false, reason: e.message };
  }
}

// From a master playlist pick the biggest variant <= maxHeight (muxed audio+video on Dailymotion).
async function pickHlsVariant(m3u8Url, maxHeight) {
  let text = '';
  try {
    const r = await axios.get(m3u8Url, { timeout: 15000, responseType: 'text', headers: { 'User-Agent': UA, Referer: `${DM_BASE}/` } });
    text = String(r.data || '');
  } catch (_) { return m3u8Url; }
  const lines = text.split(/\r?\n/);
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    const res = lines[i].match(/RESOLUTION=(\d+)x(\d+)/);
    const bw = Number((lines[i].match(/BANDWIDTH=(\d+)/) || [])[1] || 0);
    const next = (lines[i + 1] || '').trim();
    if (!next || next.startsWith('#')) continue;
    let uri = next;
    try { uri = new URL(next, m3u8Url).toString(); } catch (_) {}
    variants.push({ uri, h: res ? Number(res[2]) : 0, bw });
  }
  if (!variants.length) return m3u8Url;
  const fit = variants.filter((v) => v.h && v.h <= maxHeight).sort((a, b) => b.h - a.h || b.bw - a.bw);
  if (fit.length) return fit[0].uri;
  return variants.sort((a, b) => (a.h || 9999) - (b.h || 9999) || a.bw - b.bw)[0].uri;
}

module.exports = { searchDailymotion, dailymotionId, getDailymotionStream, probeDailymotion, pickHlsVariant, UA, DM_BASE };
