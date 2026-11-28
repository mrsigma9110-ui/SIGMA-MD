// Islamic commands: .namaz  .namaz time [city]  .namaz arkan  .dua sleep|morning|rizq  .allah names
// Every reply: bold + small-caps font, a title on top, footer "powered by SIGMA-MD 🌻".
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const SMALL = { a:'ᴀ',b:'ʙ',c:'ᴄ',d:'ᴅ',e:'ᴇ',f:'ꜰ',g:'ɢ',h:'ʜ',i:'ɪ',j:'ᴊ',k:'ᴋ',l:'ʟ',m:'ᴍ',n:'ɴ',o:'ᴏ',p:'ᴘ',q:'ǫ',r:'ʀ',s:'s',t:'ᴛ',u:'ᴜ',v:'ᴠ',w:'ᴡ',x:'x',y:'ʏ',z:'ᴢ' };
const sc = (t) => String(t).replace(/[A-Za-z]/g, (c) => SMALL[c.toLowerCase()] || c);
const b = (t) => `*${t}*`;
const FOOTER = `> ${b(sc('powered by SIGMA-MD'))} 🌻`;

// Arabic is left as-is (cannot be small-caps); roman / tarjuma lines are bold + small font.
const line = (t) => (t ? b(sc(t)) : '');
const arabic = (t) => b(t);
const compose = (...parts) => {
  const rows = parts.filter((p) => p !== null && p !== undefined);
  while (rows.length && rows[rows.length - 1] === '') rows.pop();     // no blank gap before the footer
  return rows.join('\n') + `\n\n${FOOTER}`;
};

const reply = (conn, from, msg, content) => conn.sendMessage(from, content, { quoted: msg });

// ───────────────────────── .dua ─────────────────────────
const DUAS = {
  sleep: {
    title: '😴 sone ki dua 😴',
    items: [{
      ar: 'بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا',
      ro: 'Bismika Allahumma amootu wa ahya',
      ur: 'Ae Allah! Tere hi naam ke saath marta hoon aur jeeta hoon. (Bukhari)'
    }],
    extra: 'Sunnat: sone se pehle Ayat-ul-Kursi aur teeno Qul parh kar haath par dam karein aur jism par phair lein.'
  },
  morning: {
    title: '🌅 subah ki dua 🌅',
    items: [{
      ar: 'اللَّهُمَّ بِكَ أَصْبَحْنَا وَبِكَ أَمْسَيْنَا وَبِكَ نَحْيَا وَبِكَ نَمُوتُ وَإِلَيْكَ النُّشُورُ',
      ro: 'Allahumma bika asbahna wa bika amsayna wa bika nahya wa bika namootu wa ilaykan-nushoor',
      ur: 'Ae Allah! Tere hi hukm se hum ne subah ki aur tere hi hukm se shaam karenge, tere hi hukm se jeetay aur marte hain, aur tujh hi ki taraf lautna hai. (Tirmidhi)'
    }, {
      ar: 'الْحَمْدُ لِلَّهِ الَّذِي أَحْيَانَا بَعْدَ مَا أَمَاتَنَا وَإِلَيْهِ النُّشُورُ',
      ro: 'Alhamdu lillahil-ladhi ahyana ba\'da ma amatana wa ilayhin-nushoor',
      ur: 'Sab tareef Allah ke liye jis ne hamein maut (neend) ke baad zindagi di, aur usi ki taraf lautna hai. (Bukhari) — neend se uthte waqt'
    }]
  },
  rizq: {
    title: '🤲 khaas dua! 🤲',
    rizq: true,
    items: [{
      ar: 'اللَّهُمَّ اكْفِنِي بِحَلَالِكَ عَنْ حَرَامِكَ وَأَغْنِنِي بِفَضْلِكَ عَمَّنْ سِوَاكَ',
      ro: 'Allahummak-fini bi halalika an haramika wa aghnini bi fadlika amman siwak',
      ur: 'Ae Allah! Apne halal se mujhe itna de ke haram se bacha le, aur apne fazl se mujhe apne siwa sab se be-niyaz kar de. (Tirmidhi)'
    }, {
      ar: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ عِلْمًا نَافِعًا وَرِزْقًا طَيِّبًا وَعَمَلًا مُتَقَبَّلًا',
      ro: 'Allahumma inni as\'aluka ilman nafi\'an wa rizqan tayyiban wa amalan mutaqabbalan',
      ur: 'Ae Allah! Main tujh se nafa dene wala ilm, pak (halal) rizq aur qabool hone wala amal maangta hoon. (Ibn Majah)'
    }]
  }
};
const DUA_ALIASES = {
  sleep: 'sleep', sona: 'sleep', sone: 'sleep', neend: 'sleep', soney: 'sleep', night: 'sleep',
  morning: 'morning', subah: 'morning', subha: 'morning', subbah: 'morning', sabah: 'morning', subh: 'morning',
  rizq: 'rizq', rizk: 'rizq', risq: 'rizq', rizaq: 'rizq'
};

function contextOf(msg) {
  const m = msg?.message || {};
  return (m.extendedTextMessage || m.imageMessage || m.videoMessage || m.documentMessage || {}).contextInfo || {};
}
const numberOf = (jid) => String(jid || '').split('@')[0].split(':')[0];

async function dua(conn, from, msg, args) {
  const key = DUA_ALIASES[String(args[0] || '').toLowerCase()];
  if (!key) {
    return reply(conn, from, msg, { text: compose(
      b(sc('🤲 dua menu 🤲')), '',
      line('.dua sleep  - sone ki dua'),
      line('.dua morning  - subah ki dua'),
      line('.dua rizq  - rizq ki dua')
    ) });
  }
  const d = DUAS[key];
  const parts = [b(sc(d.title)), ''];
  const mentions = [];
  if (d.rizq) {
    const sender = msg?.key?.participant || msg?.participant || from;
    const ctx = contextOf(msg);
    const target = ctx.mentionedJid?.[0] || ctx.participant || null;
    mentions.push(sender);
    if (target && numberOf(target) !== numberOf(sender)) {
      mentions.push(target);
      parts.push(`@${numberOf(sender)} ${b(sc('ne'))} @${numberOf(target)} ${b(sc('ke liye'))}`, line('maanga dua mein:'), '');
    } else {
      parts.push(`@${numberOf(sender)} ${b(sc('ne dua maangi:'))}`, '');
    }
  }
  d.items.forEach((it, i) => {
    parts.push(arabic(it.ar), line(it.ro), '', line(`tarjuma: ${it.ur}`), '');
    if (i < d.items.length - 1) parts.push('┈┈┈┈┈┈┈┈┈┈', '');
  });
  if (d.extra) parts.push(line(d.extra), '');
  if (d.rizq) parts.push(line('Ameen Sum Ameen! 🌺🤲'));
  const text = compose(...parts);
  return reply(conn, from, msg, mentions.length ? { text, mentions } : { text });
}

// ───────────────────────── .namaz ─────────────────────────
const HOW_TO_PRAY = compose(
  b(sc('🕌 namaz parhne ka tareeqa 🕌')), '',
  line('1. paak ho kar wuzu karein, qibla rukh khade hon'),
  line('2. niyyat karein (dil se) — jis waqt ki namaz hai'),
  line('3. "Allahu Akbar" keh kar haath baandhein (naaf ke neeche, daaya haath baaye par)'),
  line('4. Sana: Subhanakallahumma wa bihamdika wa tabarakasmuka wa ta\'ala jadduka wa la ilaha ghairuk'),
  line('5. Audhu billahi minash-shaitanir-rajeem, Bismillahir-rahmanir-raheem'),
  line('6. Surah Fatiha parhein, phir koi surah (jaise Surah Ikhlas)'),
  line('7. "Allahu Akbar" keh kar ruku: 3 baar "Subhana Rabbiyal Azeem"'),
  line('8. uthte hue "Sami Allahu liman hamidah", seedhe khade ho kar "Rabbana lakal hamd"'),
  line('9. "Allahu Akbar" keh kar sajda: 3 baar "Subhana Rabbiyal A\'la"'),
  line('10. bait kar thora ruk-kar (jalsa), phir dobara sajda'),
  line('11. yun pehli rakat poori hui; doosri rakat bhi isi tarah (Sana nahi parhte)'),
  line('12. doosri rakat ke baad bait kar (Qa\'da): Attahiyat parhein'),
  line('13. 2 rakat wali namaz mein Attahiyat ke baad Durood-e-Ibrahim aur dua-e-masura parh kar salam phair dein (pehle daayen phir baayen: "Assalamu alaikum wa rahmatullah")'),
  line('14. 3 ya 4 rakat wali namaz mein Attahiyat par uth jayen aur baaqi rakat parhein; aakhri Qa\'da mein Durood, dua aur salam'),
  '',
  line('namaz ke aur masail ke liye: .namaz arkan  |  .namaz time')
);

const ARKAN = compose(
  b(sc('🕋 namaz ke 13 farz 🕋')),
  line('(hanafi fiqh ke mutabiq)'), '',
  b(sc('namaz se bahar ki 7 sharait:')),
  line('1. badan ka paak hona'),
  line('2. libaas ka paak hona'),
  line('3. jagah ka paak hona'),
  line('4. satr dhakna'),
  line('5. qibla rukh hona'),
  line('6. namaz ka waqt hona'),
  line('7. niyyat karna'), '',
  b(sc('namaz ke andar ke 6 arkan:')),
  line('1. takbeer-e-tehreema (Allahu Akbar keh kar shuru karna)'),
  line('2. qiyam (khade hona)'),
  line('3. qiraat (Quran parhna)'),
  line('4. ruku'),
  line('5. sajda'),
  line('6. qa\'da-e-akhira (aakhri rakat mein Attahiyat tak bait-na)')
);

const PRAYER_NAMES = [['Fajr', '🌌', 'Fajr'], ['Sunrise', '🌄', 'Toloo-e-Aftab'], ['Dhuhr', '☀️', 'Zuhr'], ['Asr', '🌤️', 'Asr'], ['Maghrib', '🌇', 'Maghrib'], ['Isha', '🌃', 'Isha']];
const NAMAZ_CITY = process.env.NAMAZ_CITY || 'Karachi';
const NAMAZ_METHOD = process.env.NAMAZ_METHOD || '1';   // 1 = University of Islamic Sciences, Karachi
const NAMAZ_SCHOOL = process.env.NAMAZ_SCHOOL || '1';   // 1 = Hanafi (later Asr)
const NAMAZ_TZ = process.env.NAMAZ_TZ || 'Asia/Karachi';
const timingsCache = new Map();

function dateParts(tz) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const o = Object.fromEntries(f.formatToParts(new Date()).map((p) => [p.type, p.value]));
  return { day: o.day, month: o.month, year: o.year, minutes: (Number(o.hour) % 24) * 60 + Number(o.minute) };
}
const toMin = (hhmm) => { const m = /(\d{1,2}):(\d{2})/.exec(String(hhmm)); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const to12 = (min) => { const h = Math.floor(min / 60) % 24; const m = min % 60; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

async function fetchTimings(city) {
  const d = dateParts(NAMAZ_TZ);
  const key = `${city.toLowerCase()}|${d.day}-${d.month}-${d.year}`;
  const hit = timingsCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return hit.data;
  const url = `https://api.aladhan.com/v1/timingsByAddress/${d.day}-${d.month}-${d.year}`;
  try {
    const { data } = await axios.get(url, { params: { address: city, method: NAMAZ_METHOD, school: NAMAZ_SCHOOL }, timeout: 12000 });
    if (!data?.data?.timings) throw new Error('bad response');
    timingsCache.set(key, { at: Date.now(), data: data.data });
    return data.data;
  } catch (err) {
    if (hit) return hit.data;      // stale cache is better than nothing
    throw err;
  }
}

async function namazTime(conn, from, msg, cityArg) {
  const city = cityArg || NAMAZ_CITY;
  let data;
  try { data = await fetchTimings(city); }
  catch (_) {
    return reply(conn, from, msg, { text: compose(b(sc('❌ namaz ka waqt abhi nahi mil saka')), line('shehar ka naam check karein ya thori der baad try karein:'), line('.namaz time karachi')) });
  }
  const tz = data.meta?.timezone || NAMAZ_TZ;
  const now = dateParts(tz).minutes;
  const times = PRAYER_NAMES.map(([k, emoji, label]) => ({ label, emoji, min: toMin(data.timings[k]), isPrayer: k !== 'Sunrise' }));
  const prayers = times.filter((t) => t.isPrayer && t.min !== null);
  let next = prayers.find((t) => t.min > now);
  let diff;
  if (next) diff = next.min - now;
  else { next = prayers[0]; diff = next.min + 1440 - now; }
  const hijri = data.date?.hijri;
  const greg = data.date?.readable;
  const rows = times.filter((t) => t.min !== null).map((t) => line(`${t.emoji} ${t.label}: ${to12(t.min)}`));
  return reply(conn, from, msg, { text: compose(
    b(sc('🕌 namaz ke auqaat 🕌')), '',
    line(`📍 ${city}`),
    line(`📅 ${greg || ''}${hijri ? `  |  ${hijri.day} ${hijri.month?.en} ${hijri.year}` : ''}`), '',
    ...rows, '',
    line(`⏳ agli namaz: ${next.label} — ${Math.floor(diff / 60) ? `${Math.floor(diff / 60)} ghanta ` : ''}${diff % 60} minute baad`)
  ) });
}

async function namaz(conn, from, msg, args) {
  const sub = String(args[0] || '').toLowerCase();
  if (sub === 'time' || sub === 'times' || sub === 'waqt' || sub === 'auqat') return namazTime(conn, from, msg, args.slice(1).join(' ').trim());
  if (sub === 'arkan' || sub === 'arkaan' || sub === 'farz' || sub === 'fraiz') return reply(conn, from, msg, { text: ARKAN });
  return reply(conn, from, msg, { text: HOW_TO_PRAY });
}

// ───────────────────────── .allah names ─────────────────────────
const NAMES_PDF = path.join(__dirname, '..', 'data', 'allah-99-names.pdf');
async function allah(conn, from, msg, args) {
  const sub = String(args[0] || '').toLowerCase();
  if (!['names', 'name', 'asma', 'asmaulhusna', '99', 'naam', 'nam'].includes(sub)) {
    return reply(conn, from, msg, { text: compose(b(sc('☪️ allah ke naam ☪️')), '', line('.allah names  - Allah ke 99 naam (tarjume ke saath, document)')) });
  }
  if (!fs.existsSync(NAMES_PDF)) {
    return reply(conn, from, msg, { text: compose(b(sc('❌ 99 names ki file nahi mili')), line('data/allah-99-names.pdf zip mein honi chahiye')) });
  }
  return reply(conn, from, msg, {
    document: fs.readFileSync(NAMES_PDF),
    mimetype: 'application/pdf',
    fileName: '99 Names of Allah.pdf',
    caption: compose(b(sc('☪️ allah ke 99 naam ☪️')), line('arabic + roman + tarjuma'))
  });
}

const ISLAMIC_HANDLERS = { namaz, dua, allah };
const ISLAMIC_COMMANDS = ['namaz', 'namaz time', 'namaz arkan', 'dua sleep', 'dua morning', 'dua rizq', 'allah names'];

module.exports = { ISLAMIC_HANDLERS, ISLAMIC_COMMANDS };
