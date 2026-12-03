const fs = require('fs');
const path = require('path');
const pino = require('pino');
const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);

// 🔧 fallback من gifted-baileys إلى @whiskeysockets/baileys
let Baileys;
try {
    Baileys = require('gifted-baileys');
} catch (e) {
    Baileys = require('@whiskeysockets/baileys');
    console.log('⚠️ [protection] gifted-baileys not found, using @whiskeysockets/baileys');
}
const { downloadMediaMessage, normalizeMessageContent, jidNormalizedUser } = Baileys;

// 🔧 fallback لـ gifted-btns
let sendInteractiveMessage = null;
try {
    ({ sendInteractiveMessage } = require('gifted-btns'));
} catch (e) {
    console.warn('⚠️ [protection] gifted-btns not installed — interactive buttons will use text fallback');
}

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';
const ZAKH = '⎈━━═☾• ❮❄️❯ •☽═━━⎈';
const CACHE_TTL = 10 * 60 * 1000;

// مخزن معزول في الذاكرة لكل جلسة
const sessionsMem = new Map();

function getSessionMem(sessionId = 'default') {
    const id = String(sessionId || 'default').replace(/\D/g, '') || 'default';
    if (sessionsMem.has(id)) return sessionsMem.get(id);

    const dir = path.join(__dirname, '../data/sessions', id);
    fs.mkdirSync(dir, { recursive: true });

    const files = {
        video: path.join(dir, 'saved_video.mp4'),
        punishment: path.join(dir, 'custom_message.txt'),
        warnings: path.join(dir, 'warnings.json'),
        prot: path.join(dir, 'protection.json'),
        vip: path.join(dir, 'vip_list.json'),
        can: path.join(dir, 'can_list.json')
    };

    const readJson = (file, fallback) => {
        if (!fs.existsSync(file)) {
            fs.writeFileSync(file, JSON.stringify(fallback), 'utf8');
            return fallback;
        }
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
    };

    const mem = {
        id,
        dir,
        files,
        groupCache: new Map(),
        punishing: new Set(),
        warnings: readJson(files.warnings, {}),
        vip: readJson(files.vip, []),
        can: readJson(files.can, []),
        protection: readJson(files.prot, { linkProtection: false, contactProtection: false }),
        videoBuffer: fs.existsSync(files.video) ? fs.readFileSync(files.video) : null,
        punishmentText: fs.existsSync(files.punishment) ? fs.readFileSync(files.punishment, 'utf8').trim() : null
    };

    sessionsMem.set(id, mem);
    return mem;
}

const decorated = (text) => {
    const full = `${ZAKH}\n${BOT_NAME}\n\n${text}\n\n${ZAKH}`;
    return full.split('\n').map(line => `> ${line}`).join('\n');
};

const saveVipList = (mem, list) => {
    mem.vip = list;
    fs.promises.writeFile(mem.files.vip, JSON.stringify(list, null, 2), 'utf8').catch(() => {});
};

const saveCanList = (mem, list) => {
    mem.can = list;
    fs.promises.writeFile(mem.files.can, JSON.stringify(list, null, 2), 'utf8').catch(() => {});
};

const saveWarnings = (mem, w) => {
    mem.warnings = w;
    fs.promises.writeFile(mem.files.warnings, JSON.stringify(w, null, 2), 'utf8').catch(() => {});
};

async function getFastGroupMetadata(mem, sock, jid, forceRefresh = false) {
    const cached = mem.groupCache.get(jid);
    if (!forceRefresh && cached) {
        if (Date.now() - cached.time > CACHE_TTL / 2) {
            sock.groupMetadata(jid).then(d => mem.groupCache.set(jid, { data: d, time: Date.now() })).catch(() => {});
        }
        return cached.data;
    }
    const data = await sock.groupMetadata(jid);
    mem.groupCache.set(jid, { data, time: Date.now() });
    return data;
}

const contentOf = (msg) => normalizeMessageContent(msg.message) || msg.message || {};

async function resolveTargetIdentifiers(mem, sock, msg, remoteJid, args) {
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
            const meta = await getFastGroupMetadata(mem, sock, remoteJid);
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

async function sendWithBotProfile(sock, jid, msg, text, mentions = [], ownerNum = '') {
    const botJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : (ownerNum ? `${ownerNum}@s.whatsapp.net` : null);
    let ppUrl = null;
    if (botJid) {
        try { ppUrl = await sock.profilePictureUrl(botJid, 'image'); } catch {}
    }

    if (ppUrl) {
        try {
            return await sock.sendMessage(jid, { image: { url: ppUrl }, caption: text, mentions }, { quoted: msg });
        } catch {}
    }

    const zarfPath = path.join(__dirname, '../zarf.jpg');
    if (fs.existsSync(zarfPath)) {
        try {
            return await sock.sendMessage(jid, { image: fs.readFileSync(zarfPath), caption: text, mentions }, { quoted: msg });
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

const hasLink = (text) => Boolean(text && LINK_REGEX.test(text));

function hasContact(obj, depth = 0) {
    if (!obj || typeof obj !== 'object' || depth > 8) return false;
    if (obj.contactMessage || obj.contactsArrayMessage) return true;
    if (typeof obj.vcard === 'string' && obj.vcard.includes('BEGIN:VCARD')) return true;
    return Object.values(obj).some(v => typeof v === 'object' && hasContact(v, depth + 1));
}

async function showProtection(mem, sock, jid, msg, getProtection) {
    const p = getProtection();
    mem.protection = p;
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

    const textPayload = decorated(
        `_『 🛡️ VENAR PROTECTION SYSTEM 』_\n\n` +
        `🔗 _Anti-Link:_ *${linkState}*\n` +
        `👤 _Anti-Contact:_ *${contactState}*\n` +
        `🛡️ _Anti-Promote/Demote:_ *${linkState}*\n\n` +
        `🗑️ _Remove VIP:_ *.remove*\n` +
        `🗑️ _Remove Trusted:_ *.remove2*\n\n` +
        `_Select an option from the panel below._`
    );

    if (!sendInteractiveMessage) {
        return sock.sendMessage(jid, { text: textPayload + '\n\n_📂 Sections: .on | .off | .ved | .mes | .add | .see_' }, { quoted: msg });
    }

    try {
        return await sendInteractiveMessage(sock, jid, {
            text: textPayload,
            footer: BOT_NAME,
            interactiveButtons: buttons
        }, { quoted: msg });
    } catch (e) {
        console.error('❌ [protection] showProtection error:', e.message);
        return sock.sendMessage(jid, { text: textPayload }, { quoted: msg });
    }
}

async function sendPunishment(mem, sock, jid, mentionJid, customText) {
    const text = customText || mem.punishmentText || '_Action taken for violating group protection rules._';
    // 1) إرسال الفيديو أولاً والانتظار حتى يكتمل رفعه
    if (mem.videoBuffer) {
        await sock.sendMessage(jid, { video: mem.videoBuffer, mimetype: 'video/mp4', ptv: true }).catch(() => {});
    }
    // 2) إرسال الرسالة ثانياً والانتظار حتى تُرسل (ثم بعدها يتم الطرد)
    await sock.sendMessage(jid, { text: decorated(`_${text}_`), mentions: mentionJid ? [mentionJid] : [] }).catch(() => {});
}

module.exports = async (
    sock, msg, command, args, remoteJid, senderJid, isOwner,
    formatMsg, getAccess, saveAccess, getProtection, saveProtection,
    isAdmin = false, isVip = false, ownerNum = '', sessionId = 'default'
) => {
    const mem = getSessionMem(sessionId);
    const jid = remoteJid;
    const access = getAccess();
    const allowed = isOwner || isVip || (access.mode === 'all' && isAdmin);
    if (!allowed) return;

    if (['sections', 'اقسام', 'أقسام', 'sec_protection', 'حماية', 'الحماية'].includes(command)) {
        return showProtection(mem, sock, jid, msg, getProtection);
    }

    if (command === 'add') {
        if (!isOwner) return;
        const resolved = await resolveTargetIdentifiers(mem, sock, msg, jid, args);
        if (!resolved) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ منشن الشخص أو رد على رسالته أو اكتب .add في الخاص لإضافته للقائمة المميزة._') }, { quoted: msg });
        }
        const list = mem.vip;
        const exists = list.some(n => resolved.aliases.includes(n));
        if (!exists) {
            list.push(resolved.primary);
            saveVipList(mem, list);
        }
        const savedNum = list.find(n => resolved.aliases.includes(n)) || resolved.primary;
        const index = list.indexOf(savedNum) + 1;
        return sock.sendMessage(jid, {
            text: decorated(`_⭐ تم إضافة @${savedNum} إلى القائمة المميزة بنجاح._\n_🔢 رقمه في القائمة:_ *${index}*`),
            mentions: [`${savedNum}@s.whatsapp.net`]
        }, { quoted: msg });
    }

    if (command === 'see') {
        const list = mem.vip;
        if (list.length === 0) {
            return sendWithBotProfile(sock, jid, msg, decorated('_📋 القائمة المميزة فارغة حالياً._'), [], ownerNum);
        }
        const lines = list.map((num, i) => `*${i + 1}.* @${num}`).join('\n');
        const mentions = list.map(num => `${num}@s.whatsapp.net`);
        return sendWithBotProfile(sock, jid, msg, decorated(`_⭐ قائمة الأشخاص المميزين (${list.length})_\n\n${lines}`), mentions, ownerNum);
    }

    if (command === 'remove') {
        if (!isOwner) return;
        const list = mem.vip;
        if (list.length === 0) {
            return sock.sendMessage(jid, { text: decorated('_📋 القائمة المميزة فارغة بالفعل._') }, { quoted: msg });
        }

        if (args[0] && /^\d+$/.test(args[0]) && Number(args[0]) >= 1 && Number(args[0]) <= list.length) {
            const removedNum = list[Number(args[0]) - 1];
            saveVipList(mem, list.filter((_, idx) => idx !== Number(args[0]) - 1));
            return sock.sendMessage(jid, {
                text: decorated(`_🗑️ تم حذف @${removedNum} من القائمة المميزة بنجاح، ولم يعد يملك صلاحيات البوت._`),
                mentions: [`${removedNum}@s.whatsapp.net`]
            }, { quoted: msg });
        }

        const resolved = await resolveTargetIdentifiers(mem, sock, msg, jid, args);
        if (!resolved || !list.some(n => resolved.aliases.includes(n))) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ الشخص غير موجود في القائمة المميزة. اكتب رقم ترتيبه (مثال: .remove 1) أو منشنه أو رد على رسالته أو اكتبها في الخاص._') }, { quoted: msg });
        }

        const removedNum = list.find(n => resolved.aliases.includes(n));
        saveVipList(mem, list.filter(n => !resolved.aliases.includes(n)));
        return sock.sendMessage(jid, {
            text: decorated(`_🗑️ تم حذف @${removedNum} من القائمة المميزة بنجاح، ولم يعد يملك صلاحيات البوت._`),
            mentions: [`${removedNum}@s.whatsapp.net`]
        }, { quoted: msg });
    }

    if (command === 'can') {
        if (!isOwner) return;
        const resolved = await resolveTargetIdentifiers(mem, sock, msg, jid, args);
        if (!resolved) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ منشن الشخص أو رد على رسالته أو اكتب .can في الخاص لمنحه صلاحية رفع وسحب الإشراف._') }, { quoted: msg });
        }
        const list = mem.can;
        const exists = list.some(n => resolved.aliases.includes(n));
        if (!exists) {
            list.push(resolved.primary);
            saveCanList(mem, list);
        }
        const savedNum = list.find(n => resolved.aliases.includes(n)) || resolved.primary;
        const index = list.indexOf(savedNum) + 1;
        return sock.sendMessage(jid, {
            text: decorated(`_🛡️ تم منح @${savedNum} صلاحية رفع وسحب الإشراف بنجاح._\n_🔢 رقمه في القائمة:_ *${index}*`),
            mentions: [`${savedNum}@s.whatsapp.net`]
        }, { quoted: msg });
    }

    if (command === 'see2') {
        const list = mem.can;
        if (list.length === 0) {
            return sendWithBotProfile(sock, jid, msg, decorated('_📋 قائمة المصرح لهم برفع وسحب الإشراف فارغة حالياً._'), [], ownerNum);
        }
        const lines = list.map((num, i) => `*${i + 1}.* @${num}`).join('\n');
        const mentions = list.map(num => `${num}@s.whatsapp.net`);
        return sendWithBotProfile(sock, jid, msg, decorated(`_🛡️ قائمة المصرح لهم برفع وسحب الإشراف (${list.length})_\n\n${lines}`), mentions, ownerNum);
    }

    if (command === 'remove2') {
        if (!isOwner) return;
        const list = mem.can;
        if (list.length === 0) {
            return sock.sendMessage(jid, { text: decorated('_📋 قائمة المصرح لهم برفع وسحب الإشراف فارغة بالفعل._') }, { quoted: msg });
        }

        if (args[0] && /^\d+$/.test(args[0]) && Number(args[0]) >= 1 && Number(args[0]) <= list.length) {
            const removedNum = list[Number(args[0]) - 1];
            saveCanList(mem, list.filter((_, idx) => idx !== Number(args[0]) - 1));
            return sock.sendMessage(jid, {
                text: decorated(`_🗑️ تم حذف @${removedNum} من قائمة صلاحية الإشراف بنجاح، ولم يعد مصرحاً له برفع أو سحب الإشراف._`),
                mentions: [`${removedNum}@s.whatsapp.net`]
            }, { quoted: msg });
        }

        const resolved = await resolveTargetIdentifiers(mem, sock, msg, jid, args);
        if (!resolved || !list.some(n => resolved.aliases.includes(n))) {
            return sock.sendMessage(jid, { text: decorated('_⚠️ الشخص غير موجود في قائمة صلاحية الإشراف. اكتب رقم ترتيبه (مثال: .remove2 1) أو منشنه أو رد على رسالته أو اكتبها في الخاص._') }, { quoted: msg });
        }

        const removedNum = list.find(n => resolved.aliases.includes(n));
        saveCanList(mem, list.filter(n => !resolved.aliases.includes(n)));
        return sock.sendMessage(jid, {
            text: decorated(`_🗑️ تم حذف @${removedNum} من قائمة صلاحية الإشراف بنجاح، ولم يعد مصرحاً له برفع أو سحب الإشراف._`),
            mentions: [`${removedNum}@s.whatsapp.net`]
        }, { quoted: msg });
    }

    if (command === 'on' || command === 'off') {
        const enabled = command === 'on';
        const p = getProtection();
        p.linkProtection = enabled;
        p.contactProtection = enabled;
        saveProtection(p);
        mem.protection = p;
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
        mem.punishmentText = value;
        fs.promises.writeFile(mem.files.punishment, value, 'utf8').catch(() => {});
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
            }, 'buffer', {}, {
                logger: pino({ level: 'silent' }),
                reuploadRequest: sock.updateMediaMessage
            });

            const rawVideo = path.join(mem.dir, 'raw_video.mp4');
            fs.writeFileSync(rawVideo, buffer);

            try {
                await execAsync(
                    `ffmpeg -y -i "${rawVideo}" -vf "crop='min(iw,ih)':'min(iw,ih)',scale=240:240" -c:v libx264 -preset ultrafast -crf 30 -r 24 -c:a aac -b:a 64k -movflags +faststart "${mem.files.video}"`,
                    { timeout: 15000 }
                );
                if (fs.existsSync(rawVideo)) fs.unlinkSync(rawVideo);
            } catch {
                fs.renameSync(rawVideo, mem.files.video);
            }

            mem.videoBuffer = fs.readFileSync(mem.files.video);
            return sock.sendMessage(jid, { text: decorated('_✅ Circle punishment video saved successfully._') }, { quoted: msg });
        } catch (e) {
            console.error('❌ [ved]', e.message);
            return sock.sendMessage(jid, { text: decorated('_❌ Failed to save video._') }, { quoted: msg });
        }
    }
};

module.exports.isVipUser = async (sock, remoteJid, phoneNum, altNum = '', sessionId = 'default') => {
    const mem = getSessionMem(sessionId);
    const list = mem.vip;
    if (!list.length) return false;
    if ((phoneNum && list.includes(phoneNum)) || (altNum && list.includes(altNum))) return true;

    if (remoteJid && remoteJid.endsWith('@g.us')) {
        try {
            const meta = await getFastGroupMetadata(mem, sock, remoteJid);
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

module.exports.handleAdminProtection = async (sock, update, ownerPhone = '', sessionId = 'default') => {
    try {
        const mem = getSessionMem(sessionId);
        const { id: jid, participants, action, author } = update;
        if (!jid || !jid.endsWith('@g.us')) return;
        if (action !== 'promote' && action !== 'demote') return;

        const p = mem.protection;
        if (!p.linkProtection && !p.contactProtection) return;

        if (!author) return;
        const authorNum = author.split('@')[0].split(':')[0];
        const botIdNum = (sock.user?.id || '').split(':')[0].split('@')[0];
        const botLidNum = (sock.user?.lid || '').split(':')[0].split('@')[0];

        if (authorNum === botIdNum || authorNum === botLidNum || (ownerPhone && authorNum === ownerPhone)) return;

        const metadata = await getFastGroupMetadata(mem, sock, jid, true);
        const canList = mem.can;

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

        try {
            await sock.groupParticipantsUpdate(jid, Array.from(toDemote), 'demote');
        } catch {}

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

module.exports.handleAutoProtection = async (sock, msg, jid, senderJid, isOwner, sessionId = 'default') => {
    try {
        if (!jid.endsWith('@g.us') || msg.key.fromMe || isOwner) return false;

        const mem = getSessionMem(sessionId);
        const p = mem.protection;
        if (!p.linkProtection && !p.contactProtection) return false;

        const c = contentOf(msg);
        const badContact = p.contactProtection && hasContact(c);
        const badLink = !badContact && p.linkProtection && hasLink(extractAllText(c));
        if (!badLink && !badContact) return false;

        const metadata = await getFastGroupMetadata(mem, sock, jid);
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
        const lockKey = `${jid}_${senderNum}`;

        if (badContact) {
            // 1) إطلاق حذف جهة الاتصال فوراً
            const deleteTask = sock.sendMessage(jid, { delete: msg.key }).catch(() => {});

            // 2) فحص القفل فوراً قبل أي await لمنع تكرار العقوبة أو القفل أو الطرد
            if (mem.punishing.has(lockKey)) {
                await deleteTask;
                return true;
            }
            mem.punishing.add(lockKey);
            setTimeout(() => mem.punishing.delete(lockKey), 30000);

            await deleteTask;

            // 3) قفل الجروب
            if (botIsAdmin) {
                await sock.groupSettingUpdate(jid, 'announcement').catch(() => {});
            }
            // 4) إرسال العقوبة (الفيديو أولاً ثم الرسالة) مرة واحدة فقط
            await sendPunishment(mem, sock, jid, targetId);
            // 5) الطرد على الفور
            if (botIsAdmin && targetId) {
                await sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {});
            }
            return true;
        }

        if (badLink) {
            const deleteTask = sock.sendMessage(jid, { delete: msg.key }).catch(() => {});

            if (mem.punishing.has(lockKey)) {
                await deleteTask;
                return true;
            }

            const warnings = mem.warnings;
            const key = `${jid}_${senderNum}`;
            warnings[key] = (warnings[key] || 0) + 1;
            const count = warnings[key];

            if (count < 3) {
                saveWarnings(mem, warnings);
                await deleteTask;
                sock.sendMessage(jid, {
                    text: decorated(`_⚠️ Warning (${count}/3)_\n\n_@${senderNum}, links are not allowed in this group._\n_You will be removed on the 3rd violation._`),
                    mentions: [targetId]
                }).catch(() => {});
            } else {
                mem.punishing.add(lockKey);
                setTimeout(() => mem.punishing.delete(lockKey), 30000);
                delete warnings[key];
                saveWarnings(mem, warnings);
                await deleteTask;
                await sendPunishment(mem, sock, jid, targetId);
                if (botIsAdmin && targetId) {
                    await sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {});
                }
            }
            return true;
        }
        return false;
    } catch { return false; }
};
