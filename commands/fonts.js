const { cmd } = require('../inconnuboy');

// 130 text styles. Use: .font1 hello world
const FONT_COMMANDS = Array.from({ length: 130 }, (_, i) => `font${i + 1}`);

const A = 'abcdefghijklmnopqrstuvwxyz';
const U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const D = '0123456789';

const ranges = {
  bold: [0x1D41A, 0x1D400, 0x1D7CE],
  italic: [0x1D44E, 0x1D434, null],
  boldItalic: [0x1D482, 0x1D468, null],
  sans: [0x1D5A0, 0x1D5A0, 0x1D7E2],
  sansBold: [0x1D5D4, 0x1D5A0, 0x1D7EC],
  sansItalic: [0x1D608, 0x1D5A0, null],
  sansBoldItalic: [0x1D63C, 0x1D5A0, null],
  mono: [0x1D68A, 0x1D670, 0x1D7F6],
  fraktur: [0x1D51E, 0x1D504, null],
  boldFraktur: [0x1D56C, 0x1D56C, null],
  double: [0x1D552, 0x1D538, null]
};

const special = {
  italic: { h: 'ℎ', c: 'ℯ', e: 'ℯ', g: 'ℊ', o: 'ℴ', i: '𝑖', l: '𝑙' },
  bold: { h: '𝗵', c: '𝗰', e: '𝗲', g: '𝗴', o: '𝗼', i: '𝗶', l: '𝗹' },
  double: { C: 'ℂ', H: 'ℍ', I: 'ℐ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' },
  fraktur: { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' },
  script: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ' }
};

function mathematical(text, kind) {
  const [lowerBase, upperBase, digitBase] = ranges[kind];
  const sp = special[kind] || {};
  let out = '';
  for (const ch of text) {
    const lower = A.indexOf(ch);
    const upper = U.indexOf(ch);
    const digit = D.indexOf(ch);
    if (sp[ch]) out += sp[ch];
    else if (lower >= 0) out += String.fromCodePoint(lowerBase + lower);
    else if (upper >= 0) out += String.fromCodePoint(upperBase + upper);
    else if (digit >= 0 && digitBase != null) out += String.fromCodePoint(digitBase + digit);
    else out += ch;
  }
  return out;
}

function mapCase(text, lowerMap, upperMap) {
  return [...text].map(ch => {
    const l = A.indexOf(ch.toLowerCase());
    if (l >= 0) return ch === ch.toUpperCase() ? upperMap[l] : lowerMap[l];
    return ch;
  }).join('');
}

const lowerSmall = [...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'];
const upperSmall = lowerSmall;
const circledLower = [...'ⓐⓑⓒⓓⓔⓕⓖⓗⓘⓙⓚⓛⓜⓝⓞⓟⓠⓡⓢⓣⓤⓥⓦⓧⓨⓩ'];
const circledUpper = circledLower;
const squaredLower = [...'🅰🅱🅲🅳🅴🅵🅶🅷🅸🅹🅺🅻🅼🅽🅾🅿🆀🆁🆂🆃🆄🆅🆆🆇🆈🆉'];
const regional = [...'🇦🇧🇨🇩🇪🇫🇬🇭🇮🇯🇰🇱🇲🇳🇴🇵🇶🇷🇸🇹🇺🇻🇼🇽🇾🇿'];

function decorate(text, left, right, sep = '') {
  return `${left}${[...text].join(sep)}${right}`;
}

function reverse(text) {
  return [...text].reverse().join('');
}

const transforms = [
  t => mathematical(t, 'bold'),
  t => mathematical(t, 'italic'),
  t => mathematical(t, 'boldItalic'),
  t => mathematical(t, 'sans'),
  t => mathematical(t, 'sansBold'),
  t => mathematical(t, 'sansItalic'),
  t => mathematical(t, 'sansBoldItalic'),
  t => mathematical(t, 'mono'),
  t => mathematical(t, 'fraktur'),
  t => mathematical(t, 'boldFraktur'),
  t => mathematical(t, 'double'),
  t => mapCase(t, lowerSmall, upperSmall),
  t => mapCase(t, circledLower, circledUpper),
  t => t.toUpperCase().split('').map(c => /[A-Z]/.test(c) ? `🅰` : c).join('').replace(/🅰/g, (m, o, s) => ''),
  t => decorate(t, '『', '』'),
  t => decorate(t, '【', '】'),
  t => decorate(t, '〖', '〗'),
  t => decorate(t, '〘', '〙'),
  t => decorate(t, '《', '》'),
  t => decorate(t, '〈', '〉'),
  t => decorate(t, '꧁', '꧂'),
  t => decorate(t, '༺', '༻'),
  t => decorate(t, '𓆩', '𓆪'),
  t => decorate(t, '乂', '乂'),
  t => decorate(t, '彡', '彡'),
  t => decorate(t, 'メ', 'メ'),
  t => decorate(t, 'ツ', 'ツ'),
  t => decorate(t, '亗', '亗'),
  t => decorate(t, '★彡', '彡★'),
  t => decorate(t, '✦', '✦'),
  t => decorate(t, '✧', '✧'),
  t => decorate(t, '⚡', '⚡'),
  t => decorate(t, '☠︎', '☠︎'),
  t => decorate(t, '♛', '♛'),
  t => decorate(t, '♚', '♚'),
  t => decorate(t, '༒', '༒'),
  t => decorate(t, '☾', '☽'),
  t => decorate(t, '♡', '♡'),
  t => decorate(t, '♥', '♥'),
  t => decorate(t, '•', '•', ' '),
  t => decorate(t, '·', '·', ' '),
  t => decorate(t, '×', '×', ' '),
  t => decorate(t, '│', '│', '│'),
  t => decorate(t, '⟦', '⟧'),
  t => decorate(t, '⟨', '⟩'),
  t => decorate(t, '⦅', '⦆'),
  t => decorate(t, '⟪', '⟫'),
  t => decorate(t, '⧼', '⧽'),
  t => decorate(t, '╭─', '─╮'),
  t => decorate(t, '╰─', '─╯'),
  t => decorate(t, '╔═', '═╗'),
  t => decorate(t, '╚═', '═╝'),
  t => decorate(t, '┏━', '━┓'),
  t => decorate(t, '┗━', '━┛'),
  t => decorate(t, '░', '░'),
  t => decorate(t, '▒', '▒'),
  t => decorate(t, '▓', '▓'),
  t => decorate(t, '█', '█'),
  t => decorate(t, '⌁', '⌁', ' '),
  t => decorate(t, '≈', '≈', ' '),
  t => decorate(t, '~', '~', ' '),
  t => decorate(t, '^', '^', ' '),
  t => decorate(t, '*', '*', ' '),
  t => decorate(t, '_', '_', ' '),
  t => decorate(t, '=', '=', ' '),
  t => decorate(t, '+', '+', ' '),
  t => decorate(t, '#', '#', ' '),
  t => decorate(t, '$', '$', ' '),
  t => decorate(t, '!', '!', ' '),
  t => decorate(t, '?', '?', ' '),
  t => t.toUpperCase(),
  t => t.toLowerCase(),
  t => reverse(t),
  t => [...t].map(c => c === ' ' ? ' ' : c + '̲').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '̅').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '͟').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '̶').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '̷').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '̸').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '⃝').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '⃞').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '⃟').join(''),
  t => [...t].map(c => c === ' ' ? ' ' : c + '⃠').join(''),
  t => decorate(t, '☼', '☼', ' '),
  t => decorate(t, '☀', '☀', ' '),
  t => decorate(t, '☁', '☁', ' '),
  t => decorate(t, '☂', '☂', ' '),
  t => decorate(t, '☯', '☯', ' '),
  t => decorate(t, '☮', '☮', ' '),
  t => decorate(t, '⚔', '⚔', ' '),
  t => decorate(t, '♠', '♠', ' '),
  t => decorate(t, '♣', '♣', ' '),
  t => decorate(t, '♦', '♦', ' '),
  t => decorate(t, '♥', '♥', ' '),
  t => decorate(t, '☘', '☘', ' '),
  t => decorate(t, '✿', '✿', ' '),
  t => decorate(t, '❀', '❀', ' '),
  t => decorate(t, '❖', '❖', ' '),
  t => decorate(t, '◆', '◆', ' '),
  t => decorate(t, '◇', '◇', ' '),
  t => decorate(t, '○', '○', ' '),
  t => decorate(t, '●', '●', ' '),
  t => decorate(t, '◈', '◈', ' '),
  t => decorate(t, '◉', '◉', ' '),
  t => decorate(t, '◎', '◎', ' '),
  t => decorate(t, '△', '▽'),
  t => decorate(t, '▲', '▼'),
  t => decorate(t, '▷', '◁'),
  t => decorate(t, '▶', '◀'),
  t => decorate(t, '→', '←'),
  t => decorate(t, '➤', '➤'),
  t => decorate(t, '➳', '➳'),
  t => decorate(t, '➵', '➵'),
  t => decorate(t, '➶', '➶'),
  t => decorate(t, '↯', '↯'),
  t => decorate(t, '⚡', '⚡', ' '),
  t => decorate(t, '🔥', '🔥', ' '),
  t => decorate(t, '💎', '💎', ' '),
  t => decorate(t, '👑', '👑', ' '),
  t => decorate(t, '💫', '💫', ' '),
  t => decorate(t, '✨', '✨', ' '),
  t => decorate(t, '🌙', '🌙', ' '),
  t => decorate(t, '🌸', '🌸', ' '),
  t => decorate(t, '🖤', '🖤', ' '),
  t => decorate(t, '🤍', '🤍', ' '),
  t => decorate(t, '💜', '💜', ' '),
  t => decorate(t, '💛', '💛', ' '),
  t => decorate(t, '🎭', '🎭', ' '),
  t => decorate(t, '⚜️', '⚜️', ' '),
  t => decorate(t, '♛༒', '༒♛'),
  t => decorate(t, '꧁༺', '༻꧂'),
  t => decorate(t, '𓆩♡𓆪', '𓆩♡𓆪'),
  t => decorate(t, '『⚡', '⚡』'),
  t => decorate(t, '【🔥', '🔥】'),
  t => decorate(t, '《👑', '👑》'),
  t => decorate(t, '乂💎', '💎乂'),
  t => decorate(t, '彡✨', '✨彡'),
  t => decorate(t, '亗🖤', '🖤亗'),
  t => decorate(t, '★', '★', ' '),
  t => decorate(t, '✦', '✦', ' '),
  t => decorate(t, '✧', '✧', ' '),
  t => decorate(t, '❝', '❞'),
  t => decorate(t, '“', '”'),
  t => decorate(t, '‹', '›'),
  t => decorate(t, '«', '»'),
  t => decorate(t, '‹༺', '༻›'),
  t => decorate(t, '⚡『', '』⚡'),
  t => decorate(t, '🔥『', '』🔥'),
  t => decorate(t, '💎『', '』💎'),
  t => decorate(t, '👑『', '』👑'),
  t => decorate(t, '🖤【', '】🖤'),
  t => decorate(t, '💜【', '】💜'),
  t => decorate(t, '💛【', '】💛'),
  t => decorate(t, '🤍【', '】🤍'),
  t => decorate(t, '🎭『', '』🎭'),
  t => decorate(t, '⚜️『', '』⚜️'),
  t => decorate(t, '☠︎『', '』☠︎'),
  t => decorate(t, '♛『', '』♛'),
  t => decorate(t, '♚『', '』♚'),
  t => decorate(t, '༒『', '』༒'),
  t => decorate(t, '亗『', '』亗'),
  t => decorate(t, '彡『', '』彡'),
  t => decorate(t, '꧁『', '』꧂'),
  t => decorate(t, '𓆩『', '』𓆪'),
  t => decorate(t, '『', '』', ' '),
  t => decorate(t, '【', '】', ' '),
  t => decorate(t, '《', '》', ' '),
  t => decorate(t, '〈', '〉', ' '),
  t => decorate(t, '╭━━', '━━╮'),
  t => decorate(t, '╰━━', '━━╯'),
  t => decorate(t, '┏━━', '━━┓'),
  t => decorate(t, '┗━━', '━━┛'),
  t => decorate(t, '═╦═', '═╦═'),
  t => decorate(t, '━┫', '┣━'),
  t => decorate(t, '│', '│', ' '),
  t => decorate(t, '┃', '┃', ' '),
  t => decorate(t, '║', '║', ' '),
  t => decorate(t, '┆', '┆', ' '),
  t => decorate(t, '⋆', '⋆', ' '),
  t => decorate(t, '｡', '｡', ' '),
  t => decorate(t, '°', '°', ' '),
  t => decorate(t, '•°', '°•'),
  t => decorate(t, '˗ˏˋ', 'ˎˊ˗'),
  t => decorate(t, '⌁', '⌁'),
  t => decorate(t, '〰', '〰'),
  t => decorate(t, '╳', '╳'),
  t => decorate(t, '乂', '乂', ' '),
  t => decorate(t, 'メ', 'メ', ' '),
  t => decorate(t, 'ツ', 'ツ', ' '),
  t => decorate(t, 'シ', 'シ', ' '),
  t => decorate(t, 'ッ', 'ッ', ' '),
  t => decorate(t, '㊉', '㊉', ' '),
  t => decorate(t, '㊋', '㊋', ' '),
  t => decorate(t, '㊚', '㊚', ' '),
  t => decorate(t, '㊛', '㊛', ' '),
  t => decorate(t, '㊣', '㊣', ' '),
  t => decorate(t, '🌀', '🌀', ' '),
  t => decorate(t, '🌐', '🌐', ' '),
  t => decorate(t, '🚀', '🚀', ' '),
  t => decorate(t, '💥', '💥', ' '),
  t => decorate(t, '🎯', '🎯', ' '),
  t => decorate(t, '🏆', '🏆', ' '),
  t => decorate(t, '🔱', '🔱', ' '),
  t => decorate(t, '☣️', '☣️', ' '),
  t => decorate(t, '⚔️', '⚔️', ' '),
  t => decorate(t, '🕷️', '🕷️', ' '),
  t => decorate(t, '🌌', '🌌', ' '),
  t => decorate(t, '💠', '💠', ' '),
  t => decorate(t, '🪄', '🪄', ' '),
  t => decorate(t, '🎼', '🎼', ' '),
  t => decorate(t, '📜', '📜', ' '),
  t => decorate(t, '🪽', '🪽', ' '),
  t => decorate(t, '😈', '😈', ' '),
  t => decorate(t, '😇', '😇', ' '),
  t => decorate(t, '🦋', '🦋', ' '),
  t => decorate(t, '🌟', '🌟', ' '),
  t => decorate(t, '💜⚡', '⚡💜'),
  t => decorate(t, '🖤🔥', '🔥🖤'),
  t => decorate(t, '💛👑', '👑💛'),
  t => decorate(t, '💎⚜️', '⚜️💎'),
  t => decorate(t, '🎭亗', '亗🎭'),
  t => decorate(t, '꧁⚡', '⚡꧂'),
  t => decorate(t, '༺🔥', '🔥༻'),
  t => decorate(t, '𓆩💎', '💎𓆪'),
  t => decorate(t, '『👑', '👑』'),
  t => decorate(t, '【⚡', '⚡】'),
  t => decorate(t, '《🔥', '🔥》'),
  t => decorate(t, '〈💜', '💜〉'),
  t => decorate(t, '❖', '❖', ' '),
  t => decorate(t, '◈', '◈', ' '),
  t => decorate(t, '✪', '✪', ' '),
  t => decorate(t, '✰', '✰', ' '),
  t => decorate(t, '✵', '✵', ' '),
  t => decorate(t, '✷', '✷', ' '),
  t => decorate(t, '✹', '✹', ' '),
  t => decorate(t, '❂', '❂', ' '),
  t => decorate(t, '☬', '☬', ' '),
  t => decorate(t, '☯️', '☯️', ' '),
  t => decorate(t, '⚡', '⚡', '  '),
  t => decorate(t, '🔥', '🔥', '  '),
  t => decorate(t, '💎', '💎', '  '),
  t => decorate(t, '👑', '👑', '  '),
  t => decorate(t, '✨', '✨', '  '),
  t => decorate(t, '🖤', '🖤', '  '),
  t => decorate(t, '💜', '💜', '  '),
  t => decorate(t, '💛', '💛', '  '),
  t => decorate(t, '🤍', '🤍', '  '),
  t => decorate(t, '🎭', '🎭', '  '),
  t => decorate(t, '亗', '亗', '  '),
  t => decorate(t, '꧁', '꧂', '  '),
  t => decorate(t, '༺', '༻', '  '),
  t => decorate(t, '𓆩', '𓆪', '  '),
  t => decorate(t, '★彡', '彡★', ' '),
  t => decorate(t, '༒', '༒', ' '),
  t => decorate(t, '⚜️', '⚜️', ' '),
  t => decorate(t, '☠︎', '☠︎', ' '),
  t => decorate(t, '♛', '♛', ' '),
  t => decorate(t, '♚', '♚', ' '),
  t => decorate(t, '☾', '☽', ' '),
  t => decorate(t, '♡', '♡', ' '),
  t => decorate(t, '♥', '♥', ' '),
  t => decorate(t, '❝', '❞', ' '),
  t => decorate(t, '“', '”', ' '),
  t => decorate(t, '«', '»', ' '),
  t => decorate(t, '‹', '›', ' '),
  t => decorate(t, '⟦', '⟧', ' '),
  t => decorate(t, '⟪', '⟫', ' '),
  t => decorate(t, '⦅', '⦆', ' '),
  t => decorate(t, '꧁༺', '༻꧂', ' '),
  t => decorate(t, '『⚡', '⚡』', ' '),
  t => decorate(t, '【🔥', '🔥】', ' '),
  t => decorate(t, '《💎', '💎》', ' '),
  t => decorate(t, '〈👑', '👑〉', ' '),
  t => decorate(t, '亗🖤', '🖤亗', ' '),
  t => decorate(t, '彡✨', '✨彡', ' '),
  t => decorate(t, '乂⚡', '⚡乂', ' '),
  t => decorate(t, 'メ🔥', '🔥メ', ' '),
  t => decorate(t, 'ツ💜', '💜ツ', ' '),
  t => decorate(t, 'シ💛', '💛シ', ' '),
  t => decorate(t, 'ッ🤍', '🤍ッ', ' '),
  t => decorate(t, '🦋', '🦋', ' '),
  t => decorate(t, '🌟', '🌟', ' '),
  t => decorate(t, '💫', '💫', ' '),
  t => decorate(t, '✨', '✨', ' '),
  t => decorate(t, '🌙', '🌙', ' '),
  t => decorate(t, '🌸', '🌸', ' '),
  t => decorate(t, '☀️', '☀️', ' '),
  t => decorate(t, '🌌', '🌌', ' '),
  t => decorate(t, '🚀', '🚀', ' '),
  t => decorate(t, '🎯', '🎯', ' '),
  t => decorate(t, '🏆', '🏆', ' '),
  t => decorate(t, '🔱', '🔱', ' '),
  t => decorate(t, '⚔️', '⚔️', ' '),
  t => decorate(t, '💠', '💠', ' '),
  t => decorate(t, '🪄', '🪄', ' '),
  t => decorate(t, '📜', '📜', ' '),
  t => decorate(t, '🪽', '🪽', ' '),
  t => decorate(t, '😈', '😈', ' '),
  t => decorate(t, '😇', '😇', ' '),
  t => decorate(t, '🤍', '🤍', ' '),
  t => decorate(t, '💜', '💜', ' '),
  t => decorate(t, '💛', '💛', ' '),
  t => decorate(t, '🖤', '🖤', ' ')
];

// Ensure there are at least 130 distinct command handlers.
const fontStyles = Array.from({ length: 130 }, (_, i) => transforms[i % transforms.length]);

async function handleFont(conn, mek, m, { q, reply }, index) {
  if (!q || !q.trim()) return reply(`❌ Usage: .font${index + 1} <text>`);
  try {
    const output = fontStyles[index](q.trim());
    await reply(output);
  } catch (error) {
    console.error(`[FONT:${index + 1}]`, error);
    await reply('⚠️ Font conversion failed. Please try again.');
  }
}

FONT_COMMANDS.forEach((pattern, index) => {
  cmd({
    pattern,
    desc: `Convert text using font style ${index + 1}.`,
    category: 'font',
    react: '✨',
    filename: __filename
  }, async (conn, mek, m, ctx) => handleFont(conn, mek, m, ctx, index));
});

const FONT_HANDLERS = Object.fromEntries(FONT_COMMANDS.map((name, index) => [
  name,
  (conn, from, msg, args, q) => handleFont(conn, msg, msg, {
    q,
    reply: text => conn.sendMessage(from, { text }, { quoted: msg })
  }, index)
]));

module.exports = { FONT_COMMANDS, FONT_HANDLERS };
