const fetch = require('node-fetch');
const { cmd } = require('../inconnuboy');

const LANGUAGE_CODES = new Set([
  'af','sq','am','ar','hy','az','eu','be','bn','bs','bg','ca','ceb','ny','zh','zh-cn','zh-tw',
  'co','hr','cs','da','nl','en','eo','et','tl','fi','fr','fy','gl','ka','de','el','gu','ht',
  'ha','haw','iw','he','hi','hmn','hu','is','ig','id','ga','it','ja','jw','kn','kk','km','ko',
  'ku','ky','lo','la','lv','lt','lb','mk','mg','ms','ml','mt','mi','mr','mn','my','ne','no','ps',
  'fa','pl','pt','pa','ro','ru','sm','gd','sr','st','sn','sd','si','sk','sl','so','es','su','sw',
  'sv','tg','ta','te','th','tr','uk','ur','uz','vi','cy','xh','yi','yo','zu'
]);

function extractQuotedText(message) {
  let content = message?.message || {};
  for (let i = 0; i < 8; i++) {
    if (content.ephemeralMessage?.message) content = content.ephemeralMessage.message;
    else if (content.viewOnceMessageV2?.message) content = content.viewOnceMessageV2.message;
    else if (content.viewOnceMessage?.message) content = content.viewOnceMessage.message;
    else break;
  }
  const context = content.extendedTextMessage?.contextInfo || content.imageMessage?.contextInfo || content.videoMessage?.contextInfo || {};
  let quoted = context.quotedMessage || {};
  for (let i = 0; i < 8; i++) {
    if (quoted.ephemeralMessage?.message) quoted = quoted.ephemeralMessage.message;
    else if (quoted.viewOnceMessageV2?.message) quoted = quoted.viewOnceMessageV2.message;
    else break;
  }
  return quoted.conversation || quoted.extendedTextMessage?.text || quoted.imageMessage?.caption || quoted.videoMessage?.caption || quoted.documentMessage?.caption || '';
}

async function translateCommand(conn, from, msg, args, q) {
  try {
    if (typeof conn.presenceSubscribe === 'function') await conn.presenceSubscribe(from).catch(() => {});
    if (typeof conn.sendPresenceUpdate === 'function') await conn.sendPresenceUpdate('composing', from).catch(() => {});

    const input = String(q || args.join(' ') || '').trim();
    const quotedText = extractQuotedText(msg);
    let lang = '';
    let textToTranslate = '';

    if (quotedText) {
      lang = input.split(/\s+/)[0] || '';
      textToTranslate = quotedText;
    } else {
      const parts = input.split(/\s+/).filter(Boolean);
      if (parts.length < 2) {
        return conn.sendMessage(from, {
          text: '*TRANSLATOR*\n\nReply to a message: `.translate <lang>` or `.trt <lang>`\nDirect: `.translate <text> <lang>`\nAlso supported: `.translate <lang> <text>`\n\nExamples:\n`.translate hello fr`\n`.translate ur Hello how are you`\n`.trt bonjour en`\n\nCommon codes: en English, ur Urdu, hi Hindi, ar Arabic, fr French, es Spanish, de German, it Italian, pt Portuguese, ru Russian, ja Japanese, ko Korean, zh Chinese.',
          quoted: msg
        });
      }
      if (LANGUAGE_CODES.has(parts[0].toLowerCase())) {
        lang = parts.shift().toLowerCase();
        textToTranslate = parts.join(' ');
      } else {
        lang = parts.pop().toLowerCase();
        textToTranslate = parts.join(' ');
      }
    }

    lang = lang.toLowerCase();
    if (!LANGUAGE_CODES.has(lang)) {
      return conn.sendMessage(from, { text: `❌ Unknown language code: ${lang || '(empty)'}.\nExample: .translate hello ur`, quoted: msg });
    }
    if (!textToTranslate.trim()) {
      return conn.sendMessage(from, { text: '❌ Text not found. Provide text or reply to a message with `.translate <lang>`.', quoted: msg });
    }

    let translatedText = '';
    const requests = [
      async () => {
        const response = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(textToTranslate)}`, { timeout: 15000 });
        if (!response.ok) throw new Error(`Google Translate HTTP ${response.status}`);
        const data = await response.json();
        return Array.isArray(data?.[0]) ? data[0].map(row => row?.[0] || '').join('') : '';
      },
      async () => {
        const response = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(textToTranslate)}&langpair=autodetect|${encodeURIComponent(lang)}`, { timeout: 15000 });
        if (!response.ok) throw new Error(`MyMemory HTTP ${response.status}`);
        const data = await response.json();
        return data?.responseData?.translatedText || '';
      },
      async () => {
        const response = await fetch(`https://api.dreaded.site/api/translate?text=${encodeURIComponent(textToTranslate)}&lang=${encodeURIComponent(lang)}`, { timeout: 15000 });
        if (!response.ok) throw new Error(`Fallback API HTTP ${response.status}`);
        const data = await response.json();
        return data?.translated || '';
      }
    ];
    for (const request of requests) {
      try {
        translatedText = String(await request() || '').trim();
        if (translatedText) break;
      } catch (error) {
        console.error('[translate] API failed:', error?.message || error);
      }
    }
    if (!translatedText) throw new Error('All translation APIs failed');
    return conn.sendMessage(from, { text: translatedText }, { quoted: msg });
  } catch (error) {
    console.error('❌ Error in translate command:', error?.message || error);
    return conn.sendMessage(from, {
      text: '❌ Translation failed. Please try again later.\nUsage: `.translate hello ur` or reply to a message with `.translate ur`.',
      quoted: msg
    }).catch(() => {});
  }
}

const TRANSLATE_HANDLERS = { translate: translateCommand, trt: translateCommand };
cmd({ pattern: 'translate', alias: ['trt'], desc: 'Translate text to a language automatically.', category: 'magic', react: '🌐', filename: __filename }, async (conn, mek, m, ctx) => translateCommand(conn, m, mek, ctx?.args || [], ctx?.q || ''));

module.exports = { TRANSLATE_HANDLERS };
