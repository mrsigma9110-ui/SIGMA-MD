const { cmd } = require('../../inconnuboy');
const settingsCommands = require('../settings');

const HACK_COMMANDS = ['hack'];
const REACTIONS = { hack: '💻' };

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function hackCommand(conn, from, msg) {
  try {
    if (!settingsCommands.isOwnerMessage(msg, conn, conn.__sigmaUserId || '') && !msg?.key?.fromMe) {
      return conn.sendMessage(from, { text: '❌ Only the bot owner can use this command.' }, { quoted: msg });
    }

    const steps = [
      '💻 *JOKE HACK STARTING...* 💻',
      '*Loading fun animation...* 🛠️',
      '*Connecting pretend servers...* 🌐',
      '```[█▒▒▒▒] 10%``` ⏳',
      '```[██▒▒▒▒] 30%``` ⏳',
      '```[████▒▒▒] 50%``` ⏳',
      '```[██████▒] 70%``` ⏳',
      '```[████████] 90%``` ⏳',
      '```[████████] 100%``` ✅',
      '😄 *Fake breach complete!*',
      '🚀 *Running joke finale...* 🎯',
      '*📡 Sending pretend data...* 📤',
      '_This is only a joke command._ 🤫',
      '*🔧 Wrapping up...* 🏁',
      '⚠️ *Note:* This is a joke command for fun. It does not hack anyone.',
      '> *HACK COMPLETE ☣*'
    ];

    for (const line of steps) {
      await conn.sendMessage(from, { text: line }, { quoted: msg });
      await sleep(400 + Math.floor(Math.random() * 500));
    }
  } catch (err) {
    console.error('hackCommand error:', err);
    await conn.sendMessage(from, { text: `❌ Error: ${err.message || String(err)}` }, { quoted: msg }).catch(() => {});
  }
}

const HACK_HANDLERS = {
  hack: (conn, from, msg, args, q) => hackCommand(conn, from, msg, q)
};

cmd({
  pattern: 'hack',
  desc: 'Joke animation command. Does not hack anyone.',
  category: 'fun',
  react: '💻',
  filename: __filename
}, async (conn, mek, m, ctx) => hackCommand(conn, m, mek, ctx?.q || ''));

module.exports = { HACK_COMMANDS, HACK_HANDLERS, REACTIONS, hackCommand };
