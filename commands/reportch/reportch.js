const settingsCommands = require('../settings');

async function reportchCommand(sock, from, msg, sessions, args = []) {
    const isOwner = settingsCommands.isOwnerMessage(msg, sock, sock.__sigmaUserId || '');
    if (!isOwner && !msg?.key?.fromMe) {
        return await sock.sendMessage(from, { text: "❌ Only owner can use this command." }, { quoted: msg });
    }
    
    const link = args[0];
    if (!link) {
        return await sock.sendMessage(from, { text: "❌ Usage: .reportch [channel link]" }, { quoted: msg });
    }

    // Protection for owner's channels
    const protectedChannels = [
        '0029VavHzv259PwTIz1XxJ09',
        '0029Vb6jjnfDOQIaXvp2fr1V'
    ];

    const isProtected = protectedChannels.some(id => link.includes(id));
    if (isProtected) {
        return await sock.sendMessage(from, { text: "THIS YOUR FATHER CHANNEL DON'T TRY 😈" }, { quoted: msg });
    }

    await sock.sendMessage(from, { text: `⏳ *Initializing multi-session report for:* ${link}...` }, { quoted: msg });

    let successCount = 0;
    let failCount = 0;
    const sessionList = Object.values(sessions || {});

    if (sessionList.length === 0) {
        sessionList.push({ sock });
    }

    try {
        let targetId = '';
        let inviteCode = '';

        if (link.includes('whatsapp.com/channel/')) {
            inviteCode = link.split('channel/')[1].split('/')[0].split('?')[0].trim();
            try {
                const metadata = await sock.newsletterMetadata("invite", inviteCode);
                if (metadata && metadata.id) {
                    targetId = metadata.id;
                }
            } catch (_) {}
        }

        if (!targetId) {
            return await sock.sendMessage(from, { text: "❌ *Could not resolve channel ID!*" }, { quoted: msg });
        }

        // Fire reports without long waits
        const promises = [];
        for (const session of sessionList) {
            promises.push((async () => {
                try {
                    const s = session.sock || session;
                    if (!s || typeof s.query !== 'function') {
                        failCount++;
                        return;
                    }
                    await s.query({
                        tag: 'iq',
                        attrs: { to: '@s.whatsapp.net', type: 'set', xmlns: 'w:m' },
                        content: [{ tag: 'report', attrs: { jid: targetId, type: 'newsletter' } }]
                    });
                    successCount++;
                } catch (e) {
                    failCount++;
                }
            })());
        }

        // Wait max 4 seconds then continue to confirmation
        await Promise.race([
            Promise.allSettled(promises),
            new Promise(r => setTimeout(r, 4000))
        ]);

        const response = `╭━━━〔 CHANNEL REPORT 〕━━━┈⊷\n` +
                         `┃ ⋄ *Target:* ${link}\n` +
                         `┃ ⋄ *Sessions Used:* ${sessionList.length}\n` +
                         `┃ ⋄ *Requests Attempted:* ${successCount + failCount}\n` +
                         `┃ ⋄ *Successful Attempts:* ${successCount}\n` +
                         `┃ ⋄ *Failed:* ${failCount}\n` +
                         `┃ ⋄ *Status:* ✅ Process Completed\n` +
                         `┃ ⋄ *Note:* WhatsApp does not confirm report submission\n` +
                         `╰━━━━━━━━━━━━━━━━━━┈⊷`;

        try {
            await sock.sendMessage(from, { text: response }, { quoted: msg });
            await sock.sendMessage(from, { react: { text: '✅', key: msg.key } }).catch(() => {});
        } catch (_) {
            try {
                await sock.sendMessage(from, { text: `✅ Channel report process completed for ${link}` });
            } catch (__) {}
        }

    } catch (e) {
        console.error('REPORTCH Error:', e);
        try {
            await sock.sendMessage(from, { text: `❌ *Error:* ${e.message}` }, { quoted: msg });
        } catch (_) {
            await sock.sendMessage(from, { text: `❌ Reportch error: ${e.message}` }).catch(() => {});
        }
    }
}

const REPORTCH_HANDLERS = {
    reportch: async (conn, from, msg, args = [], q, botInstance) => {
        try {
            const finalArgs = Array.isArray(args) && args.length ? args : (q ? String(q).trim().split(/\s+/) : []);
            const sessions = (conn && conn.__allSessions) || (botInstance && botInstance.sessions) || {};
            return await reportchCommand(conn, from, msg, sessions, finalArgs);
        } catch (error) {
            console.error('[Reportch] Command handler error:', error?.message || error);
            return conn.sendMessage(from, {
                text: '❌ Reportch command failed. Please try again.'
            }, { quoted: msg }).catch(() => {});
        }
    }
};

module.exports = reportchCommand;
module.exports.REPORTCH_HANDLERS = REPORTCH_HANDLERS;
module.exports.reportchCommand = reportchCommand;
