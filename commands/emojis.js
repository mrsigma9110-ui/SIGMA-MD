const { cmd } = require('../inconnuboy');

// Emoji commands: one message is continuously edited with a new emoji.
const EMOJI_COMMANDS = {
  hot: ['🔥','❤️‍🔥','🥵','♨️','🔥','💥','❤️‍🔥','🥵','🔥','💫'],
  chummi: ['💋','😘','😚','😙','😗','💋','🥰','😘','💋','😚'],
  heart: ['❤️','🩷','🧡','💛','💚','💙','💜','🖤','🤍','🤎','🩵','🩶'],
  cute: ['🥰','😊','🫶','🐻','🐰','💗','✨','🥹','🌸','🦋'],
  happy: ['😀','😃','😄','😁','😆','😅','😂','🤣','😊','😇','🥳','🤩'],
  sad: ['😔','😟','😕','🙁','☹️','😣','😖','😫','😩','🥺','😢','😭'],
  angry: ['😡','😠','🤬','😤','💢','👿','😾','🔥','💥','😡'],
  cry: ['😢','😭','🥹','😿','💧','😢','😭','🥺','💔'],
  fire: ['🔥','🔥','💥','⚡','🌋','☄️','🔥','💫','🔥'],
  swag: ['😎','🕶️','🔥','💯','👑','⚡','😎','🆒','🔥','💎'],
  dance: ['💃','🕺','🎶','🎵','🪩','💃','🕺','🎉','🥳','🪩']
};

const activeLoops = new Map();

function stopPrevious(chatId) {
  const old = activeLoops.get(chatId);
  if (old) {
    clearInterval(old.timer);
    activeLoops.delete(chatId);
  }
}

async function runEmoji(conn, mek, m, ctx, name) {
  const { from, reply } = ctx;
  const emojis = EMOJI_COMMANDS[name];
  if (!emojis) return;

  try {
    stopPrevious(from);
    await conn.sendMessage(from, { react: { text: emojis[0], key: mek.key } }).catch(() => {});
    const sent = await conn.sendMessage(from, { text: emojis[0] }, { quoted: mek });
    let index = 1;

    const timer = setInterval(async () => {
      try {
        if (!conn?.ws || conn.ws.isOpen === false) {
          stopPrevious(from);
          return;
        }
        await conn.sendMessage(from, {
          text: emojis[index % emojis.length],
          edit: sent.key
        });
        index++;
      } catch (_) {
        // Keep the loop alive on a transient WhatsApp send/edit failure.
      }
    }, 850);

    activeLoops.set(from, { timer });
  } catch (error) {
    console.error(`[EMOJIS:${name}]`, error);
    await reply('⚠️ Emoji command failed.');
  }
}

for (const name of Object.keys(EMOJI_COMMANDS)) {
  cmd({
    pattern: name,
    desc: `Continuously changing ${name} emoji.`,
    category: 'emojis',
    filename: __filename
  }, async (conn, mek, m, ctx) => runEmoji(conn, mek, m, ctx, name));
}

const EMOJI_HANDLERS = {};
for (const name of Object.keys(EMOJI_COMMANDS)) {
  EMOJI_HANDLERS[name] = (conn, from, msg, args, q) => runEmoji(
    conn,
    msg,
    msg,
    {
      from,
      sender: msg.key.participant || msg.participant || msg.key.remoteJid,
      isGroup: from.endsWith('@g.us'),
      reply: async (text) => conn.sendMessage(from, { text }, { quoted: msg })
    },
    name
  );
}

module.exports = { EMOJI_COMMANDS, EMOJI_HANDLERS };
