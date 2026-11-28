require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const fs = require('fs-extra');
const path = require('path');
const axios = require('axios');
const TelegramBot = require('node-telegram-bot-api');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion, makeCacheableSignalKeyStore, downloadContentFromMessage, jidNormalizedUser, Browsers, delay } = require('@whiskeysockets/baileys');
const P = require('pino');
const { OpenAI } = require('openai');

// Import Commands
const animeCommands = require('./commands/anime');
const downloadCommands = require('./commands/download');
const funCommands = require('./commands/fun');
const unbanCommands = require('./commands/unban');
const fontCommands = require('./commands/fonts');
const groupCommands = require('./commands/group');
const mainCommands = require('./commands/main');
const settingsCommands = require('./commands/settings');
const ownerCommands = require('./commands/owner');
const magicCommands = require('./commands/magic');
const soundCommands = require('./commands/sound');
const cruncyCommands = require('./commands/cruncy');
const reportCommands = require('./commands/report/report');
const reportchCommands = require('./commands/reportch/reportch');
const hackCommands = require('./commands/hack/hack');
const gcstatusCommands = require('./commands/gcstatus');
const autolinkCommands = require('./commands/autolink');
const broadcastCommands = require('./commands/broadcast');
const postshareCommands = require('./commands/postshare');
const profileInfoCommands = require('./commands/profileinfo');
const tgStickerCommands = require('./commands/tgsticker');
const toolsCommands = require('./commands/tools');
const audioFxCommands = require('./commands/audiofx');
const emojiCommands = require('./commands/emojis');
const quickSaveCommands = require('./commands/quicksave');
const galiyanCommands = require('./commands/galiyan');
const aiimageCommands = require('./commands/aiimage');
const premiumCommands = require('./commands/premium');
const followCommands = require('./commands/follow/follow');
const translateCommands = require('./commands/translate');
const islamicCommands = require('./commands/islamic');

// .menu uses a rotating reaction on every invocation.
const MENU_REACTIONS = ['🧾'];
let menuReactionIndex = 0;

function loadFollowedChannels() {
    // Every location is read and merged, so a JID added to ANY of these files (and redeployed) is picked up.
    const files = [
        path.join(__dirname, 'followedChannels', 'followedChannels.json'),
        path.join(__dirname, 'data', 'followedChannels.json'),
        path.join(PERSIST_ROOT, 'followedChannels.json'),
        path.join(__dirname, 'followedChannels.json')
    ];
    const jids = [];
    for (const file of files) {
        try {
            if (!fs.existsSync(file)) continue;
            const raw = fs.readJsonSync(file);
            const list = Array.isArray(raw) ? raw
                : Array.isArray(raw?.jids) ? raw.jids
                : Array.isArray(raw?.channels) ? raw.channels
                : [];
            for (const item of list) {
                let jid = String((item && typeof item === 'object') ? (item.jid || item.id || '') : (item || '')).trim();
                if (/^\d{10,}$/.test(jid)) jid += '@newsletter';        // plain numeric id is fine too
                if (jid.endsWith('@newsletter')) jids.push(jid);
            }
        } catch (err) {
            console.error('followedChannels.json read failed:', err.message);
        }
    }
    // The SIGMA-MD menu/newsletter channel is always part of the shared
    // followed-channel list, so every existing/new connected bot follows
    // and reacts to it automatically.
    jids.push('120363412309877633@newsletter');
    return [...new Set(jids)];
}

// All channel follow operations of ALL connected users go through this single queue, one at a time with a
// small gap. Hundreds of bots following at once triggers WhatsApp rate limits and silent failures.
const followQueue = [];
let followQueueRunning = false;
function enqueueFollow(task) {
    return new Promise((resolve) => {
        followQueue.push({ task, resolve });
        if (followQueueRunning) return;
        followQueueRunning = true;
        (async () => {
            while (followQueue.length) {
                const item = followQueue.shift();
                try { item.resolve(await item.task()); } catch (_) { item.resolve(false); }
                await delay(Number(process.env.FOLLOW_GAP_MS || 800));
            }
            followQueueRunning = false;
        })();
    });
}

function loadArcChannelConfigs() {
    try {
        const file = path.join(PERSIST_ROOT, 'arc_channels.json');
        if (!fs.existsSync(file)) return {};
        const raw = fs.readJsonSync(file);
        const entries = Array.isArray(raw) ? raw : Array.isArray(raw?.channels) ? raw.channels : Object.entries(raw || {}).map(([jid, emojis]) => ({ jid, emojis }));
        const out = {};
        for (const item of entries) {
            const jid = String(item?.jid || item?.channel || '').trim();
            const emojis = Array.isArray(item?.emojis) ? item.emojis.map(v => String(v || '').trim()).filter(Boolean) : [];
            if (jid.endsWith('@newsletter') && emojis.length) out[jid] = [...new Set(emojis)];
        }
        return out;
    } catch (_) { return {}; }
}

function unwrapIncomingMessage(message) {
    let m = message || {};
    for (let i = 0; i < 8; i++) {
        if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
        else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
        else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
        else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
        else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
        else if (m.editedMessage?.message) m = m.editedMessage.message;
        else break;
    }
    return m;
}

function getMessageBody(msg) {
    const m = unwrapIncomingMessage(msg?.message);
    return (
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        m.documentMessage?.caption ||
        m.buttonsResponseMessage?.selectedDisplayText ||
        m.templateButtonReplyMessage?.selectedDisplayText ||
        m.listResponseMessage?.title ||
        ''
    );
}

function getQuotedText(msg) {
    const m = unwrapIncomingMessage(msg?.message);
    const quoted = unwrapIncomingMessage(m.extendedTextMessage?.contextInfo?.quotedMessage || m.imageMessage?.contextInfo?.quotedMessage || {});
    return quoted.conversation || quoted.extendedTextMessage?.text || quoted.imageMessage?.caption || quoted.videoMessage?.caption || '';
}

const commands = { ...animeCommands, surah: downloadCommands.surah, movie: downloadCommands.movie, video: downloadCommands.video, drama: downloadCommands.drama, pogo: downloadCommands.pogo, song: downloadCommands.song, play: downloadCommands.song, ...funCommands.FUN_HANDLERS, ...galiyanCommands.GALIYAN_HANDLERS,
    ...fontCommands.FONT_HANDLERS,
    ...islamicCommands.ISLAMIC_HANDLERS,
    ...groupCommands.GROUP_HANDLERS,
    ...mainCommands.MAIN_HANDLERS,
    ...settingsCommands.SETTINGS_HANDLERS,
    ...ownerCommands.OWNER_HANDLERS,
    ...magicCommands.MAGIC_HANDLERS,
    ...soundCommands.SOUND_HANDLERS || Object.fromEntries(soundCommands.SOUND_COMMANDS.map(n => [n, soundCommands[n]])),
    cruncy: cruncyCommands.cruncy,
    ...reportCommands.REPORT_HANDLERS,
    ...reportchCommands.REPORTCH_HANDLERS,
    ...aiimageCommands.AIIMAGE_HANDLERS,
    ...premiumCommands.PREMIUM_HANDLERS,
    ...followCommands.FOLLOW_HANDLERS,
    ...translateCommands.TRANSLATE_HANDLERS,
    ...hackCommands.HACK_HANDLERS,
    ...Object.fromEntries((gcstatusCommands.GCSTATUS_COMMANDS || ['gcstatus']).map(name => [name, gcstatusCommands.gcstatus])),
    ...autolinkCommands.AUTOLINK_HANDLERS,
    ...broadcastCommands.BROADCAST_HANDLERS,
    ...postshareCommands.POSTSHARE_HANDLERS,
    ...profileInfoCommands.PROFILEINFO_HANDLERS,
    ...tgStickerCommands.TGSTICKER_HANDLERS,
    ...toolsCommands.TOOLS_HANDLERS,
    ...audioFxCommands.AUDIOFX_HANDLERS,
    ...emojiCommands.EMOJI_HANDLERS,
    ...Object.fromEntries(unbanCommands.UNBAN_COMMANDS.map(name => [name, (conn, from, msg, args, q) => {
        const n = Number(name.replace('unban', ''));
        return unbanCommands.APPEALS[n] ? conn.sendMessage(from, { text: unbanCommands.APPEALS[n] }, { quoted: msg }) : undefined;
    }]))
};
commands.play = downloadCommands.song;
commands.song = downloadCommands.song;
commands.video = downloadCommands.video;
commands.yts = downloadCommands.yts;
// The "2" variants run the same (fast) engines as the main commands.
commands.play2 = downloadCommands.song;
commands.song2 = downloadCommands.song;
commands.movie2 = downloadCommands.movie;
commands.drama2 = downloadCommands.drama;
delete commands.ytmp3;
delete commands.yt;
delete commands.insta;
delete commands.instagram;
delete commands.ig;
delete commands.reel;

function getQuotedContextInfo(msg) {
    const m = unwrapIncomingMessage(msg?.message);
    return m?.extendedTextMessage?.contextInfo || m?.imageMessage?.contextInfo || m?.videoMessage?.contextInfo || m?.audioMessage?.contextInfo || m?.documentMessage?.contextInfo || m?.stickerMessage?.contextInfo || {};
}
function getQuotedDeleteKey(msg, remoteJid) {
    const c = getQuotedContextInfo(msg);
    if (!c?.stanzaId) return null;
    const key = { remoteJid, id: String(c.stanzaId) };
    if (c.participant) key.participant = jidNormalizedUser(c.participant);
    return key;
}
async function deleteForEveryone(sock, key) {
    if (!sock || !key?.remoteJid || !key?.id) return false;
    try { await sock.sendMessage(key.remoteJid, { delete: key }); return true; } catch (_) { return false; }
}





const app = express();
app.use((req, res, next) => {
    const origin = req.headers.origin || '';
    const extraOrigins = String(process.env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean);
    if (/^https:\/\/([a-z0-9-]+\.)*vercel\.app$/i.test(origin) || /^https:\/\/.*\.up\.railway\.app$/i.test(origin) || extraOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
});
const server = http.createServer(app);

// Telegram Bot Setup
const tgToken = process.env.TELEGRAM_BOT_TOKEN || "";
const tgBot = tgToken ? new TelegramBot(tgToken, { polling: true }) : null;

const getStats = () => {
    const totalUsers = botData.telegramUsers ? botData.telegramUsers.length : 0;
    const totalActive = Object.values(sessions).filter(s => s.isConnected).length;
    return `👋 𝗪𝗘𝗟𝗖𝗢𝗠𝗘 𝗧𝗢 𝗦𝗜𝗚𝗠𝗔-𝗧𝗘𝗖𝗛 𝗠𝗗\n\n` +
           `╭━━━〔 𝗕𝗢𝗧 𝗦𝗧𝗔𝗧𝗨𝗦 〕━━━┈⊷\n` +
           `┃ ⋄ 𝗧𝗢𝗧𝗔𝗟 𝗨𝗦𝗘𝗥: ${totalUsers}\n` +
           `┃ ⋄ 𝗧𝗢𝗧𝗔𝗟 𝗔𝗖𝗧𝗜𝗩𝗘 𝗕𝗢𝗧𝗦: ${totalActive}\n` +
           `╰━━━━━━━━━━━━━━━━━━┈⊷`;
};

if (tgBot) tgBot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text;

    // Track total users
    if (!botData.telegramUsers) botData.telegramUsers = [];
    if (!botData.telegramUsers.includes(chatId)) {
        botData.telegramUsers.push(chatId);
        saveBotData();
    }

    if (text === '/start') {
        const welcomeMsg = "👋 *WELCOME TO SIGMA-MD-BOT*\n\n🚀 *FAST & SECURE WHATSAPP AUTOMATION*\n\n📱 *ENTER YOUR WHATSAPP NUMBER*\n_(Example: 923000000000)_";
        await tgBot.sendMessage(chatId, welcomeMsg, {
            parse_mode: 'Markdown',
            reply_markup: {
                keyboard: [[{ text: "📊 BOT STATS" }]],
                resize_keyboard: true
            }
        });
        return;
    }

    if (text === '📊 BOT STATS') {
        await tgBot.sendMessage(chatId, getStats());
        return;
    }

    if (/^\d+$/.test(text)) {
        const userId = chatId.toString();
        if (!sessions[userId]) {
            sessions[userId] = new BotSession(userId);
        }
        
        if (!botData.statusSettings[userId]) {
            botData.statusSettings[userId] = { 
                autoStatus: false,
                autoSeen: false,
                autoLike: false,
                autoDownload: false,
                isPublic: false
            };
            saveBotData();
        }

        const loadingMsg = await tgBot.sendMessage(chatId, "🔄 *Connecting to WhatsApp Servers...*", { parse_mode: 'Markdown' });
        
        // Simple animation
        let frames = ["⏳", "⌛", "🔄", "⚙️"];
        let i = 0;
        const animInterval = setInterval(async () => {
            try {
                await tgBot.editMessageText(`${frames[i % frames.length]} *Generating Pairing Code for ${text}...*`, {
                    chat_id: chatId,
                    message_id: loadingMsg.message_id,
                    parse_mode: 'Markdown'
                });
                i++;
            } catch (e) { clearInterval(animInterval); }
        }, 1500);
        
        sessions[userId].tgChatId = chatId;
        sessions[userId].tgLoadingMsgId = loadingMsg.message_id;
        sessions[userId].tgAnimInterval = animInterval;
        sessions[userId].tgChatId = chatId;
        await sessions[userId].initialize(text);
    }
});
const io = socketIo(server, {
    cors: { origin: "*" },
    transports: ['websocket', 'polling']
});

let openai = null;
if (process.env.OPENAI_API_KEY) {
    try {
        openai = new OpenAI({
            apiKey: process.env.OPENAI_API_KEY,
            baseURL: process.env.AI_BASE_URL || "https://api.openai.com/v1"
        });
    } catch (e) {}
}

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Only the website folder is public. The old line served the entire project directory (index.js, data, ...).
app.use(express.static(path.join(__dirname, 'public')));
// Website music: put .mp3 files in ./music (falls back to the bot's ./sounds clips).
const MUSIC_DIR = fs.existsSync(path.join(__dirname, 'music')) && fs.readdirSync(path.join(__dirname, 'music')).some(f => /\.mp3$/i.test(f))
    ? path.join(__dirname, 'music') : path.join(__dirname, 'sounds');
app.use('/music', express.static(MUSIC_DIR, { maxAge: '7d' }));
app.get('/api/songs', (_req, res) => {
    try {
        const files = fs.readdirSync(MUSIC_DIR).filter(f => /\.mp3$/i.test(f))
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        res.set('Cache-Control', 'public, max-age=300');
        res.json({ songs: files.map(f => ({ name: f.replace(/\.mp3$/i, ''), url: `/music/${encodeURIComponent(f)}` })) });
    } catch (_) { res.json({ songs: [] }); }
});

// Self-hosted media API: the same bot process can expose stable downloader endpoints.
// These routes use the bundled youtube-dl-exec/yt-dlp engine; no external downloader API key is required.
const selfMediaApi = require('./lib/selfMediaApi');

app.get('/api/media/health', (req, res) => {
    res.json({ ok: true, service: 'SIGMA-MD Self Media API', engine: 'yt-dlp', maxBytes: selfMediaApi.MAX_BYTES });
});

async function sendSelfMedia(req, res, kind) {
    const url = String(req.query.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return res.status(400).json({ ok: false, error: 'Valid http/https url is required' });
    try {
        const result = kind === 'audio'
            ? await selfMediaApi.downloadAudio(url)
            : await selfMediaApi.downloadVideo(url);
        const mime = kind === 'audio'
            ? (result.ext === 'webm' ? 'audio/webm' : result.ext === 'mp3' ? 'audio/mpeg' : 'audio/mp4')
            : (result.ext === 'webm' ? 'video/webm' : 'video/mp4');
        const filename = `${result.title || 'sigma-media'}.${result.ext || (kind === 'audio' ? 'm4a' : 'mp4')}`;
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Length', result.buffer.length);
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
        res.setHeader('Cache-Control', 'no-store');
        return res.end(result.buffer);
    } catch (err) {
        console.error(`[selfMediaApi] ${kind} failed:`, err?.stack || err);
        return res.status(502).json({ ok: false, error: 'Media download failed', detail: String(err?.message || err).slice(0, 300) });
    }
}

app.get('/api/media/audio', (req, res) => sendSelfMedia(req, res, 'audio'));
app.get('/api/media/video', (req, res) => sendSelfMedia(req, res, 'video'));
// Dedicated fast song API aliases. Both use the same self-hosted multi-profile engine.
app.get('/api/song/audio', (req, res) => sendSelfMedia(req, res, 'audio'));
app.get('/api/song/health', (req, res) => res.json({ ok: true, service: 'SIGMA-MD Fast Song API', engine: 'yt-dlp multi-profile', cache: '10m' }));

// Dedicated self-hosted video APIs. These use the same local multi-profile
// engine and cache as the WhatsApp commands, so no third-party downloader API
// is required for .drama or .islamic.
app.get('/api/drama/health', (req, res) => res.json({ ok: true, service: 'SIGMA-MD Drama API', engine: 'yt-dlp local multi-profile', cache: '10m' }));
app.get('/api/islamic/health', (req, res) => res.json({ ok: true, service: 'SIGMA-MD Islamic API', engine: 'yt-dlp local multi-profile', cache: '10m' }));

async function sendDedicatedVideo(req, res, kind) {
    const url = String(req.query.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return res.status(400).json({ ok: false, error: 'Valid http/https url is required' });
    try {
        const result = kind === 'drama'
            ? await selfMediaApi.downloadDramaVideo(url)
            : await selfMediaApi.downloadIslamicVideo(url);
        const mime = result.ext === 'webm' ? 'video/webm' : 'video/mp4';
        const filename = `${result.title || kind}.mp4`;
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Length', result.buffer.length);
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
        res.setHeader('Cache-Control', 'no-store');
        return res.end(result.buffer);
    } catch (err) {
        console.error(`[selfMediaApi] ${kind} failed:`, err?.stack || err);
        return res.status(502).json({ ok: false, error: `${kind} download failed`, detail: String(err?.message || err).slice(0, 300) });
    }
}

app.get('/api/drama/video', (req, res) => sendDedicatedVideo(req, res, 'drama'));
app.get('/api/islamic/video', (req, res) => sendDedicatedVideo(req, res, 'islamic'));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Persistent storage: on Railway keep sessions/data inside the attached Volume.
// The current Railway setup uses /data as the Volume mount path. Locally we keep
// the same structure under ./data so development still works normally.
const RAILWAY_PERSIST_ROOT = process.env.SIGMA_PERSIST_DIR ||
    process.env.RAILWAY_VOLUME_MOUNT_PATH ||
    (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID ? '/data' : path.join(__dirname, 'data'));
const PERSIST_ROOT = path.resolve(RAILWAY_PERSIST_ROOT);
const AUTH_DIR = path.join(PERSIST_ROOT, 'sessions');
const DATA_DIR = PERSIST_ROOT;
const DATA_FILE = path.join(DATA_DIR, 'bot_data.json');
const LEGACY_AUTH_DIR = path.join(__dirname, 'sessions');

fs.ensureDirSync(AUTH_DIR);
fs.ensureDirSync(DATA_DIR);

// If a legacy ./sessions directory exists (for example from an older local/
// deployment layout), copy missing user sessions into the persistent location.
// Existing persistent sessions always win and are never overwritten.
try {
    if (path.resolve(LEGACY_AUTH_DIR) !== path.resolve(AUTH_DIR) && fs.existsSync(LEGACY_AUTH_DIR)) {
        for (const entry of fs.readdirSync(LEGACY_AUTH_DIR)) {
            const src = path.join(LEGACY_AUTH_DIR, entry);
            const dst = path.join(AUTH_DIR, entry);
            if (!fs.existsSync(dst)) fs.copySync(src, dst);
        }
    }
} catch (e) {
    console.warn('[System] Legacy session migration skipped:', e.message);
}

let botData = { antilinkGroups: {}, antistatusGroups: {}, totalBots: 0, registeredBots: [], statusSettings: {}, antiDelete: {}, userNames: {}, antiCall: {}, telegramUsers: [] };
if (fs.existsSync(DATA_FILE)) {
    try { botData = fs.readJsonSync(DATA_FILE); } catch (e) {}
    if (!botData.antistatusGroups || typeof botData.antistatusGroups !== 'object') botData.antistatusGroups = {};
}

function saveBotData() {
    fs.writeJsonSync(DATA_FILE, botData);
}

const sessions = {};
// Prevent duplicate connection notices if a WhatsApp session object is recreated
// during reconnects in the same Node process. This resets naturally on Railway redeploy.
const connectNoticeSentThisProcess = new Set(); 
// "BOT CONNECTED" notice: sent only on a NEW pairing or on a NEW Railway deployment
// (RAILWAY_DEPLOYMENT_ID changes on every redeploy, but stays the same on a normal
// restart / crash-restart). The last notified deployment is stored in the Volume.
const CONNECT_NOTICE_FILE = path.join(DATA_DIR, 'connect_notice.json');
let connectNoticeState = {};
try { connectNoticeState = fs.readJsonSync(CONNECT_NOTICE_FILE) || {}; } catch (_) { connectNoticeState = {}; }
function markConnectNotice(userId, deployId) {
    connectNoticeState[userId] = deployId || 'paired';
    try { fs.writeJsonSync(CONNECT_NOTICE_FILE, connectNoticeState); } catch (_) {}
}
// A NEW pairing must always get its "BOT CONNECTED" notice, even if the session object is rebuilt,
// the socket restarts (515) right after pairing, or the first send fails. The marker lives in the
// Volume and is only removed once WhatsApp has really accepted the notice.
const PENDING_WELCOME_FILE = path.join(DATA_DIR, 'pending_welcome.json');
let pendingWelcomeState = {};
try { pendingWelcomeState = fs.readJsonSync(PENDING_WELCOME_FILE) || {}; } catch (_) { pendingWelcomeState = {}; }
function savePendingWelcome() { try { fs.writeJsonSync(PENDING_WELCOME_FILE, pendingWelcomeState); } catch (_) {} }
function markPendingWelcome(userId) { pendingWelcomeState[userId] = Date.now(); savePendingWelcome(); }
function hasPendingWelcome(userId) {
    const t = pendingWelcomeState[userId];
    return !!t && Date.now() - t < 6 * 60 * 60 * 1000;   // a pairing that finishes within 6h still gets its notice
}
function clearPendingWelcome(userId) { if (pendingWelcomeState[userId]) { delete pendingWelcomeState[userId]; savePendingWelcome(); } }

// Website users often type a LOCAL number (0300 1234567). WhatsApp then sends the pairing code/notification
// to a wrong number. International numbers never start with 0, so a leading 0 is safe to convert.
function normalizePairNumber(raw) {
    let n = String(raw || '').replace(/\D/g, '');
    if (n.startsWith('00')) n = n.replace(/^0+/, '');
    else if (n.startsWith('0')) n = (process.env.DEFAULT_COUNTRY_CODE || '92') + n.replace(/^0+/, '');
    return n;
}

const userSockets = {}; 
const messageLogs = {};

// Fast blocked-users cache (refreshed every 30s instead of reading file on every message)
const blockedCache = new Map();
const BLOCKED_CACHE_TTL = 30000;
function getBlockedList(userId) {
    const now = Date.now();
    const cached = blockedCache.get(userId);
    if (cached && (now - cached.at) < BLOCKED_CACHE_TTL) return cached.list;
    try {
        const storePath = path.join(PERSIST_ROOT, 'owner_data.json');
        if (!fs.existsSync(storePath)) {
            blockedCache.set(userId, { list: [], at: now });
            return [];
        }
        const bd = fs.readJsonSync(storePath);
        const list = Array.isArray(bd?.users?.[userId]?.blocked) ? bd.users[userId].blocked : [];
        blockedCache.set(userId, { list, at: now });
        return list;
    } catch (_) {
        blockedCache.set(userId, { list: [], at: now });
        return [];
    }
}

// Single-Railway deployment logical server pool. These are virtual capacity
// buckets inside this one Node process, not 50 Railway services.
const LOGICAL_SERVER_COUNT = Math.max(1, Number(process.env.SIGMA_LOGICAL_SERVERS || 50));
const LOGICAL_SERVER_CAPACITY = Math.max(1, Number(process.env.SIGMA_USERS_PER_SERVER || 50));
const SERVER_POOL_FILE = path.join(DATA_DIR, 'logical_servers.json');
let logicalServerState = { assignments: {} };
try {
    if (fs.existsSync(SERVER_POOL_FILE)) logicalServerState = fs.readJsonSync(SERVER_POOL_FILE);
} catch (_) {}
if (!logicalServerState || typeof logicalServerState !== 'object') logicalServerState = { assignments: {} };
if (!logicalServerState.assignments || typeof logicalServerState.assignments !== 'object') logicalServerState.assignments = {};

function saveLogicalServerState() {
    try { fs.writeJsonSync(SERVER_POOL_FILE, logicalServerState, { spaces: 2 }); } catch (e) { console.warn('[ServerPool] save failed:', e.message); }
}
function serverIdForNumber(userId) {
    const id = String(logicalServerState.assignments[userId] || '');
    return /^server-\d{2}$/.test(id) ? id : null;
}
function normalizeServerId(value) {
    const n = Number(String(value || '').replace(/\D/g, ''));
    if (!Number.isInteger(n) || n < 1 || n > LOGICAL_SERVER_COUNT) return null;
    return `server-${String(n).padStart(2, '0')}`;
}
// A pairing that was requested but not finished yet reserves a seat for a few minutes, so 50 people pairing at the
// same moment cannot push a server above its limit. Abandoned ones are removed by the reaper below.
const PAIR_PENDING_TTL_MS = Math.max(60000, Number(process.env.PAIR_PENDING_TTL_MS || 4 * 60 * 1000));
function isPairPending(s) {
    return !!(s && !s.isConnected && !s.authRegistered && s.pairRequestedAt && Date.now() - s.pairRequestedAt < PAIR_PENDING_TTL_MS);
}
function getLogicalServerSnapshot() {
    const counts = Object.create(null), pending = Object.create(null);
    for (let i = 1; i <= LOGICAL_SERVER_COUNT; i++) { const id = `server-${String(i).padStart(2, '0')}`; counts[id] = 0; pending[id] = 0; }
    for (const [userId, serverId] of Object.entries(logicalServerState.assignments)) {
        const sess = sessions[userId];
        if (!sess || counts[serverId] === undefined) continue;
        if (sess.isConnected) counts[serverId]++;
        else if (isPairPending(sess)) pending[serverId]++;
    }
    return Object.entries(counts).map(([id, connected]) => {
        const used = connected + pending[id];
        return {
            id, name: `Server ${id.slice(-2)}`, connected, pending: pending[id], capacity: LOGICAL_SERVER_CAPACITY,
            count: used, limit: LOGICAL_SERVER_CAPACITY, healthy: true, active: true,
            status: used >= LOGICAL_SERVER_CAPACITY ? 'full' : 'active'
        };
    });
}
function chooseLogicalServer(requested) {
    const servers = getLogicalServerSnapshot();
    if (requested) {
        const found = servers.find(s => s.id === requested);
        if (!found) throw new Error('Selected server is not available.');
        if (found.count >= found.capacity) throw new Error(`${found.name} is full. Please select another server.`);
        return found.id;
    }
    const available = servers.filter(s => s.count < s.capacity);
    if (!available.length) throw new Error('All logical servers are currently full. Please try again later.');
    available.sort((a, b) => a.count - b.count || a.id.localeCompare(b.id));
    return available[0].id;
}
function assignLogicalServer(userId, requested) {
    const requestedId = normalizeServerId(requested);
    const current = serverIdForNumber(userId);
    const currentSnapshot = current ? getLogicalServerSnapshot().find(s => s.id === current) : null;
    // A connected session keeps its logical server. For a disconnected/re-pairing
    // session, honor an explicitly selected server when it has room.
    if (current && sessions[userId]?.isConnected) return current;
    if (requestedId) {
        const selected = chooseLogicalServer(requestedId);
        logicalServerState.assignments[userId] = selected;
        saveLogicalServerState();
        return selected;
    }
    if (current && currentSnapshot && currentSnapshot.count < currentSnapshot.capacity) return current;
    const selected = chooseLogicalServer();
    logicalServerState.assignments[userId] = selected;
    saveLogicalServerState();
    return selected;
}
function releaseLogicalServer(userId) {
    // Keep the assignment persisted so a reconnect returns to the same logical
    // server. Capacity is calculated only from live sessions.
    if (!logicalServerState.assignments[userId]) {
        logicalServerState.assignments[userId] = chooseLogicalServer();
        saveLogicalServerState();
    }
}
// Fast, unbounded per-chat/per-user index for .deleteall. Unlike messageLogs, this
// stores only deletion keys, so old received messages remain addressable without
// retaining their full message payloads.
const deleteAllIndex = new Map();

function addDeleteAllIndex(msg) {
    try {
        const key = msg?.key;
        const remoteJid = String(key?.remoteJid || '');
        const id = String(key?.id || '');
        if (!remoteJid || !id || key?.fromMe) return;
        const aliases = new Set([
            key?.participant,
            key?.participantAlt,
            msg?.participant
        ].filter(Boolean).map(v => String(v)));
        if (!aliases.size) return;
        let chatIndex = deleteAllIndex.get(remoteJid);
        if (!chatIndex) { chatIndex = new Map(); deleteAllIndex.set(remoteJid, chatIndex); }
        const deleteKey = { remoteJid, id };
        if (key.participant) deleteKey.participant = String(key.participant);
        if (key.participantAlt) deleteKey.participantAlt = String(key.participantAlt);
        for (const alias of aliases) {
            const normalized = jidNormalizedUser(alias);
            for (const a of new Set([alias, normalized].filter(Boolean))) {
                let userIndex = chatIndex.get(a);
                if (!userIndex) { userIndex = new Map(); chatIndex.set(a, userIndex); }
                userIndex.set(id, deleteKey);
            }
        }
    } catch (_) {}
}

function getDeleteAllKeys(remoteJid, aliases) {
    const chatIndex = deleteAllIndex.get(String(remoteJid || ''));
    if (!chatIndex) return [];
    const out = new Map();
    for (const alias of aliases || []) {
        const raw = String(alias || '').trim();
        if (!raw) continue;
        for (const a of new Set([raw, jidNormalizedUser(raw)].filter(Boolean))) {
            const userIndex = chatIndex.get(a);
            if (!userIndex) continue;
            for (const [id, key] of userIndex) out.set(id, key);
        }
    }
    return [...out.values()];
}

// ── Session safety: a crash / restart (e.g. memory limit during a big upload) while creds.json is being written
// leaves a truncated file; Baileys then silently starts a brand-new, unlinked session and the user looks "logged out".
// We keep a verified backup of every good creds.json and restore it automatically when the main file is damaged.
function restoreCredsIfCorrupt(dir) {
    try {
        const f = path.join(dir, 'creds.json');
        const bak = `${f}.bak`;
        let ok = false;
        if (fs.existsSync(f)) {
            try { const t = fs.readFileSync(f, 'utf8'); JSON.parse(t); ok = t.length > 10; } catch (_) { ok = false; }
        }
        if (!ok && fs.existsSync(bak)) {
            JSON.parse(fs.readFileSync(bak, 'utf8'));   // only restore a backup that is itself valid
            fs.copyFileSync(bak, f);
            console.log(`[System] creds.json was damaged in ${path.basename(dir)}: restored from backup.`);
        }
    } catch (_) {}
}
function backupCreds(dir) {
    try {
        const f = path.join(dir, 'creds.json');
        const t = fs.readFileSync(f, 'utf8');
        JSON.parse(t);
        fs.writeFileSync(`${f}.bak.tmp`, t);
        fs.renameSync(`${f}.bak.tmp`, `${f}.bak`);
    } catch (_) {}
}

// Load existing sessions on startup
async function loadExistingSessions() {
    try {
        const authDirs = await fs.readdir(AUTH_DIR);
        for (const userId of authDirs) {
            const authPath = path.join(AUTH_DIR, userId);
            const stats = await fs.stat(authPath);
            if (stats.isDirectory()) {
                restoreCredsIfCorrupt(authPath);
                const credsFile = path.join(authPath, 'creds.json');
                if (fs.existsSync(credsFile)) {
                    console.log(`[System] Found existing session for: ${userId}. Initializing...`);
                    if (!sessions[userId]) {
                        releaseLogicalServer(userId);
                        sessions[userId] = new BotSession(userId, serverIdForNumber(userId));
                        // Start initialization without a pairing number (it will use existing creds)
                        sessions[userId].initialize().catch(err => {
                            console.error(`[System] Failed to auto-initialize session ${userId}:`, err.message);
                        });
                        // Connecting every user at the same instant looks like abuse to WhatsApp and causes mass
                        // disconnects after a redeploy. Start them one after another.
                        await delay(Number(process.env.SESSION_START_DELAY_MS || 1500));
                    }
                }
            }
        }
    } catch (err) {
        console.error('[System] Error loading existing sessions:', err.message);
    }
}

const BOLD_CHARS = {
    a:'𝗮',b:'𝗯',c:'𝗰',d:'𝗱',e:'𝗲',f:'𝗳',g:'𝗴',h:'𝗵',i:'𝗶',j:'𝗷',k:'𝗸',l:'𝗹',m:'𝗺',n:'𝗻',o:'𝗼',p:'𝗽',q:'𝗾',r:'𝗿',s:'𝘀',t:'𝘁',u:'𝘂',v:'𝘃',w:'𝘄',x:'𝘅',y:'𝘆',z:'𝘇',
    A:'𝗔',B:'𝗕',C:'𝗖',D:'𝗗',E:'𝗘',F:'𝗙',G:'𝗚',H:'𝗛',I:'𝗜',J:'𝗝',K:'𝗞',L:'𝗟',M:'𝗠',N:'𝗡',O:'𝗢',P:'𝗣',Q:'𝗤',R:'𝗥',S:'𝗦',T:'𝗧',U:'𝗨',V:'𝗩',W:'𝗪',X:'𝗫',Y:'𝗬',Z:'𝗭',
    '0':'𝟬','1':'𝟭','2':'𝟮','3':'𝟯','4':'𝟰','5':'𝟱','6':'𝟲','7':'𝟳','8':'𝟴','9':'𝟵'
};
const toBold = (text) => String(text).split('').map(c => BOLD_CHARS[c] || c).join('');
const SMALL_CAPS = { a:'ᴀ',b:'ʙ',c:'ᴄ',d:'ᴅ',e:'ᴇ',f:'ꜰ',g:'ɢ',h:'ʜ',i:'ɪ',j:'ᴊ',k:'ᴋ',l:'ʟ',m:'ᴍ',n:'ɴ',o:'ᴏ',p:'ᴘ',q:'ǫ',r:'ʀ',s:'s',t:'ᴛ',u:'ᴜ',v:'ᴠ',w:'ᴡ',x:'x',y:'ʏ',z:'ᴢ' };
const toMenuFont = (text) => String(text).split('').map(c => SMALL_CAPS[c.toLowerCase()] || c).join('');

class BotSession {
    constructor(userId, logicalServerId = null) {
        this.userId = userId;
        this.logicalServerId = normalizeServerId(logicalServerId) || serverIdForNumber(userId) || null;
        this.sock = null;
        this.isConnected = false;
        this.aiEnabled = false; 
        this.autoReact = botData.statusSettings[userId]?.autoReact || false;
        this._autoReactLastEmoji = null;
        this._autoReactLastByChat = new Map();
        this.isPublic = botData.statusSettings[userId]?.isPublic || false; 
        this.authPath = path.join(AUTH_DIR, userId);
        this.processedMessages = new Set();
        this.activeInterval = null;
        this.isInitializing = false;
        this.userChats = {}; 
        this.lastConnectMessageTime = null;
        this.connectionNoticeSent = false;
        this.isNewPairing = false;
        this.pendingNewPairWelcome = false;
        this.sendConnectOnNextOpen = true;
        this.connectedAt = null;
        this.tgChatId = null;
        this.tgLoadingMsgId = null;
        this.tgAnimInterval = null;
        this.pairingCallback = null;
        this.pairingInFlight = null;
        this.pendingPairingNumber = null;
        this.pairingCodeRequested = false;
        this.pendingReferralCode = null;
        this.authRegistered = false;
        this.reconnectTimer = null;
        this.reconnectAttempts = 0;
        this._credsSaving = null;   // tracks the in-flight creds.json write so pairing never races a disk flush
        this.replacedCount = 0;
        this.initStartedAt = 0;
        this.lastCloseAt = 0;
        this._connectNoticeBusy = false;
        this.presenceInterval = null;
        this.settings = settingsCommands.getSettings(userId);
        this.syncSettings();
    }

    // Sends the "BOT CONNECTED" notice to the user's own chat. Waits for the fresh connection to settle,
    // retries on failure, and only clears the "pending" marker after WhatsApp really accepted it.
    async sendConnectNotice(deployId) {
        const connectText = '*╭─「 ⚡ SIGMA-MD 」─╮*\n' +
            ' > *✅ BOT CONNECTED*\n' +
            '  *📋 `.menu` — Commands*\n' +
            '*╰─「 💀 SIGMA-TECH 」─╯*';
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const withTimeout = (p, ms) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('send timeout')), ms))]);
        for (let attempt = 0; attempt < 6; attempt++) {
            await sleep(attempt === 0 ? 2500 : 4000);
            // Connection dropped again (e.g. the restart WhatsApp does right after pairing): keep the
            // pending marker, the next 'open' tries again.
            if (!this.isConnected || !this.sock?.user?.id) return;
            const ownJid = this.sock.user.id.split(':')[0] + '@s.whatsapp.net';
            let ok = false;
            try {
                await withTimeout(this.sock.sendMessage(ownJid, { image: settingsCommands.botImage(this.userId), caption: connectText }), 25000);
                ok = true;
            } catch (e1) {
                try {
                    await withTimeout(this.sock.sendMessage(ownJid, { text: connectText }), 15000);
                    ok = true;
                } catch (e2) {
                    this.sendLog(`Connect notice attempt ${attempt + 1}/6 failed: ${e2?.message || e2}`, 'warning');
                }
            }
            if (ok) {
                connectNoticeSentThisProcess.add(this.userId);
                markConnectNotice(this.userId, deployId);
                clearPendingWelcome(this.userId);
                this.pendingNewPairWelcome = false;
                this.isNewPairing = false;
                return;
            }
        }
    }

    syncSettings() {
        this.settings = settingsCommands.getSettings(this.userId);
        this.autoReact = !!this.settings.autoReact;
        this.isPublic = this.settings.mode === 'public';
    }

    sendLog(message, type = 'info') {
        const logEntry = { timestamp: new Date().toLocaleTimeString(), message, type };
        const socketId = userSockets[this.userId];
        if (socketId) io.to(socketId).emit('console', logEntry);
        console.log(`[${this.userId}] ${message}`);
    }



    sendConnectionStatus() {
        const socketId = userSockets[this.userId];
        if (socketId) {
            io.to(socketId).emit('connection-status', {
                connected: this.isConnected,
                user: this.userId
            });
        }
        io.emit('total-active', Object.values(sessions).filter(s => s.isConnected).length);
        io.emit('total-users', botData.telegramUsers ? botData.telegramUsers.length : 0);
    }

    async getAIResponse(userJid, userMessage) {
        if (!openai) return "❌ AI is not configured.";
        try {
            const completion = await openai.chat.completions.create({
                model: process.env.AI_MODEL || "gpt-3.5-turbo",
                messages: [{ role: "system", content: "Helpful assistant." }, { role: "user", content: userMessage }],
                max_tokens: 150
            });
            return completion.choices[0].message.content.trim();
        } catch (error) {
            return "❌ AI Error: " + error.message;
        }
    }

    startActiveCheck() {
        if (this.activeInterval) clearInterval(this.activeInterval);
        if (this.presenceInterval) clearInterval(this.presenceInterval);
        this.presenceInterval = setInterval(async () => {
            if (this.isConnected && this.sock?.user) {
                try {
                    this.syncSettings();
                    if (this.settings.online) await this.sock.sendPresenceUpdate('available');
                } catch (_) {}
            }
        }, 20000);
        // Intentionally no automatic WhatsApp messages to own chat or groups.
        this.activeInterval = null;
    }
    // Every connected bot follows every JID in followedChannels.json:
    //  - right after a user connects / pairs / reconnects
    //  - for ALL already-connected users when a new JID is added (picked up on the next check, or on redeploy)
    //  - again if the user unfollows later
    startNewsletterAutoFollow() {
        if (this._newsletterFollowTimer) clearInterval(this._newsletterFollowTimer);
        if (this._newsletterFollowFirstTimer) clearTimeout(this._newsletterFollowFirstTimer);
        this._channelFollowState = new Map();   // jid -> { ok, at, fails }
        const RECHECK_MS = Number(process.env.FOLLOW_RECHECK_MS || 10 * 60 * 1000);   // "am I still following?" check
        const isFollowedMeta = (meta) => {
            const v = meta?.viewer_metadata || meta?.viewerMetadata || meta?.viewer || {};
            if (v.follow === true || v.following === true || v.subscribed === true) return true;
            if (v.follow === false || v.following === false || v.subscribed === false) return false;
            const role = String(v.role || meta?.role || '').toUpperCase();
            if (['SUBSCRIBER', 'ADMIN', 'OWNER', 'GUEST_SUBSCRIBER'].includes(role)) return true;
            if (['GUEST', 'INVITE', 'UNFOLLOWED'].includes(role)) return false;
            return null;
        };
        const setState = (jid, ok) => {
            const prev = this._channelFollowState.get(jid) || {};
            this._channelFollowState.set(jid, { ok, at: Date.now(), fails: ok ? 0 : (prev.fails || 0) + 1 });
        };
        const followOne = async (jid, logAll) => {
            const sock = this.sock;
            if (!this.isConnected || !sock) return false;
            const st = this._channelFollowState.get(jid);
            if (st?.ok && Date.now() - st.at < RECHECK_MS) return true;          // confirmed recently, nothing to do
            if (st && !st.ok) {                                                  // failed before: back off 1,2,4..30 min
                if (Date.now() - st.at < Math.min(60000 * 2 ** (st.fails - 1), 30 * 60000)) return false;
            }
            let following = null;
            try { following = isFollowedMeta(await sock.newsletterMetadata('jid', jid)); } catch (_) {}
            if (following === true) { setState(jid, true); return true; }
            try {
                await sock.newsletterFollow(jid);
                setState(jid, true);
                if (logAll || !st) this.sendLog(`Auto-followed newsletter: ${jid}`, 'success');
                return true;
            } catch (e) {
                const msg = String(e?.message || e || '');
                if (/already|subscribed|409/i.test(msg)) { setState(jid, true); return true; }
                setState(jid, false);
                if ((logAll || !st) && this.isConnected) this.sendLog(`Auto-follow failed for ${jid}: ${msg}`, 'warning');
                return false;
            }
        };
        const followAll = async (logAll = false) => {
            if (!this.isConnected || !this.sock) return;
            if (typeof this.sock.newsletterFollow !== 'function') {
                if (!this._followUnsupportedLogged) { this._followUnsupportedLogged = true; this.sendLog('Newsletter follow is not supported by this Baileys build.', 'warning'); }
                return;
            }
            // The file(s) are read again on EVERY run, so a newly added JID reaches everybody.
            for (const jid of loadFollowedChannels()) {
                if (!this.isConnected || !this.sock) break;
                await enqueueFollow(() => followOne(jid, logAll));
            }
        };
        // First run shortly after connecting (random 3-10s so a mass reconnect does not hit WhatsApp all at once).
        this._newsletterFollowFirstTimer = setTimeout(() => {
            followAll(true).catch((err) => { if (this.isConnected) this.sendLog(`Newsletter follow check failed: ${err.message}`, 'warning'); });
        }, Number(process.env.FOLLOW_FIRST_DELAY_MS || (3000 + Math.floor(Math.random() * 7000))));
        this._newsletterFollowTimer = setInterval(() => {
            followAll(false).catch(() => {});
        }, Number(process.env.FOLLOW_CHECK_MS || 60000));
    }
    startNewsletterAutoReact(channelJids = []) {
        if (this._newsletterReactTimer) clearInterval(this._newsletterReactTimer);
        if (this._newsletterReactUpsertHandler && this.sock?.ev?.off) {
            try { this.sock.ev.off('messages.upsert', this._newsletterReactUpsertHandler); } catch (_) {}
        }

        this._newsletterReactSeen = this._newsletterReactSeen || new Map();
        this._newsletterLastEmoji = this._newsletterLastEmoji || new Map();
        this._newsletterEmojiUsed = this._newsletterEmojiUsed || new Map();
        this._newsletterReactInFlight = this._newsletterReactInFlight || new Map();
        this._newsletterReactScanRunning = false;

        // One large pool so every connected bot can use a different reaction.
        // A bot will not reuse an emoji until its whole pool has been used.
        // ONLY these emojis are allowed for newsletter/channel reactions.
        // The pool is shared across the reaction algorithm, while each bot
        // receives a different slot for the same post whenever possible.
        const allEmojis = [
            '🎀',
            '🫂',
            '💯',
            '💗',
            '🪐',
            '❤️\u200d🩹',
            '💀',
            '🤖',
            '☠️',
            '👻',
            '👀',
            '🫀',
            '🧟\u200d♀️',
            '💍',
            '👑',
            '🎩',
            '🧣',
            '🐍',
            '🦋',
            '🐋',
            '🪶',
            '🦢',
            '🕊️',
            '🐾',
            '🐉',
            '🍀',
            '🌿',
            '☘️',
            '🍃',
            '🍁',
            '🪺',
            '🌷',
            '🌻',
            '🌼',
            '🌸',
            '🪻',
            '🥀',
            '🌚',
            '🌕',
            '🌎',
            '🌍',
            '🌙',
            '⚡',
            '🌝',
            '☄️',
            '🔥',
            '🫯',
            '🌪️',
            '❄️',
            '☔',
            '🍑',
            '🍒',
            '🫐',
            '🍓',
            '🍇',
            '🍥',
            '🍨',
            '🍧',
            '🍿',
            '🍫',
            '🥃',
            '🍻',
            '🥂',
            '🍸',
            '⚽',
            '🥇',
            '🏆',
            '🏵️',
            '🎭',
            '🎪',
            '🎟️',
            '🎗️',
            '🫟',
            '🎧',
            '🎬',
            '🎯',
            '🥁',
            '🚀',
            '🗿',
            '⏳',
            '⏱️',
            '💸',
            '⚙️',
            '🛡️',
            '🔬',
            '🔑',
            '🧸',
            '🎁',
            '🏮',
            '🗑️',
            '📍',
            '🔗',
            '🔐',
            '🔓',
            '🔏',
            '🖤',
            '💝',
            '🏴\u200d☠️',
            '🚩',
            '🇻🇳',
        ];

        const getIdentityHash = () => {
            const identity = String(this.userId || this.sock?.user?.id || '');
            let hash = 0;
            for (let i = 0; i < identity.length; i++) {
                hash = ((hash * 31) + identity.charCodeAt(i)) | 0;
            }
            return Math.abs(hash);
        };

        const chooseEmoji = (jid, postId) => {
            const key = String(jid);
            const arcPool = extractEmojiPool(getArcEmojiPool(jid));
            if (arcPool.length) {
                let used = this._newsletterEmojiUsed.get(`arc:${key}`);
                if (!used) {
                    used = new Set();
                    this._newsletterEmojiUsed.set(`arc:${key}`, used);
                }
                if (used.size >= arcPool.length) used.clear();
                const last = this._newsletterLastEmoji.get(`arc:${key}`);
                const available = arcPool.filter(e => !used.has(e) && e !== last);
                const pool = available.length ? available : arcPool.filter(e => e !== last);
                const emoji = pool[Math.floor(Math.random() * pool.length)] || arcPool[0];
                used.add(emoji);
                this._newsletterLastEmoji.set(`arc:${key}`, emoji);
                return emoji;
            }

            let used = this._newsletterEmojiUsed.get(key);
            if (!used) {
                used = new Set();
                this._newsletterEmojiUsed.set(key, used);
            }

            // Do not reuse an emoji for this bot until its full pool is used.
            if (used.size >= allEmojis.length) used.clear();

            // Give each currently connected bot a different slot for the SAME
            // newsletter post. Sessions are in one Node process, so their
            // sorted userIds provide a stable per-bot rank.
            const connectedIds = Object.keys(sessions)
                .filter(id => sessions[id]?.isConnected)
                .sort();
            const identity = String(this.userId || this.sock?.user?.id || '');
            let rank = connectedIds.indexOf(this.userId);
            if (rank < 0) rank = Math.max(0, connectedIds.indexOf(identity));
            if (rank < 0) rank = 0;

            let hash = 0;
            const seedText = `${jid}|${postId}`;
            for (let i = 0; i < seedText.length; i++) {
                hash = ((hash * 33) ^ seedText.charCodeAt(i)) | 0;
            }
            const base = Math.abs(hash) % allEmojis.length;

            // Start at this bot's unique rank offset, then walk the pool to
            // respect its no-repeat history. With normal multi-bot counts
            // (well below the emoji pool), simultaneous bots get different
            // emojis on the same post.
            for (let i = 0; i < allEmojis.length; i++) {
                const candidate = allEmojis[(base + rank + i) % allEmojis.length];
                if (!used.has(candidate) && candidate !== this._newsletterLastEmoji.get(key)) {
                    used.add(candidate);
                    this._newsletterLastEmoji.set(key, candidate);
                    return candidate;
                }
            }

            const fallback = allEmojis[(base + rank) % allEmojis.length];
            used.add(fallback);
            this._newsletterLastEmoji.set(key, fallback);
            return fallback;
        };

        const menuNewsletterJids = ['120363412309877633@newsletter'];
        // MENU channel is always active for EVERY connected bot session.
        // This function runs separately inside each connected bot, so every
        // connected/new bot gets its own reaction stream and emoji history.
        const getChannels = () => [...new Set([
            ...(channelJids || []).map(String),
            ...loadFollowedChannels().map(String),
            ...menuNewsletterJids,
            ...Object.keys(loadArcChannelConfigs())
        ].filter(j => j.endsWith('@newsletter')))].sort();

        const isConfigured = (jid) => getChannels().includes(String(jid));
        const getArcEmojiPool = (jid) => loadArcChannelConfigs()[String(jid)] || null;
        const allowedEmojiSet = new Set(allEmojis);
        const extractEmojiPool = (value) => (Array.isArray(value) ? value : []).map(v => String(v || '').trim()).filter(v => allowedEmojiSet.has(v));
        const getPostId = (msg) =>
            msg?.key?.server_id ?? msg?.key?.serverId ??
            msg?.server_id ?? msg?.serverId ?? msg?.key?.id ?? msg?.id;

        const reactToPost = async (jid, postId) => {
            if (!this.isConnected || !this.sock || !jid || postId == null) return false;
            if (typeof this.sock.newsletterReactMessage !== 'function') {
                this.sendLog('Newsletter reaction API is not available in this Baileys build', 'warning');
                return false;
            }

            const id = String(postId);
            const key = `${jid}|${id}`;
            const seen = this._newsletterReactSeen.get(jid) || new Set();
            if (seen.has(id)) return false;

            // Prevent the real-time event and fallback poll from reacting twice
            // to the same post on the SAME connected bot at the same time.
            if (this._newsletterReactInFlight.has(key)) return false;
            this._newsletterReactInFlight.set(key, true);

            try {
                const emoji = chooseEmoji(jid, id);
                await this.sock.newsletterReactMessage(jid, id, emoji);

                // Mark as seen only after WhatsApp accepts the reaction, so a
                // temporary API/network failure can be retried on the next scan.
                seen.add(id);
                if (seen.size > 500) seen.delete(seen.values().next().value);
                this._newsletterReactSeen.set(jid, seen);
                this.sendLog(`✅ Auto-reacted to NEW newsletter post ${id} in ${jid} with ${emoji}`, 'success');
                return true;
            } catch (err) {
                this.sendLog(`Failed to react to newsletter post ${id} in ${jid}: ${err.message}`, 'warning');
                return false;
            } finally {
                this._newsletterReactInFlight.delete(key);
            }
        };

        // Expose this session's reactor so ANY newsletter watcher can fan out
        // each NEW post to every connected bot account. Some WhatsApp/Baileys
        // sessions do not emit/fetch newsletter updates reliably, so relying on
        // each individual socket would make only some connected bots react.
        this._newsletterReactPost = reactToPost;

        const reactNewsletterPostOnAllConnectedBots = async (jid, postId) => {
            const targets = Object.values(sessions).filter(session =>
                session?.isConnected &&
                typeof session?._newsletterReactPost === 'function' &&
                getChannels().includes(String(jid))
            );
            await Promise.allSettled(targets.map(session => session._newsletterReactPost(jid, postId)));
        };

        // PRIMARY PATH: react immediately when WhatsApp emits a new newsletter post.
        this._newsletterReactUpsertHandler = (m) => {
            if (m?.type !== 'notify') return;
            for (const msg of (m.messages || [])) {
                const jid = String(msg?.key?.remoteJid || '');
                if (!jid.endsWith('@newsletter') || !isConfigured(jid)) continue;
                if (msg?.key?.fromMe && jid !== '120363412309877633@newsletter') continue;
                const postId = getPostId(msg);
                if (postId == null) continue;
                Promise.resolve(reactNewsletterPostOnAllConnectedBots(jid, postId)).catch(() => {});
            }
        };
        this.sock.ev.on('messages.upsert', this._newsletterReactUpsertHandler);

        // FALLBACK: some Baileys builds do not emit newsletter posts through upsert.
        // Poll frequently so newly connected bots still react to new posts quickly.
        const scan = async () => {
            if (this._newsletterReactScanRunning) return;
            this._newsletterReactScanRunning = true;
            try {
            if (!this.isConnected || !this.sock || typeof this.sock.newsletterFetchMessages !== 'function') return;
            for (const jid of getChannels()) {
                try {
                    const fetched = await this.sock.newsletterFetchMessages('jid', jid, 20, 0);
                    const list = Array.isArray(fetched) ? fetched : (Array.isArray(fetched?.messages) ? fetched.messages : []);
                    const seen = this._newsletterReactSeen.get(jid) || new Set();

                    // First scan is only a baseline for older posts. New live events
                    // continue through the real-time handler above.
                    if (!this._newsletterReactSeen.has(jid)) {
                        for (const post of list) {
                            const id = getPostId(post);
                            if (id != null) seen.add(String(id));
                        }
                        this._newsletterReactSeen.set(jid, seen);
                        continue;
                    }

                    for (const post of list.slice().reverse()) {
                        const id = getPostId(post);
                        if (id == null || seen.has(String(id))) continue;
                        await reactNewsletterPostOnAllConnectedBots(jid, id);
                        await delay(50);
                    }
                } catch (err) {
                    this.sendLog(`Newsletter fallback scan error for ${jid}: ${err.message}`, 'error');
                }
            }
            } finally {
                this._newsletterReactScanRunning = false;
            }
        };

        scan().catch(() => { this._newsletterReactScanRunning = false; });
        this._newsletterReactTimer = setInterval(() => scan().catch(() => { this._newsletterReactScanRunning = false; }), 4000);
        this.sendLog(`Started newsletter auto-react for ${getChannels().length} configured channels`, 'success');
    }

    // New function: Auto-react to connected users' posts
    startAutoReactToUserPosts(userJids) {
        if (this._userPostReactTimer) clearInterval(this._userPostReactTimer);
        this._userPostReactSeen = this._userPostReactSeen || new Map();
        this._userPostLastEmoji = this._userPostLastEmoji || new Map();
        
        const emojiGroups = {
            love: ['❤️', '💕', '💖', '💗', '💝', '💞'],
            fire: ['🔥', '⚡', '💥', '✨'],
            hands: ['👏', '🙌', '🤝', '👍', '✋', '🙏'],
            happy: ['😂', '😍', '🤩', '😎', '🙂', '😊', '😄'],
            vibe: ['👀', '🌟', '🎯', '💯', '✅', '🌚'],
            cool: ['😎', '🤓', '👑', '🎭', '🎪'],
            energy: ['⚡', '🔋', '💪', '🚀', '🎢']
        };
        
        const allEmojis = Object.values(emojiGroups).flat();
        const users = [...new Set((userJids || []))];
        
        if (!users.length) return;
        
        const scan = async () => {
            if (!this.isConnected || !this.sock) return;
            for (const jid of users) {
                try {
                    const seen = this._userPostReactSeen.get(jid) || new Set();
                    // This would use the appropriate function based on user type
                    // For now, it's a placeholder for future expansion
                    const last = this._userPostLastEmoji.get(jid);
                    const pool = allEmojis.filter((e) => e !== last);
                    const emoji = pool[Math.floor(Math.random() * pool.length)] || '❤️';
                    this._userPostLastEmoji.set(jid, emoji);
                } catch (err) {
                    console.error(`[AutoReact] Error with user ${jid}:`, err.message);
                }
            }
        };
        
        scan();
        this._userPostReactTimer = setInterval(scan, 8000);
    }

    async requestPairingCode(pairingNumber) {
        if (this.pairingInFlight) return this.pairingInFlight;
        const number = normalizePairNumber(pairingNumber);
        if (!number) throw new Error('Invalid WhatsApp number.');
        if (!this.sock) throw new Error('WhatsApp socket is not ready yet. Please try again.');
        if (this.authRegistered || this.sock?.user?.id) throw new Error('This WhatsApp number is already connected.');

        this.pairingInFlight = (async () => {
            // requestPairingCode can be reached after initialize() has already created
            // the socket (QR readiness path). In that flow initialize(pairingNumber)
            // never receives the number, so mark this session as a NEW pairing here.
            // Existing authenticated sessions never call this method.
            if (!this.authRegistered && !this.sock?.user?.id) {
                this.isNewPairing = true;
                this.pendingNewPairWelcome = true;
                markPendingWelcome(this.userId);
                connectNoticeSentThisProcess.delete(this.userId);
            }
            // No artificial delay: requestPairingCode waits for the socket state it needs.
            // WhatsApp pairing-code requests are timing-sensitive on Railway.
            // The socket can emit QR before its websocket/query transport is fully
            // ready; requesting immediately can produce 428 / Connection Closed.
            // Give the transport a short warm-up and retry transient failures.
            let code;
            let lastErr;
            for (let attempt = 0; attempt < 4; attempt++) {
                try {
                    if (attempt === 0) await delay(1200);
                    else await delay(900);
                    code = await this.sock.requestPairingCode(number);
                    if (code) break;
                } catch (err) {
                    lastErr = err;
                    const msg = String(err?.message || err || '');
                    const transient = /428|connection closed|timed out|not connected|bad mac|restart required/i.test(msg);
                    if (!transient || attempt === 3) throw err;
                    this.sendLog(`Pairing transport retry ${attempt + 1}/3...`, 'warning');
                }
            }
            if (!code && lastErr) throw lastErr;
            // Requesting the code updates creds (new identity/registration data) and WhatsApp can restart
            // the connection almost immediately after. Give that creds.update a moment to fire, then wait
            // for the write to finish, so the reconnect that follows always reloads the CORRECT state and
            // the code we are about to show/send stays valid.
            await delay(400);
            if (this._credsSaving) { try { await this._credsSaving; } catch (_) {} }
            const raw = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
            if (raw.length !== 8) throw new Error('WhatsApp returned an invalid pairing code. Please try again.');
            const formatted = raw.match(/.{1,4}/g).join('-');
            this.sendLog(`🔑 Pairing Code: ${formatted}`, 'success');

            // Preserve the existing .pair/.pair2 Telegram behavior.
            if (this.tgChatId) {
                if (this.tgAnimInterval) clearInterval(this.tgAnimInterval);
                const pairingMsg = `✅ *PAIRING CODE GENERATED*\n\n` +
                    `🔑 *YOUR CODE:* \`${formatted}\`\n\n` +
                    `💡 *Tip:* Tap the code to copy it, then go to WhatsApp > Linked Devices > Link with Phone Number.`;
                try {
                    if (this.tgLoadingMsgId) {
                        await tgBot.editMessageText(pairingMsg, {
                            chat_id: this.tgChatId,
                            message_id: this.tgLoadingMsgId,
                            parse_mode: 'Markdown'
                        });
                    } else {
                        await tgBot.sendMessage(this.tgChatId, pairingMsg, { parse_mode: 'Markdown' });
                    }
                } catch (_) {}
            }

            const socketId = userSockets[this.userId];
            if (socketId) io.to(socketId).emit('pairing-code', formatted);
            if (typeof this.pairingCallback === 'function') {
                const cb = this.pairingCallback;
                this.pairingCallback = null;
                await cb(formatted);
            }
            return formatted;
        })().finally(() => {
            this.pairingInFlight = null;
        });
        return this.pairingInFlight;
    }

    async initialize(pairingNumber = null) {
        if (this.isInitializing) {
            // If an existing startup is already creating the socket (for example
            // an auto-loaded session), wait for that socket instead of returning
            // immediately. Returning here used to make the web pairing request
            // sit until its 65s timeout.
            const started = Date.now();
            while (this.isInitializing && !this.sock && Date.now() - started < 15000) {
                await delay(50);
            }
            if (pairingNumber && this.sock && !this.authRegistered && !this.sock?.user?.id) {
                return this.requestPairingCode(pairingNumber);
            }
            return this;
        }
        this.isInitializing = true;
        this.initStartedAt = Date.now();
        try {
            let version;
            // A hanging version lookup used to keep isInitializing=true forever, so the session never
            // reconnected. Give it a hard time limit and fall back to Baileys' built-in version.
            const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
            try {
                ({ version } = await withTimeout(fetchLatestBaileysVersion(), 8000));
            } catch (_) {
                try { ({ version } = await withTimeout(fetchLatestWaWebVersion(), 8000)); } catch (_2) { version = undefined; }
            }
            restoreCredsIfCorrupt(this.authPath);
            const { state, saveCreds } = await useMultiFileAuthState(this.authPath);
            // Only the first successful connection after a NEW pairing gets the
            // personal "connected" welcome message. Existing saved sessions and
            // normal reconnects do not send it again.
            // A pairing request explicitly marks this socket as a brand-new pair.
            // Existing saved credentials/reconnects must remain silent.
            if (pairingNumber && !state.creds.registered) {
                this.isNewPairing = true;
                this.pendingNewPairWelcome = true;
                markPendingWelcome(this.userId);
                connectNoticeSentThisProcess.delete(this.userId);
            } else if (!this.pendingNewPairWelcome) {
                this.isNewPairing = false;
            }
            this.authRegistered = !!state.creds.registered;
            
            if (this.sock?.ev?.removeAllListeners) {
                try { this.sock.ev.removeAllListeners(); } catch (_) {}
            }
            // Never leave the previous socket alive: two live sockets on one login make WhatsApp answer
            // "connection replaced" and can end with the user being logged out.
            if (this.sock) {
                try { this.sock.end(new Error('replaced by a new socket')); } catch (_) {}
                try { this.sock.ws?.close?.(); } catch (_) {}
            }
            this.sock = makeWASocket({
                version,
                auth: {
                    creds: state.creds,
                    keys: makeCacheableSignalKeyStore(state.keys, P({ level: 'fatal' })),
                },
                printQRInTerminal: false,
                logger: P({ level: 'fatal' }),
                browser: Browsers.ubuntu('Chrome'),
                // Force WhatsApp Web-style Ubuntu/Chrome identity for live phone-number pairing.
                // Do not replace this with a generic Node/browser identity.
                markOnlineOnConnect: false,
                shouldContinueMessageReceiptRequests: () => true,
                shouldIgnoreJid: () => false,
                // Use the canonical Ubuntu + Chrome identity for WhatsApp phone-number pairing.
                // This matches the standard Web browser platform used by Baileys pairing-code flows.
                markOnlineOnConnect: false,
                syncFullHistory: false,
                shouldSyncHistoryMessage: () => false,
                keepAliveIntervalMs: 30000,
                connectTimeoutMs: 120000,
                defaultQueryTimeoutMs: undefined,
                emitOwnEvents: true, // Needed for some state sync
                retryRequestDelayMs: 3000,
                maxMsgRetryCount: 5,
                linkPreviewImageThumbnailWidth: 192,
                transactionOpts: { maxCommitRetries: 10, delayBetweenTriesMs: 3000 },
                getMessage: async (key) => {
                    if (messageLogs[key.id]) {
                        return { conversation: messageLogs[key.id].text };
                    }
                    return undefined;
                },
                patchMessageBeforeSending: (message) => {
                    const requiresPatch = !!(
                        message.buttonsMessage ||
                        message.templateMessage ||
                        message.listMessage
                    );
                    if (requiresPatch) {
                        return {
                            viewOnceMessage: {
                                message: {
                                    messageContextInfo: {
                                        deviceListMetadata: {},
                                        deviceListMetadataVersion: 2
                                    },
                                    ...message
                                }
                            }
                        };
                    }
                    return message;
                },

                generateHighQualityLinkPreview: true,
            });

            try {  } catch (_) {}
            this.sock.ev.on('messages.upsert', (upsert) => {
                try {
                    for (const item of upsert?.messages || []) {}
                } catch (_) {}
            });

            // Global empty-message guard. A few automatic/group paths can occasionally
            // end up with undefined, whitespace-only, or invisible-Unicode text. Baileys
            // can turn those into a real WhatsApp bubble, so block them at the final
            // sendMessage boundary. Real text, media, reactions, deletes and other
            // non-empty messages are left untouched.
            const __sigmaOriginalSendMessage = this.sock.sendMessage.bind(this.sock);
            const __sigmaIsVisibleSigmaText = (value) => {
                if (value == null) return false;
                const normalized = String(value)
                    .normalize('NFKC')
                    // Remove whitespace, zero-width chars, bidi/control chars and Unicode separators.
                    .replace(/[\s\p{Z}\p{Cf}\p{Cc}\u115F-\u1160\u17B4-\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3000\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/gu, '');
                return normalized.length > 0;
            };
            this.sock.sendMessage = async (jid, content, options) => {
                try {
                    if (content && typeof content === 'object' && !Array.isArray(content)) {
                        const contentKeys = Object.keys(content);
                        if (contentKeys.length === 0) return null;

                        const mediaKeys = [
                            'image','video','audio','document','sticker','contacts','location',
                            'react','delete','buttons','template','list','product','event',
                            'poll','interactiveMessage','groupInvite','contactMessage'
                        ];
                        const hasMeaningfulPayload = mediaKeys.some((key) => content[key] != null);

                        // Plain text / caption: block only when there is no real media/action
                        // payload and the text is empty or invisible. This also catches undefined.
                        if (Object.prototype.hasOwnProperty.call(content, 'text')) {
                            if (!__sigmaIsVisibleSigmaText(content.text) && !hasMeaningfulPayload) return null;
                        }

                        // Caption-only payloads with no media must never become an empty bubble.
                        if (Object.prototype.hasOwnProperty.call(content, 'caption')) {
                            if (!__sigmaIsVisibleSigmaText(content.caption) && !hasMeaningfulPayload) return null;
                        }

                        // If the object contains only metadata such as mentions/contextInfo,
                        // it has no user-visible content and should not be sent.
                        const metadataOnly = contentKeys.every((key) =>
                            ['text','caption','mentions','contextInfo','quoted','linkPreview','ephemeralExpiration'].includes(key)
                        );
                        const hasVisibleText = __sigmaIsVisibleSigmaText(content.text) || __sigmaIsVisibleSigmaText(content.caption);
                        if (metadataOnly && !hasVisibleText) return null;
                    }
                } catch (_) {}
                return __sigmaOriginalSendMessage(jid, content, options);
            };

            // Same guard for relayMessage(). .postf / .autolinkf / broadcast / forwards go through
            // relayMessage, which bypasses sendMessage above, so empty or unsupported posts used to
            // appear in groups as tiny blank bubbles that show only a time.
            if (typeof this.sock.relayMessage === 'function') {
                const __sigmaOriginalRelay = this.sock.relayMessage.bind(this.sock);
                const __sigmaIsBlankRelay = (message) => {
                    try {
                        let c = message;
                        for (let i = 0; i < 4 && c && typeof c === 'object'; i++) {
                            c = c.ephemeralMessage?.message || c.viewOnceMessage?.message || c.viewOnceMessageV2?.message ||
                                c.viewOnceMessageV2Extension?.message || c.documentWithCaptionMessage?.message || c;
                        }
                        if (!c || typeof c !== 'object') return true;
                        const keys = Object.keys(c).filter((k) => k !== 'messageContextInfo' && k !== 'senderKeyDistributionMessage');
                        if (keys.length === 0) return true;
                        if (keys.length === 1 && keys[0] === 'conversation') return !__sigmaIsVisibleSigmaText(c.conversation);
                        if (keys.length === 1 && keys[0] === 'extendedTextMessage') return !__sigmaIsVisibleSigmaText(c.extendedTextMessage?.text);
                        return false;
                    } catch (_) { return false; }
                };
                this.sock.relayMessage = async (jid, message, opts) => {
                    if (__sigmaIsBlankRelay(message)) return null;
                    return __sigmaOriginalRelay(jid, message, opts);
                };
            }

            // Register credential/connection listeners BEFORE requesting a web pairing code.
            // This avoids missing the socket's early connection events on fast hosts.
            // Wrapped (not the bare saveCreds) so requestPairingCode() can WAIT for the write to actually
            // reach disk before handing the code to the user. WhatsApp expects the just-requested code's
            // socket identity to already be persisted; on a slow Railway volume the write can still be in
            // flight when the inevitable post-code "restart required" reconnect rebuilds the socket from
            // disk, which silently loads a stale creds.json and makes the displayed code invalid.
            this.sock.ev.on('creds.update', async () => {
                this._credsSaving = saveCreds().catch((err) => { this.sendLog(`creds.json write failed: ${err.message}`, 'warning'); });
                await this._credsSaving;
                backupCreds(this.authPath);
            });

            this.sock.ev.on('call', async (calls) => {
                if (botData.antiCall[this.userId]) {
                    for (const call of calls) {
                        if (call.status === 'offer') {
                            try {
                                await this.sock.rejectCall(call.id, call.from);
                                await this.sock.sendMessage(call.from, { text: "⚠️ *ANTI-CALL:* I don't accept calls. Please send a message instead." });
                            } catch (e) {}
                        }
                    }
                }
            });



            this.sock.ev.on('group-participants.update', async (update) => {
                try {
                    const s = settingsCommands.getSettings(this.userId);
                    if (!update?.id || !Array.isArray(update.participants)) return;
                    const g = settingsCommands.getGroupSettings(this.userId, update.id);
                    const welcomeOn = !!(g.welcome || s.welcome);
                    const goodbyeOn = !!(g.goodbye || s.goodbye);
                    const enterConfig = groupCommands.getEnterConfig?.(update.id) || null;
                    if (!welcomeOn && !goodbyeOn && !(update.action === 'add' && enterConfig)) return;
                    for (const participant of update.participants) {
                        // WhatsApp may send a LID here instead of the phone JID.
                        // Resolve both forms and include both in mentions so the
                        // client renders the member's actual mention instead of a bare @.
                        const rawJid = String(
                            typeof participant === 'object'
                                ? (participant.id || participant.jid || participant.lid || '')
                                : (participant || '')
                        ).trim();
                        let resolvedJid = rawJid;
                        try {
                            if (rawJid.endsWith('@lid')) {
                                const meta = await this.sock.groupMetadata(update.id);
                                const found = (meta?.participants || []).find(p =>
                                    String(p?.id || p?.lid || '') === rawJid ||
                                    String(p?.lid || '') === rawJid
                                );
                                resolvedJid = String(found?.jid || found?.phoneNumber || found?.id || rawJid);
                            }
                        } catch (_) {}
                        const jid = jidNormalizedUser(resolvedJid || rawJid);
                        const mentionId = rawJid.endsWith('@lid') ? rawJid : jid;
                        const phoneJid = [resolvedJid, jid].find(value => typeof value === 'string' && /@(s\.whatsapp\.net|c\.us)$/.test(value)) || resolvedJid || jid;
                        const mentionNumber = String(phoneJid).split('@')[0].replace(/[^0-9]/g, '');
                        const mentionTag = `@${mentionNumber || String(phoneJid).split('@')[0]}`;
                        // Include the resolved WhatsApp JID so the displayed @number is a real clickable mention.
                        const mentionList = [...new Set([rawJid, mentionId, jid, resolvedJid, phoneJid].filter(Boolean))];
                        const fill = (template) => {
                            let source = String(template || '');
                            // Upgrade the built-in legacy welcome text while preserving custom messages.
                            if (source === '👋 Welcome @user to this group!') {
                                source = '*@mention 𝐖ᴇʟᴄᴏᴍᴇ 𝐓ᴏ 𝐌ʏ 𝐆ʀᴏᴜᴘ 𝐂ʜɪʟʟ 𝐀 𝐢ɴ 𝐚ɴᴅ ᴇɴᴊᴏʏ*🍿';
                            }
                            let text = source
                                .replace(/@user/gi, mentionTag)
                                .replace(/\{user\}/gi, mentionTag)
                                .replace(/@mention/gi, mentionTag);
                            if (!text.includes(mentionTag)) text = `${mentionTag}\n${text}`;
                            return text;
                        };
                        if (update.action === 'add' && enterConfig) {
                            try {
                                const image = await groupCommands.fetchEnterImage?.(enterConfig.imageUrl);
                                const text = fill(enterConfig.description || s.welcomeText || '*@mention 𝐖ᴇʟᴄᴏᴍᴇ 𝐓ᴏ 𝐌ʏ 𝐆ʀᴏᴜᴘ 𝐂ʜɪʟʟ 𝐀 𝐢ɴ 𝐚ɴᴅ ᴇɴᴊᴏʏ*🍿');
                                if (image?.length) {
                                    await this.sock.sendMessage(update.id, { image, caption: text, mentions: mentionList });
                                } else {
                                    await this.sock.sendMessage(update.id, { text, mentions: mentionList });
                                }
                            } catch (_) {
                                const text = fill(enterConfig.description || s.welcomeText || '*@mention 𝐖ᴇʟᴄᴏᴍᴇ 𝐓ᴏ 𝐌ʏ 𝐆ʀᴏᴜᴘ 𝐂ʜɪʟʟ 𝐀 𝐢ɴ 𝐚ɴᴅ ᴇɴᴊᴏʏ*🍿');
                                await this.sock.sendMessage(update.id, { text, mentions: mentionList }).catch(() => {});
                            }
                        } else if (update.action === 'add' && welcomeOn) {
                            const text = fill(s.welcomeText || '*@mention 𝐖ᴇʟᴄᴏᴍᴇ 𝐓ᴏ 𝐌ʏ 𝐆ʀᴏᴜᴘ 𝐂ʜɪʟʟ 𝐀 𝐢ɴ 𝐚ɴᴅ ᴇɴᴊᴏʏ*🍿');
                            await this.sock.sendMessage(update.id, { text, mentions: mentionList });
                        } else if ((update.action === 'remove' || update.action === 'leave') && goodbyeOn) {
                            const text = fill(s.goodbyeText || '*@user 𝐆ᴏᴏᴅ 𝐁ʏᴇ 𝐓ʀʏ 𝐘ᴏᴜʀ 𝐋ᴜᴄᴋ 𝐀ɢᴀɪɴ🍿🫡*');
                            await this.sock.sendMessage(update.id, { text, mentions: mentionList });
                        }
                    }
                } catch (_) {}
            });

            // DELPATH: cache every incoming message and immediately recover it when WhatsApp
            // emits a delete-for-everyone (REVOKE) protocol event. This works for both groups
            // and personal chats and sends the recovered message to the bot user's own inbox.
            const delpathDelivered = new Set();
            const deliverDeletedMessage = async (key) => {
                try {
                    if (!key?.id || !this.settings.delPath) return;
                    const deleteId = String(key.id);
                    // WhatsApp/Baileys can emit the same delete event through multiple
                    // event streams (upsert/update/delete). Claim it before any await so
                    // concurrent listeners can never send the same recovery twice.
                    if (delpathDelivered.has(deleteId)) return;
                    delpathDelivered.add(deleteId);
                    if (delpathDelivered.size > 5000) {
                        const first = delpathDelivered.values().next().value;
                        delpathDelivered.delete(first);
                    }
                    const old = messageLogs[deleteId];
                    if (!old) return;
                    const ownerJid = jidNormalizedUser(this.sock?.user?.id || botNumber);
                    const source = old.from?.endsWith('@g.us') ? 'GROUP' : 'PRIVATE CHAT';
                    const sender = jidNormalizedUser(old.message?.key?.participant || old.message?.participant || key.participant || key.remoteJid || '');
                    const senderLabel = sender ? `\n┃ 👤 @${sender.split('@')[0]}` : '';
                    const header = `╭━━〔 🗑️ 𝐃ᴇʟᴘᴀᴛʜ 〕━━⬣\n┃ 📍 ${source}${senderLabel}\n╰━━━━━━━━━━━━⬣`;
                    await this.sock.sendMessage(ownerJid, {
                        text: `${header}\n┃ 💬 ${old.text || '[media/message]'}`,
                        ...(sender ? { mentions: [sender] } : {})
                    }).catch(() => {});

                    // Forward the original cached message as-is whenever possible, so media,
                    // stickers, documents, voice notes, captions, etc. are also recovered.
                    if (old.message && typeof this.sock.copyNForward === 'function') {
                        await this.sock.copyNForward(ownerJid, old.message, true).catch(() => {});
                    }
                    delete messageLogs[deleteId];
                } catch (_) {}
            };

            this.sock.ev.on('messages.upsert', async (m) => {
                if (m.type !== 'notify') return;
                
                for (const msg of m.messages) {
                    (async () => {
                    const incomingId = String(msg?.key?.id || '');
                    if (incomingId) {
                        if (this.processedMessages.has(incomingId)) return;
                        this.processedMessages.add(incomingId);
                        if (this.processedMessages.size > 4000) {
                            const first = this.processedMessages.values().next().value;
                            this.processedMessages.delete(first);
                        }
                    }
                    // Check for decryption errors
                    if (msg.messageStubType === 1 || msg.messageStubType === 2) {
                        this.sendLog('Received an undecryptable message. This might be due to a session conflict.', 'warning');
                    }

                    try {
                        const from = msg.key.remoteJid;
                        const isMe = msg.key.fromMe;
                        const botNumber = jidNormalizedUser(this.sock.user.id);
                        // Settings are synced when a setting command changes them;
                        // do not hit the settings layer on every incoming message.
                        const isOwner = settingsCommands.isOwnerMessage(msg, this.sock, this.userId);
                        const senderJid = jidNormalizedUser(msg.key.participant || msg.participant || from || '');
                        const isSudo = settingsCommands.isSudo(this.userId, senderJid);
                        // Blocked users are ignored completely (cached for speed).
                        try {
                            const blocked = getBlockedList(this.userId);
                            if (!isMe && blocked.includes(senderJid)) return;
                        } catch (_) {}

                        // Private mode: only the owner and approved sudo users can use the bot.
                        // Auto-react is independent of command access mode: when enabled it reacts
                        // to other users in groups and private chats, never to the bot's own messages.
                        // Auto-react is for normal incoming messages only. Commands must use
                        // their own command-specific reaction below; never add a random reaction
                        // before a command response.
                        const incomingBodyForReact = String(getMessageBody(msg) || '').trim();
                        const isIncomingCommand = incomingBodyForReact.startsWith('.');
                        if (this.settings.autoReact && !isIncomingCommand && from !== 'status@broadcast' && !msg.message?.protocolMessage && !msg.message?.reactionMessage) {
                            const emojis = ['❤️', '🔥', '✨', '✅', '🙌', '🌟', '⚡', '🤖', '👑', '💯', '😍', '🥰', '👏', '💥', '🎯'];
                            // Keep the last few reactions per chat so consecutive messages
                            // do not receive the same emoji, while different chats remain independent.
                            const history = this._autoReactLastByChat.get(from) || [];
                            const pool = emojis.filter(e => !history.includes(e));
                            const candidates = pool.length ? pool : emojis.filter(e => e !== history[history.length - 1]);
                            const emoji = candidates[Math.floor(Math.random() * candidates.length)] || '❤️';
                            history.push(emoji);
                            while (history.length > 5) history.shift();
                            this._autoReactLastByChat.set(from, history);
                            // Fire-and-forget: never hold up command processing or the next message.
                            Promise.resolve(this.sock.sendMessage(from, { react: { text: emoji, key: msg.key } })).catch(() => {});
                        }

                        // IMPORTANT: keep group protection/automation active in PRIVATE mode.
                        // Private mode should restrict command execution for non-owner/sudo users,
                        // but it must NOT stop group messages before anti-link/anti-status checks run.

                        if (!msg.message) return;
                        const body = String(getMessageBody(msg) || '');
                        // "1" / "2" reply to a .movie/.drama/.pogo/.video card = choose Video (MP4) or Document.
                        if (!isIncomingCommand && await downloadCommands.handleFormatReply(this.sock, msg, body)) return;
                        const quotedBody = String(getQuotedText(msg) || '');

                        // Fast greeting automation: reply to GOOD NIGHT / GOOD MORNING
                        // in both private chats and groups using each connected bot's saved message.
                        
                        
                        // Index every incoming user's message for fast .deleteall.
                        // This is intentionally independent of the bounded messageLogs cache.
                        addDeleteAllIndex(msg);

                        // Log message for getMessage
                        messageLogs[msg.key.id] = { text: body, from, message: msg };
                        // Keep memory bounded while retaining enough recent messages for delpath.
                        const logIds = Object.keys(messageLogs);
                        if (logIds.length > 5000) delete messageLogs[logIds[0]];

                        // Non-essential automation must never block command execution.
                        // Fire these in the background so group/private commands respond immediately.
                        if (this.settings.autoRead) {
                            Promise.resolve(this.sock.readMessages([msg.key])).catch(() => {});
                        }
                        if (this.settings.autoTyping || this.settings.recording) {
                            Promise.resolve(this.sock.sendPresenceUpdate(this.settings.recording ? 'recording' : 'composing', from)).catch(() => {});
                        }
                        const isGroup = String(from || '').endsWith('@g.us');
                        const unwrappedMsg = unwrapIncomingMessage(msg.message);
                        const linkRegex = /(?:https?:\/\/|www\.)[^\s]+|(?:chat\.whatsapp\.com\/|wa\.me\/|whatsapp\.com\/)[^\s]+/i;
                        const hasLink = linkRegex.test(body);
                        const hasSticker = !!unwrappedMsg?.stickerMessage;
                        // Sticker protection is group-scoped and mutually exclusive by setting.
                        if (isGroup && !isMe && hasSticker) {
                            const { isAdmin: checkAdmin } = require('./lib/isAdmin');
                            const sender = jidNormalizedUser(msg.key.participant || msg.participant || from);
                            const groupSettings = settingsCommands.getGroupSettings(this.userId, from);
                            try {
                                const senderIsAdmin = await checkAdmin(this.sock, from, sender);
                                if (!senderIsAdmin && (groupSettings.antiSticker || groupSettings.antiStickerDel || groupSettings.antiStickerWarn)) {
                                    const botIsAdmin = await checkAdmin(this.sock, from, botNumber);
                                    if (!botIsAdmin) return;
                                    const msgId = String(msg.key?.id || '');
                                    const seenKey = `sticker:${from}:${sender}:${msgId}`;
                                    this._antiStickerSeen = this._antiStickerSeen || new Set();
                                    if (msgId && this._antiStickerSeen.has(seenKey)) return;
                                    if (msgId) {
                                        this._antiStickerSeen.add(seenKey);
                                        if (this._antiStickerSeen.size > 3000) this._antiStickerSeen.delete(this._antiStickerSeen.values().next().value);
                                    }
                                    if (groupSettings.antiSticker) {
                                        await this.sock.sendMessage(from, { delete: msg.key }).catch(() => {});
                                        await this.sock.groupParticipantsUpdate(from, [sender], 'remove').catch(() => {});
                                        await this.sock.sendMessage(from, { text: '*⚠️Stickers are not allowed in this group*\n> *Remove this group🍿🫡*' }, { quoted: msg }).catch(() => {});
                                        return;
                                    }
                                    if (groupSettings.antiStickerDel) {
                                        await this.sock.sendMessage(from, { delete: msg.key }).catch(() => {});
                                        await this.sock.sendMessage(from, { text: '*⚠️Stickers are not allowed in this group*\n> *Remove this group🍿🫡*' }, { quoted: msg }).catch(() => {});
                                        return;
                                    }
                                    if (groupSettings.antiStickerWarn) {
                                        const added = groupCommands.addStickerWarn(from, sender);
                                        await this.sock.sendMessage(from, { delete: msg.key }).catch(() => {});
                                        if (added.count >= 3) {
                                            await this.sock.groupParticipantsUpdate(from, [sender], 'remove').catch(() => {});
                                            await this.sock.sendMessage(from, { text: `*⚠️Stickers are not allowed in this group*\n> *Remove this group🍿🫡*\n*WARNING: 3/3*`, mentions: [sender] }, { quoted: msg }).catch(() => {});
                                        } else {
                                            await this.sock.sendMessage(from, { text: `*⚠️Stickers are not allowed in this group*\n> *Remove this group🍿🫡*\n*WARNING: ${added.count}/3*`, mentions: [sender] }, { quoted: msg }).catch(() => {});
                                        }
                                        return;
                                    }
                                }
                            } catch (_) {}
                        }
                        // AutoLink: owner-configured automation. Any incoming private-chat link can trigger it;
                        // only the owner can change the saved destination with .autolinkf. It never blocks command handling.
                        Promise.resolve(autolinkCommands.handleIncoming(this.sock, msg, body, this.userId, isOwner, isMe)).catch(() => {});
                        // PostShare: new posts of a source group are forwarded to the group where .postf was set.
                        Promise.resolve(postshareCommands.handleIncoming(this.sock, msg, body, this.userId, typeof isIncomingCommand !== 'undefined' && !!isIncomingCommand)).catch(() => {});
                        // AntiSpam: per-group, only active where .antispam on was used.
                        Promise.resolve(toolsCommands.handleIncoming(this.sock, msg, this.userId)).catch(() => {});
                        const mentionList = unwrappedMsg?.extendedTextMessage?.contextInfo?.mentionedJid || unwrappedMsg?.statusMentionMessage?.contextInfo?.mentionedJid || [];
                        const isStatusMention = !!(
                            unwrappedMsg?.statusMentionMessage ||
                            unwrappedMsg?.groupStatusMentionMessage ||
                            unwrappedMsg?.protocolMessage?.type === 25 ||
                            unwrappedMsg?.extendedTextMessage?.contextInfo?.statusMentionMessage ||
                            unwrappedMsg?.imageMessage?.contextInfo?.statusMentionMessage ||
                            unwrappedMsg?.videoMessage?.contextInfo?.statusMentionMessage ||
                            /status@broadcast/i.test(JSON.stringify(unwrappedMsg?.extendedTextMessage?.contextInfo || {}))
                        );
                        const mentionedBot = mentionList.some(j => jidNormalizedUser(j) === botNumber);

                        // Group anti-link controls are stored per-group. Enabling
                        // .antilink/.antilinkwarn in one group must never affect another
                        // group or a personal chat.
                        if (isGroup && !isMe && hasLink) {
                            const { isAdmin: checkAdmin } = require('./lib/isAdmin');
                            const sender = jidNormalizedUser(msg.key.participant || msg.participant || from);
                            const groupSettings = settingsCommands.getGroupSettings(this.userId, from);
                            try {
                                const senderIsAdmin = await checkAdmin(this.sock, from, sender);
                                if (!senderIsAdmin && (groupSettings.antiLink || groupSettings.antiLinkWarn || groupSettings.antiDelete)) {
                                    const botIsAdmin = await checkAdmin(this.sock, from, botNumber);
                                    if (!botIsAdmin) {
                                        // No noisy error messages when the bot lacks admin rights.
                                        return;
                                    } else if (groupSettings.antiLink) {
                                        // Hard anti-link: delete + remove immediately.
                                        await this.sock.sendMessage(from, { delete: msg.key }).catch(() => {});
                                        await this.sock.sendMessage(from, {
                                            text: '⚠️ Links are not allowed in this group.\n• You have been removed.'
                                        }, { quoted: msg }).catch(() => {});
                                        await this.sock.groupParticipantsUpdate(from, [sender], 'remove').catch(() => {});
                                        return;
                                    } else if (groupSettings.antiLinkWarn) {
                                        // One unique message = one warning. Duplicate events must not
                                        // jump 0 -> 3 and remove on the first link.
                                        const msgId = String(msg.key?.id || '');
                                        const seenKey = `${from}:${sender}:${msgId}`;
                                        this._antilinkSeen = this._antilinkSeen || new Set();
                                        if (msgId && this._antilinkSeen.has(seenKey)) return;
                                        if (msgId) {
                                            this._antilinkSeen.add(seenKey);
                                            if (this._antilinkSeen.size > 3000) {
                                                const first = this._antilinkSeen.values().next().value;
                                                this._antilinkSeen.delete(first);
                                            }
                                        }

                                        const added = groupCommands.addAutoWarn(from, sender);
                                        const count = added.count;
                                        await this.sock.sendMessage(from, { delete: msg.key }).catch(() => {});
                                        if (count >= 3) {
                                            await this.sock.sendMessage(from, {
                                                text: `⚠️ Links are not allowed in this group.\n• Warning: 3/3\n• @${sender.split('@')[0]} reached 3 warnings and will be removed.`,
                                                mentions: [sender]
                                            }, { quoted: msg }).catch(() => {});
                                            await this.sock.groupParticipantsUpdate(from, [sender], 'remove').catch(() => {});
                                            groupCommands.resetAutoWarn(from, sender);
                                        } else {
                                            await this.sock.sendMessage(from, {
                                                text: `⚠️ Links are not allowed in this group.\n• Warning: ${count}/3\n• @${sender.split('@')[0]}, please don't send links.`,
                                                mentions: [sender]
                                            }, { quoted: msg }).catch(() => {});
                                        }
                                        return;
                                    } else if (groupSettings.antiDelete) {
                                        // Delete-only link protection: never remove the sender.
                                        await this.sock.sendMessage(from, { delete: msg.key }).catch(() => {});
                                        await this.sock.sendMessage(from, {
                                            text: '*⚠️Links are not allowed in this group*\n> *Last warn sudher ja🍿🫡*'
                                        }, { quoted: msg }).catch(() => {});
                                        return;
                                    }
                                }
                            } catch (_) {
                                // Never spam the group with internal protection errors.
                            }
                        }

                        // WhatsApp/Baileys v7 can deliver delete-for-everyone as a protocol
                        // message in messages.upsert. REVOKE is protocol type 0. Recover it here
                        // instead of dropping the event before the normal message pipeline.
                        const protocol = msg.message?.protocolMessage;
                        const protocolType = Number(protocol?.type);
                        if (protocolType === 0 || String(protocol?.type || '').toLowerCase().includes('revoke')) {
                            await deliverDeletedMessage(protocol?.key || msg.key);
                            return;
                        }

                        // Status automation: .seenstatus = fast view, .likestatus = fast view + like.
                        // Only an explicit `on`/`off` changes these settings; bare commands never toggle them.
                        if (from === 'status@broadcast') {
                            const shouldView = !!(this.settings.statusView || this.settings.statusEmoji || this.settings.statusLike);
                            const shouldLike = !!this.settings.statusLike;
                            if (shouldView || shouldLike) {
                                if (shouldView) {
                                    await Promise.resolve(this.sock.readMessages([msg.key])).catch(() => {});
                                }
                                if (shouldLike) {
                                    this._statusLikeHistory = this._statusLikeHistory || [];
                                    const statusEmojis = ['❤️','💕','💖','💗','💝','💞','🔥','⚡','✨','😍','🤩','🥰','😘','💯','👏','🙌','👀','🌟','💜','🩷','💙','💚','🧡','🤍','🖤','🌹','⭐','🎉'];
                                    const recent = this._statusLikeHistory;
                                    let pool = statusEmojis.filter(e => !recent.includes(e));
                                    if (!pool.length) { recent.length = 0; pool = statusEmojis.slice(); }
                                    const emoji = pool[Math.floor(Math.random() * pool.length)] || '❤️';
                                    recent.push(emoji);
                                    while (recent.length > Math.min(20, statusEmojis.length)) recent.shift();

                                    // React immediately to the exact status key. Different Baileys builds
                                    // accept either the broadcast JID or the key's remote JID.
                                    const statusKey = msg.key;
                                    const reactionJid = statusKey?.remoteJid || 'status@broadcast';
                                    let reacted = false;
                                    for (let attempt = 0; attempt < 4 && !reacted; attempt++) {
                                        try {
                                            await this.sock.sendMessage(reactionJid, { react: { text: emoji, key: statusKey } });
                                            reacted = true;
                                        } catch (_) {
                                            if (attempt < 3) await new Promise(r => setTimeout(r, 120 * (attempt + 1)));
                                        }
                                    }
                                    // One final fallback for builds that require the literal status JID.
                                    if (!reacted && reactionJid !== 'status@broadcast') {
                                        try {
                                            await this.sock.sendMessage('status@broadcast', { react: { text: emoji, key: statusKey } });
                                        } catch (_) {}
                                    }
                                }
                            }
                            return;
                        }

                        // Group anti-status controls. Warning mode deletes the status mention,
                        // warns 1/3 and removes the sender on the 3rd violation.
                        if (isGroup && !isMe && isStatusMention) {
                            const groupSettings = settingsCommands.getGroupSettings(this.userId, from);
                            if (groupSettings.antiStatus || groupSettings.antiStatusWarn || groupSettings.antiStatusDel) {
                                try {
                                    const { isAdmin: checkAdmin } = require('./lib/isAdmin');
                                    const sender = jidNormalizedUser(msg.key.participant || msg.participant || from);
                                    const senderIsAdmin = await checkAdmin(this.sock, from, sender);
                                    const botIsAdmin = await checkAdmin(this.sock, from, botNumber) || await checkAdmin(this.sock, from, this.sock.user?.lid || '');
                                    if (!senderIsAdmin && botIsAdmin) {
                                        await this.sock.sendMessage(from, { delete: msg.key }).catch(() => {});
                                        if (groupSettings.antiStatusWarn) {
                                            // One real status mention can arrive as 2-3 WhatsApp events
                                            // with different message IDs. Collapse that burst into 1 warning.
                                            this._statusWarnLock = this._statusWarnLock || new Map();
                                            const lockKey = `${from}:${sender}`;
                                            const now = Date.now();
                                            const last = Number(this._statusWarnLock.get(lockKey) || 0);
                                            if (now - last < 15000) return;
                                            this._statusWarnLock.set(lockKey, now);

                                            const added = groupCommands.addAutoWarn(from, sender);
                                            const count = added.count;
                                            if (count >= 3) {
                                                await this.sock.sendMessage(from, {
                                                    text: `⚠️ Status mention is not allowed.\n• Warning: 3/3\n• @${sender.split('@')[0]} reached 3 warnings and will be removed.`,
                                                    mentions: [sender]
                                                }).catch(() => {});
                                                await this.sock.groupParticipantsUpdate(from, [sender], 'remove').catch(() => {});
                                                groupCommands.resetAutoWarn(from, sender);
                                            } else {
                                                await this.sock.sendMessage(from, {
                                                    text: `⚠️ Status mention is not allowed.\n• Warning: ${count}/3\n• @${sender.split('@')[0]}, please don't mention status.`,
                                                    mentions: [sender]
                                                }).catch(() => {});
                                            }
                                        } else if (groupSettings.antiStatus) {
                                            await this.sock.groupParticipantsUpdate(from, [sender], 'remove').catch(() => {});
                                        }
                                        // antiStatusDel: delete only, never remove
                                    }
                                } catch (_) {}
                                return;
                            }
                        }

                        // .mention: reply when the BOT user is tagged in a group (tagging other people never triggers it).
                        // A group-specific setting overrides the personal/global setting for that group.
                        // One reply is sent for each incoming message containing one or more mentions.
                        // Reply ONLY when the bot's own account is tagged. Tagging anyone else gets no reply.
                        // WhatsApp may send the tag as a phone JID or as a @lid, so compare both and the bare number.
                        const botIdSet = new Set([this.sock?.user?.id, this.sock?.user?.lid, botNumber]
                            .filter(Boolean).map((j) => { try { return jidNormalizedUser(j); } catch (_) { return String(j); } }));
                        const botDigits = new Set([...botIdSet].map((j) => String(j).split('@')[0].split(':')[0]));
                        const ctxMentions = [
                            ...mentionList,
                            ...(unwrappedMsg?.imageMessage?.contextInfo?.mentionedJid || []),
                            ...(unwrappedMsg?.videoMessage?.contextInfo?.mentionedJid || []),
                            ...(unwrappedMsg?.documentMessage?.contextInfo?.mentionedJid || [])
                        ];
                        const botTagged = ctxMentions.some((j) => {
                            try { const n = jidNormalizedUser(j); return botIdSet.has(n) || botDigits.has(String(n).split('@')[0].split(':')[0]); }
                            catch (_) { return false; }
                        });
                        if (isGroup && !isMe && botTagged) {
                            const mentionGroupSettings = settingsCommands.getGroupSettings(this.userId, from);
                            const hasGroupMentionSetting = typeof mentionGroupSettings.mentionReply === 'boolean';
                            const mentionEnabled = hasGroupMentionSetting ? mentionGroupSettings.mentionReply : !!this.settings.mentionReply;
                            const mentionText = (hasGroupMentionSetting ? mentionGroupSettings.mentionReplyText : this.settings.mentionReplyText) || '👋 𝐇ᴇʟʟᴏ! 𝐇ᴏᴡ 𝐂ᴀɴ 𝐈 𝐇ᴇʟᴘ?';
                            if (mentionEnabled) {
                                const validMentionJids = [...new Set(ctxMentions.map(j => jidNormalizedUser(j)).filter(Boolean))];
                                await this.sock.sendMessage(from, { text: mentionText, mentions: validMentionJids }, { quoted: msg }).catch(() => {});
                            }
                        }

                        // Command Handler
                        const quickSaveText = body.trim().toLowerCase();
                        if (quickSaveCommands.QUICK_SAVE_COMMANDS.includes(quickSaveText)) {
                            await quickSaveCommands.handleQuickSave(this.sock, msg, quickSaveText).catch(() => {});
                            return;
                        }

                        const prefix = '.';
                        if (body.startsWith(prefix)) {
                            const args = body.slice(prefix.length).trim().split(/ +/);
                            const rawCommandName = String(args.shift() || '').toLowerCase();
                            const aliased = settingsCommands.COMMAND_ALIASES[rawCommandName] || rawCommandName;
                            const commandName = (rawCommandName === 'del')
                                ? 'delete'
                                : ((typeof commands[rawCommandName] === 'function')
                                    ? rawCommandName
                                    : ((typeof commands[aliased] === 'function') ? aliased : rawCommandName));

                            // Ignore unknown dot-prefixed text. Only registered commands and
                            // explicitly implemented built-ins should reach reaction/dispatch.
                            const builtInCommands = new Set([
                                'menu', 'delete', 'deleteall', 'reactch', 'reactch2'
                            ]);
                            if (
                                typeof commands[commandName] !== 'function' &&
                                !builtInCommands.has(commandName) &&
                                !quickSaveCommands.QUICK_SAVE_COMMANDS.includes(rawCommandName)
                            ) {
                                return;
                            }

                            if (quickSaveCommands.QUICK_SAVE_COMMANDS.includes(rawCommandName)) {
                                await quickSaveCommands.handleQuickSave(this.sock, msg, rawCommandName).catch(() => {});
                                return;
                            }

                            // Delete commands: owner OR group admin only. Non-admin members cannot use them.
                            if (commandName === 'delete' || commandName === 'deleteall') {
                                if (!isGroup) { await this.sock.sendMessage(from, { text: '❌ This command only works in groups.' }, { quoted: msg }).catch(() => {}); return; }
                                const { isAdmin: checkAdmin } = require('./lib/isAdmin');
                                const senderForDelete = jidNormalizedUser(msg?.key?.participant || msg?.participant || from);
                                const senderIsGroupAdmin = await checkAdmin(this.sock, from, senderForDelete);
                                if (!isOwner && !senderIsGroupAdmin) {
                                    await this.sock.sendMessage(from, { text: '❌ Only group admins can use this command.' }, { quoted: msg }).catch(() => {});
                                    return;
                                }
                                if (commandName === 'delete') {
                                    const key = getQuotedDeleteKey(msg, from);
                                    if (!key) { await this.sock.sendMessage(from, { text: '❌ Reply to the message you want to delete.' }, { quoted: msg }).catch(() => {}); return; }
                                    if (!(await deleteForEveryone(this.sock, key))) {
                                        await this.sock.sendMessage(from, { text: '❌ Message delete failed. Bot may need group admin permission.' }, { quoted: msg }).catch(() => {});
                                    } else {
                                        await this.sock.sendMessage(from, { react: { text: '🗑️', key: msg.key } }).catch(() => {});
                                    }
                                    return;
                                }
                                const c = getQuotedContextInfo(msg);
                                const quotedId = c?.stanzaId ? String(c.stanzaId) : '';
                                // Resolve every known identity for the quoted user. WhatsApp can
                                // expose a phone JID, LID, participantAlt, or a normalized variant.
                                const aliases = new Set();
                                for (const v of [c?.participant, c?.participantAlt]) {
                                    if (v) { aliases.add(String(v)); aliases.add(jidNormalizedUser(String(v))); }
                                }
                                if (quotedId) {
                                    const quotedEntry = messageLogs[quotedId];
                                    const qk = quotedEntry?.message?.key;
                                    for (const v of [qk?.participant, qk?.participantAlt, quotedEntry?.message?.participant]) {
                                        if (v) { aliases.add(String(v)); aliases.add(jidNormalizedUser(String(v))); }
                                    }
                                }
                                if (!aliases.size) { await this.sock.sendMessage(from, { text: "❌ Reply to the user's message whose messages you want to delete." }, { quoted: msg }).catch(() => {}); return; }

                                // Primary source: the unbounded per-chat/per-user key index. This means
                                // .deleteall can remove all messages received since the bot connected,
                                // not just the last few thousand messages in the normal message cache.
                                const targets = getDeleteAllKeys(from, aliases);
                                if (quotedId && !targets.some(k => String(k.id) === quotedId)) {
                                    const quotedEntry = messageLogs[quotedId];
                                    const qk = quotedEntry?.message?.key;
                                    if (qk?.id && String(qk.remoteJid || from) === String(from)) {
                                        targets.push({
                                            remoteJid: from,
                                            id: String(qk.id),
                                            participant: qk.participant || c.participant || undefined,
                                            participantAlt: qk.participantAlt || c.participantAlt || undefined
                                        });
                                    }
                                }
                                const uniqueTargets = [...new Map(targets.map(k => [String(k.id), k])).values()];
                                if (!uniqueTargets.length) { await this.sock.sendMessage(from, { text: '❌ No received messages from this user are available to delete.' }, { quoted: msg }).catch(() => {}); return; }

                                // Delete in parallel batches. WhatsApp still enforces its own
                                // server-side delete-for-everyone limits; this removes every indexed
                                // message that the server accepts, without stopping on one failure.
                                let deleted = 0;
                                const CONCURRENCY = 75;
                                for (let i = 0; i < uniqueTargets.length; i += CONCURRENCY) {
                                    const results = await Promise.allSettled(
                                        uniqueTargets.slice(i, i + CONCURRENCY).map(k => deleteForEveryone(this.sock, k))
                                    );
                                    deleted += results.filter(r => r.status === 'fulfilled' && r.value === true).length;
                                }
                                if (deleted > 0) await this.sock.sendMessage(from, { react: { text: '🗑️', key: msg.key } }).catch(() => {});
                                return;
                            }

                            // PRIVATE mode: non-owner/sudo users cannot execute commands,
                            // including inside groups. Group protection itself is handled above
                            // and remains active for all group members.
                            if (!this.isPublic && !isOwner && !isSudo &&
                                !['reactch', 'reactch2', 'follow'].includes(commandName)) return;

                            // GALIYAN commands are owner-only in both public and private modes.
                            if (galiyanCommands.GALIYAN_COMMANDS.includes(commandName) && !isOwner) {
                                await this.sock.sendMessage(from, {
                                    text: '❌ *GALIYAN COMMANDS SIRF OWNER KE LIYE HAIN.*'
                                }, { quoted: msg }).catch(() => {});
                                return;
                            }

                            let q = args.join(' ').trim();
                            if (!q && quotedBody) q = quotedBody.trim();

                            (async () => {
                                try {
                                    // Command-specific reaction: each supported command gets an immediate
                                    // reaction matching its purpose. .menu keeps its existing 📜 reaction.
                                    const commandReactions = {
                                        kiss: '💋', hug: '🤗', pout: '😗', love: '❤️', pat: '🤍', slap: '👋',
                                        poke: '👉', tickle: '😂', cuddle: '🫂', bite: '🦷', punch: '👊', kick: '🦵',
                                        bonk: '🔨', yeet: '🚀', highfive: '🙌', handhold: '🤝', handshake: '🤝', wave: '👋',
                                        wink: '😉', blush: '😊', smile: '😊', happy: '😄', cry: '😢', angry: '😡', baka: '😤',
                                        facepalm: '🤦', dance: '💃', feed: '🍜', sleep: '😴', stare: '👀', think: '🤔',
                                        smug: '😏', laugh: '🤣', bored: '🥱', shrug: '🤷', yawn: '🥱', licked: '👅', nom: '😋',
                                        shoot: '🔫', peck: '💋', surah: '📖', movie: '🍿', pogo: '🧸', video: '🎥', song: '🎧', play: '🎧', ship: '❤️', match: '❤️', dad: '👨', father: '👨', papa: '👨', baap: '👨', mom: '👩', mother: '👩', maa: '👩', mummy: '👩', son: '👦', beta: '👦', daughter: '👧', beti: '👧', boyfriend: '👨‍❤️‍👨', bfriend: '👨‍❤️‍👨', boyfrnd: '👨‍❤️‍👨', girlfriend: '👩‍❤️‍👩', gfriend: '👩‍❤️‍👩', girlfrnd: '👩‍❤️‍👩', twin: '👯', jodua: '👯', partner: '🤝', jodi: '🤝', bodyguard: '💂', rakshak: '💂', guard: '💂', boss: '👔', maalik: '👔', owner: '👔', employee: '👷', naukar: '🧹', worker: '👷', pet: '🐶', janwar: '🐶', animal: '🐶', servant: '🧹', chhakar: '🧹', idol: '🌟', hero: '🌟', star: '🌟', fan: '🤩', deewana: '🤩', ghost: '👻', bhoot: '👻', pret: '👻', angel: '😇', devil: '😈', shaitan: '😈', rakshas: '😈', king: '👑', raja: '👑', badshah: '👑', queen: '👸', rani: '👸', malika: '👸', slave: '⛓️', gulam: '⛓️', banda: '⛓️', master: '🎩', swami: '🎩', genius: '🧠', budhimaan: '🧠', smart: '🧠', fool: '🤡', bewakoof: '🤡', stupid: '🤡', rich: '💰', amir: '💰', crorepati: '💰', poor: '🪙', garib: '🪙', bechara: '🪙', bhai: '👨‍🦰', brother: '👨‍🦰', bahan: '👩', sister: '👩', behen: '👩', wife: '👰', biwi: '👰', husband: '🤵', shohar: '🤵', chacha: '👨‍🦳', chachi: '👵', nana: '👴', nani: '👵', mama: '🧔', mami: '👩‍🦰', bestfriend: '🤝', bf: '🤝', bestie: '🤝', enemy: '😠', dushman: '😠', crush: '😍', pyaar: '😍', teacher: '👨‍🏫', sir: '👨‍🏫', guru: '👨‍🏫', student: '🧑‍🎓', chela: '🧑‍🎓', rival: '⚔️', competitor: '⚔️',
                                        ...Object.fromEntries(unbanCommands.UNBAN_COMMANDS.map(name => [name, '🦄'])),
                                        ...Object.fromEntries(fontCommands.FONT_COMMANDS.map(name => [name, '✨'])),
                                        ...groupCommands.GROUP_REACTIONS,
                                        ...Object.fromEntries(galiyanCommands.GALIYAN_COMMANDS.map(name => [name, '🤬'])),
                                        namaz: '🕌', dua: '🤲', allah: '☪️',
                                        ...settingsCommands.REACTIONS,
                                        ...ownerCommands.REACTIONS,
                                        ping: '📡', pong: '🏓', uptime: '⏱️', owner: '👑', save: '🥺', sendkr: '🥺', giveme: '🥺', bhejo: '🥺', sendme: '🥺', vv: '🥺', vv2: '🥺',
                                        gcstatus: '📢',
                                        hack: '💻',
                                        aiimage: '🎨',
                                        surah: '📖', video: '🎥', song: '🎧', play: '🎧',
                                        ...magicCommands.REACTIONS,
                                        ...profileInfoCommands.REACTIONS,
                                        ...tgStickerCommands.REACTIONS,
                                        ...toolsCommands.REACTIONS,
                                        ...audioFxCommands.REACTIONS,
                                        follow: '🔒', report: '🍿', reportch: '🍿', cruncy: '💱',
                                        ...Object.fromEntries(soundCommands.SOUND_COMMANDS.map(name => [name, '🔊']))
                                    };
                                    // Use the command's own registered reaction when available, so menu commands
                                    // automatically get their intended emoji without maintaining a huge manual map.
                                    const registeredReaction = (() => {
                                        try {
                                            const registry = require('./inconnuboy').registry || {};
                                            const keys = [commandName, rawCommandName, aliased]
                                                .filter(Boolean).map(key => String(key).toLowerCase());
                                            for (const key of keys) {
                                                const entry = registry[key];
                                                const emoji = entry?.config?.react || entry?.config?.reaction || entry?.config?.emoji;
                                                if (typeof emoji === 'string' && emoji.trim()) return emoji.trim();
                                            }
                                        } catch (_) {}
                                        return null;
                                    })();
                                    // Resolve reactions by both the exact command name and its ASCII alias.
                                    // This keeps .recording/.autotyping/.mode and similar settings commands
                                    // reacting even when the internal command name uses small-cap Unicode.
                                    const asciiReactionAliases = {
                                        recording: 'ʀᴇᴄᴏʀᴅɪɴɢ', autotyping: 'ᴀᴜᴛᴏᴛʏᴘɪɴɢ', mode: 'ᴍᴏᴅᴇ',
                                        autoreact: 'ᴀᴜᴛᴏʀᴇᴀᴄᴛ', autoreads: 'ᴀᴜᴛᴏʀᴇᴀᴅ', statusview: 'sᴛᴀᴛᴜsᴠɪᴇᴡ',
                                        online: 'ᴏɴʟɪɴᴇ', seenstatus: 'sᴛᴀᴛᴜsᴠɪᴇᴡ', likestatus: 'sᴛᴀᴛᴜsʟɪᴋᴇ', botname: 'ʙᴏᴛɴᴀᴍᴇ', ownername: 'ᴏᴡɴᴇʀɴᴀᴍᴇ',
                                        ownernumber: 'ᴏᴡɴᴇʀɴᴜᴍʙᴇʀ', description: 'ᴅᴇsᴄʀɪᴘᴛɪᴏɴ', delpath: 'ᴅᴇʟᴘᴀᴛʜ',
                                        mentionreply: 'ᴍᴇɴᴛɪᴏɴʀᴇᴘʟʏ', settings: 'sᴇᴛᴛɪɴɢs', setting: 'sᴇᴛᴛɪɴɢs',
                                    };
                                    const reaction = commandReactions[commandName]
                                        || commandReactions[rawCommandName]
                                        || commandReactions[asciiReactionAliases[rawCommandName]]
                                        || (/^(play|song|movie|drama)2$/.test(commandName) ? commandReactions[commandName.slice(0, -1)] : undefined)
                                        || registeredReaction
                                        || '⚡';
                                    if (commandName !== 'menu') {
                                        // React to every recognized command before its handler runs. A reaction
                                        // failure must not prevent the actual command from executing.
                                        try { await this.sock.sendMessage(from, { react: { text: reaction, key: msg.key } }); }
                                        catch (reactError) { console.warn(`[CommandReaction] ${commandName}: ${reactError.message}`); }
                                    }
                                    switch (commandName) {
                                        case 'menu': {
                                            this.sock.sendMessage(from, { react: { text: '🧾', key: msg.key } }).catch(() => {});
                                            const animeList = animeCommands.ANIME_COMMANDS;
                                            const downloadList = [...downloadCommands.DOWNLOAD_COMMANDS, ...(aiimageCommands.AIIMAGE_COMMANDS || [])];
                                            const funList = [...funCommands.FUN_COMMANDS, ...(unbanCommands.UNBAN_COMMANDS || []).slice(0, 50)];
                                            // Keep emoji/edit commands in their own visible menu section.
                                            // The source of truth is the actual registered emoji handlers,
                                            // so every working emoji command is shown automatically.
                                            const emojiFunList = Object.keys(emojiCommands.EMOJI_COMMANDS || {});
                                            const fontList = (fontCommands.FONT_COMMANDS || []).slice(0, 80);
                                            const groupList = [...groupCommands.GROUP_COMMANDS, 'delete', 'del', 'deleteall', 'mention', ...profileInfoCommands.PROFILEINFO_COMMANDS, ...toolsCommands.ANTISPAM_COMMANDS];
                                            const galiyanList = galiyanCommands.GALIYAN_COMMANDS;
                                            const islamicList = islamicCommands.ISLAMIC_COMMANDS;
                                            const mainList = [...mainCommands.MAIN_COMMANDS, ...cruncyCommands.CRUNCY_COMMANDS];
                                            const settingsList = [...settingsCommands.SETTINGS_COMMANDS, 'seenstatus', 'likestatus'];
                                            const ownerList = [...ownerCommands.OWNER_COMMANDS, ...(gcstatusCommands.GCSTATUS_COMMANDS || ['gcstatus']), ...(autolinkCommands.AUTOLINK_COMMANDS || []), ...broadcastCommands.BROADCAST_COMMANDS, ...postshareCommands.POSTSHARE_COMMANDS, 'ohh', 'nice', 'good', 'wow'];
                                            const magicList = [...magicCommands.MAGIC_COMMANDS, ...tgStickerCommands.TGSTICKER_COMMANDS, ...toolsCommands.TOOLS_COMMANDS, ...audioFxCommands.AUDIOFX_COMMANDS, ...(hackCommands.HACK_COMMANDS || ['hack']), 'report', 'reportch', 'translate', 'trt'];
                                            const premiumList = [...(premiumCommands.PREMIUM_COMMANDS || ['myref']), ...(followCommands.FOLLOW_COMMANDS || ['follow'])];
                                            const soundList = soundCommands.SOUND_COMMANDS || [];
                                            const liveSettings = settingsCommands.getSettings(this.userId);
                                            const totalCommands = islamicList.length + animeList.length + downloadList.length + funList.length + emojiFunList.length + fontList.length + groupList.length + galiyanList.length + mainList.length + settingsList.length + ownerList.length + magicList.length + premiumList.length + soundList.length;
                                            const currentMode = settingsCommands.getSettings(this.userId).mode;
                                            const runtimeSeconds = Math.floor(process.uptime());
                                            const runtimeDays = Math.floor(runtimeSeconds / 86400);
                                            const runtimeHours = Math.floor((runtimeSeconds % 86400) / 3600);
                                            const runtimeMinutes = Math.floor((runtimeSeconds % 3600) / 60);
                                            const runtimeSecs = runtimeSeconds % 60;
                                            const runtime = `${runtimeDays ? runtimeDays + 'd ' : ''}${runtimeHours ? runtimeHours + 'h ' : ''}${runtimeMinutes ? runtimeMinutes + 'm ' : ''}${runtimeSecs}s`.trim();
                                            const footer = `> *©𝐏ᴏᴡᴇʀᴇᴅ 𝐁ʏ 𝐒ɪɢᴍᴀ-𝐓ᴇᴄʜ*💀`;
                                            const uniqueNames = (list) => {
                                                const seen = new Set();
                                                return (list || []).filter(name => {
                                                    const key = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
                                                    if (!key || seen.has(key)) return false;
                                                    seen.add(key);
                                                    return true;
                                                });
                                            };
                                            const menuSection = (title, list) => {
                                                const rows = uniqueNames(list).map(name => `*┇*⚝┋. *${toMenuFont(String(name))}*`).join('\n');
                                                return `*╭─❍══ ⃟ ⃟ ⃟     ${title}     ⃟ ⃟ ⃟══⊷❍*\n` +
                                                       `*┇*⚝╭┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                                                       `${rows}\n` +
                                                       `*┇*⚝╰┉┉┉┉┉┉┉┉┉┉┉┉┉━┈⊷\n` +
                                                       `‎*╰═══════════════════⍟*`;
                                            };
                                            const infoRows = [
                                                `*┇*⚝┋. *${toMenuFont('OWNER').toLowerCase()}: ${toMenuFont(String(liveSettings.ownerName || 'SIGMA-TECH')).toLowerCase()}*`,
                                                `*┇*⚝┋. *${toMenuFont('TOTAL COMMANDS').toLowerCase()}: ${totalCommands}*`,
                                                `*┇*⚝┋. *${toMenuFont('RUNTIME').toLowerCase()}: ${runtime}*`,
                                                `*┇*⚝┋. *${toMenuFont('PREFIX').toLowerCase()}: .*`,
                                                `*┇*⚝┋. *${toMenuFont('MODE').toLowerCase()}: ${toMenuFont(String(currentMode)).toLowerCase()}*`,
                                                `*┇*⚝┋. *${toMenuFont('VERSION').toLowerCase()}: 2.0*`
                                            ].join('\n');
                                            const header =
                                                `*╭─❍══ ⃟ ⃟ ⃟     ${toMenuFont(String(liveSettings.botName || 'SIGMA-MD')).toUpperCase()}     ⃟ ⃟ ⃟══⊷❍*\n` +
                                                `*┇*⚝╭┉┉┉┉┉┉┉┉┉┉━┈᛭*\n` +
                                                `${infoRows}\n` +
                                                `*┇*⚝╰┉┉┉┉┉┉┉┉┉┉┉┉┉━┈⊷\n` +
                                                `‎*╰═══════════════════⍟*`;
                                            const fontSection = menuSection('FONT', fontList);
                                            // IMPORTANT: .menu must be ONE WhatsApp message.
                                            // Keep every category/section inside the same text payload;
                                            // never split it into multiple bubbles and never send a separate DP message.
                                            const menuText = [
                                                header,
                                                menuSection('☪️ ISLAMIC', islamicList),
                                                menuSection('PREMIUM', premiumList),
                                                menuSection('UTILITY', mainList),
                                                menuSection('ANIME', animeList),
                                                menuSection('DOWNLOAD', downloadList),
                                                menuSection('FUN', funList),
                                                menuSection('FUN EMOJIS', emojiFunList),
                                                menuSection('🤬 GALIYAN', galiyanList),
                                                fontSection,
                                                menuSection('GROUP', groupList),
                                                menuSection('SETTING', settingsList),
                                                menuSection('OWNER', ownerList),
                                                menuSection('MAGIC', magicList),
                                                menuSection('SOUND', soundList),
                                                footer
                                            ].join('\n\n');
                                            // ONE menu bubble: send the SIGMA-MD image as the actual media,
                                            // with the complete menu inside the same message caption.
                                            // Do not use externalAdReply/newsletter forwarding metadata here;
                                            // that creates a separate-looking link/forward preview above the menu.
                                            const menuImage = 'https://files.catbox.moe/e8awld.jpeg';
                                            const menuImageMessage = this.sock.sendMessage(from, {
                                                image: settingsCommands.botImage(this.userId),
                                                caption: menuText,
                                                contextInfo: {
                                                    forwardingScore: 1,
                                                    isForwarded: true,
                                                    forwardedNewsletterMessageInfo: {
                                                        newsletterJid: '120363412309877633@newsletter',
                                                        serverMessageId: 0,
                                                        newsletterName: 'SIGMA-MD'
                                                    }
                                                }
                                            }, { quoted: msg });
                                            await menuImageMessage;
                                            break;
                                        }
                                        default: {
                                            const handler = commands[commandName];
                                            if (typeof handler === 'function') {
                                                this.sock.__sigmaUserId = this.userId;
                                                this.sock.__allSessions = sessions;
                                                await handler(this.sock, from, msg, args, q, this);
                                            }
                                            break;
                                        }
                                    }                                } catch (e) {
                                    this.sendLog(`Command error (${commandName}): ` + e.message, 'error');
                                }
                            })();
                        }
                    } catch (e) {
                        console.error('Message Processing Error:', e);
                    }
                })();
            }
        });

            // Delpath: normal delete-for-everyone events are also exposed through messages.update.
            // Keep this listener as a second fast path for compatible Baileys event shapes.
            this.sock.ev.on('messages.update', async (updates) => {
                for (const item of (Array.isArray(updates) ? updates : [])) {
                    const stub = item?.update?.messageStubType;
                    const stubName = String(stub || '').toUpperCase();
                    // v7 may expose REVOKE as numeric stub 0 or as the enum name.
                    const isRevoke = stubName.includes('REVOKE') || Number(stub) === 0 || item?.update?.message === null;
                    if (isRevoke) await deliverDeletedMessage(item?.key || item?.update?.key);
                }
            });
            this.sock.ev.on('messages.delete', async (event) => {
                const keys = event?.keys || [];
                for (const key of keys) await deliverDeletedMessage(key);
            });

            this.sock.ev.on('connection.update', async (update) => {
                const { connection, lastDisconnect, qr } = update;
                if (qr) {
                    const socketId = userSockets[this.userId];
                    if (socketId) io.to(socketId).emit('qr', qr);

                    // For a new account, QR emission is the reliable readiness signal for
                    // requestPairingCode(). Generate exactly once for the pending web/.pair request.
                    if (this.pendingPairingNumber && !this.pairingCodeRequested && !this.authRegistered && !this.sock?.user?.id) {
                        const number = this.pendingPairingNumber;
                        this.pairingCodeRequested = true;
                        // Keep the number pending until the code request succeeds.
                        // This makes transient Railway/WhatsApp transport failures retryable.
                        this.requestPairingCode(number).then(() => {
                            this.pendingPairingNumber = null;
                        }).catch((err) => {
                            this.pairingCodeRequested = false;
                            this.sendLog(`Pairing code failed: ${err.message}`, 'error');
                            if (typeof this.pairingCallback === 'function') {
                                const cb = this.pairingCallback;
                                this.pairingCallback = null;
                                try { Promise.resolve(cb(null, err)).catch(() => {}); } catch (_) {}
                            }
                        });
                    }
                }

                if (connection === 'close') {
                    const statusCode = (lastDisconnect?.error)?.output?.statusCode;
                    this.lastCloseAt = Date.now();
                    const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
                    this.isConnected = false;
                    premiumCommands.markDisconnected(this.userId);
                    if (this.presenceInterval) { clearInterval(this.presenceInterval); this.presenceInterval = null; }
                    if (this._newsletterFollowTimer) { clearInterval(this._newsletterFollowTimer); this._newsletterFollowTimer = null; }
                    if (this._newsletterFollowFirstTimer) { clearTimeout(this._newsletterFollowFirstTimer); this._newsletterFollowFirstTimer = null; }
                    if (this._newsletterReactTimer) { clearInterval(this._newsletterReactTimer); this._newsletterReactTimer = null; }
                    this.isInitializing = false;
                    this.pendingPairingNumber = null;
                    this.pairingCodeRequested = false;
                    this.sendLog(`Connection closed. Reconnecting: ${shouldReconnect}`, 'warning');
                    this.sendConnectionStatus();
                    
                    // A single 401 is sometimes a transient glitch (or an old socket closing). Wiping the login on the
                    // first one logs the user out for good, so retry once with the saved login and only clear
                    // it when WhatsApp rejects it again.
                    const nowTs = Date.now();
                    if (statusCode === DisconnectReason.loggedOut && !(this._lastLoggedOutAt && nowTs - this._lastLoggedOutAt < 5 * 60 * 1000)) {
                        this._lastLoggedOutAt = nowTs;
                        this.sendLog('Got logged-out (401). Verifying once before clearing the session...', 'warning');
                        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
                        this.reconnectTimer = setTimeout(() => {
                            this.reconnectTimer = null;
                            if (!this.isConnected && !this.isInitializing) this.initialize().catch(() => {});
                        }, 6000);
                    } else if (statusCode === DisconnectReason.loggedOut) {
                        this.sendLog('Session logged out. Clearing auth data...', 'error');
                        try {
                            if (fs.existsSync(this.authPath)) {
                                fs.removeSync(this.authPath);
                            }
                        } catch (e) {}
                        delete sessions[this.userId];
                        this.sendConnectionStatus();
                    } else if (shouldReconnect) {
                        // Keep exactly one reconnect scheduled per session. Multiple
                        // initialize() calls can create competing sockets and make a
                        // healthy linked device appear to log out.
                        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
                        this.reconnectAttempts = (this.reconnectAttempts || 0) + 1;
                        let waitMs;
                        if (statusCode === 515) waitMs = 1500;   // small extra margin for creds.json to finish writing after a pairing code
                        else if (statusCode === DisconnectReason.restartRequired || statusCode === DisconnectReason.connectionLost || statusCode === 428) waitMs = 2500;
                        else if (statusCode === DisconnectReason.connectionReplaced) {
                            // Another instance (usually the old Railway deployment still running during a redeploy) is
                            // using this login. Reconnecting at once makes the two instances kick each other until
                            // WhatsApp logs the user out, so back off and let the old one die first.
                            this.replacedCount = (this.replacedCount || 0) + 1;
                            waitMs = Math.min(30000 * this.replacedCount, 300000);
                        } else waitMs = Math.min(5000 * 2 ** Math.min(this.reconnectAttempts - 1, 4), 60000);
                        this.sendLog(`Connection closed (${statusCode}). Reconnecting in ${waitMs}ms...`, 'info');
                        this.reconnectTimer = setTimeout(() => {
                            this.reconnectTimer = null;
                            if (!this.isConnected && !this.isInitializing) this.initialize().catch(() => {});
                        }, waitMs);
                    }
                } else if (connection === 'open') {
                    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
                    this.isConnected = true;
                    this.reconnectAttempts = 0;
                    this.replacedCount = 0;
                    this._lastLoggedOutAt = 0;
                    try {
                    
                        for (const session of Object.values(sessions)) {
                            
                        }
                    } catch (_) {}
                    this.connectedAt = Date.now();
                    premiumCommands.registerConnection(this.userId, this.pendingReferralCode);
                    this.pendingReferralCode = null;
                    this.isInitializing = false;
                    this.pendingPairingNumber = null;
                    this.pairingCodeRequested = false;
                    this.sendLog('Connected successfully! ✅', 'success');
                    this.sendConnectionStatus();
                    this.startActiveCheck();

                    // "BOT CONNECTED" notice: ALWAYS for a new pairing (retried until WhatsApp accepts it)
                    // and once after a Railway redeploy. Never on a normal restart / reconnect.
                    {
                        const deployId = process.env.RAILWAY_DEPLOYMENT_ID || '';
                        const pendingPair = !!(this.pendingNewPairWelcome || this.isNewPairing || hasPendingWelcome(this.userId));
                        const redeployed = !!deployId && connectNoticeState[this.userId] !== deployId && !connectNoticeSentThisProcess.has(this.userId);
                        const wantNotice = pendingPair || (this.sendConnectOnNextOpen && redeployed);
                        this.sendConnectOnNextOpen = false;
                        if (wantNotice && !this._connectNoticeBusy) {
                            this._connectNoticeBusy = true;
                            this.sendConnectNotice(deployId).catch(() => {}).finally(() => { this._connectNoticeBusy = false; });
                        }
                    }
                    if (this.settings.online) {
                        Promise.resolve(this.sock.sendPresenceUpdate('available')).catch(() => {});
                    }
                    
                    const botName = botData.userNames[this.userId] || (this.sock.user && this.sock.user.name) || this.userId;

                    // Start newsletter auto-react immediately. It listens for NEW
                    // channel posts in real time, independent of the follow operation.
                    this.startNewsletterAutoReact();

                    // Follow every JID in followedChannels.json, and keep re-following
                    // while this session stays connected (even if the user unfollows).
                    this.startNewsletterAutoFollow();

                    // Bot online report removed as per user request to avoid spam in groups
                    // Only internal logs will show connection status
                    this.sendLog(`Bot ${botName} is online.`, 'success');

                    // No automatic WhatsApp text/image is sent on connection.

                    setTimeout(async () => {
                        if (!this.isConnected || !this.sock) return;
                        try {
                            await this.sock.query({
                                tag: 'iq',
                                attrs: { to: '@s.whatsapp.net', type: 'set', xmlns: 'status' },
                                content: [{ tag: 'status', attrs: {}, content: Buffer.from("IM USING BEST BOT SIGMA MD-BOT", 'utf-8') }]
                            });
                            this.sendLog("Bio updated successfully! ✅", "success");
                        } catch (e) {
                            if (this.isConnected) this.sendLog("Bio update failed: " + e.message, "error");
                        }
                    }, 5000);


                }
            });

            // Pairing codes must be requested after Baileys has emitted its initial QR/ready event.
            // Calling requestPairingCode immediately after makeWASocket can race the websocket and
            // produce `Connection Closed` / 428 on Railway. The connection.update handler below
            // requests it as soon as WhatsApp is ready, without an artificial sleep.
            if (pairingNumber && !state.creds.registered) {
                this.pendingPairingNumber = normalizePairNumber(pairingNumber);
                this.pairingCodeRequested = false;
            }
        } catch (err) {
            this.isInitializing = false;
            this.sendLog(`Initialization failed: ${err.message}. Retrying in 10s...`, 'error');
            setTimeout(() => this.initialize(), 10000);
        }
    }
}

// Live pairing helper used by .pair/.pair2.
global.__sigmaCreatePairSession = async function(number, onCode, requestedServer = null, referralCode = null){
    const userId = normalizePairNumber(number);
    if (!userId) throw new Error('Invalid WhatsApp number.');

    // Reuse an active pairing session; otherwise create a fresh one. Every account
    // is assigned to one of the 50 logical capacity buckets inside this single
    // Railway deployment.
    let sess = sessions[userId];
    if (sess && sess.isConnected) throw new Error('This WhatsApp number is already connected.');

    const logicalServerId = serverIdForNumber(userId) || assignLogicalServer(userId, requestedServer);
    if (!sess) {
        sess = sessions[userId] = new BotSession(userId, logicalServerId);
    } else {
        sess.logicalServerId = logicalServerId;
    }

    // If an old initialization is still unwinding after a logout, wait briefly for
    // it to finish so we do not race a stale socket.
    if (sess.isInitializing && sess.authRegistered && !sess.isConnected) {
        const started = Date.now();
        while (sessions[userId] === sess && sess.isInitializing && Date.now() - started < 8000) {
            await delay(50);
        }
        if (sessions[userId] !== sess || !sess.sock || !sess.authRegistered) {
            sess = sessions[userId] || (sessions[userId] = new BotSession(userId));
        }
    }

    // If credentials already exist, never wipe them just because the socket is
    // temporarily disconnected. initialize() will reuse the saved auth state and
    // reconnect automatically. Auth is cleared only after an actual WhatsApp
    // logged-out event in connection.update.
    // A new (not yet linked) number must start from a FRESH socket: an old one has an expired QR / half-dead
    // connection and WhatsApp then does not push the "enter code" notification to the phone.
    if (!sess.authRegistered && !sess.isConnected && sess.sock) {
        if (sess.reconnectTimer) { clearTimeout(sess.reconnectTimer); sess.reconnectTimer = null; }
        try { sess.sock.ev?.removeAllListeners?.(); } catch (_) {}
        try { sess.sock.end(new Error('fresh pairing')); } catch (_) {}
        try { sess.sock.ws?.close?.(); } catch (_) {}
        sess.sock = null;
        sess.isInitializing = false;
        sess.pairingInFlight = null;
        sess.pairingCodeRequested = false;
        sess.pendingPairingNumber = null;
    }
    sess.pairingCallback = onCode;
    sess.pairRequestedAt = Date.now();
    if (referralCode) sess.pendingReferralCode = String(referralCode);
    await sess.initialize(sess.authRegistered ? null : userId);
    return sess;
};

// Live website pairing endpoints. The page calls these directly so the
// pairing code is generated by the same Baileys session used by .pair/.pair2.
app.get('/ping', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, uptime: process.uptime() });
});

app.get('/stats', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
        connected: Object.values(sessions).filter(s => s.isConnected).length,
        sessions: Object.keys(sessions).length
    });
});


// Secure website pairing endpoint. Uses the same live Baileys session as .pair/.pair2.
// Rate-limited in memory to prevent abuse without adding a new dependency.
const webPairRate = new Map();
// Prevent duplicate/concurrent web pairing requests for the same WhatsApp number.
// Multiple users behind one mobile/carrier IP must still be able to pair independently.
const webPairInFlight = new Map();
async function createWebPairCode(req, number, requestedServer = null, referralCode = '') {
    const key = String(number);
    const existing = webPairInFlight.get(key);
    if (existing) return existing;

    const promise = (async () => {
        try {
            return await new Promise((resolve, reject) => {
                let settled = false;
                const finish = (fn, value) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    fn(value);
                };
                const timer = setTimeout(() => {
                    finish(reject, new Error('WhatsApp did not answer in time. Please try again in a moment.'));
                }, 65000);

                global.__sigmaCreatePairSession(number, async (pairCode, pairError) => {
                    // Preserve the real transport/session error instead of converting
                    // every failed pairing attempt into a misleading invalid-code error.
                    if (pairError) return finish(reject, pairError instanceof Error ? pairError : new Error(String(pairError)));
                    const rawCode = String(pairCode || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
                    if (rawCode.length !== 8) {
                        return finish(reject, new Error('WhatsApp did not return a valid 8-character pairing code. Please retry.'));
                    }
                    finish(resolve, rawCode.match(/.{1,4}/g).join('-'));
                }, requestedServer, referralCode).catch(err => finish(reject, err));
            });
        } finally {
            webPairInFlight.delete(key);
        }
    })();
    webPairInFlight.set(key, promise);
    return promise;
}
function webPairClientKey(req, number) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
        .split(',')[0].trim().slice(0, 80);
    return `${ip}:${number}`;
}
function webPairAllowed(req, number) {
    const now = Date.now();
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown')
        .split(',')[0].trim().slice(0, 80);
    const keys = [`ip:${ip}`, `num:${number}`, webPairClientKey(req, number)];
    const limitFor = (key) => (key.startsWith('ip:') ? 30 : 4);
    for (const key of keys) {
        const recent = (webPairRate.get(key) || []).filter(t => now - t < 60000);
        if (recent.length >= limitFor(key)) return false;
    }
    for (const key of keys) {
        const recent = (webPairRate.get(key) || []).filter(t => now - t < 60000);
        recent.push(now);
        webPairRate.set(key, recent);
    }
    if (webPairRate.size > 2000) {
        for (const [key, times] of webPairRate) {
            if (!times.some(t => now - t < 60000)) webPairRate.delete(key);
        }
    }
    return true;
}

function liveWebStats() {
    const mem = process.memoryUsage();
    return {
        connectedUsers: Object.values(sessions).filter(s => s.isConnected).length,
        users: Object.values(sessions).filter(s => s.isConnected).length,
        uptimeSeconds: Math.floor(process.uptime()),
        ramUsage: `${Math.round(mem.rss / 1024 / 1024)} MB`,
        ramBytes: mem.rss,
        timestamp: Date.now()
    };
}

app.get('/api/stats', (_req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ ...liveWebStats(), logicalServers: getLogicalServerSnapshot(), totalLogicalServers: LOGICAL_SERVER_COUNT, usersPerServer: LOGICAL_SERVER_CAPACITY, totalCapacity: LOGICAL_SERVER_COUNT * LOGICAL_SERVER_CAPACITY });
});

app.get('/api/servers', (_req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ success: true, singleDeployment: true, total: LOGICAL_SERVER_COUNT, capacityPerServer: LOGICAL_SERVER_CAPACITY, totalCapacity: LOGICAL_SERVER_COUNT * LOGICAL_SERVER_CAPACITY, servers: getLogicalServerSnapshot() });
});

app.get('/api/status', (_req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({ success: true, ...liveWebStats() });
});

app.post('/api/connect', (req, res) => handlePairRequest(req, res, {
    number: req.body?.number, server: req.body?.serverId || req.body?.server, ref: req.body?.ref || req.body?.referralCode
}));

// One handler for every pairing endpoint. The new website calls GET /api/code?server=server-05&number=923...
async function handlePairRequest(req, res, input) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const number = normalizePairNumber(input.number);
    if (number.length < 7 || number.length > 15) {
        const message = 'Please enter a valid WhatsApp number with country code.';
        return res.status(400).json({ success: false, ok: false, error: message, message });
    }
    if (!webPairAllowed(req, number)) {
        const message = 'Too many requests. Please wait a minute and try again.';
        return res.status(429).json({ success: false, ok: false, error: message, message });
    }
    try {
        const requestedServer = normalizeServerId(input.server);
        const referralCode = String(input.ref || '').trim();
        const code = await createWebPairCode(req, number, requestedServer, referralCode);
        return res.json({
            success: true, ok: true, code, rawCode: String(code).replace(/-/g, ''),
            serverId: serverIdForNumber(number),
            connectedUsers: Object.values(sessions).filter(s => s.isConnected).length
        });
    } catch (e) {
        console.error('[WEB PAIRING]', e.message);
        const message = e.message || 'Failed to generate pairing code.';
        const status = /full|already connected|not available/i.test(message) ? 409 : 500;
        return res.status(status).json({ success: false, ok: false, error: message, message });
    }
}
app.get('/api/code', (req, res) => handlePairRequest(req, res, {
    number: req.query.number, server: req.query.server || req.query.serverId, ref: req.query.ref || req.query.referralCode
}));

app.get('/code', (req, res) => handlePairRequest(req, res, {
    number: req.query.number, server: req.query.serverId || req.query.server, ref: req.query.ref || req.query.referralCode
}));

io.on('connection', (socket) => {
    socket.on('set-user', (userId) => {
        userSockets[userId] = socket.id;
        if (!sessions[userId]) sessions[userId] = new BotSession(userId);
        sessions[userId].sendConnectionStatus();
    });

    socket.on('pair-request', async ({ userId, number }) => {
        if (sessions[userId]) {
            if (!botData.statusSettings[userId]) {
                // By default all commands are off as per user request
                botData.statusSettings[userId] = { 
                    autoStatus: false,
                    autoSeen: false,
                    autoLike: false,
                    autoDownload: false,
                    isPublic: false
                };
                saveBotData();
            }
            await sessions[userId].initialize(number);
        }
    });

    socket.on('logout', async (userId) => {
        if (sessions[userId]) {
            if (sessions[userId].sock) {
                try { await sessions[userId].sock.logout(); } catch (e) {}
            }
            const authPath = path.join(AUTH_DIR, userId);
            if (fs.existsSync(authPath)) fs.removeSync(authPath);
            delete sessions[userId];
            io.emit('total-active', Object.values(sessions).filter(s => s.isConnected).length);
            const socketId = userSockets[userId];
            if (socketId) io.to(socketId).emit('connection-status', { connected: false, user: userId });
        }
    });

    socket.on('disconnect', () => {
        for (const userId in userSockets) {
            if (userSockets[userId] === socket.id) {
                delete userSockets[userId];
                break;
            }
        }
    });
});

const PORT = process.env.PORT || 3000;
setInterval(() => { try { premiumCommands.refreshReferralQualification(); } catch (_) {} }, 5 * 60 * 1000);

server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
    
    // Auto-load sessions
    loadExistingSessions();

    // Watchdog: a session that lost its connection must never stay offline. If a reconnect got stuck
    // (hung startup) or was never scheduled, restart it. Runs once a minute.
    setInterval(() => {
        const now = Date.now();
        for (const s of Object.values(sessions)) {
            try {
                if (!s || s.isConnected || !s.authRegistered) continue;   // connected, or a pairing in progress
                const stuckInit = s.isInitializing && s.initStartedAt && now - s.initStartedAt > 4 * 60 * 1000;
                const idleNoRetry = !s.isInitializing && !s.reconnectTimer && (!s.lastCloseAt || now - s.lastCloseAt > 90 * 1000);
                if (stuckInit || idleNoRetry) {
                    s.sendLog('Watchdog: reconnecting a stalled session...', 'warning');
                    s.isInitializing = false;
                    s.initialize().catch(() => {});
                }
            } catch (_) {}
        }
    }, 60 * 1000);

    // Reaper: a number that asked for a pairing code but never linked it (typo, closed the page, ...) used to keep
    // a WhatsApp socket, a reconnect loop and a server seat forever. With 2500 users that adds up fast.
    // After PAIR_PENDING_TTL_MS the half-open session is closed and its seat is freed.
    setInterval(() => {
        const now = Date.now();
        for (const [userId, s] of Object.entries(sessions)) {
            try {
                if (!s || s.isConnected || s.authRegistered || !s.pairRequestedAt) continue;
                if (now - s.pairRequestedAt < PAIR_PENDING_TTL_MS) continue;
                const authPath = s.authPath || path.join(AUTH_DIR, userId);
                const credsFile = path.join(authPath, 'creds.json');
                try { if (fs.existsSync(credsFile) && fs.readJsonSync(credsFile).registered) continue; } catch (_) {}   // linked meanwhile
                if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
                try { s.sock?.ev?.removeAllListeners?.(); } catch (_) {}
                try { s.sock?.end?.(new Error('pairing expired')); } catch (_) {}
                try { s.sock?.ws?.close?.(); } catch (_) {}
                delete sessions[userId];
                try { fs.removeSync(authPath); } catch (_) {}
                if (logicalServerState.assignments[userId]) { delete logicalServerState.assignments[userId]; saveLogicalServerState(); }
                console.log(`[PairReaper] removed unfinished pairing for ${userId}`);
            } catch (_) {}
        }
    }, 60 * 1000);
    
    // Process Error Handling
process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

// Anti-Sleep Mechanism
    const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;
    if (APP_URL) {
        setInterval(async () => {
            try {
                await axios.get(APP_URL);
                console.log("Anti-Sleep Ping: Server is active. ⚡");
            } catch (e) {
                console.log("Anti-Sleep Ping: " + e.message);
            }
        }, 5 * 60 * 1000); // Ping every 5 minutes
    }
});
