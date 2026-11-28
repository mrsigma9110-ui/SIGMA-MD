const { cmd } = require('../inconnuboy');
const settings = require('./settings');

const NEWSLETTER_JID = '120363412309877633@newsletter';
const NEWSLETTER_NAME = 'SIGMA-MD';
const BOT_NAME = 'SIGMA-MD';
const MAIN_COMMANDS = ['ping', 'speed', 'pong', 'uptime', 'up', 'alive', 'menu', 'owner'];
const FORWARD_COMMANDS = new Set();

// Keep the newsletter JID for WhatsApp's native channel-forwarded display,
// but NEVER send the command result to the newsletter itself.
function newsletterContextInfo() {
  return {
    forwardingScore: 1,
    isForwarded: true,
    forwardedNewsletterMessageInfo: {
      newsletterJid: NEWSLETTER_JID,
      serverMessageId: 0,
      newsletterName: NEWSLETTER_NAME
    }
  };
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${days ? `${days}d ` : ''}${hours ? `${hours}h ` : ''}${minutes ? `${minutes}m ` : ''}${seconds}s`.trim();
}

async function forwardToNewsletter(conn, text) {
  try {
    if (!conn || typeof conn.sendMessage !== 'function') return;
    const newsletterText = `╭━━━〔 𝙎𝙄𝙂𝙈𝘼-𝙈𝘿 〕━━━┈⊷\n${text}\n╰━━━━━━━━━━━━━━━━━━┈⊷\n⚡ 𝙎𝙄𝙂𝙈𝘼-𝙏𝙀𝘾𝙃`;
    // Use WhatsApp's newsletter-forward metadata so the channel message is
    // rendered as a forwarded/newsletter-style message instead of a plain text post.
    await conn.sendMessage(NEWSLETTER_JID, {
      text: newsletterText,
      contextInfo: {
        forwardingScore: 999,
        isForwarded: true,
        forwardedNewsletterMessageInfo: {
          newsletterJid: NEWSLETTER_JID,
          serverMessageId: null,
          newsletterName: NEWSLETTER_NAME
        }
      }
    });
  } catch (_) {
    // Channel forwarding must never slow down or break the local command.
  }
}

function ownerNumber(conn) {
  const raw = conn?.user?.id || '';
  const number = String(raw).split(':')[0].split('@')[0].replace(/[^0-9]/g, '');
  return number || 'Unknown';
}

function queueNewsletterForward(conn, command, text) {
  if (!FORWARD_COMMANDS.has(command)) return;
  // Do not await: local command stays fast even if the newsletter is slow.
  Promise.resolve().then(() => forwardToNewsletter(conn, text)).catch(() => {});
}

async function runMain(conn, from, msg, args, q, session, command) {
  const started = Date.now();

  if (command === 'ping' || command === 'speed' || command === 'pong') {
    const reactionEmojis = ['🔥', '⚡', '🚀', '💨', '🎯', '💥', '🌟'];
    const textEmojis = ['💎', '🏆', '⚡️', '🚀', '🌠', '🔱', '✨'];
    const reactionEmoji = reactionEmojis[Math.floor(Math.random() * reactionEmojis.length)];
    let textEmoji = textEmojis[Math.floor(Math.random() * textEmojis.length)];
    while (textEmoji === reactionEmoji) textEmoji = textEmojis[Math.floor(Math.random() * textEmojis.length)];

    const start = Date.now();
    await conn.sendMessage(from, { react: { text: textEmoji, key: msg.key } });
    const responseTime = Date.now() - start;
    const response = `> *SIGMA-MD SPEED: ${responseTime.toFixed(2)}ms ${reactionEmoji}*`;

    await conn.sendMessage(from, {
      text: response,
      contextInfo: { mentionedJid: [msg?.key?.participant || ''], ...newsletterContextInfo() }
    }, { quoted: msg });
    return;
  }

  if (command === 'alive') {
    const uptime = formatDuration(process.uptime() * 1000);
    const speed = `${Math.max(0, Date.now() - started)}ms`;
    const response = `*╭━━━〔 ✨ SIGMA-MD 〕━━━╮*\n*┃OWNER: SIGMA-TECH💀*\n*┃UPTIME: ${uptime}🕜*\n*┃SPEED: ${speed}🪩*\n*╰━━━━━━━━━━━━━━━━━━━━╯*`;
    await conn.sendMessage(from, { text: response, contextInfo: newsletterContextInfo() }, { quoted: msg });
    return;
  }

  if (command === 'uptime' || command === 'up') {
    const since = Number(session?.connectedAt) || started;
    const uptime = formatDuration(Date.now() - since);
    const response = `⏱️ 𝙐𝙥𝙩𝙞𝙢𝙚: ${uptime}`;
    await conn.sendMessage(from, { text: response }, { quoted: msg });
    return;
  }

  if (command === 'owner') {
    const number = ownerNumber(conn);
    const displayNumber = number === 'Unknown' ? '9200000000' : number;
    const cfg = settings.getSettings(session?.userId || String(number));
    const response = `╭━━━〔 👑 𝙊𝙒𝙉𝙀𝙍 𝙋𝙍𝙊𝙁𝙄𝙇𝙀 〕━━━╮\n` +
      `┃ 👑 𝙊𝙒𝙉𝙀𝙍 : ${cfg.ownerName || 'SIGMA-TECH'} 🎭\n` +
      `┃ 📱 𝙉𝙐𝙈𝘽𝙀𝙍 : ${cfg.ownerNumber || displayNumber}\n` +
      `┃ 🎂 𝘼𝙂𝙀 : 𝘼𝙋𝙉𝙔 𝙍𝙄𝙎𝙃𝙏𝘼 𝘿𝙀𝙉𝘼 😂🙂\n` +
      `╰━━━━━━━━━━━━━━━━━━━━╯`;
    await conn.sendMessage(from, { text: response }, { quoted: msg });
    return;
  }
}

const MAIN_REACTIONS = { ping: '📡', speed: '⚡', pong: '🏓', uptime: '⏱️', up: '⏱️', alive: '🦠', menu: '📜', owner: '👑' };
const MAIN_HANDLERS = {};
for (const name of MAIN_COMMANDS) {
  MAIN_HANDLERS[name] = (conn, from, msg, args, q, session) => runMain(conn, from, msg, args, q, session, name);
  cmd({ pattern: name, desc: `Main command: ${name}.`, category: 'main', react: MAIN_REACTIONS[name], filename: __filename }, async (conn, mek, m, ctx) => {
    return runMain(conn, m, mek, ctx?.args || [], ctx?.q || '', null, name);
  });
}

module.exports = { MAIN_COMMANDS, MAIN_HANDLERS, MAIN_REACTIONS, NEWSLETTER_JID, BOT_NAME, forwardToNewsletter, FORWARD_COMMANDS, newsletterContextInfo };
