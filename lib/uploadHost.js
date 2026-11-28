// Uploads a buffer to a public file host and returns a direct link.
// catbox.moe often answers 412 / blocks to server IPs, so several hosts are tried in turn until one works.
const axios = require('axios');
const FormData = require('form-data');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MB = 1024 * 1024;
const isUrl = (s) => /^https?:\/\/[^\s"'<>]+$/i.test(String(s || '').trim());

const EXT = { 'image/jpeg': 'jpg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/aac': 'aac', 'video/quicktime': 'mov', 'image/svg+xml': 'svg' };
const extOf = (mime) => EXT[mime] || (String(mime).includes('/') ? String(mime).split('/')[1].split('+')[0] : 'bin');

async function post(url, form, timeout = 60000) {
  const res = await axios.post(url, form, {
    headers: { ...form.getHeaders(), 'User-Agent': UA, Accept: '*/*' },
    timeout,
    maxContentLength: Infinity,
    maxBodyLength: Infinity
  });
  return res.data;
}
function build(fields, fileField, buffer, mime, filename) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append(fileField, buffer, { filename, contentType: mime });
  return form;
}
const fromJsonFiles = (d) => (typeof d === 'string' ? JSON.parse(d) : d)?.files?.[0]?.url;

const HOSTS = [
  { name: 'catbox', max: 200 * MB, run: async (b, m, f) => post('https://catbox.moe/user/api.php',
      build({ reqtype: 'fileupload', ...(process.env.CATBOX_USERHASH ? { userhash: process.env.CATBOX_USERHASH } : {}) }, 'fileToUpload', b, m, f)) },
  { name: 'litterbox', max: 1000 * MB, run: async (b, m, f) => post('https://litterbox.catbox.moe/resources/internals/api.php',
      build({ reqtype: 'fileupload', time: '72h' }, 'fileToUpload', b, m, f)) },
  { name: 'uguu', max: 128 * MB, run: async (b, m, f) => fromJsonFiles(await post('https://uguu.se/upload', build({}, 'files[]', b, m, f))) },
  { name: 'tmpfiles', max: 100 * MB, run: async (b, m, f) => {
      const d = await post('https://tmpfiles.org/api/v1/upload', build({}, 'file', b, m, f));
      const u = (typeof d === 'string' ? JSON.parse(d) : d)?.data?.url;
      return u ? String(u).replace(/^http:/, 'https:').replace('tmpfiles.org/', 'tmpfiles.org/dl/') : '';
    } },
  { name: '0x0', max: 400 * MB, run: async (b, m, f) => post('https://0x0.st', build({}, 'file', b, m, f)) },
  { name: 'quax', max: 200 * MB, run: async (b, m, f) => fromJsonFiles(await post('https://qu.ax/upload.php', build({}, 'files[]', b, m, f))) }
];

async function uploadAny(buffer, mime = 'application/octet-stream', filename) {
  const type = String(mime || 'application/octet-stream').split(';')[0].trim();
  const name = filename || `sigma-${Date.now()}.${extOf(type)}`;
  const errors = [];
  for (const host of HOSTS) {
    if (buffer.length > host.max) continue;
    try {
      const out = String(await host.run(buffer, type, name) || '').trim();
      if (isUrl(out)) return out;
      errors.push(`${host.name}: bad reply`);
    } catch (e) {
      errors.push(`${host.name}: ${e?.response?.status || e?.code || e?.message || 'failed'}`);
    }
  }
  console.error('[uploadAny] all hosts failed ->', errors.join(' | '));
  throw new Error('upload servers busy, try again');
}

module.exports = { uploadAny };
