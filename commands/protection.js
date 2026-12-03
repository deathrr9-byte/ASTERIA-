const fs = require('fs');
const path = require('path');
const pino = require('pino');
const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);

// 🔧 حماية ضد فشل الاستيراد — fallback من gifted-baileys إلى @whiskeysockets/baileys
let Baileys;
try { Baileys = require('gifted-baileys'); }
catch { Baileys = require('@whiskeysockets/baileys'); }
const { downloadMediaMessage, normalizeMessageContent, jidNormalizedUser } = Baileys;

// 🔧 نفس الشيء لـ gifted-btns
let sendInteractiveMessage;
try { ({ sendInteractiveMessage } = require('gifted-btns')); }
catch {
    sendInteractiveMessage = async () => {
        throw new Error('gifted-btns not installed');
    };
}

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';
const ZAKH = '⎈━━═☾• ❮❄️❯ •☽═━━⎈';

const DATA = path.join(__dirname, '../data');
fs.mkdirSync(DATA, { recursive: true });

// ============================================================
// 🔒 نظام عزل الجلسات — كل جلسة (accountId) لها حالة منفصلة
// ============================================================
const perAccount = new Map();          // accountId -> { warnings, vip, can, videoBuffer, punishmentText, paths, protection }
const groupCaches = new Map();         // accountId -> Map<jid, { data, time, fetching }>
const protectionCache = new Map();     // accountId -> { linkProtection, contactProtection }
const CACHE_TTL = 10 * 60 * 1000;

function getAccountId(sock, ownerNum = '') {
    try {
        const id = sock?.user?.id || '';
        const pn = id.split(':')[0].split('@')[0];
        if (pn && /^\d{5,}$/.test(pn)) return pn;
    } catch {}
    if (ownerNum && /^\d{5,}$/.test(ownerNum)) return ownerNum;
    return 'default';
}

function getGroupCache(accountId) {
    let c = groupCaches.get(accountId);
    if (!c) { c = new Map(); groupCaches.set(accountId, c); }
    return c;
}

function getAccount(sock, ownerNum = '') {
    const accountId = getAccountId(sock, ownerNum);
    let acc = perAccount.get(accountId);
    if (acc) return acc;

    acc = {
        accountId,
        paths: {
            video: path.join(DATA, `saved_video_${accountId}.mp4`),
            punishment: path.join(DATA, `custom_message_${accountId}.txt`),
            warnings: path.join(DATA, `warnings_${accountId}.json`),
            vip: path.join(DATA, `vip_list_${accountId}.json`),
            can: path.join(DATA, `can_list_${accountId}.json`)
        },
        warnings: {},
        vip: [],
        can: [],
        videoBuffer: null,
        punishmentText: null
    };

    // 🔧 Migration: نسخ الملفات المشتركة القديمة للجلسة الأولى فقط (مرة واحدة)
    if (perAccount.size === 0) {
        const migrate = (oldName, newPath) => {
            const oldPath = path.join(DATA, oldName);
            if (fs.existsSync(oldPath) && !fs.existsSync(newPath)) {
                try { fs.copyFileSync(oldPath, newPath); } catch {}
            }
        };
        migrate('saved_video.mp4', acc.paths.video);
        migrate('custom_message.txt', acc.paths.punishment);
        migrate('warnings.json', acc.paths.warnings);
        migrate('vip_list.json', acc.paths.vip);
        migrate('can_list.json', acc.paths.can);
    }

    // ضمان وجود الملفات
    const ensure = (p, def) => {
        if (!fs.existsSync(p)) { try { fs.writeFileSync(p, def, 'utf8'); } catch {} }
    };
    ensure(acc.paths.warnings, '{}');
    ensure(acc.paths.vip, '[]');
    ensure(acc.paths.can, '[]');

    // تحميل الذاكرة
    try { acc.warnings = JSON.parse(fs.readFileSync(acc.paths.warnings, 'utf8')) || {}; } catch { acc.warnings = {}; }
    try { const v = JSON.parse(fs.readFileSync(acc.paths.vip, 'utf8')); acc.vip = Array.isArray(v) ? v : []; } catch { acc.vip = []; }
    try { const c = JSON.parse(fs.readFileSync(acc.paths.can, 'utf8')); acc.can = Array.isArray(c) ? c : []; } catch { acc.can = []; }

    if (fs.existsSync(acc.paths.video)) {
        try { acc.videoBuffer = fs.readFileSync(acc.paths.video); } catch {}
    }
    if (fs.existsSync(acc.paths.punishment)) {
        try { acc.punishmentText = fs.readFileSync(acc.paths.punishment, 'utf8').trim(); } catch {}
    }

    perAccount.set(accountId, acc);
    return acc;
}

function getVipList(sock, ownerNum = '') { return getAccount(sock, ownerNum).vip; }
function saveVipList(sock, ownerNum, list) {
    const acc = getAccount(sock, ownerNum);
    acc.vip = list;
    try { fs.writeFileSync(acc.paths.vip, JSON.stringify(list, null, 2), 'utf8'); } catch {}
}

function getCanList(sock, ownerNum = '') { return getAccount(sock, ownerNum).can; }
function saveCanList(sock, ownerNum, list) {
    const acc = getAccount(sock, ownerNum);
    acc.can = list;
    try { fs.writeFileSync(acc.paths.can, JSON.stringify(list, null, 2), 'utf8'); } catch {}
}

function getWarnings(sock, ownerNum = '') { return getAccount(sock, ownerNum).warnings; }
function saveWarnings(sock, ownerNum, w) {
    const acc = getAccount(sock, ownerNum);
    acc.warnings = w;
    try { fs.writeFileSync(acc.paths.warnings, JSON.stringify(w, null, 2), 'utf8'); } catch {}
}

function getFastProtection(sock, ownerNum = '') {
    const accountId = getAccountId(sock, ownerNum);
    const cached = protectionCache.get(accountId);
    if (cached) return cached;
    // Fallback: قراءة من ملف الـ framework (قد يكون مشتركاً إذا كان framework كذلك)
    try {
        const p = JSON.parse(fs.readFileSync(path.join(DATA, 'protection.json'), 'utf8'));
        return { linkProtection: !!p.linkProtection, contactProtection: !!p.contactProtection };
    } catch {}
    return { linkProtection: false, contactProtection: false };
}

// ============================================================
// 🚀 getFastGroupMetadata — caching لكل جلسة + منع refresh مكرر
// ============================================================
async function getFastGroupMetadata(sock, jid, forceRefresh = false) {
    const accountId = getAccountId(sock);
    const cache = getGroupCache(accountId);
    const cached = cache.get(jid);

    if (!forceRefresh && cached) {
        // refresh في الخلفية فقط إذا مر نصف الـ TTL ولم يكن هناك طلب جاري
        if (Date.now() - cached.time > CACHE_TTL / 2 && !cached.fetching) {
            cached.fetching = true;
            sock.groupMetadata(jid)
                .then(d => cache.set(jid, { data: d, time: Date.now(), fetching: false }))
                .catch(() => { cached.fetching = false; });
        }
        return cached.data;
    }

    const data = await sock.groupMetadata(jid);
    cache.set(jid, { data, time: Date.now(), fetching: false });
    return data;
}

// ============================================================
// 🛠️ Helpers
// ============================================================
const decorated = (text) => {
    const full = `${ZAKH}\n${BOT_NAME}\n\n${text}\n\n${ZAKH}`;
    return full.split('\n').map(line => `> ${line}`).join('\n');
};

const contentOf = (msg) => normalizeMessageContent(msg.message) || msg.message || {};

async function resolveTargetIdentifiers(sock, msg, remoteJid, args) {
    const c = contentOf(msg);
    const ctx = c.extendedTextMessage?.contextInfo;
    let rawNum = null;

    if (ctx?.mentionedJid?.length) {
        rawNum = ctx.mentionedJid[0].split('@')[0].split(':')[0];
    } else if (ctx?.participantAlt) {
        rawNum = ctx.participantAlt.split('@')[0].split(':')[0];
    } else if (ctx?.participant) {
        rawNum = ctx.participant.split('@')[0].split(':')[0];
    } else if (!remoteJid.endsWith('@g.us')) {
        rawNum = remoteJid.split('@')[0].split(':')[0];
    } else if (args[0]) {
        const num = args[0].replace(/\D/g, '');
        if (num.length >= 6) rawNum = num;
    }

    if (!rawNum) return null;

    let primary = rawNum;
    const aliases = new Set([rawNum]);

    if (remoteJid.endsWith('@g.us')) {
        try {
            const meta = await getFastGroupMetadata(sock, remoteJid);
            const p = meta.participants.find(x => {
                const pId = (x.id || '').split('@')[0].split(':')[0];
                const pLid = (x.lid || '').split('@')[0].split(':')[0];
                return pId === rawNum || (pLid && pLid === rawNum);
            });
            if (p) {
                const pId = (p.id || '').split('@')[0].split(':')[0];
                const pLid = (p.lid || '').split('@')[0].split(':')[0];
                if (pId) { primary = pId; aliases.add(pId); }
                if (pLid) { aliases.add(pLid); }
            }
        } catch {}
    }

    return { primary, aliases: Array.from(aliases) };
}

function findZarfImage() {
    const candidates = [
        path.join(__dirname, '../zarf.jpg'),
        path.join(__dirname, '../zarf.png'),
        path.join(__dirname, '../zarf.jpeg'),
        path.join(process.cwd(), 'zarf.jpg'),
        path.join(process.cwd(), 'zarf.png')
    ];
    return candidates.find(p => fs.existsSync(p)) || null;
}

async function sendWithBotProfile(sock, jid, msg, text, mentions = [], ownerNum = '') {
    const botJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : (ownerNum ? `${ownerNum}@s.whatsapp.net` : null);
    let ppUrl = null;
    if (botJid) {
        try { ppUrl = await sock.profilePictureUrl(botJid, 'image'); } catch {}
    }

    if (ppUrl) {
        try {
            return await sock.sendMessage(jid, {
                image: { url: ppUrl }, caption: text, mentions
            }, { quoted: msg });
        } catch {}
    }

    const zarfPath = findZarfImage();
    if (zarfPath) {
        try {
            return await sock.sendMessage(jid, {
                image: fs.readFileSync(zarfPath), caption: text, mentions
            }, { quoted: msg });
        } catch {}
    }

    return sock.sendMessage(jid, { text, mentions }, { quoted: msg });
}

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

function hasLink(text) { return Boolean(text && LINK_REGEX.test(text)); }

function hasContact(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 8) return false;
    if (obj.contactMessage || obj.contactsArrayMessage) return true;
    if (typeof obj.vcard === 'string' && obj.vcard.includes('BEGIN:VCARD')) return true;
    return Object.values(obj).some(v => typeof v === 'object' && hasContact(v, depth + 1));
}

async function showProtection(sock, jid, msg, getProtection) {
    const accountId = getAccountId(sock);
    const p = getProtection();
    protectionCache.set(accountId, {
        linkProtection: !!p.linkProtection,
        contactProtection: !!p.contactProtection
    });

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
                    { header: 'Access', title: '👑 Owner Mode (SELF)', description: 'Restrict control to owner only (.self)', id: '.self' },
                    { header: 'VIP', title: '⭐ Add VIP User (.add)', description: 'Mention/Reply/DM to grant full bot access', id: '.add' },
                    { header: 'VIP', title: '📋 Show VIP List (.see)', description: 'View numbered VIP list with profile', id: '.see' },
                    { header: 'Admin Trust', title: '🛡️ Trust Admin Manager (.can)', description: 'Allow user to promote/demote admins', id: '.can' },
                    { header: 'Admin Trust', title: '📋 Show Trusted List (.see2)', description: 'View numbered trusted managers with profile', id: '.see2' }
                ]
            }]
        })
    }];

    return sendInteractiveMessage(sock, jid, {
        text: decorated(
            `_『 🛡️ VENAR PROTECTION SYSTEM 』_\n\n` +
            `🔗 _Anti-Link:_ *${linkState}*\n` +
            `👤 _Anti-Contact:_ *${contactState}*\n` +
            `🛡️ _Anti-Promote/Demote:_ *${linkState}*\n\n` +
            `🗑️ _Remove VIP:_ *.remove*\n` +
            `🗑️ _Remove Trusted:_ *.remove2*\n\n` +
            `_Select an option from the panel below._`
        ),
        footer: BOT_NAME,
        interactiveButtons: buttons
    }, { quoted: msg });
}

function sendPunishment(sock, jid, mentionJid, customText) {
    const acc = getAccount(sock);
    const text = customText || acc.punishmentText || '_Action taken for violating group protection rules._';
    const tasks = [];
    if (acc.videoBuffer) {
        tasks.push(sock.sendMessage(jid, { video: acc.videoBuffer, mimetype: 'video/mp4', ptv: true }).catch(() => {}));
    }
    tasks.push(sock.sendMessage(jid, { text: decorated(`_${text}_`), mentions: mentionJid ? [mentionJid] : [] }).catch(() => {}));
    return Promise.all(tasks);
}

// ============================================================
// 🎯 Main export — signature محفوظة كما هي
// ============================================================
module.exports = async (
    sock, msg, command, args, remoteJid, senderJid, isOwner,
    formatMsg, getAccess, saveAccess, getProtection, saveProtection, isAdmin = false, isVip = false, ownerNum = ''
) => {
    const jid = remoteJid;
    const access = getAccess();
    const allowed = isOwner || isVip || (access.mode === 'all' && isAdmin);
    if (!allowed) return;

    if (['sections', 'اقسام', 'أقسام', 'sec_protection', 'حماية', 'الحماية'].includes(command)) {
        return showProtection(sock, jid, msg, getProtection);
    }

    if (command === 'add') {
        if (!isOwner) return;
        const resolved = await resolveTargetIdentifiers(sock, msg, jid, args);
        if (!resolved) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ منشن الشخص أو رد على رسالته أو اكتب .add في الخاص لإضافته للقائمة المميزة._') }, { quoted: msg });
        }
        const list = getVipList(sock, ownerNum);
        const exists = list.some(n => resolved.aliases.includes(n));
        if (!exists) {
            list.push(resolved.primary);
            saveVipList(sock, ownerNum, list);
        }
        const savedNum = list.find(n => resolved.aliases.includes(n)) || resolved.primary;
        const index = list.indexOf(savedNum) + 1;
        return sock.sendMessage(jid, {
            text: decorated(`_⭐ تم إضافة @${savedNum} إلى القائمة المميزة بنجاح._\n_🔢 رقمه في القائمة:_ *${index}*`),
            mentions: [`${savedNum}@s.whatsapp.net`]
        }, { quoted: msg });
    }

    if (command === 'see') {
        const list = getVipList(sock, ownerNum);
        if (list.length === 0) {
            return sendWithBotProfile(sock, jid, msg, decorated('_📋 القائمة المميزة فارغة حالياً._'), [], ownerNum);
        }
        const lines = list.map((num, i) => `*${i + 1}.* @${num}`).join('\n');
        const mentions = list.map(num => `${num}@s.whatsapp.net`);
        return sendWithBotProfile(
            sock, jid, msg,
            decorated(`_⭐ قائمة الأشخاص المميزين (${list.length})_\n\n${lines}`),
            mentions, ownerNum
        );
    }

    if (command === 'remove') {
        if (!isOwner) return;
        const list = getVipList(sock, ownerNum);
        if (list.length === 0) {
            return sock.sendMessage(jid, { text: decorated('_📋 القائمة المميزة فارغة بالفعل._') }, { quoted: msg });
        }

        if (args[0] && /^\d+$/.test(args[0]) && Number(args[0]) >= 1 && Number(args[0]) <= list.length) {
            const removedNum = list[Number(args[0]) - 1];
            const updated = list.filter((_, idx) => idx !== Number(args[0]) - 1);
            saveVipList(sock, ownerNum, updated);
            return sock.sendMessage(jid, {
                text: decorated(`_🗑️ تم حذف @${removedNum} من القائمة المميزة بنجاح، ولم يعد يملك صلاحيات البوت._`),
                mentions: [`${removedNum}@s.whatsapp.net`]
            }, { quoted: msg });
        }

        const resolved = await resolveTargetIdentifiers(sock, msg, jid, args);
        if (!resolved || !list.some(n => resolved.aliases.includes(n))) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ الشخص غير موجود في القائمة المميزة. اكتب رقم ترتيبه (مثال: .remove 1) أو منشنه أو رد على رسالته._') }, { quoted: msg });
        }

        const removedNum = list.find(n => resolved.aliases.includes(n));
        saveVipList(sock, ownerNum, list.filter(n => !resolved.aliases.includes(n)));
        return sock.sendMessage(jid, {
            text: decorated(`_🗑️ تم حذف @${removedNum} من القائمة المميزة بنجاح، ولم يعد يملك صلاحيات البوت._`),
            mentions: [`${removedNum}@s.whatsapp.net`]
        }, { quoted: msg });
    }

    if (command === 'can') {
        if (!isOwner) return;
        const resolved = await resolveTargetIdentifiers(sock, msg, jid, args);
        if (!resolved) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ منشن الشخص أو رد على رسالته أو اكتب .can في الخاص لمنحه صلاحية رفع وسحب الإشراف._') }, { quoted: msg });
        }
        const list = getCanList(sock, ownerNum);
        const exists = list.some(n => resolved.aliases.includes(n));
        if (!exists) {
            list.push(resolved.primary);
            saveCanList(sock, ownerNum, list);
        }
        const savedNum = list.find(n => resolved.aliases.includes(n)) || resolved.primary;
        const index = list.indexOf(savedNum) + 1;
        return sock.sendMessage(jid, {
            text: decorated(`_🛡️ تم منح @${savedNum} صلاحية رفع وسحب الإشراف بنجاح._\n_🔢 رقمه في القائمة:_ *${index}*`),
            mentions: [`${savedNum}@s.whatsapp.net`]
        }, { quoted: msg });
    }

    if (command === 'see2') {
        const list = getCanList(sock, ownerNum);
        if (list.length === 0) {
            return sendWithBotProfile(sock, jid, msg, decorated('_📋 قائمة المصرح لهم برفع وسحب الإشراف فارغة حالياً._'), [], ownerNum);
        }
        const lines = list.map((num, i) => `*${i + 1}.* @${num}`).join('\n');
        const mentions = list.map(num => `${num}@s.whatsapp.net`);
        return sendWithBotProfile(
            sock, jid, msg,
            decorated(`_🛡️ قائمة المصرح لهم برفع وسحب الإشراف (${list.length})_\n\n${lines}`),
            mentions, ownerNum
        );
    }

    if (command === 'remove2') {
        if (!isOwner) return;
        const list = getCanList(sock, ownerNum);
        if (list.length === 0) {
            return sock.sendMessage(jid, { text: decorated('_📋 قائمة المصرح لهم برفع وسحب الإشراف فارغة بالفعل._') }, { quoted: msg });
        }

        if (args[0] && /^\d+$/.test(args[0]) && Number(args[0]) >= 1 && Number(args[0]) <= list.length) {
            const removedNum = list[Number(args[0]) - 1];
            const updated = list.filter((_, idx) => idx !== Number(args[0]) - 1);
            saveCanList(sock, ownerNum, updated);
            return sock.sendMessage(jid, {
                text: decorated(`_🗑️ تم حذف @${removedNum} من قائمة صلاحية الإشراف بنجاح._`),
                mentions: [`${removedNum}@s.whatsapp.net`]
            }, { quoted: msg });
        }

        const resolved = await resolveTargetIdentifiers(sock, msg, jid, args);
        if (!resolved || !list.some(n => resolved.aliases.includes(n))) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ الشخص غير موجود في قائمة صلاحية الإشراف. اكتب رقم ترتيبه (مثال: .remove2 1) أو منشنه أو رد على رسالته._') }, { quoted: msg });
        }

        const removedNum = list.find(n => resolved.aliases.includes(n));
        saveCanList(sock, ownerNum, list.filter(n => !resolved.aliases.includes(n)));
        return sock.sendMessage(jid, {
            text: decorated(`_🗑️ تم حذف @${removedNum} من قائمة صلاحية الإشراف بنجاح._`),
            mentions: [`${removedNum}@s.whatsapp.net`]
        }, { quoted: msg });
    }

    if (command === 'on' || command === 'off') {
        const enabled = command === 'on';
        const p = getProtection();
        p.linkProtection = enabled;
        p.contactProtection = enabled;
        saveProtection(p);
        protectionCache.set(getAccountId(sock, ownerNum), {
            linkProtection: enabled,
            contactProtection: enabled
        });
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
        const acc = getAccount(sock, ownerNum);
        fs.writeFileSync(acc.paths.punishment, value, 'utf8');
        acc.punishmentText = value;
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
            // 🔧 إصلاح: reuploadRequest لضمان تنزيل الفيديوهات القديمة
            const buffer = await downloadMediaMessage({
                key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant },
                message: quoted
            }, 'buffer', {}, {
                logger: pino({ level: 'silent' }),
                reuploadRequest: sock.updateMediaMessage
            });

            const acc = getAccount(sock, ownerNum);
            const rawVideo = path.join(DATA, `raw_video_${acc.accountId}.mp4`);
            fs.writeFileSync(rawVideo, buffer);

            // 🔧 إصلاح: فصل try/catch لـ ffmpeg عن unlink لتجنب إفساد الفيديو الجيد
            let ffmpegOk = false;
            try {
                await execAsync(
                    `ffmpeg -y -i "${rawVideo}" -vf "crop='min(iw,ih)':'min(iw,ih)',scale=240:240" -c:v libx264 -preset ultrafast -crf 30 -r 24 -c:a aac -b:a 64k -movflags +faststart "${acc.paths.video}"`,
                    { timeout: 20000 }
                );
                ffmpegOk = true;
            } catch {}

            if (ffmpegOk) {
                // حذف الملف الخام بعد نجاح ffmpeg
                try { if (fs.existsSync(rawVideo)) fs.unlinkSync(rawVideo); } catch {}
            } else {
                // fallback: استخدام الفيديو الخام لو فشل ffmpeg
                try { fs.renameSync(rawVideo, acc.paths.video); } catch {}
            }

            acc.videoBuffer = fs.readFileSync(acc.paths.video);
            return sock.sendMessage(jid, { text: decorated('_✅ Circle punishment video saved successfully._') }, { quoted: msg });
        } catch (e) {
            console.error('❌ [ved]', e.message);
            return sock.sendMessage(jid, { text: decorated('_❌ Failed to save video._') }, { quoted: msg });
        }
    }
};

// ============================================================
// 🔍 isVipUser — per-account
// ============================================================
module.exports.isVipUser = async (sock, remoteJid, phoneNum, altNum = '') => {
    const list = getVipList(sock);
    if (!list.length) return false;
    if ((phoneNum && list.includes(phoneNum)) || (altNum && list.includes(altNum))) return true;

    if (remoteJid && remoteJid.endsWith('@g.us')) {
        try {
            const meta = await getFastGroupMetadata(sock, remoteJid);
            const p = meta.participants.find(x => {
                const pId = (x.id || '').split('@')[0].split(':')[0];
                const pLid = (x.lid || '').split('@')[0].split(':')[0];
                return pId === phoneNum || pId === altNum || (pLid && (pLid === phoneNum || pLid === altNum));
            });
            if (p) {
                const pId = (p.id || '').split('@')[0].split(':')[0];
                const pLid = (p.lid || '').split('@')[0].split(':')[0];
                if ((pId && list.includes(pId)) || (pLid && list.includes(pLid))) return true;
            }
        } catch {}
    }
    return false;
};

// ============================================================
// 🛡️ handleAdminProtection — per-account + سرعة محسّنة
// ============================================================
module.exports.handleAdminProtection = async (sock, update, ownerPhone = '') => {
    try {
        const { id: jid, participants, action, author } = update;
        if (!jid || !jid.endsWith('@g.us')) return;
        if (action !== 'promote' && action !== 'demote') return;

        const p = getFastProtection(sock, ownerPhone);
        if (!p.linkProtection && !p.contactProtection) return;

        if (!author) return;
        const authorNum = author.split('@')[0].split(':')[0];
        const botIdNum = (sock.user?.id || '').split(':')[0].split('@')[0];
        const botLidNum = (sock.user?.lid || '').split(':')[0].split('@')[0];

        if (authorNum === botIdNum || authorNum === botLidNum || (ownerPhone && authorNum === ownerPhone)) return;

        const metadata = await getFastGroupMetadata(sock, jid, true);
        const canList = getCanList(sock, ownerPhone);

        const authorParticipant = metadata.participants.find(x => {
            const pId = (x.id || '').split('@')[0].split(':')[0];
            const pLid = (x.lid || '').split('@')[0].split(':')[0];
            return pId === authorNum || (pLid && pLid === authorNum);
        });
        const authorIds = [authorNum];
        if (authorParticipant?.id) authorIds.push(authorParticipant.id.split('@')[0].split(':')[0]);
        if (authorParticipant?.lid) authorIds.push(authorParticipant.lid.split('@')[0].split(':')[0]);

        if (authorIds.some(id => canList.includes(id))) return;

        const bot = metadata.participants.find(x => {
            const pNum = (x.id || '').split(':')[0].split('@')[0];
            const pLid = (x.lid || '').split(':')[0].split('@')[0];
            return (botIdNum && (pNum === botIdNum || pLid === botIdNum)) || (botLidNum && (pNum === botLidNum || pLid === botLidNum));
        });
        const botIsAdmin = bot?.admin === 'admin' || bot?.admin === 'superadmin';
        if (!botIsAdmin) return;

        const toDemote = new Set([author]);
        if (action === 'promote' && Array.isArray(participants)) {
            for (const target of participants) {
                const tNum = target.split('@')[0].split(':')[0];
                if (tNum !== botIdNum && tNum !== botLidNum) toDemote.add(target);
            }
        }

        try { await sock.groupParticipantsUpdate(jid, Array.from(toDemote), 'demote'); } catch {}

        const remainingAdmins = metadata.participants
            .filter(x => (x.admin === 'admin' || x.admin === 'superadmin') && !toDemote.has(x.id))
            .map(x => x.id);

        const adminTags = remainingAdmins.map(a => `@${a.split('@')[0].split(':')[0]}`).join(' ');
        const actionText = action === 'promote' ? 'رفع إشراف' : 'سحب إشراف';

        await sock.sendMessage(jid, {
            text: decorated(
                `_🚨 تنبيه أمني للمشرفين!_\n\n` +
                `_⚠️ هناك محاولة ${actionText} غير مصرح بها من قبل:_ @${authorNum}\n` +
                `_🛡️ تم سحب الإشراف تلقائياً دون طرد._\n\n` +
                (adminTags ? `_👮‍♂️ المشرفون:_ ${adminTags}` : '')
            ),
            mentions: [...remainingAdmins, author]
        });
    } catch {}
};

// ============================================================
// 🚨 handleAutoProtection — per-account + سرعة قصوى
// ============================================================
module.exports.handleAutoProtection = async (sock, msg, jid, senderJid, isOwner) => {
    try {
        if (!jid.endsWith('@g.us') || msg.key.fromMe || isOwner) return false;

        const p = getFastProtection(sock);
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
        // 🔧 إصلاح: إذا لم نجد المرسل في الـ cache، تخطى (آمن وسريع — يمنع punishment خاطئ)
        if (!sender) return false;
        if (sender.admin === 'admin' || sender.admin === 'superadmin') return false;

        const botIdNum = (sock.user?.id || '').split(':')[0].split('@')[0];
        const botLidNum = (sock.user?.lid || '').split(':')[0].split('@')[0];
        const bot = metadata.participants.find(x => {
            const pNum = (x.id || '').split(':')[0].split('@')[0];
            const pLid = (x.lid || '').split(':')[0].split('@')[0];
            return (botIdNum && (pNum === botIdNum || pLid === botIdNum)) || (botLidNum && (pNum === botLidNum || pLid === botLidNum));
        });
        const botIsAdmin = bot?.admin === 'admin' || bot?.admin === 'superadmin';
        const targetId = sender.id || senderJid;

        if (badContact) {
            // 🚀 كل الأوامر تُطلق بالتوازي — سرعة قصوى
            sock.sendMessage(jid, { delete: msg.key }).catch(() => {});
            if (botIsAdmin) {
                sock.groupSettingUpdate(jid, 'announcement').catch(() => {});
                if (targetId) sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {});
            }
            sendPunishment(sock, jid, targetId);
            return true;
        }

        if (badLink) {
            // حذف الرابط أولاً + حساب التحذير بالتوازي
            const deleteTask = sock.sendMessage(jid, { delete: msg.key }).catch(() => {});

            const warnings = getWarnings(sock);
            const key = `${jid}_${senderNum}`;
            warnings[key] = (warnings[key] || 0) + 1;
            const count = warnings[key];

            if (count < 3) {
                saveWarnings(sock, warnings);
                await deleteTask;
                sock.sendMessage(jid, {
                    text: decorated(`_⚠️ Warning (${count}/3)_\n\n_@${senderNum}, links are not allowed in this group._\n_You will be removed on the 3rd violation._`),
                    mentions: [targetId]
                }).catch(() => {});
            } else {
                delete warnings[key];
                saveWarnings(sock, warnings);
                await deleteTask;
                if (botIsAdmin && targetId) sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {});
                sendPunishment(sock, jid, targetId);
            }
            return true;
        }
        return false;
    } catch { return false; }
};
