// .gcdes   -> full description of the group it is used in
// .userdes -> the "About" text from a user's WhatsApp profile
//   .userdes                 your own (private chat: the other person's)
//   .userdes @mention        that user
//   .userdes (reply)         the user you replied to
//   .userdes 923001234567    that number
const { jidNormalizedUser } = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');

const PROFILEINFO_COMMANDS = ['gcdes', 'userdes'];
const REACTIONS = { gcdes: '📝', userdes: '👤' };

const norm = (j) => { try { return j ? jidNormalizedUser(j) : ''; } catch (_) { return ''; } };
const ctxOf = (msg) => {
  const m = msg?.message || {};
  const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m;
  const k = Object.keys(inner).find((x) => inner[x]?.contextInfo);
  return (k && inner[k].contextInfo) || {};
};

async function gcdes(conn, from, msg) {
  const reply = (text) => conn.sendMessage(from, { text }, { quoted: msg });
  if (!String(from).endsWith('@g.us')) return reply('❌ Ye command sirf group mein chalti hai.');
  try {
    const meta = await conn.groupMetadata(from);
    const desc = String(meta?.desc || '');
    if (!desc.trim()) return reply('ℹ️ Is group ki description set nahi hai.');
    return reply(desc);                       // exactly as written, nothing added or trimmed
  } catch (e) {
    return reply(`❌ Description nahi mili: ${e?.message || e}`);
  }
}

// Turn whatever we were given (pn jid, lid, number) into candidate jids for fetchStatus.
async function candidates(conn, from, jid, alt) {
  const out = [];
  const add = (j) => { j = norm(j); if (j && !out.includes(j)) out.push(j); };
  add(alt);
  if (jid.endsWith('@lid')) {
    try { add(await conn.signalRepository?.lidMapping?.getPNForLID?.(jid)); } catch (_) {}
    if (String(from).endsWith('@g.us')) {
      try {
        const meta = await conn.groupMetadata(from);
        const p = (meta?.participants || []).find((x) => norm(x.id) === jid || norm(x.lid) === jid);
        if (p) { add(p.phoneNumber); add(p.jid); if (!String(p.id).endsWith('@lid')) add(p.id); }
      } catch (_) {}
    }
  }
  add(jid);
  return out;
}

async function userdes(conn, from, msg, args) {
  const reply = (text) => conn.sendMessage(from, { text }, { quoted: msg });
  const ctx = ctxOf(msg);
  const isGroup = String(from).endsWith('@g.us');
  const num = String((args && args[0]) || '').replace(/\D/g, '');

  let jid = '', alt = '';
  if (ctx.mentionedJid?.[0]) jid = norm(ctx.mentionedJid[0]);
  else if (ctx.participant) jid = norm(ctx.participant);
  else if (num.length >= 7) jid = `${num}@s.whatsapp.net`;
  else if (!isGroup) jid = norm(from);
  else {
    jid = norm(msg?.key?.participant || msg?.participant);
    alt = msg?.key?.participantAlt;
  }
  if (msg?.key?.fromMe && !ctx.mentionedJid?.[0] && !ctx.participant && num.length < 7) jid = norm(conn.user?.id);
  if (!jid) return reply('❌ User nahi mila. Reply karo, mention karo ya number likho.');

  try {
    let status = null, usedJid = jid;
    for (const j of await candidates(conn, from, jid, alt)) {
      let res;
      try { res = await conn.fetchStatus(j); } catch (_) { continue; }
      const row = Array.isArray(res) ? res[0] : res;
      const text = row?.status?.status ?? (typeof row?.status === 'string' ? row.status : undefined);
      if (text !== undefined) { status = String(text); usedJid = j; break; }
    }
    if (status === null) return reply('ℹ️ Is user ki About/description nahi mili (private ya hidden ho sakti hai).');
    if (!status.trim()) return reply('ℹ️ Is user ne About nahi lagaya.');
    return conn.sendMessage(from, { text: status, mentions: [] }, { quoted: msg });
  } catch (e) {
    return reply(`❌ Error: ${e?.message || e}`);
  }
}

const PROFILEINFO_HANDLERS = {
  gcdes: (conn, from, msg) => gcdes(conn, from, msg),
  userdes: (conn, from, msg, args) => userdes(conn, from, msg, args)
};

cmd({ pattern: 'gcdes', desc: 'Show the full group description.', category: 'group', react: '📝', filename: __filename },
  async (conn, mek, m) => gcdes(conn, m, mek));
cmd({ pattern: 'userdes', desc: 'Show a user\'s profile About text.', category: 'main', react: '👤', filename: __filename },
  async (conn, mek, m, ctx) => userdes(conn, m, mek, ctx?.args || []));

module.exports = { PROFILEINFO_COMMANDS, PROFILEINFO_HANDLERS, REACTIONS };
