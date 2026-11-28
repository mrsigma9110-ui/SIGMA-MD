// Bold small-caps helpers for the ON/OFF style status messages.
const MAP = { a:'ᴀ',b:'ʙ',c:'ᴄ',d:'ᴅ',e:'ᴇ',f:'ꜰ',g:'ɢ',h:'ʜ',i:'ɪ',j:'ᴊ',k:'ᴋ',l:'ʟ',m:'ᴍ',n:'ɴ',o:'ᴏ',p:'ᴘ',q:'ǫ',r:'ʀ',s:'s',t:'ᴛ',u:'ᴜ',v:'ᴠ',w:'ᴡ',x:'x',y:'ʏ',z:'ᴢ' };
const sc = (t) => String(t).replace(/[a-z]/gi, (ch) => MAP[ch.toLowerCase()] || ch);
// Header box; every line is bold. Titles / labels are small caps, values (group names etc.) stay as they are.
function box(title, lines = []) {
  return [
    '*╭━━━〔 ✨ SIGMA-MD 〕━━━╮*',
    `*┃${title}*`,
    ...lines.map((l) => `*┃${l}*`),
    '*╰━━━━━━━━━━━━━━━━━━━━╯*'
  ].join('\n');
}
// "*✅ sᴛᴀᴛᴜs : ᴇɴᴀʙʟᴇᴅ*" + a one-line "> description" (WhatsApp quote style).
function status(icon, label, desc) {
  return `*${icon} ${sc(`status : ${label}`)}*${desc ? `\n> ${desc}` : ''}`;
}
module.exports = { sc, box, status };
