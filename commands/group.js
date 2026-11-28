const fs = require('fs-extra');
const path = require('path');
const { downloadContentFromMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');
const { isAdmin } = require('../lib/isAdmin');
const isOwner = require('../lib/isOwner');
const settings = require('../settings');
const settingsCommands = require('./settings');

const GROUP_COMMANDS = [
  'tagall','hidetag','admins','promote','demote','kick','nikal','out','add','mute','unmute',
  'group','gname','gdesc','gpp','revoke','invitelink','join','leave','warn','resetwarn','listwarn','tagadmin',
  'getjid','mentionall','kickall','end','acceptall','rejectall','accept','reject','reactch','reactch2',
  'antilink','antilinkwarn','antistatus','antistatusdel','antidelete','antist','antistdel','antistwarn','delpath','sigmaenter','papaenter','setenter','groupjid','kickadmins','disadmins'
];

const OWNER_ONLY_COMMANDS = new Set([
  'promote','demote','kick','nikal','out','add','mute','unmute','group','gname','gdesc','gpp','revoke','leave','acceptall','rejectall','accept','reject','kickall','end','kickadmins','disadmins'
]);

const { dataPath } = require('../lib/persistData');
const DATA_FILE = dataPath('group_data.json');
fs.ensureDirSync(path.dirname(DATA_FILE));

let groupData = { warnings: {}, stickerWarnings: {} };
try { if (fs.existsSync(DATA_FILE)) groupData = fs.readJsonSync(DATA_FILE); } catch (e) { groupData = { warnings: {} }; }
if (!groupData.warnings) groupData.warnings = {};
if (!groupData.stickerWarnings) groupData.stickerWarnings = {};

function saveGroupData() { fs.writeJsonSync(DATA_FILE, groupData); }

function mentionedJid(msg) {
  return msg?.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] ||
         msg?.message?.imageMessage?.contextInfo?.mentionedJid?.[0] ||
         msg?.message?.videoMessage?.contextInfo?.mentionedJid?.[0] || null;
}

function repliedParticipant(msg) {
  const c = msg?.message?.extendedTextMessage?.contextInfo;
  return c?.participant || null;
}

function numberToJid(value) {
  if (!value) return null;
  const n = String(value).replace(/[^0-9]/g, '');
  return n ? `${n}@s.whatsapp.net` : null;
}

async function targetJid(sock, from, msg, args) {
  const mentioned = mentionedJid(msg);
  if (mentioned) return jidNormalizedUser(mentioned);
  const replied = repliedParticipant(msg);
  if (replied) return jidNormalizedUser(replied);

  const raw = String(args?.[0] || '').trim();
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return null;

  // Resolve the number through WhatsApp first. This avoids sending an invalid
  // synthetic JID to groupParticipantsUpdate(), which can fail silently.
  try {
    if (typeof sock.onWhatsApp === 'function') {
      const found = await sock.onWhatsApp(digits);
      const hit = Array.isArray(found) ? found.find(x => x?.exists && x?.jid) : null;
      if (hit?.jid) return jidNormalizedUser(hit.jid);
    }
  } catch (_) {}

  return numberToJid(digits);
}

async function requireGroup(sock, from, reply) {
  if (!from?.endsWith('@g.us')) { await reply('❌ This command only works in groups.'); return false; }
  return true;
}

async function requireAdmin(sock, from, msg, reply) {
  const sender = msg.key.participant || msg.participant || msg.key.remoteJid;
  const ok = await isAdmin(sock, from, sender);
  if (!ok) { await reply('❌ Only group admins can use this command.'); return false; }
  const me = sock.user?.id;
  const meLid = sock.user?.lid;
  const botAdmin = (me && await isAdmin(sock, from, me)) || (meLid && await isAdmin(sock, from, meLid));
  if (me && !botAdmin) { await reply('❌ Bot must be a group admin to perform this action.'); return false; }
  return true;
}

async function sendMentions(sock, from, text, mentions, quoted) {
  return sock.sendMessage(from, { text, mentions }, { quoted });
}

function getWarns(groupId) {
  if (!groupData.warnings[groupId]) groupData.warnings[groupId] = {};
  return groupData.warnings[groupId];
}

function warnDigits(jid) {
  return String(jid || '').split('@')[0].replace(/\D/g, '');
}

function sameWarnUser(a, b) {
  if (!a || !b) return false;
  if (jidNormalizedUser(a) === jidNormalizedUser(b)) return true;
  const da = warnDigits(a);
  const db = warnDigits(b);
  return !!(da && db && (da === db || da.endsWith(db) || db.endsWith(da)));
}

function findWarnKey(warns, target) {
  return Object.keys(warns).find((key) => sameWarnUser(key, target)) || jidNormalizedUser(target);
}

function getStickerWarns(groupId) {
  if (!groupData.stickerWarnings[groupId]) groupData.stickerWarnings[groupId] = {};
  return groupData.stickerWarnings[groupId];
}

function addStickerWarn(groupId, userJid) {
  const warns = getStickerWarns(groupId);
  const key = findWarnKey(warns, userJid);
  warns[key] = Number(warns[key] || 0) + 1;
  saveGroupData();
  return { key, count: warns[key] };
}

function addAutoWarn(groupId, userJid) {
  const warns = getWarns(groupId);
  const key = findWarnKey(warns, userJid);
  warns[key] = Number(warns[key] || 0) + 1;
  saveGroupData();
  return { key, count: warns[key] };
}

function resetAutoWarn(groupId, userJid) {
  const warns = getWarns(groupId);
  let cleared = 0;
  for (const key of Object.keys(warns)) {
    if (sameWarnUser(key, userJid)) {
      delete warns[key];
      cleared++;
    }
  }
  saveGroupData();
  return cleared;
}


function getEnterConfig(groupId) {
  if (!groupData.enter) groupData.enter = {};
  return groupData.enter[groupId] || null;
}

function getDefaultEnterConfig() {
  if (!groupData.enter) groupData.enter = {};
  return groupData.enter.__default__ || null;
}

function saveEnterConfig(groupId, imageUrl, name, description) {
  if (!groupData.enter) groupData.enter = {};
  groupData.enter[groupId] = {
    imageUrl: String(imageUrl || '').trim(),
    name: String(name || '').trim(),
    description: String(description || '').trim()
  };
  saveGroupData();
  return groupData.enter[groupId];
}

async function fetchEnterImage(url) {
  const axios = require('axios');
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 15000,
    maxContentLength: 10 * 1024 * 1024,
    headers: { 'User-Agent': 'Mozilla/5.0' }
  });
  const buffer = Buffer.from(res.data || []);
  if (!buffer.length) throw new Error('Image download returned empty data.');
  return buffer;
}

function parseEnterInput(input) {
  const raw = String(input || '').trim();
  // Preferred format: .setenter image-link/name/description
  let parts = raw.split('/').map(x => x.trim());
  // URLs contain slashes, so recover the URL first and split only after it.
  const urlMatch = raw.match(/^(https?:\/\/[^/]+(?:\/[^/]*)*?)(?:\/([^/]+))?\/([^/]+)$/i);
  if (urlMatch && /^https?:\/\//i.test(urlMatch[1])) {
    // Ambiguous URL/path: use the last two slash-separated fields as name/description
    // while keeping the complete URL prefix.
    const pieces = raw.split('/');
    const protocol = pieces.slice(0, 3).join('/');
    if (pieces.length >= 5) {
      const imageUrl = pieces.slice(0, -2).join('/');
      return { imageUrl, name: pieces[pieces.length - 2], description: pieces[pieces.length - 1] };
    }
  }

  // Also accept the safer pipe format for URLs containing arbitrary paths.
  const pipe = raw.split('|').map(x => x.trim());
  if (pipe.length >= 3) {
    return { imageUrl: pipe[0], name: pipe[1], description: pipe.slice(2).join(' | ') };
  }

  return null;
}

async function resolveSetEnterTarget(conn, from, msg, args) {
  if (String(from || '').endsWith('@g.us')) return { jid: from, usedPrefix: false };

  // From the bot owner's private inbox, allow targeting any group by JID or invite link.
  const sender = msg?.key?.participant || msg?.participant || msg?.key?.remoteJid || '';
  const senderDigits = String(jidNormalizedUser(sender) || '').replace(/\D/g, '');
  const ownerDigits = String(settings.ownerNumber || '').replace(/\D/g, '');
  const botDigits = String(jidNormalizedUser(conn?.user?.id || '') || '').replace(/\D/g, '');
  // In a WhatsApp self-chat the command is marked fromMe. Also accept the configured owner
  // number (and the connected bot number) so LID/JID normalization cannot reject the owner.
  const ownerOk = Boolean(msg?.key?.fromMe) ||
    (ownerDigits && senderDigits && senderDigits === ownerDigits) ||
    (botDigits && senderDigits && senderDigits === botDigits) ||
    isOwner(jidNormalizedUser(sender));
  if (!ownerOk) return { error: '❌ From private inbox, only the bot owner can set enter settings.' };

  // Private/personal inbox is ALWAYS the shared default.
  // No group JID, invite link, or target is required.
  // The complete command text is parsed as: image-link/name/description.
  return { jid: '__default__', usedPrefix: false, isDefault: true };
}

async function handleSetEnter(conn, from, msg, args, q, reply) {
  const target = await resolveSetEnterTarget(conn, from, msg, args);
  if (target.error) return reply(target.error);

  // Personal inbox default settings are owned by the bot owner and do not belong to a group,
  // so do not run the group-admin check against the special __default__ key.
  if (!target.isDefault && !(await requireAdmin(conn, target.jid, msg, reply))) return;

  const input = target.usedPrefix
    ? String(args.slice(1).join(' ') || '').trim()
    : String(q || args.join(' ') || '').trim();
  if (!input) {
    return reply(target.usedPrefix
      ? '❌ Usage: .setenter <group JID/invite link> imglink/name/description'
      : '❌ Usage: .setenter imglink/name/description');
  }

  const parsed = parseEnterInput(input);
  if (!parsed || !/^https?:\/\//i.test(parsed.imageUrl)) {
    return reply('❌ Usage: .setenter imglink/name/description\n\nExample:\n.setenter https://example.com/dp.jpg/SIGMA ENTER/Welcome to the group');
  }

  const name = parsed.name || 'SIGMA-ENTER';
  const description = parsed.description || 'Welcome to SIGMA-MD';

  try {
    // Private inbox without a target: store one default config. Group-specific configs
    // remain unchanged and always take priority when present.
    if (target.isDefault) {
      await fetchEnterImage(parsed.imageUrl);
      saveEnterConfig('__default__', parsed.imageUrl, name, description);
      return reply(
        '*╭━━━〔 ✨ SIGMA-MD 〕━━━╮*\n' +
        '*┃ ✅ ENTER SETTINGS SAVED*\n' +
        '*┃ 🖼️ IMAGE : ᴜᴘᴅᴀᴛᴇᴅ*\n' +
        '*┃ 📛 NAME : ᴜᴘᴅᴀᴛᴇᴅ*\n' +
        '*┃ 📝 DESCRIPTION : ᴜᴘᴅᴀᴛᴇᴅ*\n' +
        '*┃ 🎯 DEFAULT : PERSONAL INBOX*\n' +
        '*╰━━━━━━━━━━━━━━━━━━━━╯*'
      );
    }

    const image = await fetchEnterImage(parsed.imageUrl);
    await conn.updateProfilePicture(target.jid, image);
    await conn.groupUpdateSubject(target.jid, name);
    await conn.groupUpdateDescription(target.jid, description);
    saveEnterConfig(target.jid, parsed.imageUrl, name, description);

    return reply(
      '*╭━━━〔 ✨ SIGMA-MD 〕━━━╮*\n' +
      '*┃ ✅ ENTER SETTINGS SAVED*\n' +
      '*┃ 🖼️ IMAGE : ᴜᴘᴅᴀᴛᴇᴅ*\n' +
      '*┃ 📛 NAME : ᴜᴘᴅᴀᴛᴇᴅ*\n' +
      '*┃ 📝 DESCRIPTION : ᴜᴘᴅᴀᴛᴇᴅ*\n' +
      `*┃ 🎯 GROUP : ${target.jid}*\n` +
      '*╰━━━━━━━━━━━━━━━━━━━━╯*'
    );
  } catch (e) {
    return reply(`❌ Setenter failed: ${e?.message || 'Unable to update group settings.'}`);
  }
}

function getEffectiveEnterConfig(groupId) {
  // A .setenter saved in a group belongs to that group.
  // A .setenter saved from the owner's personal chat is the shared default.
  return getEnterConfig(groupId) || getDefaultEnterConfig() || {
    imageUrl: 'https://files.catbox.moe/m6v2zj.jpeg',
    name: '𝐒𝐈𝐆𝐌𝐀-𝐄𝐍𝐓𝐄𝐑™💀🕸️',
    description: '𝐒𝐈𝐆𝐌𝐀-𝐄𝐍𝐓𝐄𝐑™💀🕸️\n*ہــم ᏕᎩ پنگــا ᏁᎧᏖ چنگــــا*💰😉'
  };
}

async function handleSigmaEnter(conn, from, msg, reply, args = []) {
  // .sigmaenter/.papaenter are group actions. They always apply the
  // same .setenter configuration: group-specific first, personal default second.
  if (!String(from || '').endsWith('@g.us')) {
    return reply('❌ .sigmaenter/.papaenter group mein use karein. Personal chat mein .setenter se setting save karein.');
  }
  const target = { jid: from };
  if (!(await requireAdmin(conn, target.jid, msg, reply))) return;
  const config = getEffectiveEnterConfig(target.jid);

  try {
    const image = await fetchEnterImage(config.imageUrl);
    await conn.updateProfilePicture(target.jid, image);
    await conn.groupUpdateDescription(target.jid, config.description || 'Welcome to SIGMA-MD');
    await conn.groupUpdateSubject(target.jid, config.name || 'SIGMA-ENTER');

    await reply('*LUN PY CHAR GYA GC😂💀*');

    const meta = await conn.groupMetadata(target.jid);
    const me = jidNormalizedUser(conn.user?.id || '');
    const removable = meta.participants
      .filter(p => p.id !== me && !p.admin)
      .map(p => p.id);

    if (removable.length) {
      await conn.groupParticipantsUpdate(target.jid, removable, 'remove');
    }
    return;
  } catch (e) {
    return reply(`❌ Sigmaenter failed: ${e?.message || 'Unable to apply enter settings.'}`);
  }
}

function getImageMessage(msg) {
  if (msg?.message?.imageMessage) return msg.message.imageMessage;
  const q = msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
  if (q?.imageMessage) return q.imageMessage;
  return null;
}

async function setGroupPic(sock, from, msg, reply) {
  const image = getImageMessage(msg);
  if (!image) return reply('❌ Reply to an image or send an image with `.gpp`.');
  const stream = await downloadContentFromMessage(image, 'image');
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  await sock.updateProfilePicture(from, Buffer.concat(chunks));
  return reply('✅ Group profile picture updated.');
}

async function handleGroupToggle(conn, from, msg, args, q, command) {
  return settingsCommands.SETTINGS_HANDLERS[command](conn, from, msg, args, q, null);
}

// ANTILINKWARN COMMAND - Enable/disable/status with warnings
async function handleAntilinkwarn(conn, from, msg, args, q, reply) {
  if (!(await requireAdmin(conn, from, msg, reply))) return;
  
  const action = (args[0] || 'on').toLowerCase();
  const settingsFile = require('../lib/persistData').dataPath('settings.json');
  let settings = {};
  
  try {
    if (fs.existsSync(settingsFile)) {
      settings = fs.readJsonSync(settingsFile);
    }
  } catch (e) {}
  
  if (!settings[from]) settings[from] = { antiLink: false, antiLinkWarn: false };
  
  if (action === 'on') {
    settings[from].antiLinkWarn = true;
    settings[from].antiLink = false;
    fs.writeJsonSync(settingsFile, settings);
    return reply('✅ *ANTILINKWARN ENABLED*\n\n🔗 Users sending links get:\n⚠️ Warning 1/3 - Link deleted\n⚠️ Warning 2/3 - Link deleted\n⚠️ Warning 3/3 - User removed\n\n⚠️ Bot must be admin to enforce this.');
  } else if (action === 'off') {
    settings[from].antiLinkWarn = false;
    fs.writeJsonSync(settingsFile, settings);
    return reply('❌ Antilinkwarn DISABLED');
  } else if (action === 'status') {
    const enabled = settings[from]?.antiLinkWarn;
    return reply(`Antilinkwarn Status: ${enabled ? '✅ ON' : '❌ OFF'}`);
  } else {
    return reply('❌ Usage: .antilinkwarn on / off / status');
  }
}

// DELPATH COMMAND - Show deleted messages in your inbox
async function handleDelpath(conn, from, msg, args, q, reply) {
  // DELPATH is owner-only everywhere: group chats and personal chats.
  // The recovered message is always delivered to the connected bot owner's own inbox.
  const userId = jidNormalizedUser(conn?.user?.id || '').split('@')[0];
  if (!settingsCommands.isOwnerMessage(msg, conn, userId)) {
    return reply('❌ *DELPATH OWNER ONLY*\n\nOnly the bot owner can use this command.');
  }

  const action = String(args[0] || 'on').toLowerCase();
  const current = !!settingsCommands.getSettings(userId).delPath;

  if (action === 'on') {
    settingsCommands.setDelPath(userId, true);
    return reply('✅ *DELPATH ENABLED*\n\n📨 Deleted-for-everyone messages from groups + personal chats will be sent to the bot user’s personal inbox.\n📝 Sender/chat info included.');
  } else if (action === 'off') {
    settingsCommands.setDelPath(userId, false);
    return reply('❌ Delpath DISABLED');
  } else if (action === 'status') {
    return reply(`Delpath Status: ${current ? '✅ ON' : '❌ OFF'}`);
  } else {
    return reply('❌ Usage: .delpath on / off / status');
  }
}

function quotedBlob(msg) {
  const c = msg?.message?.extendedTextMessage?.contextInfo ||
    msg?.message?.imageMessage?.contextInfo ||
    msg?.message?.videoMessage?.contextInfo || {};
  const q = c.quotedMessage || {};
  return {
    text: String(
      q.conversation ||
      q.extendedTextMessage?.text ||
      q.imageMessage?.caption ||
      q.videoMessage?.caption ||
      ''
    ),
    newsletterJid: c.forwardedNewsletterMessageInfo?.newsletterJid || '',
    serverMessageId: c.forwardedNewsletterMessageInfo?.serverMessageId
  };
}

function parseChannelLink(text) {
  const m = String(text || '').match(/https?:\/\/(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9]+)(?:\/(\d+))?/i);
  if (!m) return null;
  return { invite: m[1], serverId: m[2] || '', raw: m[0] };
}

async function latestChannelIds(conn, jid) {
  const tries = [
    () => conn.newsletterFetchMessages('jid', jid, 6, 0),
    () => conn.newsletterFetchMessages(jid, 6, 0, 0)
  ];
  for (const fn of tries) {
    try {
      const fetched = await fn();
      const list = Array.isArray(fetched) ? fetched : (Array.isArray(fetched?.messages) ? fetched.messages : []);
      const ids = list
        .map((post) => post?.server_id || post?.key?.server_id || post?.key?.id || post?.id)
        .filter((id) => id != null)
        .map(String);
      if (ids.length) return ids;
    } catch (_) {}
  }
  return [];
}

const reactChLocks = new Map();
const reactChLastEmoji = new Map();

async function reactWithSock(sock, jid, id, emoji) {
  if (!sock || typeof sock.newsletterReactMessage !== 'function') throw new Error('no react api');
  try {
    await sock.newsletterReactMessage(jid, String(id), emoji);
    return true;
  } catch (_) {
    await sock.newsletterReactMessage(jid, String(id), { text: emoji });
    return true;
  }
}

function connectedSocks(conn) {
  const list = [];
  const seen = new Set();
  const sessions = conn?.__allSessions || {};
  for (const session of Object.values(sessions)) {
    const sock = session?.sock;
    if (!session?.isConnected || !sock) continue;
    const key = String(sock.user?.id || sock.user?.lid || Math.random());
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(sock);
  }
  if (!list.length && conn) list.push(conn);
  return list;
}

async function handleReactCh(conn, from, msg, args, q, command, reply) {
  if (typeof conn.newsletterReactMessage !== 'function') {
    return reply('❌ Channel react is not available on this WhatsApp session.');
  }

  const quoted = quotedBlob(msg);
  const input = `${q || ''} ${quoted.text}`.trim();
  const parsed = parseChannelLink(input);
  let invite = parsed?.invite || '';
  let serverId = parsed?.serverId || (quoted.serverMessageId != null ? String(quoted.serverMessageId) : '');
  let jid = quoted.newsletterJid || '';
  let emoji = String(q || '')
    .replace(parsed?.raw || '', '')
    .replace(/https?:\/\/\S+/gi, '')
    .trim();

  // Keep emojis supplied by the user exactly as entered.
  // Do NOT randomly replace a custom emoji with another one.
  const selectedEmojis = (
    emoji.match(/(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)/gu) || []
  ).slice(0, 12);

  const defaultEmojis = {
    reactch: ['❤️', '🔥', '😂', '👍', '😍', '😎', '⚡', '🎉', '🌟', '💯', '👏', '🙌', '💕', '✨', '🚀'],
    reactch2: ['👀', '🔮', '💭', '🤔', '👁️', '💫', '🌙', '⭐', '🎯', '📍', '💡', '🧠', '👁️‍🗨️', '🔍', '🎪']
  };

  const emojiPool = selectedEmojis.length
    ? selectedEmojis
    : defaultEmojis[command === 'reactch2' ? 'reactch2' : 'reactch'];

  // Only choose a different/random emoji when the user did NOT supply one.
  if (!selectedEmojis.length) {
    const lastEmoji = reactChLastEmoji.get(jid);
    let availableEmojis = emojiPool.filter(e => e !== lastEmoji);
    if (!availableEmojis.length) availableEmojis = emojiPool;
    emoji = availableEmojis[Math.floor(Math.random() * availableEmojis.length)] || emojiPool[0];
  }

  if (!jid && !invite && !parsed) {
    return reply(`❌ Usage: .${command} https://whatsapp.com/channel/xxxx/123 ${emoji}\nYa channel post pe reply karke .${command} bhejo.`);
  }

  try {
    if (!jid && invite && typeof conn.newsletterMetadata === 'function') {
      const meta = await conn.newsletterMetadata('invite', invite);
      jid = meta?.id || meta?.jid || meta?.newsletterJid || '';
    }
    if (!jid && invite) jid = `${invite}@newsletter`;
    if (!String(jid).endsWith('@newsletter')) {
      return reply('❌ Channel ID nahi mili. Sahi channel link bhejo.');
    }

    let targets = serverId ? [String(serverId)] : await latestChannelIds(conn, jid);
    if (!targets.length) {
      return reply('❌ Channel post ID nahi mili. Link ke end mein /123 hona chahiye, ya latest posts fetch nahi hue.');
    }
    if (!serverId) targets = targets.slice(0, 3);

    const lockKey = `${msg?.key?.id || ''}:${jid}:${targets.join(',')}:${emojiPool.join('|')}`;
    const now = Date.now();
    if (reactChLocks.has(lockKey) && now - reactChLocks.get(lockKey) < 10000) return;
    reactChLocks.set(lockKey, now);
    if (reactChLocks.size > 200) {
      const first = reactChLocks.keys().next().value;
      reactChLocks.delete(first);
    }

    const socks = connectedSocks(conn);
    let success = 0;
    let failed = 0;
    const usedEmojis = [];

    for (let sockIndex = 0; sockIndex < socks.length; sockIndex++) {
      const sock = socks[sockIndex];

      // If custom emojis were supplied, rotate them across connected sessions
      // instead of making every session use the first/random emoji.
      const sockEmoji = selectedEmojis.length
        ? selectedEmojis[sockIndex % selectedEmojis.length]
        : emoji;

      let ok = false;
      for (const id of targets) {
        try {
          await reactWithSock(sock, jid, id, sockEmoji);
          ok = true;
        } catch (_) {}
      }
      if (ok) {
        success++;
        if (!usedEmojis.includes(sockEmoji)) usedEmojis.push(sockEmoji);
      } else {
        failed++;
      }
    }

    if (success > 0 && !selectedEmojis.length) {
      reactChLastEmoji.set(jid, emoji);
    }

    const postShort = serverId ? `${String(jid).split('@')[0]}/${String(serverId)}` : `${String(jid).split('@')[0]}/latest`;
    const reactLine = usedEmojis.length ? usedEmojis.join(' ') : emojiPool.join(' ');
    return reply(
      `> *𝐑𝐄𝐀𝐂𝐓𝐒 𝐒𝐔𝐂𝐂𝐄𝐒𝐒𝐅𝐔𝐋 ✅*\n` +
      `*Post: ${postShort}*\n` +
      `*React: ${reactLine}*\n` +
      `*Total: ${success}*\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `> *𝐒𝐈𝐆𝐌𝐀-𝐓𝐄𝐂𝐇 ⚡*`
    );
  } catch (e) {
    return reply(`❌ React failed: ${e.message}`);
  }
}
async function runGroup(conn, from, msg, args, q, command) {
  const reply = (text, extra = {}) => conn.sendMessage(from, { text, ...extra }, { quoted: msg });

  if (command === 'groupjid') {
    const input = String(q || args.join(' ') || '').trim();
    const match = input.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
    if (!match) return reply('❌ Usage: .groupjid <group invite link>');
    try {
      if (typeof conn.groupGetInviteInfo !== 'function') {
        return reply('❌ Group JID lookup is not available on this WhatsApp session.');
      }
      const info = await conn.groupGetInviteInfo(match[1]);
      const jid = info?.id || info?.jid || '';
      if (!String(jid).endsWith('@g.us')) {
        return reply('❌ Real group JID could not be found from this invite link.');
      }
      return reply(`✅ *GROUP JID FOUND*\n\n🆔 *JID:* \`${jid}\`\n📛 *Name:* ${info?.subject || 'Unknown'}`);
    } catch (e) {
      return reply(`❌ Group JID lookup failed: ${e?.message || 'Invalid/expired invite link.'}`);
    }
  }

  if (['antilink','antilinkwarn','antistatus','antistatusdel','antidelete','antist','antistdel','antistwarn'].includes(command)) {
    return handleGroupToggle(conn, from, msg, args, q, command);
  }
  if (command === 'delpath') return handleDelpath(conn, from, msg, args, q, reply);
  if (command === 'setenter') return handleSetEnter(conn, from, msg, args, q, reply);
  // Both enter commands intentionally use the exact same per-group settings saved by .setenter.
  if (command === 'sigmaenter' || command === 'papaenter') return handleSigmaEnter(conn, from, msg, reply, args);

  if (command === 'join') {
    const link = q || args[0];
    const match = String(link || '').match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
    if (!match) return reply('❌ Usage: .join <group invite link>');
    try { const jid = await conn.groupAcceptInvite(match[1]); return reply(`✅ Joined group: ${jid}`); }
    catch (e) { return reply(`❌ Join failed: ${e.message}`); }
  }

  if (command === 'reactch' || command === 'reactch2') {
    return handleReactCh(conn, from, msg, args, q, command, reply);
  }

  if (!(await requireGroup(conn, from, reply))) return;

  if (OWNER_ONLY_COMMANDS.has(command) && !settingsCommands.isOwnerMessage(msg, conn, conn.__sigmaUserId || '')) {
    return reply(`❌ Only the bot owner can use .${command}.`);
  }

  if (['acceptall','rejectall','accept','reject'].includes(command)) {
    if (!settingsCommands.isOwnerMessage(msg, conn, conn.__sigmaUserId || '')) return reply(`❌ Only the bot owner can use .${command}.`);
    try {
      const requests = await conn.groupRequestParticipantsList(from);
      if (!Array.isArray(requests) || !requests.length) {
        return reply('⚠️ No pending group join requests found.');
      }

      let targets = requests.map(r => r.jid || r.id || r.participant).filter(Boolean);
      if (command === 'accept' || command === 'reject') {
        const target = await targetJid(conn, from, msg, args);
        if (!target) return reply(`❌ Usage: .${command} @user / reply / number`);
        const normalized = jidNormalizedUser(target);
        targets = targets.filter(j => jidNormalizedUser(j) === normalized);
        if (!targets.length) return reply(`⚠️ No pending request found for @${normalized.split('@')[0]}.`, { mentions: [normalized] });
      }

      const action = command.startsWith('accept') ? 'approve' : 'reject';
      const result = await conn.groupRequestParticipantsUpdate(from, targets, action);
      const success = result.filter(r => String(r.status) === '200' || String(r.status) === '0').length;
      const failed = result.length - success;
      return reply(`✅ ${action === 'approve' ? 'ACCEPT' : 'REJECT'} completed.\n👥 Requests processed: ${result.length}\n✅ Successful: ${success}${failed ? `\n❌ Failed: ${failed}` : ''}`);
    } catch (e) {
      return reply(`❌ ${command} failed: ${e.message}`);
    }
  }

  if (command === 'kickadmins' || command === 'disadmins') {
    if (!settingsCommands.isOwnerMessage(msg, conn, conn.__sigmaUserId || '')) {
      return reply(`❌ Only the bot owner can use .${command}.`);
    }
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    try {
      const meta = await conn.groupMetadata(target.jid);
      const creator = meta.participants.find(p => p.admin === 'superadmin')?.id || null;
      const ownerCandidates = new Set();
      for (const value of [conn?.__sigmaUserId, conn?.user?.id, conn?.user?.lid, conn?.user?.phoneNumber]) {
        if (value) ownerCandidates.add(jidNormalizedUser(value));
      }
      try {
        const settingsFile = require('../lib/persistData').dataPath('settings_data.json');
        if (conn?.__sigmaUserId && fs.existsSync(settingsFile)) {
          const data = fs.readJsonSync(settingsFile);
          const configured = String(data?.users?.[conn.__sigmaUserId]?.ownerNumber || '').replace(/\D/g, '');
          if (configured) ownerCandidates.add(jidNormalizedUser(`${configured}@s.whatsapp.net`));
        }
      } catch (_) {}

      const protectedJids = new Set([creator, ...ownerCandidates].filter(Boolean).map(jidNormalizedUser));
      const admins = meta.participants.filter(p => p.admin);
      const targets = admins
        .map(p => jidNormalizedUser(p.id))
        .filter(jid => !protectedJids.has(jid));

      if (!targets.length) {
        return reply(command === 'kickadmins'
          ? '⚠️ No removable admins found. Group creator and bot owner are protected.'
          : '⚠️ No dismissible admins found. Group creator and bot owner are protected.');
      }

      const action = command === 'kickadmins' ? 'remove' : 'demote';
      const result = await conn.groupParticipantsUpdate(from, targets, action);
      const success = Array.isArray(result)
        ? result.filter(r => ['200','0'].includes(String(r?.status))).length
        : targets.length;
      return reply(command === 'kickadmins'
        ? `✅ KICKADMINS completed.\n👥 Admins removed: ${success}`
        : `✅ DISADMINS completed.\n👑 Admins dismissed: ${success}`);
    } catch (e) {
      return reply(`❌ ${command} failed: ${e.message}`);
    }
  }

  if (command === 'kickall' || command === 'end') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    try {
      const meta = await conn.groupMetadata(target.jid);
      const me = jidNormalizedUser(conn.user?.id || '');
      const removable = meta.participants
        .filter(p => p.id !== me && !p.admin)
        .map(p => p.id);

      if (!removable.length) {
        return reply('⚠️ No removable members found. Group admins and the group owner are kept safe.');
      }

      await conn.groupParticipantsUpdate(target.jid, removable, 'remove');
      return reply(`✅ ${command === 'end' ? 'END' : 'KICKALL'} completed.\n👥 Removed members: ${removable.length}\n👑 Group admins were not removed.`);
    } catch (e) {
      return reply(`❌ ${command} failed: ${e.message}`);
    }
  }

  if (command === 'getjid') return reply(`📌 Group JID: ${from}`);
  if (command === 'mentionall' || command === 'tagall') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    const meta = await conn.groupMetadata(target.jid);
    const mentions = meta.participants.map(p => p.id);
    const text = `╭━━〔 👥 TAG ALL 〕━━⬣\n┃ Group: ${meta.subject}\n┃ Members: ${mentions.length}\n╰━━━━━━━━━━━━⬣\n\n` + mentions.map(j => `@${j.split('@')[0]}`).join(' ');
    return sendMentions(conn, from, text, mentions, msg);
  }

  if (command === 'hidetag') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    const meta = await conn.groupMetadata(target.jid);
    const mentions = meta.participants.map(p => p.id);
    const ctx = msg?.message?.extendedTextMessage?.contextInfo ||
      msg?.message?.imageMessage?.contextInfo ||
      msg?.message?.videoMessage?.contextInfo || {};
    const quoted = ctx.quotedMessage || {};
    const quotedText = quoted.conversation || quoted.extendedTextMessage?.text || quoted.imageMessage?.caption || quoted.videoMessage?.caption || '';
    const text = String(q || quotedText || '👥 Group announcement').trim();

    async function mediaBuffer(node, type) {
      if (!node) return null;
      const stream = await downloadContentFromMessage(node, type);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const buffer = Buffer.concat(chunks);
      return buffer.length ? buffer : null;
    }

    try {
      const imageNode = msg?.message?.imageMessage || quoted.imageMessage;
      const videoNode = msg?.message?.videoMessage || quoted.videoMessage;
      if (imageNode) {
        const image = await mediaBuffer(imageNode, 'image');
        if (image) {
          return conn.sendMessage(from, { image, caption: text, mentions }, { quoted: msg });
        }
      }
      if (videoNode) {
        const video = await mediaBuffer(videoNode, 'video');
        if (video) {
          return conn.sendMessage(from, { video, caption: text, mentions, mimetype: videoNode.mimetype || 'video/mp4' }, { quoted: msg });
        }
      }
      return conn.sendMessage(from, { text, mentions }, { quoted: msg });
    } catch (e) {
      return reply(`❌ Hidetag failed: ${e.message}`);
    }
  }

  if (command === 'admins' || command === 'tagadmin') {
    const meta = await conn.groupMetadata(target.jid);
    const admins = meta.participants.filter(p => p.admin);
    const mentions = admins.map(p => p.id);
    const text = command === 'admins'
      ? `╭━━〔 👑 GROUP ADMINS 〕━━⬣\n${admins.map(p => `┃ @${p.id.split('@')[0]} — ${p.admin === 'superadmin' ? 'Owner' : 'Admin'}`).join('\n')}\n╰━━━━━━━━━━━━⬣`
      : `📢 Admins: ${admins.map(p => `@${p.id.split('@')[0]}`).join(' ')}`;
    return sendMentions(conn, from, text, mentions, msg);
  }

  if (['promote','demote','kick','nikal','out','add'].includes(command)) {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    const target = await targetJid(conn, from, msg, args);
    if (!target) return reply(`❌ Usage: .${command} @user / reply / number`);
    try {
      if (command === 'add') {
        // WhatsApp may return a non-throwing failure status, so always inspect
        // the update result and retry once with the normalized JID.
        let result = await conn.groupParticipantsUpdate(from, [jidNormalizedUser(target)], 'add');
        const item = Array.isArray(result) ? result[0] : null;
        const status = Number(item?.status || 0);

        if (status && ![200, 201].includes(status)) {
          await new Promise(r => setTimeout(r, 350));
          result = await conn.groupParticipantsUpdate(from, [jidNormalizedUser(target)], 'add');
        }

        const finalItem = Array.isArray(result) ? result[0] : null;
        const finalStatus = Number(finalItem?.status || 0);
        if (finalStatus && ![200, 201].includes(finalStatus)) {
          const reason = finalStatus === 403
            ? 'WhatsApp privacy settings blocked direct adding.'
            : `WhatsApp returned status ${finalStatus}.`;
          return reply(`❌ Add failed for @${target.split('@')[0]}.\n${reason}`, { mentions: [target] });
        }

        return reply(`✅ Added @${target.split('@')[0]}`, { mentions: [target] });
      }
      const action = ['kick', 'nikal', 'out'].includes(command) ? 'remove' : command;
      await conn.groupParticipantsUpdate(from, [target], action);
      const icon = command === 'promote' ? '👑' : command === 'demote' ? '⬇️' : '🚫';
      const label = ['kick', 'nikal', 'out'].includes(command) ? 'KICK' : command.toUpperCase();
      return reply(`${icon} ${label} successful for @${target.split('@')[0]}`, { mentions: [target] });
    } catch (e) { return reply(`❌ ${command} failed: ${e.message}`); }
  }

  if (command === 'mute' || command === 'unmute' || command === 'group') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    let action = command;
    if (command === 'group') action = (args[0] || '').toLowerCase();
    if (!['mute','unmute','open','close'].includes(action)) return reply('❌ Usage: .group open | .group close');
    try {
      await conn.groupSettingUpdate(from, action === 'mute' || action === 'close' ? 'announcement' : 'not_announcement');
      return reply(`✅ Group ${action === 'mute' || action === 'close' ? 'closed (admins only)' : 'opened (all members can send)'}.`);
    } catch (e) { return reply(`❌ Group setting failed: ${e.message}`); }
  }

  if (command === 'gname') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    if (!q) return reply('❌ Usage: .gname <new group name>');
    try { await conn.groupUpdateSubject(from, q); return reply('✅ Group name updated.'); } catch (e) { return reply(`❌ Failed: ${e.message}`); }
  }

  if (command === 'gdesc') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    if (!q) return reply('❌ Usage: .gdesc <new group description>');
    try { await conn.groupUpdateDescription(from, q); return reply('✅ Group description updated.'); } catch (e) { return reply(`❌ Failed: ${e.message}`); }
  }

  if (command === 'gpp') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    try { return await setGroupPic(conn, from, msg, reply); } catch (e) { return reply(`❌ Group picture update failed: ${e.message}`); }
  }

  if (command === 'invitelink') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    try { const code = await conn.groupInviteCode(from); return reply(`🔗 Group Invite Link:\nhttps://chat.whatsapp.com/${code}`); } catch (e) { return reply(`❌ Failed: ${e.message}`); }
  }

  if (command === 'revoke') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    try { const code = await conn.groupRevokeInvite(from); return reply(`✅ Invite link revoked.\nNew code: ${code}`); } catch (e) { return reply(`❌ Failed: ${e.message}`); }
  }

  if (command === 'leave') {
    if (!msg.key.fromMe) return reply('❌ Only the bot owner can use `.leave`.');
    try { await conn.groupLeave(from); } catch (e) { return reply(`❌ Leave failed: ${e.message}`); }
    return;
  }

  if (command === 'warn' || command === 'resetwarn' || command === 'listwarn') {
    if (!(await requireAdmin(conn, from, msg, reply))) return;
    const warns = getWarns(from);
    if (command === 'listwarn') {
      const entries = Object.entries(warns);
      if (!entries.length) return reply('✅ No warnings in this group.');
      const text = entries.map(([jid, count]) => `• @${jid.split('@')[0]} — ${count}/3`).join('\n');
      return sendMentions(conn, from, `⚠️ Warning List:\n\n${text}`, entries.map(([jid]) => jid), msg);
    }
    const target = await targetJid(conn, from, msg, args);
    if (command === 'resetwarn') {
      if (!target) {
        groupData.warnings[from] = {};
        saveGroupData();
        return reply('✅ Is group ki sari warnings reset ho gayi.\nAntilinkwarn + Antistatuswarn dono clear.');
      }
      resetAutoWarn(from, target);
      return reply(`✅ Warnings reset for @${target.split('@')[0]}\nAntilinkwarn + Antistatuswarn dono clear ho gaye.`, { mentions: [target] });
    }
    if (!target) return reply(`❌ Usage: .${command} @user / reply / number`);
    warns[target] = (warns[target] || 0) + 1;
    const count = warns[target];
    if (count >= 3) {
      delete warns[target]; saveGroupData();
      try { await conn.groupParticipantsUpdate(from, [target], 'remove'); return reply(`🚫 @${target.split('@')[0]} removed after 3 warnings.`, { mentions: [target] }); }
      catch (e) { return reply(`⚠️ @${target.split('@')[0]} reached 3/3 warnings, but removal failed.`, { mentions: [target] }); }
    }
    saveGroupData();
    return reply(`⚠️ @${target.split('@')[0]} warning: ${count}/3`, { mentions: [target] });
  }

}

const GROUP_REACTIONS = {
  tagall:'📢', mentionall:'📢', hidetag:'👥', admins:'👑', tagadmin:'👑', promote:'⬆️', demote:'⬇️', kick:'🚫', nikal:'🚫', out:'🚫', add:'➕',
  mute:'🔇', unmute:'🔊', group:'⚙️', gname:'✏️', gdesc:'📝', gpp:'🖼️', revoke:'🔄', invitelink:'🔗', join:'🚪', leave:'👋',
  warn:'⚠️', resetwarn:'♻️', listwarn:'📋', getjid:'🆔', goodbye:'👋',
  kickall:'🧹', end:'🛑', acceptall:'✅', rejectall:'❌', accept:'👍', reject:'🚫', reactch:'⚡', reactch2:'👀', groupjid:'🆔',
  antilink:'🔗', antilinkwarn:'⚠️', antistatus:'🚫', antistatusdel:'🗑️', antidelete:'🗑️', antist:'🚫', antistdel:'🗑️', antistwarn:'⚠️', delpath:'📨', sigmaenter:'💀', papaenter:'👑', setenter:'⚙️', kickadmins:'🧹', disadmins:'⬇️'
};

const GROUP_HANDLERS = {};
for (const name of GROUP_COMMANDS) {
  GROUP_HANDLERS[name] = (conn, from, msg, args, q) => runGroup(conn, from, msg, args, q, name);
  cmd({ pattern: name, desc: `Group command: ${name}.`, category: 'group', react: GROUP_REACTIONS[name], filename: __filename }, async (conn, mek, m, ctx) => runGroup(conn, m, mek, ctx?.args || [], ctx?.q || '', name));
}

module.exports = { GROUP_COMMANDS, GROUP_HANDLERS, GROUP_REACTIONS, OWNER_ONLY_COMMANDS, addAutoWarn, resetAutoWarn, getWarns, addStickerWarn, getEnterConfig, getDefaultEnterConfig, getEffectiveEnterConfig, fetchEnterImage };
