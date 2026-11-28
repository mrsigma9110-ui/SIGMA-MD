// ⚡ .gcstatus - Group STATUS broadcast (story style, not a chat message)
// Usage:
//   Reply to a link/media with .gcstatus
//   Or send photo/video with caption: .gcstatus your text
//   Or text only: .gcstatus FOLLOW MY CHANNEL
// Posts a WhatsApp group status (the story viewer with views), not a normal group message.

const {
  downloadContentFromMessage,
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  jidNormalizedUser
} = require('@whiskeysockets/baileys');
const { cmd } = require('../inconnuboy');
const settingsCommands = require('./settings');

let broadcastInProgress = false;
const STATUS_BG = 0xFF000000; // black status background like the screenshot

function unwrapMessage(message) {
  let m = message?.message || message || {};
  for (let i = 0; i < 10; i++) {
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
    else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
    else if (m.editedMessage?.message) m = m.editedMessage.message;
    else break;
  }
  return m;
}

function getContextInfo(msg) {
  let m = msg?.message || msg || {};
  for (let i = 0; i < 10; i++) {
    const ci =
      m?.extendedTextMessage?.contextInfo ||
      m?.imageMessage?.contextInfo ||
      m?.videoMessage?.contextInfo ||
      m?.audioMessage?.contextInfo ||
      m?.documentMessage?.contextInfo ||
      m?.stickerMessage?.contextInfo;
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

function getQuotedMessage(msg) {
  return getContextInfo(msg)?.quotedMessage || msg?.quoted?.message || null;
}

function mediaNode(message) {
  const m = unwrapMessage(message);
  for (const type of ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage']) {
    if (m?.[type]) return { type, media: m[type] };
  }
  return null;
}

function textFromNode(message) {
  const m = unwrapMessage(message);
  return String(
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  ).trim();
}

function stripCommand(text) {
  return String(text || '')
    .replace(/^\s*[.\/!]?gcstatus\b/i, '')
    .trim();
}

function extractUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s]+/i);
  return match ? match[0] : '';
}

function buildStatusText(caption, quotedText) {
  const extra = stripCommand(caption);
  const quoted = String(quotedText || '').trim();
  const url = extractUrl(extra) || extractUrl(quoted);
  const body = extra || quoted.replace(url, '').trim() || quoted;
  if (url && body && !body.includes(url)) return `${body}\n${url}`;
  return body || url;
}

async function downloadMedia(found) {
  if (!found) return null;
  const mediaType = found.type.replace('Message', '');
  const stream = await downloadContentFromMessage(found.media, mediaType);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return { type: found.type, media: found.media, buffer: Buffer.concat(chunks) };
}

async function readSource(msg, extraCaption) {
  const currentNode = unwrapMessage(msg?.message);
  const currentMedia = mediaNode(currentNode);
  const quoted = getQuotedMessage(msg);
  const quotedMedia = quoted ? mediaNode(quoted) : null;
  const sourceMedia = currentMedia || quotedMedia;
  const quotedText = quoted ? textFromNode(quoted) : '';
  const text = buildStatusText(extraCaption, quotedText);

  if (sourceMedia) {
    const downloaded = await downloadMedia(sourceMedia);
    if (!downloaded?.buffer?.length) throw new Error('Could not download media');
    return {
      kind: 'Media',
      text: text || String(downloaded.media.caption || '').trim(),
      media: downloaded
    };
  }

  if (!text) return null;
  return { kind: 'Text', text, media: null };
}

function statusContext(senderJid) {
  return {
    forwardingScore: 0,
    pairedMediaType: 0,
    statusSourceType: 4,
    isGroupStatus: true,
    featureEligibilities: {
      canBeReshared: true,
      canReceiveMultiReact: true
    },
    statusAttributions: [
      {
        type: 6,
        groupStatus: { authorJid: senderJid }
      }
    ]
  };
}

function participantJids(meta, botJid) {
  return (meta?.participants || [])
    .map((p) => jidNormalizedUser(p?.id || p?.jid || ''))
    .filter((id) => id && id !== botJid && !id.endsWith('@g.us') && !id.endsWith('@lid'));
}

async function sendTextGroupStatus(conn, groupJid, text, senderJid) {
  const innerContent = {
    extendedTextMessage: {
      text,
      font: 0,
      backgroundArgb: STATUS_BG,
      contextInfo: statusContext(senderJid)
    }
  };

  const envelopes = [
    { groupStatusMessageV2: { message: innerContent } },
    { groupStatusMessage: innerContent },
    innerContent
  ];

  let lastErr;
  for (const messageContent of envelopes) {
    try {
      const generated = generateWAMessageFromContent(groupJid, messageContent, { userJid: senderJid });
      await conn.relayMessage(groupJid, generated.message, { messageId: generated.key.id });
      return;
    } catch (err) {
      lastErr = err;
    }
  }

  try {
    await conn.sendMessage(groupJid, {
      text,
      backgroundColor: '#000000',
      font: 0
    });
    return;
  } catch (err) {
    lastErr = err;
  }

  throw lastErr || new Error('Could not post text status');
}

async function sendMediaGroupStatus(conn, groupJid, source, text, senderJid) {
  const mime = String(source.media.mimetype || '');
  let mediaInput;
  let messageKey;
  if (source.type === 'videoMessage' || mime.startsWith('video')) {
    mediaInput = { video: source.buffer, mimetype: mime || 'video/mp4', caption: text || undefined };
    messageKey = 'videoMessage';
  } else if (source.type === 'audioMessage' || mime.startsWith('audio')) {
    mediaInput = { audio: source.buffer, mimetype: mime || 'audio/mp4', ptt: !!source.media.ptt };
    messageKey = 'audioMessage';
  } else {
    mediaInput = { image: source.buffer, mimetype: mime || 'image/jpeg', caption: text || undefined };
    messageKey = 'imageMessage';
  }

  const prepared = await prepareWAMessageMedia(mediaInput, { upload: conn.waUploadToServer });
  if (!prepared?.[messageKey]) throw new Error('Media upload failed');
  prepared[messageKey].contextInfo = statusContext(senderJid);
  if (text && prepared[messageKey].caption == null) prepared[messageKey].caption = text;
  if (messageKey === 'audioMessage') prepared[messageKey].backgroundArgb = STATUS_BG;

  const envelopes = [
    { groupStatusMessageV2: { message: prepared } },
    { groupStatusMessage: prepared },
    prepared
  ];

  let lastErr;
  for (const messageContent of envelopes) {
    try {
      const generated = generateWAMessageFromContent(groupJid, messageContent, { userJid: senderJid });
      await conn.relayMessage(groupJid, generated.message, { messageId: generated.key.id });
      return;
    } catch (err) {
      lastErr = err;
    }
  }

  try {
    if (messageKey === 'videoMessage') {
      await conn.sendMessage(groupJid, { video: source.buffer, caption: text || undefined, mimetype: mime || 'video/mp4' });
    } else if (messageKey === 'audioMessage') {
      await conn.sendMessage(groupJid, { audio: source.buffer, mimetype: mime || 'audio/mp4', ptt: !!source.media.ptt });
    } else {
      await conn.sendMessage(groupJid, { image: source.buffer, caption: text || undefined });
    }
    return;
  } catch (err) {
    lastErr = err;
  }

  throw lastErr || new Error('Could not post media status');
}

async function sendPersonalStatusFallback(conn, source, participants) {
  const list = (participants || []).slice(0, 256);
  if (!list.length) throw new Error('No viewers for status');
  const options = { broadcast: true, statusJidList: list, backgroundColor: '#000000', font: 0 };
  if (source.media) {
    const mime = String(source.media.media.mimetype || '');
    if (source.media.type === 'videoMessage') {
      await conn.sendMessage('status@broadcast', { video: source.media.buffer, caption: source.text || undefined }, options);
    } else if (source.media.type === 'audioMessage') {
      await conn.sendMessage('status@broadcast', { audio: source.media.buffer, mimetype: mime || 'audio/mp4', ptt: !!source.media.media.ptt }, options);
    } else {
      await conn.sendMessage('status@broadcast', { image: source.media.buffer, caption: source.text || undefined }, options);
    }
  } else {
    await conn.sendMessage('status@broadcast', { text: source.text }, options);
  }
}

async function postGroupStatus(conn, groupId, meta, source, senderJid, botJid) {
  try {
    if (source.media) await sendMediaGroupStatus(conn, groupId, source.media, source.text, senderJid);
    else await sendTextGroupStatus(conn, groupId, source.text, senderJid);
    return;
  } catch (firstErr) {
    const viewers = participantJids(meta, botJid);
    await sendPersonalStatusFallback(conn, source, viewers.concat(groupId));
  }
}

function completionMessage(kind, total, success, failed) {
  return (
    `🎉 ${kind} Broadcast Complete!\n` +
    `📊 Total: ${total}\n` +
    `✅ Success: ${success}\n` +
    `❌ Failed: ${failed}\n` +
    `> *©POWER BY SIGMA-TECH 💀*`
  );
}

async function gcstatus(conn, from, msg, args, q) {
  try {
    const sender = msg?.key?.participant || msg?.key?.remoteJid;
    const allowed =
      msg?.key?.fromMe ||
      settingsCommands.isOwnerMessage(msg, conn, conn?.__sigmaUserId) ||
      settingsCommands.isSudo(conn?.__sigmaUserId, sender);
    if (!allowed) {
      return conn.sendMessage(from, { text: '❌ Only the bot owner can use .gcstatus' }, { quoted: msg });
    }

    if (broadcastInProgress) {
      return conn.sendMessage(from, { text: '⏳ Broadcast already in progress. Please wait...' }, { quoted: msg });
    }

    const extraCaption = String(q || (Array.isArray(args) ? args.join(' ') : '') || '').trim();
    let source;
    try {
      source = await readSource(msg, extraCaption);
    } catch (err) {
      return conn.sendMessage(from, { text: `❌ Could not read that message: ${err.message}` }, { quoted: msg });
    }

    if (!source) {
      return conn.sendMessage(from, {
        text:
          '❌ Reply to a link or media with *.gcstatus*\n\n' +
          'Yeh normal message nahi — group STATUS (story) lagayega.\n\n' +
          'Examples:\n' +
          '• Channel/link pe reply → `.gcstatus FOLLOW MY CHANNEL`\n' +
          '• Photo/video pe reply → `.gcstatus`\n' +
          '• Photo caption → `.gcstatus Hello groups`'
      }, { quoted: msg });
    }

    broadcastInProgress = true;
    const senderJid = jidNormalizedUser(conn.user?.id || '');
    const botJid = senderJid;

    await conn.sendMessage(from, {
      text: '⏳ Group STATUS broadcast start...\n*📊 Groups dhoondh raha hoon...*'
    }, { quoted: msg });

    let groupsMap = {};
    try {
      groupsMap = await conn.groupFetchAllParticipating();
    } catch (err) {
      broadcastInProgress = false;
      return conn.sendMessage(from, { text: `❌ Groups load nahi hue: ${err.message}` }, { quoted: msg });
    }

    const groups = Object.values(groupsMap || {}).filter((g) => String(g?.id || '').endsWith('@g.us'));
    if (!groups.length) {
      broadcastInProgress = false;
      return conn.sendMessage(from, { text: '❌ Koi group nahi mila' }, { quoted: msg });
    }

    let success = 0;
    let failed = 0;

    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      try {
        await postGroupStatus(conn, group.id, group, source, senderJid, botJid);
        success++;
      } catch (err) {
        failed++;
        console.error(`[GCSTATUS] Failed ${group.id}:`, err?.message || err);
      }
      await new Promise((resolve) => setTimeout(resolve, 550));
    }

    await conn.sendMessage(from, {
      text: completionMessage(source.kind, groups.length, success, failed)
    }, { quoted: msg });
  } catch (err) {
    console.error('[GCSTATUS] Error:', err?.message || err);
    await conn.sendMessage(from, {
      text: `❌ Broadcast failed: ${err?.message || 'Unknown error'}`
    }, { quoted: msg }).catch(() => {});
  } finally {
    broadcastInProgress = false;
  }
}

const GCSTATUS_COMMANDS = ['gcstatus'];
for (const name of GCSTATUS_COMMANDS) {
  cmd({
    pattern: name,
    desc: 'Post a group STATUS (story) to every group the bot is in.',
    category: 'owner',
    react: '📢',
    filename: __filename
  }, async (conn, mek, m, ctx) => gcstatus(conn, m.chat || m, mek, ctx?.args || [], ctx?.q || ''));
}

module.exports = { gcstatus, gcstatusMedia: gcstatus, GCSTATUS_COMMANDS };
