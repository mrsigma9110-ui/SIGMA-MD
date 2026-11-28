// ───────── .cruncy: live currency exchange rates ─────────
// .cruncy                 -> 1 USD in PKR + a quick table of major currencies
// .cruncy pkr              -> 1 USD in PKR
// .cruncy eur               -> 1 USD in EUR
// .cruncy usd pkr            -> 1 USD in PKR (explicit pair)
// .cruncy 100 usd pkr         -> convert 100 USD to PKR
// .cruncy aed inr              -> any two currencies, not just USD-based
const axios = require('axios');

const API = (base) => `https://open.er-api.com/v6/latest/${base}`;
const TIMEOUT = 15000;
const CACHE_TTL = 5 * 60 * 1000;   // rates don't move fast enough to need a fresh call every time
const QUICK_LIST = ['PKR', 'INR', 'AED', 'SAR', 'GBP', 'EUR', 'CNY', 'BDT'];

const cache = new Map();   // base -> { at, rates }

async function getRates(base) {
  const cached = cache.get(base);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.rates;
  const res = await axios.get(API(base), { timeout: TIMEOUT });
  if (res.data?.result !== 'success' || !res.data?.rates) {
    throw new Error('Rate service ne data nahi diya.');
  }
  const rates = res.data.rates;
  cache.set(base, { at: Date.now(), rates });
  return rates;
}

function fmt(n) {
  const v = Number(n);
  if (!isFinite(v)) return 'N/A';
  return v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
}

async function cruncy(conn, from, msg, args, q) {
  try {
    const raw = String(q || (args || []).join(' ') || '').trim();
    const tokens = raw.split(/\s+/).filter(Boolean);

    let amount = 1;
    if (tokens.length && /^\d+(\.\d+)?$/.test(tokens[0])) amount = parseFloat(tokens.shift());

    let fromCode = 'USD';
    let toCode = null;
    if (tokens.length === 1) toCode = tokens[0].toUpperCase();
    else if (tokens.length >= 2) { fromCode = tokens[0].toUpperCase(); toCode = tokens[1].toUpperCase(); }

    await conn.sendMessage(from, { react: { text: '💱', key: msg.key } }).catch(() => {});

    // USD-based table covers every pair with ONE api call (cross-rate via USD), and also
    // gives us the quick multi-country table for free when no specific pair was asked.
    const usdRates = await getRates('USD');
    usdRates.USD = 1;

    if (!toCode) {
      const lines = QUICK_LIST.map((c) => `  ${c}: ${fmt(usdRates[c])}`).join('\n');
      return conn.sendMessage(from, {
        text: `💵 *1 USD =*\n${lines}\n\n_Specific rate:_ .cruncy <currency>\n_Convert:_ .cruncy 100 usd pkr\n\n> Powered by SIGMA-MD 🍿`
      }, { quoted: msg });
    }

    if (!usdRates[fromCode] || !usdRates[toCode]) {
      const bad = !usdRates[fromCode] ? fromCode : toCode;
      return conn.sendMessage(from, {
        text: `❌ "${bad}" ek valid currency code nahi lagta.\nMisal: USD, PKR, INR, EUR, GBP, AED, SAR...\n\n.cruncy pkr\n.cruncy 100 usd pkr`
      }, { quoted: msg });
    }

    // cross-rate through USD: amount_from -> USD -> to
    const result = (amount / usdRates[fromCode]) * usdRates[toCode];
    const oneUnit = usdRates[toCode] / usdRates[fromCode];

    const text =
      `💱 *Currency Exchange*\n\n` +
      `${fmt(amount)} ${fromCode} = *${fmt(result)} ${toCode}*\n` +
      `(1 ${fromCode} = ${fmt(oneUnit)} ${toCode})\n\n` +
      `> Powered by SIGMA-MD 🍿`;
    await conn.sendMessage(from, { text }, { quoted: msg });
    await conn.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
  } catch (err) {
    console.error('[CRUNCY]', err?.message || err);
    await conn.sendMessage(from, {
      text: `❌ Rate check nahi ho saka: ${err?.message || err}\nThodi dair baad dobara try karo.`
    }, { quoted: msg }).catch(() => {});
    await conn.sendMessage(from, { react: { text: '❌', key: msg.key } }).catch(() => {});
  }
}

module.exports = { cruncy, CRUNCY_COMMANDS: ['cruncy'] };
