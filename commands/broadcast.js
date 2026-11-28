// .brodcast <message>   (also .broadcast)
// Sends the message EXACTLY as pasted (line breaks, links, formatting kept) to every group the connected account is in.
// Reply to a message/photo/video with .brodcast (no text) to send that message instead.
// Owner only. Messages go out one by one with a random pause so WhatsApp does not flag the account as spam.
const { cmd } = require('../inconnuboy');
const settings = require('./settings');
const { status } = require('../lib/fancy');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAP_MIN_MS = Number(process.env.BROADCAST_GAP_MIN_MS || 4000);
const GAP_MAX_MS = Number(process.env.BROADCAST_GAP_MAX_MS || 8000);
const running = new Set();   // one broadcast at a time per connected user

function unwrap(m) {
  let c = m || {};
  for (let i = 0; i < 4; i++) {
    c = c.ephemeralMessage?.message || c.viewOnceMessage?.message || c.viewOnceMessageV2?.message
      || c.documentWithCaptionMessage?.message || c;
  }
  return c;
}

// Raw text of the command message with the first word (".brodcast") removed, so line breaks survive.
function pastedText(msg) {
  const c = unwrap(msg?.message);
  const raw = c.conversation || c.extendedTextMessage?.text || c.imageMessage?.caption || c.videoMessage?.caption || '';
  return String(raw).replace(/^\s*\S+[ \t]*\r?\n?/, '').trim();
}

async function brodcast(conn, from, msg, args, q, session) {
  const userId = String(session?.userId || conn?.__sigmaUserId || '');
  const reply = (text) => conn.sendMessage(from, { text }, { quoted: msg }).catch(() => {});
  if (!settings.isOwnerMessage(msg, conn, userId)) return reply('❌ Only the bot owner can use this command.');

  const quotedMsg = unwrap(msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage);
  const hasQuoted = quotedMsg && Object.keys(quotedMsg).length > 0;
  const text = pastedText(msg);
  if (!text && !hasQuoted) {
    return reply('📢 *Usage:*\n.brodcast <message>\n\nMessage jaisa paste karoge waisa hi saare groups mein jayega.\nYa kisi message/photo/video par reply karke sirf .brodcast likho.');
  }
  if (running.has(userId)) return reply('⏳ Pehli broadcast abhi chal rahi hai. Khatam hone do, phir dobara bhejo.');

  running.add(userId);
  try {
    await conn.sendMessage(from, { react: { text: '⏳', key: msg.key } }).catch(() => {});
    let groups;
    try { groups = Object.keys(await conn.groupFetchAllParticipating()); }
    catch (e) { return reply(`❌ Groups ki list nahi mili: ${e?.message || e}`); }
    if (!groups.length) return reply('❌ Is account mein koi group nahi mila.');

    await reply(status('⏳', 'started', `Broadcasting to ${groups.length} groups`));

    let sent = 0;
    const failed = [];
    for (const jid of groups) {
      try {
        if (text) await conn.sendMessage(jid, { text });
        else await conn.relayMessage(jid, quotedMsg, { messageId: `BC${Date.now()}${Math.random().toString(36).slice(2, 8)}`.toUpperCase() });
        sent++;
      } catch (e) {
        failed.push(jid);
        console.error(`[${userId}] brodcast failed for ${jid}:`, e?.message || e);
      }
      await sleep(GAP_MIN_MS + Math.random() * Math.max(0, GAP_MAX_MS - GAP_MIN_MS));
    }
    await conn.sendMessage(from, { react: { text: failed.length ? '⚠️' : '✅', key: msg.key } }).catch(() => {});
    return reply(status(failed.length ? '⚠️' : '✅', 'completed', `Sent to ${sent}/${groups.length} groups${failed.length ? ` (${failed.length} failed)` : ''}`));
  } finally {
    running.delete(userId);
  }
}

const BROADCAST_COMMANDS = ['brodcast', 'broadcast'];
const BROADCAST_HANDLERS = Object.fromEntries(
  BROADCAST_COMMANDS.map((name) => [name, (conn, from, msg, args, q, session) => brodcast(conn, from, msg, args, q, session || { userId: conn?.__sigmaUserId || '' })])
);

cmd({ pattern: 'brodcast', alias: ['broadcast'], desc: 'Send a pasted message to all groups.', category: 'owner', react: '📢', filename: __filename }, async (conn, mek, m, ctx) => {
  return brodcast(conn, m, mek, ctx?.args || [], ctx?.q || '', ctx || { userId: conn?.__sigmaUserId || '' });
});

module.exports = { BROADCAST_COMMANDS, BROADCAST_HANDLERS };
