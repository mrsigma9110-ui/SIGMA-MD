const { cmd } = require('../../inconnuboy');

const {
    getSenderNumber,
    isPrivateChat,
    isOwnerSender,
    isOwnerInboxForNonOwner,
    hasActivePromo,
    getUnusedConfirmedReferrals,
    consumeReferrals
} = require('../premium');

const REQUIRED_REFERRALS = 10;

const FOLLOW_LOCK_MESSAGE =
    '🔒 *`ᴏᴡɴᴇʀs ᴀɴᴅ ᴘʀᴇᴍɪᴜᴍ ᴏɴʟʏ`*\n' +
    '*🎁 ɢᴇᴛ 10 ᴠᴀʟɪᴅ ʀᴇꜰᴇʀ ᴜɴʟᴏᴄᴋ .follow*\n' +
    '> 🔗 sᴇɴᴅ .myref ᴛᴏ ɢᴇᴛ ʏᴏᴜʀ ʀᴇꜰᴇʀʀᴀʟ ʟɪɴᴋ';

async function followCommand(conn, from, msg, args = [], allSessions = {}) {
    const sender = getSenderNumber(msg, from);

    if (!sender || isOwnerInboxForNonOwner(conn, msg, from)) {
        return conn.sendMessage(
            from,
            { text: FOLLOW_LOCK_MESSAGE },
            { quoted: msg }
        );
    }

    const ownerBypass =
        isOwnerSender(msg, from) && isPrivateChat(from);

    const promoBypass = hasActivePromo(sender);

    let referralsToConsume = [];

    if (!ownerBypass && !promoBypass) {
        referralsToConsume = getUnusedConfirmedReferrals(
            sender,
            'follow',
            REQUIRED_REFERRALS
        );

        if (referralsToConsume.length < REQUIRED_REFERRALS) {
            return conn.sendMessage(
                from,
                { text: FOLLOW_LOCK_MESSAGE },
                { quoted: msg }
            );
        }
    }

    const channelLink = String(args?.[0] || '').trim();

    if (!channelLink) {
        return conn.sendMessage(from, {
            text:
                '❌ Please provide a WhatsApp channel link.\n' +
                'Usage: .follow https://whatsapp.com/channel/CHANNEL_ID'
        }, { quoted: msg });
    }

    let inviteCode;

    try {
        const url = new URL(channelLink);

        if (
            !['whatsapp.com', 'www.whatsapp.com'].includes(
                url.hostname.toLowerCase()
            ) ||
            !url.pathname.includes('/channel/')
        ) {
            throw new Error('Invalid channel link');
        }

        inviteCode = url.pathname.split('/').filter(Boolean).pop();

        if (!inviteCode) {
            throw new Error('Missing invite code');
        }
    } catch {
        return conn.sendMessage(from, {
            text: '❌ Invalid channel link. Please provide a valid WhatsApp channel invite link.'
        }, { quoted: msg });
    }

    await conn.sendMessage(from, {
        text: `🚀 Starting follow process...\n> *powered by Sigma-TechX*`
    }, { quoted: msg });

    try {
        const info = await conn.newsletterMetadata(
            'invite',
            inviteCode
        );

        if (!info?.id) {
            throw new Error('Channel metadata not found');
        }

        const channelJid = String(info.id).endsWith('@newsletter')
            ? info.id
            : `${info.id}@newsletter`;

        // Collect all connected sessions (including current)
        const sessionList = Object.values(allSessions || {});
        const targets = sessionList.filter(s => s && s.isConnected && s.sock && typeof s.sock.newsletterFollow === 'function');

        // Always include current connection if not already in the list
        const currentAlready = targets.some(s => s.sock === conn);
        if (!currentAlready && typeof conn.newsletterFollow === 'function') {
            targets.unshift({ sock: conn, isConnected: true });
        }

        if (targets.length === 0) {
            targets.push({ sock: conn, isConnected: true });
        }

        let followedCount = 0;
        let failedCount = 0;

        for (const session of targets) {
            try {
                await session.sock.newsletterFollow(channelJid);
                followedCount++;
            } catch (e) {
                failedCount++;
                console.error('[Follow] Session follow failed:', e?.message || e);
            }
        }

        // Consume referrals only after a successful follow attempt.
        if (referralsToConsume.length === REQUIRED_REFERRALS) {
            consumeReferrals(
                sender,
                'follow',
                referralsToConsume
            );
        }

        await conn.sendMessage(from, {
            text: `✅ *Follow Successful*\n\n📣 Channel: ${info.name || inviteCode}\n> *powered by Sigma-TechX*`
        }, { quoted: msg });

    } catch (error) {
        console.error('[Follow] Failed:', error?.message || error);

        await conn.sendMessage(from, {
            text: `❌ Follow failed. Check the channel link and try again.\n> *powered by Sigma-TechX*`
        }, { quoted: msg });
    }
}

cmd({
    pattern: 'follow',
    desc: 'Follow a channel after 10 valid referrals.',
    category: 'premium',
    react: '🔒',
    filename: __filename
}, async (conn, from, msg, args) => {
    await followCommand(conn, from, msg, args);
});

// Adapter required by sigma/index.js command dispatcher.
const FOLLOW_HANDLERS = {
    follow: async (conn, from, msg, args = [], q, botInstance) => {
        try {
            let finalArgs = Array.isArray(args) && args.length ? args : [];
            if (!finalArgs.length && q) {
                finalArgs = String(q).trim().split(/\s+/).filter(Boolean);
            }
            const allSessions = (conn && conn.__allSessions) || (botInstance && botInstance.sessions) || {};
            return await followCommand(conn, from, msg, finalArgs, allSessions);
        } catch (error) {
            console.error('[Follow] Command handler error:', error?.message || error);
            return conn.sendMessage(from, {
                text: '❌ Follow command failed. Please check the channel link and try again.\n> *powered by Sigma-TechX*'
            }, { quoted: msg });
        }
    }
};

module.exports = {
    followCommand,
    FOLLOW_LOCK_MESSAGE,
    REQUIRED_REFERRALS,
    FOLLOW_HANDLERS,
    FOLLOW_COMMANDS: ['follow']
};
