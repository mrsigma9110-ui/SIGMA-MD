// .postf <source group link>
// Run it INSIDE the group that should receive the posts. From then on every new post in the source group is
// forwarded automatically, as it is, to this group.
//   .postf <group link>           add a source group
//   .postf off                    in a group: stop that group's sources; in your private inbox: stop ALL of them
//   .postf off <group link>       stop one source
//   .postf list                   show the sources (private inbox: all of them)
// Owner only. The connected account must be a member of the source group (it joins through the link if needed).
const fs = require('fs-extra');
const path = require('path');
const { cmd } = require('../inconnuboy');
const settings = require('./settings');
const { status } = require('../lib/fancy');
const { dataPath } = require('../lib/persistData');

const DATA_FILE = dataPath('postshare_data.json');
fs.ensureDirSync(path.dirname(DATA_FILE));
let data = { users: {} };
try { if (fs.existsSync(DATA_FILE)) data = fs.readJsonSync(DATA_FILE); } catch (_) { data = { users: {} }; }
if (!data || typeof data !== 'object' || !data.users || typeof data.users !== 'object') data = { users: {} };
const save = () => { try { fs.writeJsonSync(DATA_FILE, data); } catch (_) {} };
function rulesOf(userId) {
  const id = String(userId || '');
  if (!Array.isArray(data.users[id])) data.users[id] = [];
  return data.users[id];          // [{ src, dst, label }]
}


const ON_MSG = (desc) => status('✅', 'enabled', desc);
const OFF_MSG = (desc) => status('❌', 'disabled', desc);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAP_MS = Number(process.env.POSTSHARE_GAP_MS || 1200);
const ours = new Set();           // ids of messages this feature sent: never forwarded again (prevents A->B->A loops)
const seen = new Set();           // ids already handled
const queues = new Map();         // destination -> promise chain, so posts keep their order and are not sent in a burst
function remember(set, id) { if (!id) return; set.add(id); if (set.size > 3000) set.delete(set.values().next().value); }

function unwrap(m) {
  let c = m || {};
  for (let i = 0; i < 4; i++) {
    c = c.ephemeralMessage?.message || c.viewOnceMessage?.message || c.viewOnceMessageV2?.message
      || c.viewOnceMessageV2Extension?.message || c.documentWithCaptionMessage?.message || c;
  }
  return c;
}

const SKIP_TYPES = new Set(['protocolMessage', 'reactionMessage', 'senderKeyDistributionMessage', 'messageContextInfo',
  'pollUpdateMessage', 'editedMessage', 'keepInChatMessage', 'encReactionMessage', 'requestPhoneNumberMessage']);

// Only these message types are real, visible posts. Anything else (status mentions, placeholders, bot/system
// payloads...) renders as an empty bubble in the destination group, so it is never forwarded.
const POST_TYPES = new Set(['conversation', 'extendedTextMessage', 'imageMessage', 'videoMessage', 'audioMessage',
  'documentMessage', 'stickerMessage', 'contactMessage', 'contactsArrayMessage', 'locationMessage',
  'liveLocationMessage', 'ptvMessage', 'pollCreationMessage', 'pollCreationMessageV2', 'pollCreationMessageV3']);
const VISIBLE_RE = /[\s\p{Z}\p{Cf}\p{Cc}\u115F-\u1160\u17B4-\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3000\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/gu;
const isVisible = (t) => t != null && String(t).normalize('NFKC').replace(VISIBLE_RE, '').length > 0;
function isRealPost(content, type) {
  if (!POST_TYPES.has(type)) return false;
  if (type === 'conversation') return isVisible(content.conversation);
  if (type === 'extendedTextMessage') return isVisible(content.extendedTextMessage?.text);
  return true;
}

// Copy of the post that is safe to send into another group (no references to messages of the source group).
function cleanContent(message) {
  const content = JSON.parse(JSON.stringify(unwrap(message) || {}));
  delete content.messageContextInfo;
  delete content.senderKeyDistributionMessage;
  const type = Object.keys(content).find((k) => !SKIP_TYPES.has(k));
  if (!type || !isRealPost(content, type)) return null;
  const ci = content[type]?.contextInfo;
  if (ci && typeof ci === 'object') {
    for (const k of ['stanzaId', 'participant', 'quotedMessage', 'remoteJid', 'mentionedJid', 'groupMentions', 'expiration', 'ephemeralSettingTimestamp']) delete ci[k];
  }
  return { type, content };
}

async function forwardTo(conn, dst, msg) {
  const clean = cleanContent(msg.message);
  if (!clean) return;
  const messageId = `PS${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.toUpperCase();
  remember(ours, messageId);
  try {
    await conn.relayMessage(dst, clean.content, { messageId });
  } catch (e) {
    // plain-text posts can always fall back to a normal send
    const t = clean.content.conversation || clean.content.extendedTextMessage?.text;
    if (!t) throw e;
    const sent = await conn.sendMessage(dst, { text: t });
    remember(ours, sent?.key?.id);
  }
}

// Called for every incoming message (index.js). Only group messages from a configured source are used.
async function handleIncoming(conn, msg, body, userId, isIncomingCommand) {
  const from = String(msg?.key?.remoteJid || '');
  if (!from.endsWith('@g.us') || !msg?.message) return;
  const id = String(msg?.key?.id || '');
  if (id && (ours.has(id) || seen.has(id))) return;
  if (isIncomingCommand) return;                       // bot commands are not posts
  const targets = rulesOf(userId).filter((r) => r.src === from && r.dst && r.dst !== from);
  if (!targets.length) return;
  const inner = unwrap(msg.message);
  const type = Object.keys(inner).find((k) => !SKIP_TYPES.has(k));
  if (!type || !isRealPost(inner, type)) return;       // reactions, edits, protocol/empty messages, ...
  if (/stub|notification/i.test(type)) return;
  remember(seen, id);

  for (const r of targets) {
    const prev = queues.get(r.dst) || Promise.resolve();
    const next = prev.then(async () => {
      try { await forwardTo(conn, r.dst, msg); }
      catch (e) { console.error(`[${userId}] PostShare ${r.src} -> ${r.dst} failed:`, e?.message || e); }
      await sleep(GAP_MS);
    });
    queues.set(r.dst, next.catch(() => {}));
  }
}

async function resolveSource(conn, value) {
  const direct = String(value || '').trim();
  if (/^\d+(-\d+)?@g\.us$/.test(direct)) return { jid: direct, label: direct };
  const g = direct.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{10,})/i);
  if (!g) return null;
  const code = g[1];
  const info = await conn.groupGetInviteInfo(code);
  const jid = String(info?.id || '');
  if (!jid) throw new Error('Is link se group nahi mila (link expire ya galat ho sakta hai).');
  let isMember = false;
  try { isMember = Object.keys(await conn.groupFetchAllParticipating()).includes(jid); } catch (_) {}
  if (!isMember) {
    try { await conn.groupAcceptInvite(code); }
    catch (e) {
      const m = String(e?.message || e);
      if (!/already|conflict|409/i.test(m)) throw new Error(`Bot source group mein join nahi ho saka (${m}). Pehle account ko us group mein add karo, phir dobara try karo.`);
    }
  }
  return { jid, label: info?.subject || jid };
}

async function postshare(conn, from, msg, args, q, session) {
  const userId = String(session?.userId || conn?.__sigmaUserId || '');
  const reply = (text) => conn.sendMessage(from, { text }, { quoted: msg }).catch(() => {});
  if (!settings.isOwnerMessage(msg, conn, userId)) return reply('❌ Only the bot owner can use this command.');

  const inGroup = String(from).endsWith('@g.us');
  const rules = rulesOf(userId);
  const first = String(args?.[0] || '').toLowerCase();
  const rest = String(args?.slice(first === 'off' || first === 'list' ? 1 : 0).join(' ') || '').trim();

  if (first === 'list') {
    const mine = inGroup ? rules.filter((r) => r.dst === from) : rules;
    return reply(mine.length
      ? `📮 Sources:\n${mine.map((r, i) => `${i + 1}. ${r.label || r.src}${inGroup ? '' : `  →  ${r.dstLabel || r.dst}`}`).join('\n')}`
      : '📮 Koi source set nahi hai.');
  }

  if (first === 'off') {
    let removed = 0;
    if (!inGroup) {
      // From the owner's own inbox: stop everything that is running, whichever groups it was set in.
      removed = rules.length;
      rules.length = 0;
    } else if (rest) {
      let src;
      try { src = await resolveSource(conn, rest); } catch (e) { return reply(`❌ ${e?.message || e}`); }
      if (!src) return reply('❌ Sahi group link do.');
      for (let i = rules.length - 1; i >= 0; i--) if (rules[i].dst === from && rules[i].src === src.jid) { rules.splice(i, 1); removed++; }
    } else {
      for (let i = rules.length - 1; i >= 0; i--) if (rules[i].dst === from) { rules.splice(i, 1); removed++; }
    }
    save();
    return reply(removed ? OFF_MSG(inGroup ? 'Auto post forward stopped in this group' : `Auto post forward stopped everywhere (${removed})`) : 'Koi postf set nahi tha.');
  }

  if (!inGroup) {
    return reply('Ye command us group mein chalao jis mein posts chahiyen:\n.postf <source group link>\n\nSab band karne ke liye yahan inbox mein likho: .postf off');
  }
  if (!rest && !first) {
    return reply('Usage (jis group mein posts chahiye us mein bhejo):\n.postf <source group link>\n.postf list\n.postf off');
  }

  let src;
  try { src = await resolveSource(conn, [args?.[0], ...(args?.slice(1) || [])].join(' ')); }
  catch (e) { return reply(`❌ ${e?.message || e}`); }
  if (!src) return reply('❌ Sahi group link do.\nExample: .postf https://chat.whatsapp.com/XXXXXXXX');
  if (src.jid === from) return reply('❌ Source aur destination aik hi group nahi ho sakta.');

  let dstLabel = from;
  try { dstLabel = (await conn.groupMetadata(from))?.subject || from; } catch (_) {}
  const existing = rules.find((r) => r.src === src.jid && r.dst === from);
  if (existing) { existing.label = src.label; existing.dstLabel = dstLabel; }
  else rules.push({ src: src.jid, dst: from, label: src.label, dstLabel });
  save();
  return reply(ON_MSG(`Auto post forward in your groups (from ${src.label})`));
}

const POSTSHARE_COMMANDS = ['postf'];
const POSTSHARE_HANDLERS = {
  postf: (conn, from, msg, args, q, session) => postshare(conn, from, msg, args, q, session || { userId: conn?.__sigmaUserId || '' })
};

cmd({ pattern: 'postf', desc: 'Forward every new post of another group into this group.', category: 'owner', react: '📮', filename: __filename }, async (conn, mek, m, ctx) => {
  return postshare(conn, m, mek, ctx?.args || [], ctx?.q || '', ctx || { userId: conn?.__sigmaUserId || '' });
});

module.exports = { POSTSHARE_COMMANDS, POSTSHARE_HANDLERS, handleIncoming };
