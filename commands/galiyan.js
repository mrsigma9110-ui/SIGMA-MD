const { cmd } = require('../inconnuboy');

const GALIYAN = {
  bc: 'BEHNCHOOD',
  lun: 'LUN',
  mkc: 'MAA KI CHOOT TERI',
  kutta: 'KUTTA KUTTI KA BACHA',
  gandoo: 'GANDOO HN ABY GANDOO BHAIYA',
  mkl: 'TERI MAA KA LODA',
  choopa: 'AJA CHOOPA LGA 🥺😂',
  bondu: 'BON MARAN TERI HERA BETY🤣🫡'
};

function targetJid(msg) {
  const c = msg?.message?.extendedTextMessage?.contextInfo ||
            msg?.message?.imageMessage?.contextInfo ||
            msg?.message?.videoMessage?.contextInfo ||
            msg?.message?.documentMessage?.contextInfo || {};
  return c?.mentionedJid?.[0] || c?.participant || null;
}

function targetName(jid) {
  return String(jid || '').split('@')[0].replace(/[^0-9]/g, '') || 'USER';
}

async function runGali(conn, mek, key) {
  const from = mek?.key?.remoteJid;
  const target = targetJid(mek);
  if (!target) {
    return conn.sendMessage(from, {
      text: `╭━━━〔 🤬 GALIYAN 〕━━━╮\n┃ ⚠️ Pehle kisi user ko *mention* ya *reply* karo.\n╰━━━━━━━━━━━━━━━━━━━━╯`
    }, { quoted: mek });
  }

  const number = targetName(target);
  const line = GALIYAN[key];
  const styled = {
    bc: 'ʙᴇʜɴᴄʜᴏᴏᴅ',
    lun: 'ʟᴜɴ',
    mkc: 'ᴍᴀᴀ ᴋɪ ᴄʜᴏᴏᴛ ᴛᴇʀɪ',
    kutta: 'ᴋᴜᴛᴛᴀ ᴋᴜᴛᴛɪ ᴋᴀ ʙᴀᴄʜᴀ',
    gandoo: 'ɢᴀɴᴅᴏᴏ ʜɴ ᴀʙʏ ɢᴀɴᴅᴏᴏ ʙʜᴀɪʏᴀ',
    mkl: 'ᴛᴇʀɪ ᴍᴀᴀ ᴋᴀ ʟᴏᴅᴀ',
    choopa: 'ᴀᴊᴀ ᴄʜᴏᴏᴘᴀ ʟɢᴀ 🥺😂',
    bondu: 'ʙᴏɴ ᴍᴀʀᴀɴ ᴛᴇʀɪ ʜᴇʀᴀ ʙᴇᴛʏ🤣🫡'
  }[key] || line.toLowerCase();
  const vipArt = `   *_▄▄_*\n   *(◑ჴ◑)*\n *▶★◀*\n  *(_____)↺*\n *(______)*`;
  const text = `@${number}\n\n${vipArt}\n> *${styled}*🤤😂`;

  return conn.sendMessage(from, {
    text,
    mentions: [target]
  }, { quoted: mek });
}

for (const [pattern, phrase] of Object.entries(GALIYAN)) {
  cmd({
    pattern,
    desc: `Send a stylish gali to a mentioned/replied user.`,
    category: 'galiyan',
    react: '🤬',
    filename: __filename
  }, async (conn, mek) => runGali(conn, mek, pattern));
}

const GALIYAN_COMMANDS = Object.keys(GALIYAN);
const GALIYAN_HANDLERS = {};
for (const name of GALIYAN_COMMANDS) {
  GALIYAN_HANDLERS[name] = async (conn, from, msg) => runGali(conn, msg, name);
}

module.exports = { GALIYAN, GALIYAN_COMMANDS, GALIYAN_HANDLERS };
