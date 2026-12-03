const fs = require('fs');
const path = require('path');
const pino = require('pino');
const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);

let Baileys;
try { Baileys = require('gifted-baileys'); }
catch { Baileys = require('@whiskeysockets/baileys'); }
const { downloadMediaMessage, normalizeMessageContent, jidNormalizedUser } = Baileys;

let sendInteractiveMessage = null;
try { ({ sendInteractiveMessage } = require('gifted-btns')); } catch {}

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';
const ZAKH = '⎈━━═☾• ❮❄️❯ •☽═━━⎈';
const DATA = path.join(__dirname, '../data');
fs.mkdirSync(DATA, { recursive: true });

// ============ عزل الجلسات ============
const perAccount = new Map();
const groupCaches = new Map();
const protectionCaches = new Map();
const CACHE_TTL = 10 * 60 * 1000;

function accountId(sock, ownerNum = '') {
    const id = (sock?.user?.id || '').split(':')[0].split('@')[0];
    if (id && /^\d{5,}$/.test(id)) return id;
    if (ownerNum && /^\d{5,}$/.test(ownerNum)) return ownerNum;
    return 'default';
}

function getAcc(sock, ownerNum = '') {
    const aid = accountId(sock, ownerNum);
    let a = perAccount.get(aid);
    if (a) return a;
    a = {
        aid,
        paths: {
            video: path.join(DATA, `saved_video_${aid}.mp4`),
            punish: path.join(DATA, `custom_message_${aid}.txt`),
            warnings: path.join(DATA, `warnings_${aid}.json`),
            vip: path.join(DATA, `vip_list_${aid}.json`),
            can: path.join(DATA, `can_list_${aid}.json`),
            access: path.join(DATA, `access_${aid}.json`),
            prot: path.join(DATA, `protection_${aid}.json`)
        },
        warnings: {}, vip: [], can: [], videoBuffer: null, punishmentText: null
    };
    // migration من الملفات القديمة (لأول جلسة فقط)
    if (perAccount.size === 0) {
        const mig = (old, neu) => {
            const op = path.join(DATA, old);
            if (fs.existsSync(op) && !fs.existsSync(neu)) { try { fs.copyFileSync(op, neu); } catch {} }
        };
        mig('saved_video.mp4', a.paths.video);
        mig('custom_message.txt', a.paths.punish);
        mig('warnings.json', a.paths.warnings);
        mig('vip_list.json', a.paths.vip);
        mig('can_list.json', a.paths.can);
        mig('protection.json', a.paths.prot);
    }
    const ensure = (p, def) => { if (!fs.existsSync(p)) { try { fs.writeFileSync(p, def, 'utf8'); } catch {} } };
    ensure(a.paths.warnings, '{}');
    ensure(a.paths.vip, '[]');
    ensure(a.paths.can, '[]');
    ensure(a.paths.access, '{"mode":"self"}');
    ensure(a.paths.prot, '{"linkProtection":false,"contactProtection":false}');
    try { a.warnings = JSON.parse(fs.readFileSync(a.paths.warnings, 'utf8')) || {}; } catch { a.warnings = {}; }
    try { const v = JSON.parse(fs.readFileSync(a.paths.vip, 'utf8')); a.vip = Array.isArray(v) ? v : []; } catch { a.vip = []; }
    try { const c = JSON.parse(fs.readFileSync(a.paths.can, 'utf8')); a.can = Array.isArray(c) ? c : []; } catch { a.can = []; }
    if (fs.existsSync(a.paths.video)) { try { a.videoBuffer = fs.readFileSync(a.paths.video); } catch {} }
    if (fs.existsSync(a.paths.punish)) { try { a.punishmentText = fs.readFileSync(a.paths.punish, 'utf8').trim(); } catch {} }
    perAccount.set(aid, a);
    return a;
}

function getProtection(sock, ownerNum = '') {
    const aid = accountId(sock, ownerNum);
    const c = protectionCaches.get(aid);
    if (c) return c;
    try {
        const p = JSON.parse(fs.readFileSync(path.join(DATA, `protection_${aid}.json`), 'utf8'));
        const v = { linkProtection: !!p.linkProtection, contactProtection: !!p.contactProtection };
        protectionCaches.set(aid, v);
        return v;
    } catch { return { linkProtection: false, contactProtection: false }; }
}
function saveProtection(sock, ownerNum, p) {
    const aid = accountId(sock, ownerNum);
    protectionCaches.set(aid, { linkProtection: !!p.linkProtection, contactProtection: !!p.contactProtection });
    try { fs.writeFileSync(path.join(DATA, `protection_${aid}.json`), JSON.stringify(protectionCaches.get(aid), null, 2), 'utf8'); } catch {}
}
function getAccess(sock, ownerNum = '') {
    const aid = accountId(sock, ownerNum);
    try { return JSON.parse(fs.readFileSync(path.join(DATA, `access_${aid}.json`), 'utf8')) || { mode: 'self' }; }
    catch { return { mode: 'self' }; }
}
function saveAccess(sock, ownerNum, acc) {
    const aid = accountId(sock, ownerNum);
    try { fs.writeFileSync(path.join(DATA, `access_${aid}.json`), JSON.stringify(acc, null, 2), 'utf8'); } catch {}
}

function getGroupCache(aid) {
    let c = groupCaches.get(aid); if (!c) { c = new Map(); groupCaches.set(aid, c); } return c;
}
async function getFastGroupMetadata(sock, jid, forceRefresh = false) {
    const aid = accountId(sock);
    const cache = getGroupCache(aid);
    const c = cache.get(jid);
    if (!forceRefresh && c) {
        if (Date.now() - c.time > CACHE_TTL / 2 && !c.fetching) {
            c.fetching = true;
            sock.groupMetadata(jid).then(d => cache.set(jid, { data: d, time: Date.now(), fetching: false })).catch(() => { c.fetching = false; });
        }
        return c.data;
    }
    const data = await sock.groupMetadata(jid);
    cache.set(jid, { data, time: Date.now(), fetching: false });
    return data;
}

const decorated = (t) => `${ZAKH}\n${BOT_NAME}\n\n${t}\n\n${ZAKH}`.split('\n').map(l => `> ${l}`).join('\n');
const contentOf = (msg) => normalizeMessageContent(msg.message) || msg.message || {};

const LINK_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+|chat\.whatsapp\.com\/[^\s]+|whatsapp\.com\/channel\/[^\s]+|wa\.me\/[^\s]+|t\.me\/[^\s]+|discord\.gg\/[^\s]+|bit\.ly\/[^\s]+|youtu\.be\/[^\s]+|(?:[a-z0-9-]+\.)+(?:com|net|org|io|me|co|info|xyz|tv|gg|ly|app|site|online|store|tech|shop|link|sa|ae|eg|ye|ma|iq|jo|kw|qa|om|bh|lb|sy|ps|dz|tn|ly|sd))\b/i;
const hasLink = (t) => Boolean(t && LINK_REGEX.test(t));

function extractAllText(c) {
    if (!c || c.stickerMessage) return '';
    return [c.conversation, c.extendedTextMessage?.text, c.extendedTextMessage?.matchedText,
        c.extendedTextMessage?.canonicalUrl, c.imageMessage?.caption, c.videoMessage?.caption,
        c.documentMessage?.caption].filter(Boolean).join(' ');
}
function hasContact(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 8) return false;
    if (obj.contactMessage || obj.contactsArrayMessage) return true;
    if (typeof obj.vcard === 'string' && obj.vcard.includes('BEGIN:VCARD')) return true;
    return Object.values(obj).some(v => typeof v === 'object' && hasContact(v, depth + 1));
}

async function resolveTarget(sock, msg, remoteJid, args) {
    const c = contentOf(msg);
    const ctx = c.extendedTextMessage?.contextInfo;
    let raw = null;
    if (ctx?.mentionedJid?.length) raw = ctx.mentionedJid[0].split('@')[0].split(':')[0];
    else if (ctx?.participantAlt) raw = ctx.participantAlt.split('@')[0].split(':')[0];
    else if (ctx?.participant) raw = ctx.participant.split('@')[0].split(':')[0];
    else if (!remoteJid.endsWith('@g.us')) raw = remoteJid.split('@')[0].split(':')[0];
    else if (args[0]) { const n = args[0].replace(/\D/g, ''); if (n.length >= 6) raw = n; }
    if (!raw) return null;
    let primary = raw; const aliases = new Set([raw]);
    if (remoteJid.endsWith('@g.us')) {
        try {
            const meta = await getFastGroupMetadata(sock, remoteJid);
            const p = meta.participants.find(x => {
                const pi = (x.id || '').split('@')[0].split(':')[0];
                const pl = (x.lid || '').split('@')[0].split(':')[0];
                return pi === raw || (pl && pl === raw);
            });
            if (p) {
                const pi = (p.id || '').split('@')[0].split(':')[0];
                const pl = (p.lid || '').split('@')[0].split(':')[0];
                if (pi) { primary = pi; aliases.add(pi); }
                if (pl) aliases.add(pl);
            }
        } catch {}
    }
    return { primary, aliases: Array.from(aliases) };
}

async function isVipUserInternal(sock, remoteJid, phoneNum, altNum = '', ownerNum = '') {
    const acc = getAcc(sock, ownerNum);
    const list = acc.vip;
    if (!list.length) return false;
    if ((phoneNum && list.includes(phoneNum)) || (altNum && list.includes(altNum))) return true;
    if (remoteJid?.endsWith('@g.us')) {
        try {
            const meta = await getFastGroupMetadata(sock, remoteJid);
            const p = meta.participants.find(x => {
                const pi = (x.id || '').split('@')[0].split(':')[0];
                const pl = (x.lid || '').split('@')[0].split(':')[0];
                return pi === phoneNum || pi === altNum || (pl && (pl === phoneNum || pl === altNum));
            });
            if (p) {
                const pi = (p.id || '').split('@')[0].split(':')[0];
                const pl = (p.lid || '').split('@')[0].split(':')[0];
                if ((pi && list.includes(pi)) || (pl && list.includes(pl))) return true;
            }
        } catch {}
    }
    return false;
}

function getZarfImage() {
    const paths = [path.join(__dirname, '../zarf.jpg'), path.join(__dirname, '../zarf.png'),
        path.join(__dirname, '../zarf.jpeg'), path.join(process.cwd(), 'zarf.jpg')];
    for (const p of paths) if (fs.existsSync(p)) { try { return fs.readFileSync(p); } catch {} }
    return null;
}

async function sendWithProfile(sock, jid, msg, text, mentions = []) {
    const botJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
    let pp = null;
    if (botJid) { try { pp = await sock.profilePictureUrl(botJid, 'image'); } catch {} }
    if (pp) { try { return await sock.sendMessage(jid, { image: { url: pp }, caption: text, mentions }, { quoted: msg }); } catch {} }
    const zi = getZarfImage();
    if (zi) { try { return await sock.sendMessage(jid, { image: zi, caption: text, mentions }, { quoted: msg }); } catch {} }
    return sock.sendMessage(jid, { text, mentions }, { quoted: msg });
}

function sendPunishment(sock, jid, mentionJid, ownerNum = '') {
    const acc = getAcc(sock, ownerNum);
    const text = acc.punishmentText || '_Action taken for violating group protection rules._';
    const tasks = [];
    if (acc.videoBuffer) tasks.push(sock.sendMessage(jid, { video: acc.videoBuffer, mimetype: 'video/mp4', ptv: true }).catch(() => {}));
    tasks.push(sock.sendMessage(jid, { text: decorated(`_${text}_`), mentions: mentionJid ? [mentionJid] : [] }).catch(() => {}));
    return Promise.all(tasks);
}

async function showProtection(sock, jid, msg, ownerNum) {
    const p = getProtection(sock, ownerNum);
    const ls = p.linkProtection ? 'Active 🟢' : 'Disabled 🔴';
    const cs = p.contactProtection ? 'Active 🟢' : 'Disabled 🔴';
    const buttons = [{
        name: 'single_select',
        buttonParamsJson: JSON.stringify({
            title: '🛡️ Protection Panel',
            sections: [{
                title: 'Protection & Access Controls',
                rows: [
                    { header: 'Enable', title: '🟢 Enable Full Protection', description: 'Anti-Link & Anti-Contact', id: '.on' },
                    { header: 'Disable', title: '🔴 Disable Full Protection', description: 'Turn off all protection', id: '.off' },
                    { header: 'Video', title: '🎬 Save Circle Video', description: 'Reply to a video with .ved', id: '.ved' },
                    { header: 'Message', title: '📝 Set Punishment Text', description: 'Use .mes followed by text', id: '.mes' },
                    { header: 'Access', title: '👥 Admins Mode (.all)', description: 'Allow group admins', id: '.all' },
                    { header: 'Access', title: '👑 Owner Mode (.self)', description: 'Restrict to owner only', id: '.self' },
                    { header: 'VIP', title: '⭐ Add VIP (.add)', description: 'Mention/Reply/DM to grant access', id: '.add' },
                    { header: 'VIP', title: '📋 Show VIP List (.vip)', description: 'View VIP list', id: '.vip' },
                    { header: 'Trust', title: '🛡️ Trust Admin Manager (.can)', description: 'Allow promote/demote', id: '.can' },
                    { header: 'Trust', title: '📋 Show Trusted List (.trusted)', description: 'View trusted list', id: '.trusted' }
                ]
            }]
        })
    }];
    const text = decorated(
        `_『 🛡️ VENAR PROTECTION SYSTEM 』_\n\n` +
        `🔗 _Anti-Link:_ *${ls}*\n👤 _Anti-Contact:_ *${cs}*\n🛡️ _Anti-Promote/Demote:_ *${ls}*\n\n` +
        `🗑️ _Remove VIP:_ *.remove*\n🗑️ _Remove Trusted:_ *.remove2*\n\n_Select an option below._`
    );
    if (!sendInteractiveMessage) return sock.sendMessage(jid, { text }, { quoted: msg });
    try {
        return await sendInteractiveMessage(sock, jid, { text, footer: BOT_NAME, interactiveButtons: buttons }, { quoted: msg });
    } catch {
        return sock.sendMessage(jid, { text }, { quoted: msg });
    }
}

// ============ Router ============
async function routeProtection(sock, msg, cmdName, args, jid, sender, text) {
    const botPhone = (sock.user?.id || '').split(':')[0].split('@')[0] || '';
    const senderPhone = sender.split('@')[0].split(':')[0];
    const isOwner = msg.key.fromMe || senderPhone === botPhone;
    const isVip = await isVipUserInternal(sock, jid, senderPhone, '', botPhone);
    
    let isAdmin = false;
    if (jid.endsWith('@g.us')) {
        try {
            const meta = await getFastGroupMetadata(sock, jid);
            const p = meta.participants.find(x => {
                const pi = (x.id || '').split('@')[0].split(':')[0];
                const pl = (x.lid || '').split('@')[0].split(':')[0];
                return pi === senderPhone || (pl && pl === senderPhone);
            });
            isAdmin = p?.admin === 'admin' || p?.admin === 'superadmin';
        } catch {}
    }
    
    const access = getAccess(sock, botPhone);
    const allowed = isOwner || isVip || (access.mode === 'all' && isAdmin);
    if (!allowed) return;

    if (['sections', 'اقسام', 'أقسام', 'sec_protection', 'حماية', 'الحماية'].includes(cmdName)) {
        return showProtection(sock, jid, msg, botPhone);
    }
    if (cmdName === 'add') {
        if (!isOwner) return;
        const r = await resolveTarget(sock, msg, jid, args);
        if (!r) return sock.sendMessage(jid, { text: decorated('_⚠️ منشن الشخص أو رد على رسالته._') }, { quoted: msg });
        const acc = getAcc(sock, botPhone);
        if (!acc.vip.some(n => r.aliases.includes(n))) { acc.vip.push(r.primary); try { fs.writeFileSync(acc.paths.vip, JSON.stringify(acc.vip, null, 2), 'utf8'); } catch {} }
        const saved = acc.vip.find(n => r.aliases.includes(n)) || r.primary;
        return sock.sendMessage(jid, { text: decorated(`_⭐ تم إضافة @${saved} للقائمة المميزة._\n_🔢 الترتيب:_ *${acc.vip.indexOf(saved) + 1}*`), mentions: [`${saved}@s.whatsapp.net`] }, { quoted: msg });
    }
    if (cmdName === 'vip') {
        const list = getAcc(sock, botPhone).vip;
        if (!list.length) return sendWithProfile(sock, jid, msg, decorated('_📋 القائمة المميزة فارغة._'));
        const lines = list.map((n, i) => `*${i + 1}.* @${n}`).join('\n');
        return sendWithProfile(sock, jid, msg, decorated(`_⭐ القائمة المميزة (${list.length})_\n\n${lines}`), list.map(n => `${n}@s.whatsapp.net`));
    }
    if (cmdName === 'remove') {
        if (!isOwner) return;
        const acc = getAcc(sock, botPhone);
        const list = acc.vip;
        if (!list.length) return sock.sendMessage(jid, { text: decorated('_📋 القائمة فارغة._') }, { quoted: msg });
        if (args[0] && /^\d+$/.test(args[0]) && +args[0] >= 1 && +args[0] <= list.length) {
            const removed = list[+args[0] - 1];
            acc.vip = list.filter((_, i) => i !== +args[0] - 1);
            try { fs.writeFileSync(acc.paths.vip, JSON.stringify(acc.vip, null, 2), 'utf8'); } catch {}
            return sock.sendMessage(jid, { text: decorated(`_🗑️ حُذف @${removed}._`), mentions: [`${removed}@s.whatsapp.net`] }, { quoted: msg });
        }
        const r = await resolveTarget(sock, msg, jid, args);
        if (!r || !list.some(n => r.aliases.includes(n))) return sock.sendMessage(jid, { text: decorated('_⚠️ غير موجود. اكتب رقم الترتيب أو منشن._') }, { quoted: msg });
        const removed = list.find(n => r.aliases.includes(n));
        acc.vip = list.filter(n => !r.aliases.includes(n));
        try { fs.writeFileSync(acc.paths.vip, JSON.stringify(acc.vip, null, 2), 'utf8'); } catch {}
        return sock.sendMessage(jid, { text: decorated(`_🗑️ حُذف @${removed}._`), mentions: [`${removed}@s.whatsapp.net`] }, { quoted: msg });
    }
    if (cmdName === 'can') {
        if (!isOwner) return;
        const r = await resolveTarget(sock, msg, jid, args);
        if (!r) return sock.sendMessage(jid, { text: decorated('_⚠️ منشن الشخص أو رد على رسالته._') }, { quoted: msg });
        const acc = getAcc(sock, botPhone);
        if (!acc.can.some(n => r.aliases.includes(n))) { acc.can.push(r.primary); try { fs.writeFileSync(acc.paths.can, JSON.stringify(acc.can, null, 2), 'utf8'); } catch {} }
        const saved = acc.can.find(n => r.aliases.includes(n)) || r.primary;
        return sock.sendMessage(jid, { text: decorated(`_🛡️ تم منح @${saved} صلاحية الإشراف._\n_🔢 الترتيب:_ *${acc.can.indexOf(saved) + 1}*`), mentions: [`${saved}@s.whatsapp.net`] }, { quoted: msg });
    }
    if (cmdName === 'trusted') {
        const list = getAcc(sock, botPhone).can;
        if (!list.length) return sendWithProfile(sock, jid, msg, decorated('_📋 قائمة الإشراف فارغة._'));
        const lines = list.map((n, i) => `*${i + 1}.* @${n}`).join('\n');
        return sendWithProfile(sock, jid, msg, decorated(`_🛡️ قائمة الإشراف (${list.length})_\n\n${lines}`), list.map(n => `${n}@s.whatsapp.net`));
    }
    if (cmdName === 'remove2') {
        if (!isOwner) return;
        const acc = getAcc(sock, botPhone);
        const list = acc.can;
        if (!list.length) return sock.sendMessage(jid, { text: decorated('_📋 القائمة فارغة._') }, { quoted: msg });
        if (args[0] && /^\d+$/.test(args[0]) && +args[0] >= 1 && +args[0] <= list.length) {
            const removed = list[+args[0] - 1];
            acc.can = list.filter((_, i) => i !== +args[0] - 1);
            try { fs.writeFileSync(acc.paths.can, JSON.stringify(acc.can, null, 2), 'utf8'); } catch {}
            return sock.sendMessage(jid, { text: decorated(`_🗑️ حُذف @${removed}._`), mentions: [`${removed}@s.whatsapp.net`] }, { quoted: msg });
        }
        const r = await resolveTarget(sock, msg, jid, args);
        if (!r || !list.some(n => r.aliases.includes(n))) return sock.sendMessage(jid, { text: decorated('_⚠️ غير موجود._') }, { quoted: msg });
        const removed = list.find(n => r.aliases.includes(n));
        acc.can = list.filter(n => !r.aliases.includes(n));
        try { fs.writeFileSync(acc.paths.can, JSON.stringify(acc.can, null, 2), 'utf8'); } catch {}
        return sock.sendMessage(jid, { text: decorated(`_🗑️ حُذف @${removed}._`), mentions: [`${removed}@s.whatsapp.net`] }, { quoted: msg });
    }
    if (cmdName === 'on' || cmdName === 'off') {
        const enabled = cmdName === 'on';
        const p = getProtection(sock, botPhone);
        p.linkProtection = enabled; p.contactProtection = enabled;
        saveProtection(sock, botPhone, p);
        return sock.sendMessage(jid, { text: decorated(enabled ? '_🟢 Protection enabled._' : '_🔴 Protection disabled._') }, { quoted: msg });
    }
    if (cmdName === 'all' || cmdName === 'self') {
        if (!isOwner) return;
        const a = getAccess(sock, botPhone); a.mode = cmdName;
        saveAccess(sock, botPhone, a);
        return sock.sendMessage(jid, { text: decorated(cmdName === 'all' ? '_👥 ALL mode._' : '_👑 SELF mode._') }, { quoted: msg });
    }
    if (cmdName === 'mes') {
        const val = args.join(' ').trim();
        if (!val) return sock.sendMessage(jid, { text: decorated('_⚠️ Usage: .mes <text>_') }, { quoted: msg });
        const acc = getAcc(sock, botPhone);
        try { fs.writeFileSync(acc.paths.punish, val, 'utf8'); } catch {}
        acc.punishmentText = val;
        return sock.sendMessage(jid, { text: decorated('_✅ Punishment text saved._') }, { quoted: msg });
    }
    if (cmdName === 'ved') {
        const c = contentOf(msg);
        const ctx = c.extendedTextMessage?.contextInfo;
        const quoted = ctx?.quotedMessage;
        if (!quoted || !(normalizeMessageContent(quoted) || quoted).videoMessage)
            return sock.sendMessage(jid, { text: decorated('_⚠️ Reply to a video with .ved._') }, { quoted: msg });
        try {
            const buffer = await downloadMediaMessage(
                { key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant }, message: quoted },
                'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage });
            const acc = getAcc(sock, botPhone);
            const raw = path.join(DATA, `raw_${acc.aid}.mp4`);
            fs.writeFileSync(raw, buffer);
            let ok = false;
            try {
                await execAsync(`ffmpeg -y -i "${raw}" -vf "crop='min(iw,ih)':'min(iw,ih)',scale=240:240" -c:v libx264 -preset ultrafast -crf 30 -r 24 -c:a aac -b:a 64k -movflags +faststart "${acc.paths.video}"`, { timeout: 20000 });
                ok = true;
            } catch {}
            if (ok) { try { if (fs.existsSync(raw)) fs.unlinkSync(raw); } catch {} }
            else { try { fs.renameSync(raw, acc.paths.video); } catch {} }
            acc.videoBuffer = fs.readFileSync(acc.paths.video);
            return sock.sendMessage(jid, { text: decorated('_✅ Circle video saved._') }, { quoted: msg });
        } catch (e) {
            console.error('❌ [ved]', e.message);
            return sock.sendMessage(jid, { text: decorated('_❌ Failed to save video._') }, { quoted: msg });
        }
    }
}

// ============ Module export ============
const cmdModule = {
    name: 'on',
    aliases: ['off', 'add', 'remove', 'can', 'remove2', 'all', 'self', 'mes', 'ved',
              'sections', 'vip', 'trusted', 'حماية', 'الحماية', 'اقسام', 'أقسام'],
    execute: async ({ sock, msg, from, sender, args, text }) => {
        const cmdName = (text || '').slice(1).trim().split(/\s+/)[0].toLowerCase();
        try {
            return await routeProtection(sock, msg, cmdName, args || [], from, sender, text || '');
        } catch (e) {
            console.error('❌ [protection]', e.message);
        }
    }
};

cmdModule.isVipUser = async (sock, remoteJid, phoneNum, altNum = '', ownerNum = '') =>
    isVipUserInternal(sock, remoteJid, phoneNum, altNum, ownerNum);

// ============ Admin protection (يُستدعى من bot.js) ============
cmdModule.handleAdminProtection = async (sock, update, ownerPhone = '') => {
    try {
        const { id: jid, participants, action, author } = update;
        if (!jid?.endsWith('@g.us')) return;
        if (action !== 'promote' && action !== 'demote') return;
        const p = getProtection(sock, ownerPhone);
        if (!p.linkProtection && !p.contactProtection) return;
        if (!author) return;
        const authorNum = author.split('@')[0].split(':')[0];
        const botId = (sock.user?.id || '').split(':')[0].split('@')[0];
        const botLid = (sock.user?.lid || '').split(':')[0].split('@')[0];
        if (authorNum === botId || authorNum === botLid || (ownerPhone && authorNum === ownerPhone)) return;
        const meta = await getFastGroupMetadata(sock, jid, true);
        const canList = getAcc(sock, ownerPhone).can;
        const authorP = meta.participants.find(x => {
            const pi = (x.id || '').split('@')[0].split(':')[0];
            const pl = (x.lid || '').split('@')[0].split(':')[0];
            return pi === authorNum || (pl && pl === authorNum);
        });
        const authorIds = [authorNum];
        if (authorP?.id) authorIds.push(authorP.id.split('@')[0].split(':')[0]);
        if (authorP?.lid) authorIds.push(authorP.lid.split('@')[0].split(':')[0]);
        if (authorIds.some(id => canList.includes(id))) return;
        const bot = meta.participants.find(x => {
            const pn = (x.id || '').split(':')[0].split('@')[0];
            const pl = (x.lid || '').split(':')[0].split('@')[0];
            return (botId && (pn === botId || pl === botId)) || (botLid && (pn === botLid || pl === botLid));
        });
        if (bot?.admin !== 'admin' && bot?.admin !== 'superadmin') return;
        const toDemote = new Set([author]);
        if (action === 'promote' && Array.isArray(participants)) {
            for (const t of participants) {
                const tn = t.split('@')[0].split(':')[0];
                if (tn !== botId && tn !== botLid) toDemote.add(t);
            }
        }
        try { await sock.groupParticipantsUpdate(jid, Array.from(toDemote), 'demote'); } catch {}
        const remaining = meta.participants.filter(x => (x.admin === 'admin' || x.admin === 'superadmin') && !toDemote.has(x.id)).map(x => x.id);
        const adminTags = remaining.map(a => `@${a.split('@')[0].split(':')[0]}`).join(' ');
        await sock.sendMessage(jid, {
            text: decorated(`_🚨 تنبيه أمني!_\n\n_⚠️ محاولة ${action === 'promote' ? 'رفع' : 'سحب'} إشراف غير مصرح بها من:_ @${authorNum}\n_🛡️ تم سحب الإشراف تلقائياً._\n\n${adminTags ? `_👮‍♂️ المشرفون:_ ${adminTags}` : ''}`),
            mentions: [...remaining, author]
        });
    } catch {}
};

// ============ Auto protection (يُستدعى من bot.js) ============
cmdModule.handleAutoProtection = async (sock, msg, jid, senderJid, isOwner) => {
    try {
        if (!jid.endsWith('@g.us') || msg.key.fromMe || isOwner) return false;
        const p = getProtection(sock);
        if (!p.linkProtection && !p.contactProtection) return false;
        const c = contentOf(msg);
        const badContact = p.contactProtection && hasContact(c);
        const badLink = !badContact && p.linkProtection && hasLink(extractAllText(c));
        if (!badLink && !badContact) return false;
        const meta = await getFastGroupMetadata(sock, jid);
        const senderNum = senderJid.split('@')[0].split(':')[0];
        const sender = meta.participants.find(x => {
            const xi = jidNormalizedUser(x.id || '');
            const xl = jidNormalizedUser(x.lid || '');
            return xi === senderJid || xl === senderJid || xi.split('@')[0] === senderNum || xl.split('@')[0] === senderNum;
        });
        if (!sender) return false;
        if (sender.admin === 'admin' || sender.admin === 'superadmin') return false;
        const botId = (sock.user?.id || '').split(':')[0].split('@')[0];
        const botLid = (sock.user?.lid || '').split(':')[0].split('@')[0];
        const bot = meta.participants.find(x => {
            const pn = (x.id || '').split(':')[0].split('@')[0];
            const pl = (x.lid || '').split(':')[0].split('@')[0];
            return (botId && (pn === botId || pl === botId)) || (botLid && (pn === botLid || pl === botLid));
        });
        const botIsAdmin = bot?.admin === 'admin' || bot?.admin === 'superadmin';
        const targetId = sender.id || senderJid;
        if (badContact) {
            sock.sendMessage(jid, { delete: msg.key }).catch(() => {});
            if (botIsAdmin) {
                sock.groupSettingUpdate(jid, 'announcement').catch(() => {});
                if (targetId) sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {});
            }
            sendPunishment(sock, jid, targetId);
            return true;
        }
        if (badLink) {
            const del = sock.sendMessage(jid, { delete: msg.key }).catch(() => {});
            const acc = getAcc(sock);
            const key = `${jid}_${senderNum}`;
            acc.warnings[key] = (acc.warnings[key] || 0) + 1;
            const count = acc.warnings[key];
            try { fs.writeFileSync(acc.paths.warnings, JSON.stringify(acc.warnings, null, 2), 'utf8'); } catch {}
            if (count < 3) {
                await del;
                sock.sendMessage(jid, { text: decorated(`_⚠️ Warning (${count}/3)_\n\n_@${senderNum}, links not allowed._`), mentions: [targetId] }).catch(() => {});
            } else {
                delete acc.warnings[key];
                try { fs.writeFileSync(acc.paths.warnings, JSON.stringify(acc.warnings, null, 2), 'utf8'); } catch {}
                await del;
                if (botIsAdmin && targetId) sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {});
                sendPunishment(sock, jid, targetId);
            }
            return true;
        }
        return false;
    } catch { return false; }
};

module.exports = cmdModule;
