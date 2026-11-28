const { jidNormalizedUser, areJidsSameUser } = require('@whiskeysockets/baileys');

// Fast group-metadata cache. The old version requested groupMetadata() for every
// admin check, and many group commands perform two checks (sender + bot). That
// could make the first command race/fail while the second one worked from WA's
// warmed metadata. Keep a tiny TTL cache and deduplicate simultaneous requests.
const META_TTL = 30000;
const metadataCache = new Map();
const metadataInflight = new Map();

async function getGroupMetadata(sock, chatId) {
    const now = Date.now();
    const cached = metadataCache.get(chatId);
    if (cached && (now - cached.time) < META_TTL) return cached.data;

    if (metadataInflight.has(chatId)) return metadataInflight.get(chatId);

    const request = (async () => {
        try {
            const data = await sock.groupMetadata(chatId);
            metadataCache.set(chatId, { time: Date.now(), data });
            return data;
        } finally {
            metadataInflight.delete(chatId);
        }
    })();

    metadataInflight.set(chatId, request);
    return request;
}

async function isAdmin(sock, chatId, senderId) {
    if (!chatId || !String(chatId).endsWith('@g.us')) return true;

    const target = jidNormalizedUser(senderId || '');
    if (!target) return false;

    // One short retry handles a transient first metadata request without making
    // users send the same group command twice.
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const groupMetadata = await getGroupMetadata(sock, chatId);
            const participants = Array.isArray(groupMetadata?.participants) ? groupMetadata.participants : [];
            const participant = participants.find(p => {
                const ids = [p?.id, p?.jid, p?.phoneNumber, p?.lid, p?.phoneNumberAlt, p?.idAlt].filter(Boolean);
                return ids.some(id => {
                    try { return jidNormalizedUser(id) === target || areJidsSameUser(id, target); }
                    catch (_) { return jidNormalizedUser(id) === target; }
                });
            });
            return !!participant?.admin && ['admin', 'superadmin'].includes(String(participant.admin));
        } catch (_) {
            if (attempt === 0) {
                await new Promise(resolve => setTimeout(resolve, 150));
                continue;
            }
            return false;
        }
    }
    return false;
}

// Optional cache invalidation hook for group membership/admin changes.
function clearGroupMetadata(chatId) {
    if (chatId) metadataCache.delete(chatId);
}

module.exports = { isAdmin, getGroupMetadata, clearGroupMetadata };
