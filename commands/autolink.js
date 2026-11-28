const fs = require('fs-extra');
const path = require('path');
const { jidNormalizedUser } = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');
const settings = require('./settings');
const { status } = require('../lib/fancy');

const { dataPath } = require('../lib/persistData');
const DATA_FILE = dataPath('autolink_data.json');
fs.ensureDirSync(path.dirname(DATA_FILE));

let data = { users: {} };
try {
  if (fs.existsSync(DATA_FILE)) data = fs.readJsonSync(DATA_FILE);
} catch (_) {
  data = { users: {} };
}
if (!data || typeof data !== 'object') data = { users: {} };
if (!data.users || typeof data.users !== 'object') data.users = {};

function save() {
  fs.writeJsonSync(DATA_FILE, data);
}

function getUser(userId) {
  const id = String(userId || '').trim();
  if (!id) return { enabled: false, jid: '' };
  if (!data.users[id] || typeof data.users[id] !== 'object') {
    data.users[id] = { enabled: false, jid: '' };
  }
  if (typeof data.users[id].enabled !== 'boolean') data.users[id].enabled = !!data.users[id].jid;
  if (typeof data.users[id].jid !== 'string') data.users[id].jid = '';
  return data.users[id];
}

function normalizeDestination(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (value.endsWith('@g.us')) return value;
  if (value.endsWith('@newsletter')) return value;
  return null;
}

function extractLinks(text) {
  const source = String(text || '');
  const matches = source.match(/(?:https?:\/\/|www\.)[^\s<>]+/gi) || [];
  const cleaned = matches.map(link => link.replace(/[),.!?;:'\"]+$/g, ''));

  // Only official WhatsApp group invite links and WhatsApp channel links.
  // All other URLs are ignored.
  const whatsappOnly = /^(?:https?:\/\/)?(?:www\.)?(?:chat\.whatsapp\.com\/[^\s<>]+|whatsapp\.com\/channel\/[^\s<>]+)$/i;
  return [...new Set(cleaned.filter(link => whatsappOnly.test(link)))];
}

// The destination can now be given as a normal group invite link, a channel link, or (as before) a JID.
async function resolveDestination(conn, raw) {
  const value = String(raw || '').trim();
  const direct = normalizeDestination(value);
  if (direct) return { jid: direct, note: '' };

  const g = value.match(/chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{10,})/i);
  if (g) {
    const code = g[1];
    const info = await conn.groupGetInviteInfo(code);
    const jid = String(info?.id || '');
    if (!jid) throw new Error('Group link se group nahi mila (link expire ya galat ho sakta hai).');
    let isMember = false;
    try { isMember = Object.keys(await conn.groupFetchAllParticipating()).includes(jid); } catch (_) {}
    if (!isMember) {
      try { await conn.groupAcceptInvite(code); }
      catch (e) {
        const m = String(e?.message || e);
        if (!/already|conflict|409/i.test(m)) throw new Error(`Bot is group mein join nahi ho saka (${m}). Pehle account is group mein add karo, phir dobara set karo.`);
      }
    }
    return { jid, note: info?.subject ? `Group: ${info.subject}` : '' };
  }

  const c = value.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
  if (c) {
    if (typeof conn.newsletterMetadata !== 'function') throw new Error('Channel lookup is available nahi hai, JID (…@newsletter) use karo.');
    const meta = await conn.newsletterMetadata('invite', c[1]);
    const jid = String(meta?.id || meta?.jid || '');
    if (!jid.endsWith('@newsletter')) throw new Error('Channel link se channel nahi mila.');
    return { jid, note: meta?.name ? `Channel: ${meta.name}` : '' };
  }
  return null;
}

async function runAutoLink(conn, from, msg, args, q, session) {
  const userId = String(session?.userId || conn?.__sigmaUserId || '');
  if (!settings.isOwnerMessage(msg, conn, userId)) {
    return conn.sendMessage(from, { text: '❌ Only the bot owner can use this command.' }, { quoted: msg });
  }

  const first = String((args && args[0]) || q || '').trim();
  const cfg = getUser(userId);

  if (first.toLowerCase() === 'off') {
    cfg.enabled = false;
    cfg.jid = '';
    cfg.label = '';
    save();
    return conn.sendMessage(from, { text: status('❌', 'disabled', 'Auto link forward stopped') }, { quoted: msg });
  }

  if (!first) {
    const on = cfg.enabled && cfg.jid;
    return conn.sendMessage(from, {
      text: `${on ? status('✅', 'enabled', `Auto link forward to ${cfg.label || 'your group/channel'}`) : status('❌', 'disabled', 'Auto link forward is off')}\n\nUsage:\n.autolinkf <group ya channel ka link>\n.autolinkf off`
    }, { quoted: msg });
  }

  let dest;
  try { dest = await resolveDestination(conn, first); }
  catch (e) { return conn.sendMessage(from, { text: `❌ ${e?.message || e}` }, { quoted: msg }); }
  if (!dest) {
    return conn.sendMessage(from, {
      text: '❌ Usage: .autolinkf <group ya channel link>\nExample:\n.autolinkf https://chat.whatsapp.com/XXXXXXXX\n.autolinkf https://whatsapp.com/channel/XXXXXXXX'
    }, { quoted: msg });
  }

  cfg.jid = dest.jid;
  cfg.label = dest.note;
  cfg.enabled = true;
  save();

  return conn.sendMessage(from, {
    text: status('✅', 'enabled', `Auto link forward to ${dest.note || 'your group/channel'}`)
  }, { quoted: msg });
}

const recentForwarded = new Set();   // a message is never forwarded twice

async function handleIncoming(conn, msg, body, userId, isOwner, isMe) {
  // Any WhatsApp group/channel link that reaches the connected account's private inbox is forwarded, unchanged, to
  // the destination its owner saved with .autolinkf. The owner's own "Message yourself" chat counts as an inbox too.
  const from = String(msg?.key?.remoteJid || '');
  if (!from || from.endsWith('@g.us') || from.endsWith('@newsletter') || from === 'status@broadcast') return;

  if (isMe) {
    const own = [conn?.user?.id, conn?.user?.lid].filter(Boolean).map((j) => { try { return jidNormalizedUser(j); } catch (_) { return ''; } });
    if (!own.includes(from)) return;   // messages the owner sends to OTHER people are ignored
  }

  // Never forward the setup/broadcast commands themselves (they contain links too).
  if (/^\s*[.!#\/]\s*(autolinkf|brodcast|broadcast|postf)\b/i.test(String(body || ''))) return;

  const cfg = getUser(userId);
  if (!cfg.enabled || !cfg.jid) return;

  const links = extractLinks(body);
  if (!links.length) return;

  const dedupeKey = `${userId}:${msg?.key?.id || ''}`;
  if (msg?.key?.id) {
    if (recentForwarded.has(dedupeKey)) return;
    recentForwarded.add(dedupeKey);
    if (recentForwarded.size > 500) recentForwarded.delete(recentForwarded.values().next().value);
  }

  // Forward the original message, with a raw relay fallback for Baileys builds
  // where copyNForward is unavailable or rejects link-preview messages.
  const forwardOriginal = async () => {
    let lastError = null;
    if (typeof conn.copyNForward === 'function') {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await conn.copyNForward(cfg.jid, msg, true);
          return true;
        } catch (error) {
          lastError = error;
          await new Promise(resolve => setTimeout(resolve, 250));
        }
      }
    }
    if (typeof conn.relayMessage === 'function' && msg?.message) {
      try {
        const messageId = `${msg?.key?.id || 'autolink'}-${Date.now()}`;
        await conn.relayMessage(cfg.jid, msg.message, { messageId });
        return true;
      } catch (error) {
        lastError = error;
      }
    }
    // Last resort (e.g. channels do not accept relayed messages): send the same text, links unchanged.
    try {
      await conn.sendMessage(cfg.jid, { text: String(body || links.join('\n')) });
      return true;
    } catch (error) { lastError = error; }
    throw lastError || new Error('Original-message forwarding is unavailable');
  };

  try {
    await forwardOriginal();
  } catch (error) {
    console.error(`[${userId}] AutoLink send failed:`, error.message);
  }
}

const AUTOLINK_COMMANDS = ['autolinkf'];
const AUTOLINK_HANDLERS = {
  autolinkf: (conn, from, msg, args, q, session) => runAutoLink(conn, from, msg, args, q, session || { userId: conn?.__sigmaUserId || '' })
};

cmd({ pattern: 'autolinkf', desc: 'Set a group/channel link; links sent to your inbox are auto-forwarded there.', category: 'owner', react: '🔗', filename: __filename }, async (conn, mek, m, ctx) => {
  return runAutoLink(conn, m, mek, ctx?.args || [], ctx?.q || '', ctx || { userId: conn?.__sigmaUserId || '' });
});

module.exports = { AUTOLINK_COMMANDS, AUTOLINK_HANDLERS, handleIncoming };
