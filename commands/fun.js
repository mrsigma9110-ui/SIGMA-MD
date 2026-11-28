const { cmd } = require("../inconnuboy");

const FUN_COMMANDS = [
  'ship','match','dad','father','papa','baap','mom','mother','maa','mummy','son','beta',
  'daughter','beti','boyfriend','bfriend','boyfrnd','girlfriend','gfriend','girlfrnd','twin','jodua',
  'partner','jodi','bodyguard','rakshak','guard','boss','maalik','owner','employee','naukar','worker',
  'pet','janwar','animal','servant','chhakar','idol','hero','star','fan','deewana','ghost','bhoot','pret',
  'angel','devil','shaitan','rakshas','king','raja','badshah','queen','rani','malika','slave','gulam','banda',
  'master','swami','genius','budhimaan','smart','fool','bewakoof','stupid','rich','amir','crorepati',
  'poor','garib','bechara','bhai','brother','bahan','sister','behen','wife','biwi','husband','shohar',
  'chacha','chachi','nana','nani','mama','mami','bestfriend','bf','bestie','enemy','dushman','crush','pyaar',
  'teacher','sir','guru','student','chela','rival','competitor'
];

const specs = {
  ship: ['❤️', ['match'], 'Match Found!', 'is your match!', '💖 Congratulations! 🎉'],
  dad: ['👨', ['father','papa','baap'], 'Dad Found!', 'is your dad!', '💖 Father figure alert!'],
  mom: ['👩', ['mother','maa','mummy'], 'Mom Found!', 'is your mom!', '💖 Mother figure alert!'],
  son: ['👦', ['beta'], 'Son Found!', 'is your son!', '🧒 Take care of your child!'],
  daughter: ['👧', ['beti'], 'Daughter Found!', 'is your daughter!', '👧 Love your little girl!'],
  boyfriend: ['👨‍❤️‍👨', ['bfriend','boyfrnd'], 'Boyfriend Found!', 'is your boyfriend!', '💑 Go on a date!'],
  girlfriend: ['👩‍❤️‍👩', ['gfriend','girlfrnd'], 'Girlfriend Found!', 'is your girlfriend!', '💑 Go on a date!'],
  twin: ['👯', ['jodua'], 'Twin Found!', 'is your twin!', '🎭 You look exactly alike!'],
  partner: ['🤝', ['jodi'], 'Partner Found!', 'is your partner!', '🤝 Work together!'],
  bodyguard: ['💂', ['rakshak','guard'], 'Bodyguard Found!', 'is your bodyguard!', '🛡️ They will protect you!'],
  boss: ['👔', ['maalik','owner'], 'Boss Found!', 'is your boss!', '💼 Listen to them!'],
  employee: ['👷', ['naukar','worker'], 'Employee Found!', 'is your employee!', '💼 Give them work!'],
  pet: ['🐶', ['janwar','animal'], 'Pet Found!', 'is your pet!', '🐕 Take good care of them!'],
  servant: ['🧹', ['naukar','chhakar'], 'Servant Found!', 'is your servant!', '🧽 Make them work!'],
  idol: ['🌟', ['hero','star'], 'Idol Found!', 'is your idol!', '⭐ Admire them!'],
  fan: ['🤩', ['deewana'], 'Fan Found!', 'is your fan!', '🙏 They admire you!'],
  ghost: ['👻', ['bhoot','pret'], 'Ghost Found!', 'is a ghost!', '👀 Watch out for them!'],
  angel: ['😇', [], 'Angel Found!', 'is an angel!', '✨ They watch over you!'],
  devil: ['😈', ['shaitan','rakshas'], 'Devil Found!', 'is a devil!', '🔥 Stay away from them!'],
  king: ['👑', ['raja','badshah'], 'King Found!', 'is the king!', '🏰 Bow before them!'],
  queen: ['👸', ['rani','malika'], 'Queen Found!', 'is the queen!', '🏰 Bow before her!'],
  slave: ['⛓️', ['gulam','banda'], 'Slave Found!', 'is your slave!', '🔗 Make them obey!'],
  master: ['🎩', ['maalik','swami'], 'Master Found!', 'is your master!', '🎭 Obey them!'],
  genius: ['🧠', ['budhimaan','smart'], 'Genius Found!', 'is a genius!', '💡 Learn from them!'],
  fool: ['🤡', ['bewakoof','stupid'], 'Fool Found!', 'is a fool!', "🎭 Don't listen to them!"],
  rich: ['💰', ['amir','crorepati'], 'Rich Person Found!', 'is rich!', '💵 Ask for money!'],
  poor: ['🪙', ['garib','bechara'], 'Poor Person Found!', 'is poor!', '🙏 Help them!'],
  bhai: ['👨‍🦰', ['brother'], 'Brother Found!', 'is your brother!', '💪 Take care of each other!'],
  bahan: ['👩', ['sister','behen'], 'Sister Found!', 'is your sister!', '💖 Love and protect each other!'],
  wife: ['👰', ['biwi'], 'Wife Found!', 'is your wife!', '💕 Treat her with love and respect!'],
  husband: ['🤵', ['shohar'], 'Husband Found!', 'is your husband!', '💕 Take care of him!'],
  chacha: ['👨‍🦳', [], 'Chacha Found!', 'is your chacha (paternal uncle)!', '👴 Respect your elders!'],
  chachi: ['👵', [], 'Chachi Found!', 'is your chachi (paternal aunt)!', '👵 Respect your elders!'],
  nana: ['👴', [], 'Nana Found!', 'is your nana (maternal grandfather)!', '🌳 Your family tree grows!'],
  nani: ['👵', [], 'Nani Found!', 'is your nani (maternal grandmother)!', '🌳 Your family tree grows!'],
  mama: ['🧔', [], 'Mama Found!', 'is your mama (maternal uncle)!', '👨‍👦 Treat him with respect!'],
  mami: ['👩‍🦰', [], 'Mami Found!', 'is your mami (maternal aunt)!', '👩‍👧 Treat her with respect!'],
  bestfriend: ['🤝', ['bf','bestie'], 'Best Friend Found!', 'is your best friend!', '👫 Friends forever!'],
  enemy: ['😠', ['dushman'], 'Enemy Found!', 'is your enemy!', '⚔️ Watch your back!'],
  crush: ['😍', ['pyaar'], 'Crush Found!', 'is your crush!', '💘 You have feelings for them!'],
  teacher: ['👨‍🏫', ['sir','guru'], 'Teacher Found!', 'is your teacher!', '📚 Learn from them!'],
  student: ['🧑‍🎓', ['chela'], 'Student Found!', 'is your student!', '📖 Teach them well!'],
  rival: ['⚔️', ['competitor'], 'Rival Found!', 'is your rival!', '🏆 Compete fairly!']
};

async function runFun(conn, mek, m, ctx, key) {
  const { from, sender, isGroup, reply } = ctx;
  const spec = specs[key];
  if (!isGroup) return reply('❌ This command can only be used in groups.');

  try {
    const metadata = await conn.groupMetadata(from);
    const participants = (metadata.participants || []).map(p => p.id || p.jid).filter(Boolean);
    const others = participants.filter(id => id !== sender);
    if (!others.length) return reply('❌ Not enough participants to make a random selection.');

    const target = others[Math.floor(Math.random() * others.length)];
    const targetNumber = target.split('@')[0];
    const senderNumber = sender.split('@')[0];
    const text = `${spec[0]} *${spec[2]}* ${spec[0]}\n@${senderNumber} → @${targetNumber} ${spec[3]}\n${spec[4]}`;

    await conn.sendMessage(from, {
      text,
      contextInfo: { mentionedJid: [sender, target] }
    }, { quoted: mek });
  } catch (error) {
    console.error(`[FUN:${key}]`, error);
    await reply('⚠️ An error occurred while processing the command. Please try again.');
  }
}

for (const [pattern, [react, alias, title, relation, ending]] of Object.entries(specs)) {
  cmd({
    pattern,
    alias,
    desc: `Randomly assigns a ${pattern} from group members.`,
    react,
    category: 'fun',
    filename: __filename
  }, async (conn, mek, m, ctx) => runFun(conn, mek, m, ctx, pattern));
}

const FUN_HANDLERS = {};
for (const pattern of Object.keys(specs)) {
  FUN_HANDLERS[pattern] = (conn, from, msg, args, q) => runFun(conn, msg, msg, { from, sender: msg.key.participant || msg.participant || msg.key.remoteJid, isGroup: from.endsWith('@g.us'), reply: async (text) => conn.sendMessage(from, { text }, { quoted: msg }) }, pattern);
  for (const alias of (specs[pattern][1] || [])) FUN_HANDLERS[alias] = FUN_HANDLERS[pattern];
}

module.exports = { specs, FUN_COMMANDS, FUN_HANDLERS };
