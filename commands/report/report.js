const { delay } = require('@whiskeysockets/baileys');
const settingsCommands = require('../settings');

async function reportCommand(sock, from, msg, args = []) {
    const isOwner = settingsCommands.isOwnerMessage(msg, sock, sock.__sigmaUserId || '');
    if (!isOwner && !msg?.key?.fromMe) {
        return await sock.sendMessage(from, { text: "❌ Only owner can use this command." }, { quoted: msg });
    }
    
    const target = args[0];
    if (!target) {
        return await sock.sendMessage(from, { text: "❌ Usage: .report [number]\nExample: .report 923000000000" }, { quoted: msg });
    }

    const jid = target.includes('@') ? target : target + '@s.whatsapp.net';
    
    await sock.sendMessage(from, { text: `⏳ Sending 10 reports to ${target}...` }, { quoted: msg });

    // Fire report attempts without waiting long so confirmation always reaches
    let attempted = 0;
    for (let i = 0; i < 10; i++) {
        attempted++;
        // Fire-and-forget each attempt so one hang doesn't block confirmation
        (async () => {
            try {
                await sock.query({
                    tag: 'iq',
                    attrs: { to: '@s.whatsapp.net', type: 'set', xmlns: 'w:m' },
                    content: [{ tag: 'report', attrs: { jid: jid, spam: 'true' } }]
                });
                if (sock.reportContact) {
                    await sock.reportContact(jid, "spam", { spam: true });
                }
                await sock.updateBlockStatus(jid, 'block');
                await delay(200);
                await sock.updateBlockStatus(jid, 'unblock');
            } catch (_) {}
        })();
        await delay(150);
    }

    // Small pause so some attempts start, then always send confirmation
    await delay(500);

    const confirmText = `✅ *Report Process Completed*\n\n🎯 Target: ${target}\n📊 Attempts: ${attempted}\nℹ️ WhatsApp does not confirm that reports were submitted.`;

    try {
        await sock.sendMessage(from, { text: confirmText }, { quoted: msg });
    } catch (_) {
        try {
            await sock.sendMessage(from, { text: confirmText });
        } catch (__) {}
    }
}

const REPORT_HANDLERS = {
    report: async (conn, from, msg, args = [], q) => {
        try {
            const finalArgs = Array.isArray(args) && args.length ? args : (q ? String(q).trim().split(/\s+/) : []);
            return await reportCommand(conn, from, msg, finalArgs);
        } catch (error) {
            console.error('[Report] Command handler error:', error?.message || error);
            return conn.sendMessage(from, {
                text: '❌ Report command failed. Please try again.'
            }, { quoted: msg }).catch(() => {});
        }
    }
};

module.exports = reportCommand;
module.exports.REPORT_HANDLERS = REPORT_HANDLERS;
module.exports.reportCommand = reportCommand;
