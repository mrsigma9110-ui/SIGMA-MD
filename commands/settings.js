const fs = require('fs-extra');
const path = require('path');
const { downloadContentFromMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');

const { dataPath } = require('../lib/persistData');
const DATA_FILE = dataPath('settings_data.json');
fs.ensureDirSync(path.dirname(DATA_FILE));
let settingsData = { users: {} };
try { if (fs.existsSync(DATA_FILE)) settingsData = fs.readJsonSync(DATA_FILE); } catch (_) {}
if (!settingsData.users) settingsData.users = {};

const SETTINGS_COMMANDS = [
  'sᴜᴅᴏ','ᴅᴇʟsᴜᴅᴏ','ʟɪsᴛsᴜᴅᴏ','sᴛᴀᴛᴜsᴇᴍᴏᴊɪ','sᴛᴀᴛᴜsʟɪᴋᴇ','ʙᴏᴛᴅᴘ','ᴡᴇʟᴄᴏᴍᴇ','ɢᴏᴏᴅʙʏᴇ',
  'sᴇᴛᴡᴇʟᴄᴏᴍᴇ','sᴇᴛɢᴏᴏᴅʙʏᴇ','ᴀᴜᴛᴏʀᴇᴀᴅ','ʀᴇᴄᴏʀᴅɪɴɢ','sᴛᴀᴛᴜsᴠɪᴇᴡ',
  'ᴀᴜᴛᴏʀᴇᴀᴄᴛ','ᴀɴᴛɪsᴛᴀᴛᴜsᴡᴀʀɴ','ᴀᴜᴛᴏᴛʏᴘɪɴɢ','ᴏɴʟɪɴᴇ','ᴍᴏᴅᴇ','ʙᴏᴛɴᴀᴍᴇ','ᴏᴡɴᴇʀɴᴀᴍᴇ','ᴏᴡɴᴇʀɴᴜᴍʙᴇʀ','ᴅᴇsᴄʀɪᴘᴛɪᴏɴ','ᴅᴇʟᴘᴀᴛʜ','ᴍᴇɴᴛɪᴏɴʀᴇᴘʟʏ','mention','sᴇᴛᴛɪɴɢs'
];

const OWNER_ONLY = new Set(SETTINGS_COMMANDS);
const TOGGLES = new Set(['sᴛᴀᴛᴜsᴇᴍᴏᴊɪ','sᴛᴀᴛᴜsʟɪᴋᴇ','ᴡᴇʟᴄᴏᴍᴇ','ɢᴏᴏᴅʙʏᴇ','ᴀᴜᴛᴏʀᴇᴀᴅ','ʀᴇᴄᴏʀᴅɪɴɢ','sᴛᴀᴛᴜsᴠɪᴇᴡ','ᴀᴜᴛᴏʀᴇᴀᴄᴛ','autoreact','ᴀᴜᴛᴏᴛʏᴘɪɴɢ','ᴏɴʟɪɴᴇ']);


const COMMAND_ALIASES = {
  // ASCII aliases so users can type normal WhatsApp commands.
  sudo:'sᴜᴅᴏ', delsudo:'ᴅᴇʟsᴜᴅᴏ', listsudo:'ʟɪsᴛsᴜᴅᴏ',
  statusemoji:'sᴛᴀᴛᴜsᴇᴍᴏᴊɪ', statuslike:'sᴛᴀᴛᴜsʟɪᴋᴇ', botdp:'ʙᴏᴛᴅᴘ',
  welcome:'ᴡᴇʟᴄᴏᴍᴇ', goodbye:'ɢᴏᴏᴅʙʏᴇ', setwelcome:'sᴇᴛᴡᴇʟᴄᴏᴍᴇ', setgoodbye:'sᴇᴛɢᴏᴏᴅʙʏᴇ',
  autoread:'ᴀᴜᴛᴏʀᴇᴀᴅ', antilink:'antilink', antilinkwarn:'antilinkwarn', autoreacts:'autoreact', antistatus:'antistatus', antistatusdel:'antistatusdel', antistatuswarn:'antistatuswarn', antidelete:'antidelete', antisticker:'antisticker', antistickerdel:'antistickerdel', antistickerwarn:'antistickerwarn',
  'ᴀɴᴛɪʟɪɴᴋ':'antilink','ᴀɴᴛɪʟɪɴᴋᴡᴀʀɴ':'antilinkwarn','ᴀɴᴛɪsᴛᴀᴛᴜs':'antistatus','ᴀɴᴛɪsᴛᴀᴛᴜsᴅᴇʟ':'antistatusdel','ᴀɴᴛɪsᴛᴀᴛᴜsᴡᴀʀɴ':'antistatuswarn','ᴀɴᴛɪᴅᴇʟᴇᴛᴇ':'antidelete','antisticker':'antisticker','antistickerdel':'antistickerdel','antistickerwarn':'antistickerwarn','ᴀᴜᴛᴏʀᴇᴀᴄᴛ':'autoreact',
  recording:'ʀᴇᴄᴏʀᴅɪɴɢ', statusview:'sᴛᴀᴛᴜsᴠɪᴇᴡ', seenstatus:'sᴛᴀᴛᴜsᴠɪᴇᴡ', likestatus:'sᴛᴀᴛᴜsʟɪᴋᴇ', autoreact:'ᴀᴜᴛᴏʀᴇᴀᴄᴛ', autottyping:'ᴀᴜᴛᴏᴛʏᴘɪɴɢ',
  autotyping:'ᴀᴜᴛᴏᴛʏᴘɪɴɢ', online:'ᴏɴʟɪɴᴇ', mode:'ᴍᴏᴅᴇ', botname:'ʙᴏᴛɴᴀᴍᴇ', ownername:'ᴏᴡɴᴇʀɴᴀᴍᴇ',
  ownernumber:'ᴏᴡɴᴇʀɴᴜᴍʙᴇʀ', description:'ᴅᴇsᴄʀɪᴘᴛɪᴏɴ', delpath:'ᴅᴇʟᴘᴀᴛʜ', mentionreply:'ᴍᴇɴᴛɪᴏɴʀᴇᴘʟʏ', mention:'mention',
  settings:'sᴇᴛᴛɪɴɢs', setting:'sᴇᴛᴛɪɴɢs'
};

const DEFAULTS = {
  statusEmoji:false,statusLike:false,welcome:false,goodbye:false,autoRead:false,antiLink:false,antiLinkWarn:false,antiStatus:false,antiStatusDel:false,antiStatusWarn:false,antiDelete:false,
  recording:false,statusView:false,autoReact:false,autoTyping:false,online:false,mode:'public',
  botName:'SIGMA-MD',ownerName:'SIGMA-TECH',ownerNumber:'9200000000',description:'',delPath:false,mentionReply:false,
  welcomeText:'*@mention 𝐖ᴇʟᴄᴏᴍᴇ 𝐓ᴏ 𝐌ʏ 𝐆ʀᴏᴜᴘ 𝐂ʜɪʟʟ 𝐀 𝐢ɴ 𝐚ɴᴅ ᴇɴᴊᴏʏ*🍿', goodbyeText:'*@user 𝐆ᴏᴏᴅ 𝐁ʏᴇ 𝐓ʀʏ 𝐘ᴏᴜʀ 𝐋ᴜᴄᴋ 𝐀ɢᴀɪɴ🍿🫡*', mentionReplyText:'👋 𝐇ᴇʟʟᴏ! 𝐇ᴏᴡ 𝐂ᴀɴ 𝐈 𝐇ᴇʟᴘ?'
};
// Persist settings atomically in the shared persistent data directory (/data on Railway).
// A temp file + rename prevents a redeploy/crash from leaving a partially-written JSON file.
function save(){
  fs.ensureDirSync(path.dirname(DATA_FILE));
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeJsonSync(tempFile, settingsData, { spaces: 2 });
  fs.renameSync(tempFile, DATA_FILE);
}

// These switches are deliberately stored per connected bot/user. Group switches
// (.antilink/.antilinkwarn) are additionally scoped by group JID under that user.
const PERSISTED_TOGGLE_DEFAULTS = {
  antiLink: false,
  antiLinkWarn: false,
  autoReact: false,
  statusView: false
};

function get(userId){
  const id = String(userId || 'unknown-user');
  if(!settingsData.users[id]) settingsData.users[id] = { ...DEFAULTS, ...PERSISTED_TOGGLE_DEFAULTS, sudo:[], groups:{} };
  const s=settingsData.users[id];
  for(const [k,v] of Object.entries(DEFAULTS)) if(s[k]===undefined)s[k]=v;
  for(const [k,v] of Object.entries(PERSISTED_TOGGLE_DEFAULTS)) if(typeof s[k] !== 'boolean')s[k]=v;
  if(!Array.isArray(s.sudo))s.sudo=[];
  if(!s.groups || typeof s.groups!=='object' || Array.isArray(s.groups)) s.groups={};
  return s;
}
function getGroupSettings(userId, groupJid){
  const s=get(userId);
  if(!groupJid || !String(groupJid).endsWith('@g.us')) return { antiLink:false, antiLinkWarn:false, antiDelete:false, antiStatus:false, antiStatusDel:false, antiStatusWarn:false };
  if(!s.groups[groupJid] || typeof s.groups[groupJid] !== 'object') s.groups[groupJid] = {};
  const g=s.groups[groupJid];
  if(typeof g.antiLink !== 'boolean') g.antiLink=false;
  if(typeof g.antiLinkWarn !== 'boolean') g.antiLinkWarn=false;
  if(typeof g.antiDelete !== 'boolean') g.antiDelete=false;
  if(typeof g.antiStatus !== 'boolean') g.antiStatus=false;
  if(typeof g.antiStatusDel !== 'boolean') g.antiStatusDel=false;
  if(typeof g.antiStatusWarn !== 'boolean') g.antiStatusWarn=false;
  if(typeof g.antiSticker !== 'boolean') g.antiSticker=false;
  if(typeof g.antiStickerDel !== 'boolean') g.antiStickerDel=false;
  if(typeof g.antiStickerWarn !== 'boolean') g.antiStickerWarn=false;
  if(typeof g.welcome !== 'boolean') g.welcome=false;
  if(typeof g.goodbye !== 'boolean') g.goodbye=false;
  return g;
}
function saveGroupSettings(){ save(); }
function ownerJid(sock){ return jidNormalizedUser(sock?.user?.id || ''); }
function isOwner(msg, sock){
  if (msg?.key?.fromMe) return true;
  const own = jidNormalizedUser(sock?.user?.id || '');
  if (!own) return false;
  const sender = jidNormalizedUser(msg?.key?.participant || msg?.participant || '');
  if (sender && sender === own) return true;
  const remote = jidNormalizedUser(msg?.key?.remoteJid || '');
  return !!(remote && remote === own && !remote.endsWith('@g.us'));
}
function senderJid(msg){ return jidNormalizedUser(msg?.key?.participant || msg?.participant || msg?.key?.remoteJid || ''); }
function isOwnerMessage(msg, sock, userId){
  if (msg?.key?.fromMe) return true;
  const s = get(userId);
  const configured = String(s.ownerNumber || '').replace(/\D/g, '');
  const candidates = [
    msg?.key?.participant,
    msg?.participant,
    msg?.key?.remoteJid,
    msg?.key?.participantAlt,
    msg?.key?.remoteJidAlt
  ].map(v => jidNormalizedUser(v || '')).filter(Boolean);
  const candidateNumbers = candidates.map(v => String(v).split('@')[0].replace(/\D/g, '')).filter(Boolean);
  if (configured && candidateNumbers.some(n => n === configured || n.endsWith(configured) || configured.endsWith(n))) return true;
  const sessionIds = [sock?.user?.id, sock?.user?.lid, sock?.user?.phoneNumber]
    .map(v => jidNormalizedUser(v || ''))
    .filter(Boolean);
  if (candidates.some(c => sessionIds.includes(c))) return true;
  const sessionNumbers = sessionIds.map(v => String(v).split('@')[0].replace(/\D/g, '')).filter(Boolean);
  return sessionNumbers.some(n => candidateNumbers.includes(n));
}
function targetFromReply(msg,args){
  const c=msg?.message?.extendedTextMessage?.contextInfo || msg?.message?.imageMessage?.contextInfo || msg?.message?.videoMessage?.contextInfo;
  if(c?.participant) return jidNormalizedUser(c.participant);
  if(c?.mentionedJid?.[0]) return jidNormalizedUser(c.mentionedJid[0]);
  const n=String(args?.[0]||'').replace(/[^0-9]/g,''); return n ? `${n}@s.whatsapp.net` : null;
}
function textFromMessage(msg){
  const m=msg?.message||{}; return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || '';
}

// ───────── Bot picture (.botdp) ─────────
// .botdp stores the picture ONLY inside the bot (one file per connected user). The connected user's own WhatsApp
// profile photo is never touched. The bot shows it as the menu / connect-message image.
const DEFAULT_BOT_IMAGE = 'https://files.catbox.moe/e8awld.jpeg';
function botDpFile(userId){ return dataPath('botdp', `${String(userId||'unknown').replace(/[^a-zA-Z0-9_-]/g,'_')}.jpg`); }
function botImage(userId){
  try { const f=botDpFile(userId); if(fs.existsSync(f) && fs.statSync(f).size>1000) return fs.readFileSync(f); } catch(_) {}
  return { url: DEFAULT_BOT_IMAGE };
}
async function saveBotDp(userId, buffer){
  const sharp = require('sharp');
  const out = await sharp(buffer).rotate().resize({ width:1280, height:1280, fit:'inside', withoutEnlargement:true }).jpeg({ quality:88 }).toBuffer();
  const f = botDpFile(userId);
  fs.ensureDirSync(path.dirname(f));
  fs.writeFileSync(f, out);
}
async function imageFromMessage(msg){
  const m=msg?.message||{};
  const image=m.imageMessage || m.extendedTextMessage?.contextInfo?.quotedMessage?.imageMessage;
  if(!image) return null;
  const stream=await downloadContentFromMessage(image,'image'); const chunks=[]; for await(const c of stream) chunks.push(c); return Buffer.concat(chunks);
}
const TOGGLE_LABELS = {
  'sᴛᴀᴛᴜsᴇᴍᴏᴊɪ':'𝐒ᴛᴀᴛᴜsᴇᴍᴏᴊɪ',
  'sᴛᴀᴛᴜsʟɪᴋᴇ':'𝐒ᴛᴀᴛᴜsʟɪᴋᴇ',
  'ᴡᴇʟᴄᴏᴍᴇ':'𝐖ᴇʟᴄᴏᴍᴇ',
  'ɢᴏᴏᴅʙʏᴇ':'𝐆ᴏᴏᴅʙʏᴇ',
  'ᴀᴜᴛᴏʀᴇᴀᴅ':'𝐀ᴜᴛᴏʀᴇᴀᴅ',
  'ᴀɴᴛɪʟɪɴᴋ':'𝐀ɴᴛɪʟɪɴᴋ',
  'ᴀɴᴛɪʟɪɴᴋᴡᴀʀɴ':'𝐀ɴᴛɪʟɪɴᴋᴡᴀʀɴ',
  'ᴀɴᴛɪsᴛᴀᴛᴜs':'𝐀ɴᴛɪsᴛᴀᴛᴜs',
  'antistatus':'𝐀ɴᴛɪsᴛᴀᴛᴜs',
  'ᴀɴᴛɪsᴛᴀᴛᴜsᴅᴇʟ':'𝐀ɴᴛɪsᴛᴀᴛᴜsᴅᴇʟ',
  'antistatusdel':'𝐀ɴᴛɪsᴛᴀᴛᴜsᴅᴇʟ',
  'ᴀɴᴛɪsᴛᴀᴛᴜsᴡᴀʀɴ':'𝐀ɴᴛɪsᴛᴀᴛᴜsᴡᴀʀɴ',
  'antist':'𝐀ɴᴛɪsᴛ','antistdel':'𝐀ɴᴛɪsᴛᴅᴇʟ','antistwarn':'𝐀ɴᴛɪsᴛᴡᴀʀɴ',
  'antistatuswarn':'𝐀ɴᴛɪsᴛᴀᴛᴜsᴡᴀʀɴ',
  'ᴀɴᴛɪᴅᴇʟᴇᴛᴇ':'𝐀ɴᴛɪᴅᴇʟᴇᴛᴇ',
  'antidelete':'𝐀ɴᴛɪᴅᴇʟᴇᴛᴇ',
  'antilink':'𝐀ɴᴛɪʟɪɴᴋ',
  'antilinkwarn':'𝐀ɴᴛɪʟɪɴᴋᴡᴀʀɴ',
  'autoreact':'𝐀ᴜᴛᴏʀᴇᴀᴄᴛ',
  'ʀᴇᴄᴏʀᴅɪɴɢ':'𝐑ᴇᴄᴏʀᴅɪɴɢ',
  'sᴛᴀᴛᴜsᴠɪᴇᴡ':'𝐒ᴛᴀᴛᴜsᴠɪᴇᴡ', 'sᴛᴀᴛᴜsʟɪᴋᴇ':'𝐒ᴛᴀᴛᴜsʟɪᴋᴇ',
  'ᴀᴜᴛᴏʀᴇᴀᴄᴛ':'𝐀ᴜᴛᴏʀᴇᴀᴄᴛ',
  'ᴀᴜᴛᴏᴛʏᴘɪɴɢ':'𝐀ᴜᴛᴏᴛʏᴘɪɴɢ',
  'ᴏɴʟɪɴᴇ':'𝐎ɴʟɪɴᴇ',
  'ᴅᴇʟᴘᴀᴛʜ':'𝐃ᴇʟᴘᴀᴛʜ',
  'ᴍᴇɴᴛɪᴏɴʀᴇᴘʟʏ':'𝐌ᴇɴᴛɪᴏɴʀᴇᴘʟʏ'
};
function boolText(name,value){ return `*${TOGGLE_LABELS[name] || name} 𝐒ᴇᴛ 𝐓ᴏ:* ${value}`; }
function settingLabel(cmd){ return cmd.replace(/[ᴀ-ᴢ]/g,c=>c); }

async function runSettings(sock, from, msg, args, q, session, command){
  const userId=session?.userId || jidNormalizedUser(sock?.user?.id || '').split('@')[0];
  const s=get(userId);
  const owner=isOwner(msg, sock);
  const sender=senderJid(msg);
  const sudo=s.sudo.includes(sender);
  if(!owner && !sudo) return sock.sendMessage(from,{text:'❌ Only the bot owner can use this command.'},{quoted:msg});

  if(command==='sᴜᴅᴏ'){
    if(!owner) return sock.sendMessage(from,{text:'❌ Only the bot owner can add sudo.'},{quoted:msg});
    const target=targetFromReply(msg,args); if(!target) return sock.sendMessage(from,{text:'❌ Reply to or mention a user, or give a number.'},{quoted:msg});
    if(!s.sudo.includes(target)) s.sudo.push(target); save();
    return sock.sendMessage(from,{text:`╭━━〔 𝐒ᴜᴅᴏ 〕━━⬣\n┃ 👤 @${target.split('@')[0]}\n┃ ✅ 𝐒ᴜᴅᴏ 𝐀ᴄᴄᴇss: 𝐄ɴᴀʙʟᴇᴅ\n╰━━━━━━━━━━━━⬣`,mentions:[target]},{quoted:msg});
  }
  if(command==='ᴅᴇʟsᴜᴅᴏ'){
    if(!owner) return sock.sendMessage(from,{text:'❌ Only the bot owner can remove sudo.'},{quoted:msg});
    const target=targetFromReply(msg,args); if(!target) return sock.sendMessage(from,{text:'❌ Reply to or mention a sudo user.'},{quoted:msg});
    s.sudo=s.sudo.filter(x=>x!==target); save(); return sock.sendMessage(from,{text:`✅ 𝐒ᴜᴅᴏ ʀᴇᴍᴏᴠᴇᴅ: @${target.split('@')[0]}`,mentions:[target]},{quoted:msg});
  }
  if(command==='ʟɪsᴛsᴜᴅᴏ'){
    const list=s.sudo; const body=list.length?list.map((j,i)=>`┃ ${i+1}. 👤 @${j.split('@')[0]}`).join('\n'):'┃ 𝐍ᴏ sᴜᴅᴏ ᴜsᴇʀs';
    return sock.sendMessage(from,{text:`╭━━━〔 👑 𝐒ᴜᴅᴏ 𝐋ɪsᴛ 〕━━━╮\n${body}\n╰━━━━━━━━━━━━━━━━━━━━╯`,mentions:list},{quoted:msg});
  }
  if(command==='sᴇᴛᴛɪɴɢs'){
    const keys=['statusEmoji','statusLike','welcome','goodbye','autoRead','antiLink','antiLinkWarn','antiStatus','antiDelete','recording','statusView','autoReact','autoTyping','online','mode','delPath','mentionReply'];
    const lines=keys.map(k=>`┃ • ${k}: ${s[k]===true?'true':s[k]===false?'false':s[k]}`);
    return sock.sendMessage(from,{text:`╭━━〔 ⚙️ 𝐒ᴇᴛᴛɪɴɢs 〕━━⬣\n${lines.join('\n')}\n╰━━━━━━━━━━━━⬣`},{quoted:msg});
  }
  const groupToggle = {
    antilink:'antiLink', 'ᴀɴᴛɪʟɪɴᴋ':'antiLink',
    antilinkwarn:'antiLinkWarn', 'ᴀɴᴛɪʟɪɴᴋᴡᴀʀɴ':'antiLinkWarn',
    antidelete:'antiDelete', 'ᴀɴᴛɪᴅᴇʟᴇᴛᴇ':'antiDelete',
    antistatus:'antiStatus', 'ᴀɴᴛɪsᴛᴀᴛᴜs':'antiStatus',
    antistatusdel:'antiStatusDel', 'ᴀɴᴛɪsᴛᴀᴛᴜsᴅᴇʟ':'antiStatusDel',
    antistatuswarn:'antiStatusWarn', 'ᴀɴᴛɪsᴛᴀᴛᴜsᴡᴀʀɴ':'antiStatusWarn',
    antist:'antiSticker', antistdel:'antiStickerDel', antistwarn:'antiStickerWarn',
    welcome:'welcome', 'ᴡᴇʟᴄᴏᴍᴇ':'welcome',
    goodbye:'goodbye', 'ɢᴏᴏᴅʙʏᴇ':'goodbye'
  };
  if(groupToggle[command]){
    if(!String(from).endsWith('@g.us')) return sock.sendMessage(from,{text:`❌ .${command} only works in a group.`},{quoted:msg});
    const val=String(args[0]||'on').toLowerCase();
    if(!['on','off'].includes(val)) return sock.sendMessage(from,{text:`❌ Usage: .${command} on/off`},{quoted:msg});
    const g=getGroupSettings(userId, from);
    const key = groupToggle[command];
    g[key]=val==='on';
    if(key==='antiLink' && g.antiLink) g.antiLinkWarn=false;
    if(key==='antiLinkWarn' && g.antiLinkWarn) g.antiLink=false;
    if(key==='antiStatus' && g.antiStatus){ g.antiStatusWarn=false; g.antiStatusDel=false; }
    if(key==='antiStatusDel' && g.antiStatusDel){ g.antiStatus=false; g.antiStatusWarn=false; }
    if(key==='antiStatusWarn' && g.antiStatusWarn){ g.antiStatus=false; g.antiStatusDel=false; }
    if(key==='antiSticker' && g.antiSticker){ g.antiStickerDel=false; g.antiStickerWarn=false; }
    if(key==='antiStickerDel' && g.antiStickerDel){ g.antiSticker=false; g.antiStickerWarn=false; }
    if(key==='antiStickerWarn' && g.antiStickerWarn){ g.antiSticker=false; g.antiStickerDel=false; }
    saveGroupSettings();
    if(session) session.syncSettings();
    const notes = {
      antiLink: 'Links will be deleted and the sender removed.',
      antiLinkWarn: 'Links deleted. 3 warnings then remove.',
      antiDelete: 'Links will be deleted and a notice sent. Sender is not removed.',
      antiStatus: 'Status mentions deleted and sender removed.',
      antiStatusDel: 'Status mentions deleted only. Sender is not removed.',
      antiStatusWarn: 'Status mentions deleted. 3 warnings then remove.',
      antiSticker: 'Stickers will be deleted and the sender removed.',
      antiStickerDel: 'Stickers will be deleted only. Sender is not removed.',
      antiStickerWarn: 'Stickers deleted. 3 warnings then remove.',
      welcome: 'New members will be mentioned with your saved welcome text.',
      goodbye: 'Leaving members will be mentioned with your saved goodbye text.'
    };
    return sock.sendMessage(from,{text:`*${TOGGLE_LABELS[command] || command} 𝐒ᴇᴛ 𝐓ᴏ:* ${val==='on'}\n${val==='on' ? notes[key] : ''}`},{quoted:msg});
  }
  if(TOGGLES.has(command)){
    const rawVal = String(args[0] || '').trim().toLowerCase();
    if(!rawVal || !['on','off'].includes(rawVal)) return sock.sendMessage(from,{text:`❌ Usage: .${command} on/off`},{quoted:msg});
    const val = rawVal;
    const map={'sᴛᴀᴛᴜsᴇᴍᴏᴊɪ':'statusEmoji','sᴛᴀᴛᴜsʟɪᴋᴇ':'statusLike','ᴡᴇʟᴄᴏᴍᴇ':'welcome','ɢᴏᴏᴅʙʏᴇ':'goodbye','ᴀᴜᴛᴏʀᴇᴀᴅ':'autoRead','ʀᴇᴄᴏʀᴅɪɴɢ':'recording','sᴛᴀᴛᴜsᴠɪᴇᴡ':'statusView','ᴀᴜᴛᴏʀᴇᴀᴄᴛ':'autoReact','autoreact':'autoReact','ᴀᴜᴛᴏᴛʏᴘɪɴɢ':'autoTyping','ᴏɴʟɪɴᴇ':'online'};
    s[map[command]]=val==='on'; save(); if(session) session.syncSettings();
    if (command==='ᴏɴʟɪɴᴇ') {
      try {
        await sock.sendPresenceUpdate(val==='on' ? 'available' : 'unavailable');
        if (session) session.startActiveCheck();
      } catch (_) {}
    }
    return sock.sendMessage(from,{text:boolText(command,val==='on')},{quoted:msg});
  }
  if(command==='ʙᴏᴛᴅᴘ'){
    try{
      if(['reset','default','off'].includes(String(args[0]||'').toLowerCase())){
        try{ fs.removeSync(botDpFile(userId)); }catch(_){}
        return sock.sendMessage(from,{text:'✅ Bot DP default par wapas aa gayi.'},{quoted:msg});
      }
      const b=await imageFromMessage(msg);
      if(!b) return sock.sendMessage(from,{text:'❌ Kisi photo par reply karke ya photo ke caption mein .botdp likho.'},{quoted:msg});
      await saveBotDp(userId,b);   // only the bot picture changes; your own WhatsApp DP is NOT touched
      return sock.sendMessage(from,{text:'✅ Bot DP update ho gayi (menu mein nazar aayegi). Aap ki apni WhatsApp DP change nahi hui.'},{quoted:msg});
    }catch(e){return sock.sendMessage(from,{text:`❌ Bot DP update failed: ${e.message}`},{quoted:msg});}
  }

  if(command==='sᴇᴛᴡᴇʟᴄᴏᴍᴇ'){ if(!q)return sock.sendMessage(from,{text:'❌ Usage: .sᴇᴛᴡᴇʟᴄᴏᴍᴇ <welcome text>'},{quoted:msg}); s.welcomeText=q; save(); return sock.sendMessage(from,{text:'✅ 𝐖ᴇʟᴄᴏᴍᴇ ᴛᴇxᴛ sᴇᴛ.'},{quoted:msg}); }
  if(command==='sᴇᴛɢᴏᴏᴅʙʏᴇ'){ if(!q)return sock.sendMessage(from,{text:'❌ Usage: .sᴇᴛɢᴏᴏᴅʙʏᴇ <goodbye text>'},{quoted:msg}); s.goodbyeText=q; save(); return sock.sendMessage(from,{text:'✅ 𝐆ᴏᴏᴅʙʏᴇ ᴛᴇxᴛ sᴇᴛ.'},{quoted:msg}); }
  if(command==='ʙᴏᴛɴᴀᴍᴇ'){ if(!q)return sock.sendMessage(from,{text:'❌ Usage: .ʙᴏᴛɴᴀᴍᴇ <name>'},{quoted:msg}); s.botName=q; save(); return sock.sendMessage(from,{text:`✅ 𝐁ᴏᴛ ɴᴀᴍᴇ: ${q}`},{quoted:msg}); }
  if(command==='ᴏᴡɴᴇʀɴᴀᴍᴇ'){ if(!q)return sock.sendMessage(from,{text:'❌ Usage: .ᴏᴡɴᴇʀɴᴀᴍᴇ <name>'},{quoted:msg}); s.ownerName=q; save(); return sock.sendMessage(from,{text:`✅ 𝐎ᴡɴᴇʀ ɴᴀᴍᴇ: ${q}`},{quoted:msg}); }
  if(command==='ᴏᴡɴᴇʀɴᴜᴍʙᴇʀ'){ if(!q)return sock.sendMessage(from,{text:'❌ Usage: .ᴏᴡɴᴇʀɴᴜᴍʙᴇʀ <number>'},{quoted:msg}); s.ownerNumber=q.replace(/\D/g,''); save(); return sock.sendMessage(from,{text:`✅ 𝐎ᴡɴᴇʀ ɴᴜᴍʙᴇʀ: ${s.ownerNumber}`},{quoted:msg}); }
  if(command==='ᴅᴇsᴄʀɪᴘᴛɪᴏɴ'){ if(!from.endsWith('@g.us'))return sock.sendMessage(from,{text:'❌ Use this command inside a group.'},{quoted:msg}); if(!q)return sock.sendMessage(from,{text:'❌ Usage: .ᴅᴇsᴄʀɪᴘᴛɪᴏɴ <text>'},{quoted:msg}); try{await sock.groupUpdateDescription(from,q);return sock.sendMessage(from,{text:'✅ 𝐆ʀᴏᴜᴘ ᴅᴇsᴄʀɪᴘᴛɪᴏɴ ᴜᴘᴅᴀᴛᴇᴅ.'},{quoted:msg});}catch(e){return sock.sendMessage(from,{text:`❌ ${e.message}`},{quoted:msg});} }
  if(command==='ᴍᴏᴅᴇ'){ const mode=String(args[0]||'').toLowerCase(); if(!['public','private'].includes(mode))return sock.sendMessage(from,{text:'❌ Usage: .ᴍᴏᴅᴇ public/private'},{quoted:msg}); s.mode=mode; save(); if(session){session.isPublic=mode==='public';session.syncSettings();} return sock.sendMessage(from,{text:`*𝐌ᴏᴅᴇ 𝐒ᴇᴛ 𝐓ᴏ:* ${mode}`},{quoted:msg}); }
  if(command==='ᴅᴇʟᴘᴀᴛʜ'){ const val=String(args[0]||'').toLowerCase(); if(!['on','off'].includes(val))return sock.sendMessage(from,{text:'❌ Usage: .ᴅᴇʟᴘᴀᴛʜ on/off'},{quoted:msg}); s.delPath=val==='on'; save(); if(session)session.syncSettings(); return sock.sendMessage(from,{text:boolText('ᴅᴇʟᴘᴀᴛʜ',s.delPath)},{quoted:msg}); }
  if(command==='mention'){
    const raw=String(args[0]||'').toLowerCase();
    const group=String(from||'').endsWith('@g.us');
    if(raw==='off'){
      if(group){ const g=getGroupSettings(userId,from); g.mentionReply=false; saveGroupSettings(); }
      else { s.mentionReply=false; save(); }
      if(session) session.syncSettings();
      return sock.sendMessage(from,{text:`✅ .mention disabled ${group?'for this group':'globally for all groups'}.`},{quoted:msg});
    }
    const reply=group ? args.join(' ') : args.join(' ');
    if(!reply) return sock.sendMessage(from,{text:'Usage: .mention <reply text> OR .mention off\nExample: .mention hi sir busy hian'},{quoted:msg});
    if(group){ const g=getGroupSettings(userId,from); g.mentionReply=true; g.mentionReplyText=reply; saveGroupSettings(); }
    else { s.mentionReply=true; s.mentionReplyText=reply; save(); }
    if(session) session.syncSettings();
    return sock.sendMessage(from,{text:`✅ .mention enabled ${group?'for this group only':'globally for all groups'}
Reply: ${reply}`},{quoted:msg});
  }
  if(command==='ᴍᴇɴᴛɪᴏɴʀᴇᴘʟʏ'){ const val=String(args[0]||'').toLowerCase(); if(!['on','off'].includes(val))return sock.sendMessage(from,{text:'❌ Usage: .ᴍᴇɴᴛɪᴏɴʀᴇᴘʟʏ on <reply text> / off'},{quoted:msg}); s.mentionReply=val==='on'; if(s.mentionReply && args.length>1) s.mentionReplyText=args.slice(1).join(' '); save(); if(session)session.syncSettings(); return sock.sendMessage(from,{text:boolText('ᴍᴇɴᴛɪᴏɴʀᴇᴘʟʏ',s.mentionReply)},{quoted:msg}); }
}

const REACTIONS={ 'sᴜᴅᴏ':'👤','ᴅᴇʟsᴜᴅᴏ':'❌','ʟɪsᴛsᴜᴅᴏ':'📋','sᴛᴀᴛᴜsᴇᴍᴏᴊɪ':'😍','sᴛᴀᴛᴜsʟɪᴋᴇ':'👍','ʙᴏᴛᴅᴘ':'🖼️','ᴡᴇʟᴄᴏᴍᴇ':'👋','ɢᴏᴏᴅʙʏᴇ':'👋','sᴇᴛᴡᴇʟᴄᴏᴍᴇ':'✏️','sᴇᴛɢᴏᴏᴅʙʏᴇ':'✏️','ᴀᴜᴛᴏʀᴇᴀᴅ':'👀','ᴀɴᴛɪʟɪɴᴋ':'🔗','antilink':'🔗','ᴀɴᴛɪʟɪɴᴋᴡᴀʀɴ':'⚠️','antilinkwarn':'⚠️','ᴀɴᴛɪsᴛᴀᴛᴜs':'🚫','antistatus':'🚫','ᴀɴᴛɪsᴛᴀᴛᴜsᴅᴇʟ':'🗑️','antistatusdel':'🗑️','ᴀɴᴛɪsᴛᴀᴛᴜsᴡᴀʀɴ':'⚠️','antistatuswarn':'⚠️','ᴀɴᴛɪᴅᴇʟᴇᴛᴇ':'🗑️','antidelete':'🗑️','antist':'🚫','antistdel':'🗑️','antistwarn':'⚠️','ʀᴇᴄᴏʀᴅɪɴɢ':'🎙️','sᴛᴀᴛᴜsᴠɪᴇᴡ':'👁️','ᴀᴜᴛᴏʀᴇᴀᴄᴛ':'❤️','autoreact':'❤️','ᴀᴜᴛᴏᴛʏᴘɪɴɢ':'⌨️','ᴏɴʟɪɴᴇ':'🟢','ᴍᴏᴅᴇ':'🌐','ʙᴏᴛɴᴀᴍᴇ':'🤖','ᴏᴡɴᴇʀɴᴀᴍᴇ':'👑','ᴏᴡɴᴇʀɴᴜᴍʙᴇʀ':'📱','ᴅᴇsᴄʀɪᴘᴛɪᴏɴ':'📝','ᴅᴇʟᴘᴀᴛʜ':'🗑️','ᴍᴇɴᴛɪᴏɴʀᴇᴘʟʏ':'💬','mention':'💬','sᴇᴛᴛɪɴɢs':'⚙️'};
const SETTINGS_HANDLERS={};
for(const name of SETTINGS_COMMANDS){ SETTINGS_HANDLERS[name]=(conn,from,msg,args,q,session)=>runSettings(conn,from,msg,args,q,session,name); cmd({pattern:name,desc:`Settings command: ${name}.`,category:'settings',react:REACTIONS[name],filename:__filename},async(conn,mek,m,ctx)=>runSettings(conn,m,mek,ctx?.args||[],ctx?.q||'',null,name)); }
// ASCII aliases are also registered directly for reliable command matching.
for(const [alias, target] of Object.entries(COMMAND_ALIASES)){
  if(!SETTINGS_HANDLERS[alias] && SETTINGS_HANDLERS[target]) SETTINGS_HANDLERS[alias]=SETTINGS_HANDLERS[target];
}
['antilink','antilinkwarn','antidelete','antistatus','antistatusdel','antistatuswarn','autoreact','antist','antistdel','antistwarn'].forEach(name => {
  SETTINGS_HANDLERS[name] = (conn,from,msg,args,q,session)=>runSettings(conn,from,msg,args,q,session,name);
});
TOGGLES.add('autoreact');

function getSettings(userId){return get(userId);}
function setDelPath(userId, value){ const s=get(userId); s.delPath=!!value; save(); return s.delPath; }
function isSudo(userId,jid){return get(userId).sudo.includes(jidNormalizedUser(jid));}
module.exports={botImage,SETTINGS_COMMANDS,SETTINGS_HANDLERS,REACTIONS,getSettings,setDelPath,getGroupSettings,saveGroupSettings,isSudo,isOwnerMessage,DEFAULTS,COMMAND_ALIASES};
