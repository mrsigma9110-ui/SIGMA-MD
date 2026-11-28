const { downloadContentFromMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');

const QUICK_SAVE_COMMANDS = ['ohh', 'nice', 'good', 'wow', '💋', '😘', '🤭'];
const MENU_COMMANDS = ['ohh', 'nice', 'good', 'wow'];

function unwrapMessage(message) {
  let m = message?.message || message || {};
  for (let i = 0; i < 10; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else break;
  }
  return m;
}

function mediaNode(message) {
  const m = unwrapMessage(message);
  for (const type of ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage']) {
    if (m?.[type]) return { type, media: m[type] };
  }
  return null;
}

function contextInfo(msg) {
  let m = msg?.message || msg || {};
  for (let i = 0; i < 10; i++) {
    const ci = m?.extendedTextMessage?.contextInfo ||
      m?.imageMessage?.contextInfo || m?.videoMessage?.contextInfo ||
      m?.audioMessage?.contextInfo || m?.documentMessage?.contextInfo;
    if (ci) return ci;
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else break;
  }
  return null;
}

function quotedViewOnce(msg) {
  const quoted = contextInfo(msg)?.quotedMessage;
  if (!quoted) return null;
  const node = mediaNode(quoted);
  if (!node) return null;
  return { message: quoted, node };
}

async function saveQuotedViewOnce(conn, msg) {
  const found = quotedViewOnce(msg);
  if (!found) return false;
  const { type, media } = found.node;
  const mediaType = type.replace('Message', '');
  const stream = await downloadContentFromMessage(media, mediaType);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);

  const content = { caption: String(media.caption || '') };
  if (type === 'imageMessage') content.image = buffer;
  else if (type === 'videoMessage') {
    content.video = buffer;
    content.gifPlayback = !!media.gifPlayback;
  } else if (type === 'audioMessage') {
    content.audio = buffer;
    content.mimetype = media.mimetype || 'audio/mp4';
    content.ptt = !!media.ptt;
  } else {
    content.document = buffer;
    content.mimetype = media.mimetype || 'application/octet-stream';
    content.fileName = media.fileName || 'view-once-file';
  }

  const target = jidNormalizedUser(conn.user?.id || '');
  if (!target) return false;
  await conn.sendMessage(target, content);
  return true;
}

async function handleQuickSave(conn, msg, command) {
  // These words/emojis are silent unless replying to view-once media.
  if (!QUICK_SAVE_COMMANDS.includes(command)) return false;
  try {
    await saveQuotedViewOnce(conn, msg);
  } catch (e) {
    console.error(`[QUICKSAVE:${command}]`, e?.message || e);
  }
  return true;
}

module.exports = { QUICK_SAVE_COMMANDS, MENU_COMMANDS, handleQuickSave };
