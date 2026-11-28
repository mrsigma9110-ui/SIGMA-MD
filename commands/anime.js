const axios = require('axios');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('ffmpeg-static');
const { jidNormalizedUser } = require('@whiskeysockets/baileys');
const settings = require('./settings');

ffmpeg.setFfmpegPath(ffmpegPath);

const API = 'https://nekos.best/api/v2';

// Commands shown in the ANIME section of .menu.
const ANIME_COMMANDS = [
  'kiss', 'hug', 'pout', 'love', 'pat', 'slap', 'poke', 'tickle',
  'cuddle', 'bite', 'punch', 'kick', 'bonk', 'yeet', 'highfive', 'handhold',
  'handshake', 'wave', 'wink', 'blush', 'smile', 'happy', 'cry', 'angry',
  'shadi',
  'baka', 'facepalm', 'dance', 'feed', 'sleep', 'stare', 'think', 'smug',
  'laugh', 'bored', 'shrug', 'yawn', 'licked', 'nom', 'shoot', 'peck'
];

const ENDPOINT_ALIASES = {
  love: 'kiss',
  pout: 'pout',
  peck: 'kiss'
};

function endpointFor(command) {
  if (command === 'shadi') return 'kiss';
  return ENDPOINT_ALIASES[command] || command;
}

function replyTarget(msg) {
  const c = msg?.message?.extendedTextMessage?.contextInfo
    || msg?.message?.imageMessage?.contextInfo
    || msg?.message?.videoMessage?.contextInfo;
  return jidNormalizedUser(c?.participant || c?.mentionedJid?.[0] || '');
}

function ownerJid(conn) {
  const userId = conn?.__sigmaUserId || '';
  const cfg = settings.getSettings(userId) || {};
  const number = String(cfg.ownerNumber || '').replace(/\D/g, '');
  return number ? jidNormalizedUser(`${number}@s.whatsapp.net`) : '';
}

const ANIME_TEXT = {
  kiss: 'KISS YOU', shadi: 'SHADI', hug: 'HUG YOU', pout: 'POUT', love: 'LOVE YOU',
  pat: 'PAT', slap: 'SLAP', poke: 'POKE', tickle: 'TICKLE', cuddle: 'CUDDLE', bite: 'BITE',
  punch: 'PUNCH', kick: 'KICK', bonk: 'BONK', yeet: 'YEET', highfive: 'HIGH FIVE', handhold: 'HANDHOLD',
  handshake: 'HANDSHAKE', wave: 'WAVE', wink: 'WINK', blush: 'BLUSH', smile: 'SMILE', happy: 'HAPPY',
  cry: 'CRY', angry: 'ANGRY', baka: 'BAKA', facepalm: 'FACEPALM', dance: 'DANCE', feed: 'FEED',
  sleep: 'SLEEP', stare: 'STARE', think: 'THINK', smug: 'SMUG', laugh: 'LAUGH', bored: 'BORED',
  shrug: 'SHRUG', yawn: 'YAWN', licked: 'LICKED', nom: 'NOM', shoot: 'SHOOT', peck: 'PECK'
};

async function getMediaUrl(command) {
  const endpoint = endpointFor(command);
  const { data } = await axios.get(`${API}/${encodeURIComponent(endpoint)}`, {
    timeout: 15000,
    headers: { 'User-Agent': 'SIGMA-MD (https://sigma-bots.xo.je/)'  }
  });
  const url = data?.results?.[0]?.url;
  if (!url) throw new Error('Anime media URL not found');
  return url;
}

async function download(url, file) {
  const response = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 30000,
    maxContentLength: 25 * 1024 * 1024,
    maxBodyLength: 25 * 1024 * 1024,
    headers: { 'User-Agent': 'SIGMA-MD (https://sigma-bots.xo.je/)'  }
  });
  await fs.writeFile(file, response.data);
  return response.headers['content-type'] || '';
}

function convertToMp4(input, output) {
  return new Promise((resolve, reject) => {
    ffmpeg(input)
      .outputOptions([
        '-movflags +faststart',
        '-pix_fmt yuv420p',
        '-vf scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-an'
      ])
      .videoCodec('libx264')
      .format('mp4')
      .on('end', resolve)
      .on('error', reject)
      .save(output);
  });
}

async function sendAnime(conn, from, msg, command) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'sigma-anime-'));
  const input = path.join(work, 'source');
  const output = path.join(work, 'anime.mp4');

  try {
    const url = await getMediaUrl(command);
    await download(url, input);
    await convertToMp4(input, output);
    const video = await fs.readFile(output);
    const target = replyTarget(msg);
    const owner = ownerJid(conn);
    const mentions = [owner, target].filter(Boolean);
    const action = ANIME_TEXT[command] || String(command).toUpperCase();
    const caption = target && owner
      ? `@${owner.split('@')[0]} *${action}* @${target.split('@')[0]}`
      : undefined;

    // Keep the original media behavior; when replying to someone, add only the requested owner/target mentions.
    await conn.sendMessage(from, {
      video,
      mimetype: 'video/mp4',
      gifPlayback: true,
      ...(caption ? { caption, mentions } : {})
    }, { quoted: msg });
  } finally {
    await fs.remove(work).catch(() => {});
  }
}

function makeCommand(command) {
  return async (conn, from, msg) => {
    try {
      await sendAnime(conn, from, msg, command);
    } catch (err) {
      // Keep failures out of the chat so there is no unwanted "media can't open" text.
      console.error(`[ANIME:${command}]`, err.message);
    }
  };
}

const anime = {};
for (const command of ANIME_COMMANDS) anime[command] = makeCommand(command);

anime.ANIME_COMMANDS = ANIME_COMMANDS;
module.exports = anime;
