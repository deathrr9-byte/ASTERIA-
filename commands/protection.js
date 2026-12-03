const fs = require('fs');
const path = require('path');
const pino = require('pino');
const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);
const { sendInteractiveMessage } = require('gifted-btns');
const { downloadMediaMessage, normalizeMessageContent, jidNormalizedUser } = require('gifted-baileys');

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';
const ZAKH = '⎈━━═☾• ❮❄️❯ •☽═━━⎈';

const DATA = path.join(__dirname, '../data');
const VIDEO = path.join(DATA, 'saved_video.mp4');
const PUNISHMENT = path.join(DATA, 'custom_message.txt');
const WARNINGS_FILE = path.join(DATA, 'warnings.json');
const PROT_FILE = path.join(DATA, 'protection.json');

fs.mkdirSync(DATA, { recursive: true });
if (!fs.existsSync(WARNINGS_FILE)) fs.writeFileSync(WARNINGS_FILE, '{}', 'utf8');

// كاش في الذاكرة لتجنب البطء الناتج عن قراءة الملفات وطلب بيانات المجموعة كل مرة
const groupCache = new Map(); // jid -> { data, time }
const CACHE_TTL = 5 * 60 * 1000; // 5 دقائق
let cachedProtection = null;
let cachedWarnings = null;
let cachedVideoBuffer = fs.existsSync(VIDEO) ? fs.readFileSync(VIDEO) : null;
let cachedPunishmentText = fs.existsSync(PUNISHMENT) ? fs.readFileSync(PUNISHMENT, 'utf8').trim() : null;

const decorated = (text) => `${ZAKH}\n${BOT_NAME}\n\n${text}\n\n${ZAKH}`;

function getWarnings() {
    if (!cachedWarnings) {
        try { cachedWarnings = JSON.parse(fs.readFileSync(WARNINGS_FILE, 'utf8')); } catch { cachedWarnings = {}; }
    }
    return cachedWarnings;
}

function saveWarnings(w) {
    cachedWarnings = w;
    fs.promises.writeFile(WARNINGS_FILE, JSON.stringify(w, null, 2), 'utf8').catch(() => {});
}

function getFastProtection() {
    if (!cachedProtection) {
        try { cachedProtection = JSON.parse(fs.readFileSync(PROT_FILE, 'utf8')); }
        catch { cachedProtection = { linkProtection: false, contactProtection: false }; }
    }
    return cachedProtection;
}

async function getFastGroupMetadata(sock, jid) {
    const cached = groupCache.get(jid);
    if (cached && (Date.now() - cached.time < CACHE_TTL)) return cached.data;
    const data = await sock.groupMetadata(jid);
    groupCache.set(jid, { data, time: Date.now() });
    return data;
}

const contentOf = (msg) => normalizeMessageContent(msg.message) || msg.message || {};

function extractAllText(c) {
    if (!c || c.stickerMessage) return '';
    return [
        c.conversation,
        c.extendedTextMessage?.text,
        c.extendedTextMessage?.matchedText,
        c.extendedTextMessage?.canonicalUrl,
        c.imageMessage?.caption,
        c.videoMessage?.caption,
        c.documentMessage?.caption
    ].filter(Boolean).join(' ');
}

const LINK_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+|chat\.whatsapp\.com\/[^\s]+|whatsapp\.com\/channel\/[^\s]+|wa\.me\/[^\s]+|t\.me\/[^\s]+|discord\.gg\/[^\s]+|bit\.ly\/[^\s]+|youtu\.be\/[^\s]+|(?:[a-z0-9-]+\.)+(?:com|net|org|io|me|co|info|xyz|tv|gg|ly|app|site|online|store|tech|shop|link|sa|ae|eg|ye|ma|iq|jo|kw|qa|om|bh|lb|sy|ps|dz|tn|ly|sd))\b/i;

function hasLink(text) {
    return Boolean(text && LINK_REGEX.test(text));
}

function hasContact(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 8) return false;
    if (obj.contactMessage || obj.contactsArrayMessage) return true;
    if (typeof obj.vcard === 'string' && obj.vcard.includes('BEGIN:VCARD')) return true;
    return Object.values(obj).some(v => typeof v === 'object' && hasContact(v, depth + 1));
}

async function showProtection(sock, jid, msg, getProtection) {
    const p = getProtection();
    cachedProtection = p;
    const linkState = p.linkProtection ? 'Active 🟢' : 'Disabled 🔴';
    const contactState = p.contactProtection ? 'Active 🟢' : 'Disabled 🔴';

    const buttons = [{
        name: 'single_select',
        buttonParamsJson: JSON.stringify({
            title: '🛡️ Protection Panel',
            sections: [{
                title: 'Protection & Access Controls',
                rows: [
                    { header: 'Enable', title: '🟢 Enable Full Protection', description: 'Anti-Link (3 warns) & Anti-Contact (.on)', id: '.on' },
                    { header: 'Disable', title: '🔴 Disable Full Protection', description: 'Turn off all protection (.off)', id: '.off' },
                    { header: 'Video', title: '🎬 Save Circle Video', description: 'Reply to a video with .ved', id: '.ved' },
                    { header: 'Message', title: '📝 Set Punishment Text', description: 'Use .mes followed by text', id: '.mes' },
                    { header: 'Access', title: '👥 Admins Mode (ALL)', description: 'Allow group admins to manage (.all)', id: '.all' },
                    { header: 'Access', title: '👑 Owner Mode (SELF)', description: 'Restrict control to owner only (.self)', id: '.self' }
                ]
            }]
        })
    }];

    return sendInteractiveMessage(sock, jid, {
        text: decorated(
            `_『 🛡️ VENAR PROTECTION SYSTEM 』_\n\n` +
            `🔗 _Anti-Link:_ *${linkState}*\n` +
            `👤 _Anti-Contact:_ *${contactState}*\n\n` +
            `_Select an option from the panel below._`
        ),
        footer: BOT_NAME,
        interactiveButtons: buttons
    }, { quoted: msg });
}

function sendPunishment(sock, jid, mentionJid, customText) {
    const text = customText || cachedPunishmentText || '_Action taken for violating group protection rules._';
    const tasks = [];
    if (cachedVideoBuffer) {
        tasks.push(sock.sendMessage(jid, { video: cachedVideoBuffer, mimetype: 'video/mp4', ptv: true }).catch(() => {}));
    }
    tasks.push(sock.sendMessage(jid, { text: decorated(`_${text}_`), mentions: mentionJid ? [mentionJid] : [] }).catch(() => {}));
    return Promise.all(tasks);
}

module.exports = async (
    sock, msg, command, args, remoteJid, senderJid, isOwner,
    formatMsg, getAccess, saveAccess, getProtection, saveProtection, isAdmin = false
) => {
    const jid = remoteJid;
    const access = getAccess();
    const allowed = isOwner || (access.mode === 'all' && isAdmin);
    if (!allowed) return;

    if (['sections', 'اقسام', 'أقسام', 'sec_protection', 'حماية', 'الحماية'].includes(command)) {
        return showProtection(sock, jid, msg, getProtection);
    }

    if (command === 'on' || command === 'off') {
        const enabled = command === 'on';
        const p = getProtection();
        p.linkProtection = enabled;
        p.contactProtection = enabled;
        saveProtection(p);
        cachedProtection = p;
        return sock.sendMessage(jid, {
            text: decorated(enabled
                ? '_🟢 Protection enabled: Anti-Link (3 warnings) & Anti-Contact (instant lock & kick)._'
                : '_🔴 Protection system has been disabled._')
        }, { quoted: msg });
    }

    if (command === 'all' || command === 'self') {
        if (!isOwner) return;
        access.mode = command;
        saveAccess(access);
        return sock.sendMessage(jid, {
            text: decorated(command === 'all'
                ? '_👥 ALL Mode enabled: Group admins can now use the bot._'
                : '_👑 SELF Mode enabled: Only the owner can use the bot._')
        }, { quoted: msg });
    }

    if (command === 'mes') {
        const value = args.join(' ').trim();
        if (!value) return sock.sendMessage(jid, { text: decorated('_⚠️ Usage: .mes <punishment text>_') }, { quoted: msg });
        fs.writeFileSync(PUNISHMENT, value, 'utf8');
        cachedPunishmentText = value;
        return sock.sendMessage(jid, { text: decorated('_✅ Punishment message saved successfully._') }, { quoted: msg });
    }

    if (command === 'ved') {
        const c = contentOf(msg);
        const ctx = c.extendedTextMessage?.contextInfo;
        const quoted = ctx?.quotedMessage;
        if (!quoted || !(normalizeMessageContent(quoted) || quoted).videoMessage) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ Reply to a video with .ved to save it._') }, { quoted: msg });
        }
        try {
            const buffer = await downloadMediaMessage({
                key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant },
                message: quoted
            }, 'buffer', {}, { logger: pino({ level: 'silent' }) });
            const rawVideo = path.join(DATA, 'raw_video.mp4');
            fs.writeFileSync(rawVideo, buffer);
            try {
                await execAsync(`ffmpeg -y -i "${rawVideo}" -vf "crop='min(iw,ih)':'min(iw,ih)',scale=360:360" -c:v libx264 -preset fast -c:a aac -movflags +faststart "${VIDEO}"`, { timeout: 30000 });
                if (fs.existsSync(rawVideo)) fs.unlinkSync(rawVideo);
            } catch { fs.renameSync(rawVideo, VIDEO); }
            cachedVideoBuffer = fs.readFileSync(VIDEO);
            return sock.sendMessage(jid, { text: decorated('_✅ Circle punishment video saved successfully._') }, { quoted: msg });
        } catch {
            return sock.sendMessage(jid, { text: decorated('_❌ Failed to save video._') }, { quoted: msg });
        }
    }
};

module.exports.handleAutoProtection = async (sock, msg, jid, senderJid, isOwner) => {
    try {
        if (!jid.endsWith('@g.us') || msg.key.fromMe || isOwner) return false;

        const p = getFastProtection();
        if (!p.linkProtection && !p.contactProtection) return false;

        const c = contentOf(msg);
        const badContact = p.contactProtection && hasContact(c);
        const badLink = !badContact && p.linkProtection && hasLink(extractAllText(c));
        if (!badLink && !badContact) return false;

        const metadata = await getFastGroupMetadata(sock, jid);
        const senderNum = senderJid.split('@')[0].split(':')[0];
        const sender = metadata.participants.find(x => {
            const xId = jidNormalizedUser(x.id || '');
            const xLid = jidNormalizedUser(x.lid || '');
            return xId === senderJid || xLid === senderJid || xId.split('@')[0] === senderNum || xLid.split('@')[0] === senderNum;
        });
        if (sender && (sender.admin === 'admin' || sender.admin === 'superadmin')) return false;

        const botIdNum = (sock.user?.id || '').split(':')[0].split('@')[0];
        const botLidNum = (sock.user?.lid || '').split(':')[0].split('@')[0];
        const bot = metadata.participants.find(x => {
            const pNum = (x.id || '').split(':')[0].split('@')[0];
            const pLid = (x.lid || '').split(':')[0].split('@')[0];
            return (botIdNum && (pNum === botIdNum || pLid === botIdNum)) || (botLidNum && (pNum === botLidNum || pLid === botLidNum));
        });
        const botIsAdmin = bot?.admin === 'admin' || bot?.admin === 'superadmin';
        const targetId = sender?.id || senderJid;

        if (badContact) {
            // تنفيذ الحذف والقفل والطرد في نفس اللحظة بالتوازي
            const actions = [sock.sendMessage(jid, { delete: msg.key }).catch(() => {})];
            if (botIsAdmin) {
                actions.push(sock.groupSettingUpdate(jid, 'announcement').catch(() => {}));
                if (targetId) actions.push(sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {}));
            }
            await Promise.all(actions);
            sendPunishment(sock, jid, targetId); // إرسال العقوبة بدون تعطيل الحذف والطرد
            return true;
        }

        if (badLink) {
            const warnings = getWarnings();
            const key = `${jid}_${senderNum}`;
            warnings[key] = (warnings[key] || 0) + 1;
            const count = warnings[key];

            if (count < 3) {
                saveWarnings(warnings);
                await Promise.all([
                    sock.sendMessage(jid, { delete: msg.key }).catch(() => {}),
                    sock.sendMessage(jid, {
                        text: decorated(`_⚠️ Warning (${count}/3)_\n\n_@${senderNum}, links are not allowed in this group._\n_You will be removed on the 3rd violation._`),
                        mentions: [targetId]
                    }).catch(() => {})
                ]);
            } else {
                delete warnings[key];
                saveWarnings(warnings);
                const actions = [sock.sendMessage(jid, { delete: msg.key }).catch(() => {})];
                if (botIsAdmin && targetId) actions.push(sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {}));
                await Promise.all(actions);
                sendPunishment(sock, jid, targetId);
            }
            return true;
        }
        return false;
    } catch { return false; }
};
