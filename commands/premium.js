const fs = require('fs-extra');
const path = require('path');
const crypto = require('crypto');
const { cmd } = require('../inconnuboy');
const settings = require('../settings');

// Railway Volume is mounted at /data. Keep referral records there so redeploys/restarts do not reset them.
const REFERRAL_VOLUME_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || '/data';
const REFERRAL_FILE = path.join(REFERRAL_VOLUME_DIR, 'referrals.json');
const { dataPath } = require('../lib/persistData');
const LEGACY_REFERRAL_FILE = dataPath('referrals.json');
const REFERRAL_BASE_URL = 'https://sigmamd.vercel.app/?ref=';
const QUALIFY_MS = 48 * 60 * 60 * 1000;

function loadStore() {
  try {
    if (!fs.existsSync(REFERRAL_FILE)) {
      // One-time migration from the bundled data file into the persistent Railway Volume.
      if (fs.existsSync(LEGACY_REFERRAL_FILE)) {
        fs.ensureDirSync(path.dirname(REFERRAL_FILE));
        fs.copyFileSync(LEGACY_REFERRAL_FILE, REFERRAL_FILE);
      } else {
        return { users: {}, referrals: {}, promos: {}, promoRedemptions: {} };
      }
    }
    const raw = fs.readJsonSync(REFERRAL_FILE);
    return {
      users: raw?.users && typeof raw.users === 'object' ? raw.users : {},
      referrals: raw?.referrals && typeof raw.referrals === 'object' ? raw.referrals : {},
      promos: raw?.promos && typeof raw.promos === 'object' ? raw.promos : {},
      promoRedemptions: raw?.promoRedemptions && typeof raw.promoRedemptions === 'object' ? raw.promoRedemptions : {}
    };
  } catch (_) {
    return { users: {}, referrals: {}, promos: {}, promoRedemptions: {} };
  }
}

function saveStore(store) {
  fs.ensureDirSync(path.dirname(REFERRAL_FILE));
  const tmp = `${REFERRAL_FILE}.tmp`;
  fs.writeJsonSync(tmp, store, { spaces: 2 });
  fs.moveSync(tmp, REFERRAL_FILE, { overwrite: true });
}

function makeCode(userId) {
  const digest = crypto.createHash('sha256').update(`SIGMA-MD-REF:${userId}`).digest('hex');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  let n = BigInt(`0x${digest.slice(0, 16)}`);
  for (let i = 0; i < 6; i++) {
    code += alphabet[Number(n % BigInt(alphabet.length))];
    n = n / BigInt(alphabet.length);
  }
  return code;
}

function ensureUser(store, userId) {
  const id = String(userId || '').replace(/\D/g, '');
  if (!id) return null;
  if (!store.users[id]) {
    let code = makeCode(id);
    const taken = new Set(Object.values(store.users).map(v => String(v?.code || '')));
    let guard = 0;
    while (taken.has(code) && guard++ < 10) code = makeCode(`${id}:${guard}`);
    store.users[id] = { code, createdAt: Date.now() };
  }
  return store.users[id];
}

function normalizeCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 32);
}

function findReferrerByCode(store, code) {
  const wanted = normalizeCode(code);
  if (!wanted) return null;
  for (const [userId, user] of Object.entries(store.users)) {
    if (normalizeCode(user?.code) === wanted) return userId;
  }
  return null;
}

function qualifyReady(store, now = Date.now()) {
  let changed = false;
  for (const referral of Object.values(store.referrals)) {
    if (!referral || referral.confirmedAt || !referral.connectedSince) continue;
    if (now - Number(referral.connectedSince) >= QUALIFY_MS) {
      referral.confirmedAt = now;
      changed = true;
    }
  }
  if (changed) saveStore(store);
  return changed;
}

function registerConnection(userId, referralCode) {
  const invitee = String(userId || '').replace(/\D/g, '');
  if (!invitee) return;
  const store = loadStore();
  const own = ensureUser(store, invitee);
  let changed = true;
  const incoming = normalizeCode(referralCode);

  if (!store.referrals[invitee] && incoming) {
    const referrer = findReferrerByCode(store, incoming);
    if (referrer && referrer !== invitee) {
      store.referrals[invitee] = {
        referrer,
        referralCode: incoming,
        attributedAt: Date.now(),
        connectedSince: Date.now(),
        confirmedAt: null
      };
    }
  } else if (store.referrals[invitee]) {
    if (!store.referrals[invitee].confirmedAt && !store.referrals[invitee].connectedSince) {
      store.referrals[invitee].connectedSince = Date.now();
    }
  }

  qualifyReady(store);
  if (own && changed) saveStore(store);
}

function markDisconnected(userId) {
  const invitee = String(userId || '').replace(/\D/g, '');
  if (!invitee) return;
  const store = loadStore();
  const referral = store.referrals[invitee];
  if (referral && !referral.confirmedAt && referral.connectedSince) {
    referral.connectedSince = null;
    saveStore(store);
  }
}



function getUnusedConfirmedReferrals(userId, feature, limit) {
  const id = String(userId || '').replace(/\D/g, '');
  const store = loadStore();
  qualifyReady(store);
  const referrals = Object.entries(store.referrals)
    .filter(([, referral]) => String(referral?.referrer || '') === id && referral?.confirmedAt)
    .sort((a, b) => Number(a[1]?.confirmedAt || 0) - Number(b[1]?.confirmedAt || 0));
  return referrals
    .filter(([, referral]) => !referral?.consumedBy || !referral.consumedBy[feature])
    .slice(0, Number(limit) || 0)
    .map(([invitee]) => invitee);
}

function consumeReferrals(userId, feature, invitees) {
  const id = String(userId || '').replace(/\D/g, '');
  const wanted = new Set((invitees || []).map(v => String(v || '').replace(/\D/g, '')).filter(Boolean));
  if (!id || !wanted.size) return;
  const store = loadStore();
  for (const invitee of wanted) {
    const referral = store.referrals[invitee];
    if (!referral || String(referral.referrer || '') !== id || !referral.confirmedAt) continue;
    if (!referral.consumedBy || typeof referral.consumedBy !== 'object') referral.consumedBy = {};
    referral.consumedBy[feature] = Date.now();
  }
  saveStore(store);
}

function getReferralStats(userId) {
  const id = String(userId || '').replace(/\D/g, '');
  const store = loadStore();
  const user = ensureUser(store, id);
  qualifyReady(store);
  const referrals = Object.values(store.referrals).filter(r => String(r?.referrer) === id);
  const confirmed = referrals.filter(r => r.confirmedAt).length;
  const connected = referrals.filter(r => r.connectedSince).length;
  return {
    code: user?.code || makeCode(id),
    total: referrals.length,
    confirmed,
    connected,
    pending: Math.max(0, referrals.length - confirmed)
  };
}



const PROMO_EXPIRED_MESSAGE =
  '> *Apak promo code xpire hugya new ky lia channel join kren🍿💡LINK📍*\n' +
  'https://whatsapp.com/channel/0029Vb7tvH3LI8YaTrqSlJ1u';
const PROMO_INVALID_MESSAGE = PROMO_EXPIRED_MESSAGE;

function parsePromoDuration(value) {
  const raw = String(value || '').trim().toLowerCase().replace(/\s+/g, '');
  const match = raw.match(/^(\d+(?:\.\d+)?)(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/);
  if (!match) return 0;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const unit = match[2];
  const multipliers = {
    s: 1000, sec: 1000, secs: 1000, second: 1000, seconds: 1000,
    m: 60000, min: 60000, mins: 60000, minute: 60000, minutes: 60000,
    h: 3600000, hr: 3600000, hrs: 3600000, hour: 3600000, hours: 3600000,
    d: 86400000, day: 86400000, days: 86400000,
    w: 604800000, wk: 604800000, wks: 604800000, week: 604800000, weeks: 604800000
  };
  const ms = amount * multipliers[unit];
  return Number.isSafeInteger(ms) && ms > 0 ? ms : 0;
}

function addPromoCode(code, durationMs) {
  const normalized = normalizeCode(code);
  if (!normalized || !durationMs) return false;
  const store = loadStore();
  store.promos[normalized] = {
    code: normalized,
    durationMs: Number(durationMs),
    createdAt: Date.now(),
    expiresAt: Date.now() + Number(durationMs)
  };
  saveStore(store);
  return true;
}

function getPromoRedemption(store, userId, code) {
  return store.promoRedemptions?.[userId]?.[code] || null;
}

function hasActivePromo(userId) {
  const id = String(userId || '').replace(/\D/g, '');
  if (!id) return false;
  const store = loadStore();
  const now = Date.now();
  const redemptions = store.promoRedemptions?.[id] || {};
  return Object.values(redemptions).some(r => Number(r?.expiresAt || 0) > now);
}

function redeemPromo(userId, code) {
  const id = String(userId || '').replace(/\D/g, '');
  const normalized = normalizeCode(code);
  if (!id || !normalized) return { ok: false, reason: 'invalid' };
  const store = loadStore();
  const promo = store.promos?.[normalized];
  if (!promo || !Number(promo.durationMs)) return { ok: false, reason: 'expired' };

  // Promo lifetime starts when the owner creates the code, not when a user redeems it.
  // Once the owner's configured trial window ends, the same code is permanently expired.
  const now = Date.now();
  if (Number(promo.expiresAt || 0) <= now) return { ok: false, reason: 'expired' };

  const previous = getPromoRedemption(store, id, normalized);
  if (previous) return { ok: false, reason: 'expired' };

  if (!store.promoRedemptions[id]) store.promoRedemptions[id] = {};
  store.promoRedemptions[id][normalized] = {
    redeemedAt: now,
    expiresAt: Number(promo.expiresAt)
  };
  saveStore(store);
  return { ok: true, expiresAt: Number(promo.expiresAt) };
}

async function addPromoCommand(conn, from, msg, args) {
  // Only the exact owner number configured in settings.js may create promo codes.
  // The command is also restricted to the owner's personal chat/session.
  if (!isOwnerSender(msg, from) || !isPrivateChat(from) || !isOwnerSession(conn)) {
    await conn.sendMessage(from, { text: '❌ *Only the settings.js owner can use this command.*' }, { quoted: msg });
    return;
  }
  const code = String(args?.[0] || '').trim();
  const duration = String(args?.[1] || '').trim();
  const durationMs = parsePromoDuration(duration);
  if (!code || !durationMs) {
    await conn.sendMessage(from, { text: '❌ Usage: .addpromo CODE 1hour' }, { quoted: msg });
    return;
  }
  addPromoCode(code, durationMs);
  await conn.sendMessage(from, {
    text: `✅ *Promo code created*
🎟️ Code: *${normalizeCode(code)}*
⏳ Trial: *${duration}*`
  }, { quoted: msg });
}

async function promoCommand(conn, from, msg, args) {
  const sender = getSenderNumber(msg, from);
  const code = String(args?.[0] || '').trim();
  if (!sender || !code) {
    await conn.sendMessage(from, { text: PROMO_INVALID_MESSAGE }, { quoted: msg });
    return;
  }
  const result = redeemPromo(sender, code);
  if (!result.ok) {
    await conn.sendMessage(from, { text: PROMO_EXPIRED_MESSAGE }, { quoted: msg });
    return;
  }
  await conn.sendMessage(from, {
    text: `✅ *Promo activated*
🎟️ Code: *${normalizeCode(code)}*
⏳ Trial active for the time set by owner.`
  }, { quoted: msg });
}

const BOTSCRIPT_FILE = path.join(__dirname, '..', 'data', 'SIGMAMD-V2.zip');
const BOTSCRIPT_LOCK_MESSAGE =
  '🔒 *`ᴏᴡɴᴇʀs ᴀɴᴅ ᴘʀᴇᴍɪᴜᴍ ᴏɴʟʏ`*\n' +
  '*🎁 ɢᴇᴛ 10 ᴠᴀʟɪᴅ ʀᴇꜰᴇʀ ᴜɴʟᴏᴄᴋ ʙᴏᴛ ᴢɪᴘ*\n' +
  '> 🔗 sᴇɴᴅ .myref ᴛᴏ ɢᴇᴛ ʏᴏᴜʀ ʀᴇꜰᴇʀʀᴀʟ ʟɪɴᴋ';
const BUGZIP_LOCK_MESSAGE =
  '🔒 *`ᴏᴡɴᴇʀs ᴀɴᴅ ᴘʀᴇᴍɪᴜᴍ ᴏɴʟʏ`*\n' +
  '*🎁 ɢᴇᴛ 12 ᴠᴀʟɪᴅ ʀᴇꜰᴇʀs ᴛᴏ ᴜɴʟᴏᴄᴋ ʜᴀʀᴅ ʙᴜɢʙᴏᴛ ᴢɪᴘ*\n' +
  '> 🔗 sᴇɴᴅ .myref ᴛᴏ ɢᴇᴛ ʏᴏᴜʀ ʀᴇꜰᴇʀʀᴀʟ ʟɪɴᴋ';
const BUGZIP_LINK_MESSAGE =
  '> *HARD BUGBOT ZIP*\n' +
  'https://www.mediafire.com/file/a3uwcmnt73xxv5d/Sigma-bugbot.zip/file';

function getSenderNumber(msg, from) {
  const remoteJid = String(msg?.key?.remoteJid || from || '');
  const isGroup = remoteJid.endsWith('@g.us');

  // WhatsApp may deliver private chats using a LID. In that case the
  // numeric LID is NOT the owner's phone number; prefer the phone-number
  // alias (remoteJidAlt) when it is available.
  const privateValues = remoteJid.endsWith('@lid')
    ? [msg?.key?.remoteJidAlt, msg?.key?.participantAlt, msg?.key?.remoteJid, msg?.key?.participant, msg?.participant]
    : [msg?.key?.remoteJid, msg?.key?.remoteJidAlt, msg?.key?.participant, msg?.participant, msg?.key?.participantAlt];
  const values = isGroup
    ? [msg?.key?.participantAlt, msg?.key?.participant, msg?.participant]
    : privateValues;

  for (const value of values) {
    const raw = String(value || '').trim();
    if (!raw) continue;
    const at = raw.indexOf('@');
    const server = at >= 0 ? raw.slice(at + 1).toLowerCase() : '';
    // Never mistake a WhatsApp LID for a phone number.
    if (server === 'lid') continue;
    const number = raw.split(':')[0].split('@')[0].replace(/\D/g, '');
    if (number) return number;
  }
  return '';
}
function isPrivateChat(from) {
  return !String(from || '').endsWith('@g.us');
}

function getChatNumber(msg, from) {
  const remoteJid = String(msg?.key?.remoteJid || from || '').trim();
  const values = remoteJid.endsWith('@lid')
    ? [msg?.key?.remoteJidAlt, msg?.key?.remoteJid, from]
    : [remoteJid, msg?.key?.remoteJidAlt, from];

  for (const value of values) {
    const raw = String(value || '').trim();
    if (!raw) continue;
    const at = raw.indexOf('@');
    const server = at >= 0 ? raw.slice(at + 1).toLowerCase() : '';
    if (server === 'lid' || server === 'g.us') continue;
    const number = raw.split(':')[0].split('@')[0].replace(/\D/g, '');
    if (number) return number;
  }
  return '';
}

function getSessionNumber(conn) {
  const values = [
    conn?.__sigmaUserId,
    conn?.user?.phoneNumber,
    conn?.user?.id,
    conn?.user?.lid
  ];
  for (const value of values) {
    const raw = String(value || '').trim();
    if (!raw) continue;
    const at = raw.indexOf('@');
    const server = at >= 0 ? raw.slice(at + 1).toLowerCase() : '';
    if (server === 'lid' || server === 'g.us') continue;
    const number = raw.split(':')[0].split('@')[0].replace(/\D/g, '');
    if (number) return number;
  }
  return '';
}

function isOwnerSession(conn) {
  const owner = String(settings.ownerNumber || '').replace(/\D/g, '');
  const session = getSessionNumber(conn);
  return Boolean(owner && session && session === owner);
}

function isOwnerInboxForNonOwner(conn, msg, from) {
  // The owner's inbox is the owner's connected bot/session, not `from`.
  // In a private chat `from` is normally the sender's JID, so checking it
  // against ownerNumber incorrectly lets normal users unlock through the
  // owner's bot. Block every non-owner sender while the configured owner
  // session is handling the command.
  if (!isOwnerSession(conn)) return false;
  const sender = getSenderNumber(msg, from);
  const owner = String(settings.ownerNumber || '').replace(/\D/g, '');
  return Boolean(sender && owner && sender !== owner);
}

function isOwnerSender(msg, from) {
  const owner = String(settings.ownerNumber || '').replace(/\D/g, '');
  const sender = getSenderNumber(msg, from);
  return Boolean(owner && sender && sender === owner);
}

async function sendBotScriptZip(conn, from, msg) {
  if (!fs.existsSync(BOTSCRIPT_FILE)) {
    await conn.sendMessage(from, { text: '❌ SIGMAMD V2 file is not available right now.' }, { quoted: msg });
    return;
  }
  const zip = fs.readFileSync(BOTSCRIPT_FILE);
  await conn.sendMessage(from, {
    document: zip,
    mimetype: 'application/zip',
    fileName: 'SIGMAMD-V2.zip'
  }, { quoted: msg });
}

async function botScriptCommand(conn, from, msg) {
  const sender = getSenderNumber(msg, from);
  if (!sender) {
    await conn.sendMessage(from, { text: BOTSCRIPT_LOCK_MESSAGE }, { quoted: msg });
    return;
  }

  // A normal user cannot unlock or receive the owner's premium script through the owner's inbox.
  if (isOwnerInboxForNonOwner(conn, msg, from)) {
    await conn.sendMessage(from, { text: BOTSCRIPT_LOCK_MESSAGE }, { quoted: msg });
    return;
  }

  // The owner configured in settings.js gets the ZIP only from their own personal chat.
  if (isOwnerSender(msg, from) && isPrivateChat(from)) {
    await sendBotScriptZip(conn, from, msg);
    return;
  }

  // An active promo temporarily unlocks premium commands without consuming referrals.
  if (hasActivePromo(sender)) {
    await sendBotScriptZip(conn, from, msg);
    return;
  }

  // Normal users unlock the ZIP only after 10 confirmed/valid referrals.
  // Referrals already consumed by another premium command cannot be reused.
  const usable = getUnusedConfirmedReferrals(sender, 'botscript', 10);
  if (usable.length < 10) {
    await conn.sendMessage(from, { text: BOTSCRIPT_LOCK_MESSAGE }, { quoted: msg });
    return;
  }

  // Consume exactly the 10 referrals used for this premium unlock.
  await sendBotScriptZip(conn, from, msg);
  consumeReferrals(sender, 'botscript', usable);
}


async function bugZipCommand(conn, from, msg) {
  const sender = getSenderNumber(msg, from);
  if (!sender) {
    await conn.sendMessage(from, { text: BUGZIP_LOCK_MESSAGE }, { quoted: msg });
    return;
  }

  // A normal user cannot use the owner's inbox as a premium unlock route.
  if (isOwnerInboxForNonOwner(conn, msg, from)) {
    await conn.sendMessage(from, { text: BUGZIP_LOCK_MESSAGE }, { quoted: msg });
    return;
  }

  // The configured owner gets .bugzip directly, but only from their own personal chat.
  // Normal users are still required to have 12 NEW confirmed referrals.
  if (isOwnerSender(msg, from) && isPrivateChat(from)) {
    await conn.sendMessage(from, { text: BUGZIP_LINK_MESSAGE }, { quoted: msg });
    return;
  }

  // An active promo temporarily unlocks premium commands without consuming referrals.
  if (hasActivePromo(sender)) {
    await conn.sendMessage(from, { text: BUGZIP_LINK_MESSAGE }, { quoted: msg });
    return;
  }

  // .bugzip is a premium referral unlock: 12 NEW confirmed referrals are required.
  // Referrals already consumed by .botscript or another premium command are not reusable.
  const usable = getUnusedConfirmedReferrals(sender, 'bugzip', 12);
  if (usable.length < 12) {
    await conn.sendMessage(from, { text: BUGZIP_LOCK_MESSAGE }, { quoted: msg });
    return;
  }

  await conn.sendMessage(from, { text: BUGZIP_LINK_MESSAGE }, { quoted: msg });
  consumeReferrals(sender, 'bugzip', usable);
}

async function myRefCommand(conn, from, msg) {
  const userId = String(conn.__sigmaUserId || '').replace(/\D/g, '');
  if (!userId) return;
  const stats = getReferralStats(userId);
  const text =
    `🎁 *ʏᴏᴜʀ ʀᴇꜰᴇʀʀᴀʟ*\n` +
    `🔗 ${REFERRAL_BASE_URL}${stats.code}\n` +
    `🔑 ᴄᴏᴅᴇ: *${stats.code}*\n\n` +
    `👥 ᴛᴏᴛᴀʟ: *${stats.total}*\n` +
    `✅ ᴄᴏɴꜰɪʀᴍᴇᴅ: *${stats.confirmed}*   🟢 ᴄᴏɴɴᴇᴄᴛᴇᴅ: *${stats.connected}*   ⏳ ᴘᴇɴᴅɪɴɢ: *${stats.pending}*\n\n` +
    `_ᴀ ꜰʀɪᴇɴᴅ ᴄᴏᴜɴᴛs ᴀꜰᴛᴇʀ 2 ᴅᴀʏs ᴄᴏɴɴᴇᴄᴛᴇᴅ_`;
  await conn.sendMessage(from, { text }, { quoted: msg });
}

cmd({
  pattern: 'botscript',
  desc: 'Send SIGMAMD V2 after 10 valid referrals.',
  category: 'premium',
  react: '🔒',
  filename: __filename
}, async (conn, from, msg) => botScriptCommand(conn, from, msg));

cmd({
  pattern: 'bugzip',
  desc: 'Send BUG ZIP after 12 new valid referrals.',
  category: 'premium',
  react: '🛠️',
  filename: __filename
}, async (conn, from, msg) => bugZipCommand(conn, from, msg));

cmd({
  pattern: 'addpromo',
  desc: 'Owner-only timed premium promo code.',
  category: 'premium',
  react: '🎟️',
  filename: __filename
}, async (conn, from, msg, args) => addPromoCommand(conn, from, msg, args));

cmd({
  pattern: 'promo',
  desc: 'Activate a timed premium promo code.',
  category: 'premium',
  react: '🎁',
  filename: __filename
}, async (conn, from, msg, args) => promoCommand(conn, from, msg, args));

cmd({
  pattern: 'myref',
  desc: 'Show your personal referral link and stats.',
  category: 'premium',
  react: '🎁',
  filename: __filename
}, async (conn, from, msg) => myRefCommand(conn, from, msg));

module.exports = {
  PREMIUM_COMMANDS: ['botscript', 'bugzip', 'promo', 'myref'],
  PREMIUM_HANDLERS: { botscript: botScriptCommand, bugzip: bugZipCommand, addpromo: addPromoCommand, promo: promoCommand, myref: myRefCommand },
  registerConnection,
  markDisconnected,
  getReferralStats,
  refreshReferralQualification: () => { const store = loadStore(); qualifyReady(store); },
  REFERRAL_BASE_URL,
  // Exported for .follow command
  getSenderNumber,
  isPrivateChat,
  isOwnerSender,
  isOwnerInboxForNonOwner,
  hasActivePromo,
  getUnusedConfirmedReferrals,
  consumeReferrals
};
