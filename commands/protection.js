const fs = require('fs');
const path = require('path');
const pino = require('pino');

const baileys = require('@whiskeysockets/baileys');
const { downloadMediaMessage, normalizeMessageContent, jidNormalizedUser } = baileys;

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';
const ZAKH = '⎈━━═☾• ❮❄️❯ •☽═━━⎈';
const SIGNATURE = '𝑽𝑬𝑵𝑨𝑹';
const CACHE_TTL = 10 * 60 * 1000;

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
        if (!fs.existsSync(file)) { fs.writeFileSync(file, JSON.stringify(fallback), 'utf8'); return fallback; }
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
    };

    const mem = {
        id, dir, files,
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

const decorated = (text) => `${ZAKH}\n${BOT_NAME}\n\n${text}\n\n${ZAKH}\n${SIGNATURE}`.split('\n').map(l => l.startsWith('>') ? l : `> ${l}`).join('\n');
const saveVipList = (mem, list) => { mem.vip = list; fs.promises.writeFile(mem.files.vip, JSON.stringify(list, null, 2), 'utf8').catch(() => {}); };
const saveCanList = (mem, list) => { mem.can = list; fs.promises.writeFile(mem.files.can, JSON.stringify(list, null, 2), 'utf8').catch(() => {}); };
const saveWarnings = (mem, w) => { mem.warnings = w; fs.promises.writeFile(mem.files.warnings, JSON.stringify(w, null, 2), 'utf8').catch(() => {}); };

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

    if (ctx?.mentionedJid?.length) rawNum = ctx.mentionedJid[0].split('@')[0].split(':')[0];
    else if (ctx?.participantAlt) rawNum = ctx.participantAlt.split('@')[0].split(':')[0];
    else if (ctx?.participant) rawNum = ctx.participant.split('@')[0].split(':')[0];
    else if (!remoteJid.endsWith('@g.us')) rawNum = remoteJid.split('@')[0].split(':')[0];
    else if (args[0]) {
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
                if (pLid) aliases.add(pLid);
            }
        } catch {}
    }
    return { primary, aliases: Array.from(aliases) };
}

async function sendWithBotProfile(sock, jid, msg, text, mentions = [], ownerNum = '') {
    const botJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : (ownerNum ? `${ownerNum}@s.whatsapp.net` : null);
    let ppUrl = null;
    if (botJid) { try { ppUrl = await sock.profilePictureUrl(botJid, 'image'); } catch {} }

    if (ppUrl) { try { return await sock.sendMessage(jid, { image: { url: ppUrl }, caption: text, mentions }, { quoted: msg }); } catch {} }
    const zarfPath = path.join(__dirname, '../zarf.jpg');
    if (fs.existsSync(zarfPath)) { try { return await sock.sendMessage(jid, { image: fs.readFileSync(zarfPath), caption: text, mentions }, { quoted: msg }); } catch {} }
    return sock.sendMessage(jid, { text, mentions }, { quoted: msg });
}

function extractAllText(c) {
    if (!c || c.stickerMessage) return '';
    return [c.conversation, c.extendedTextMessage?.text, c.extendedTextMessage?.matchedText, c.extendedTextMessage?.canonicalUrl, c.imageMessage?.caption, c.videoMessage?.caption, c.documentMessage?.caption].filter(Boolean).join(' ');
}

// 🔥 نمط أقوى وأشمل لالتقاط جميع الروابط
const LINK_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+|[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i;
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
    
    const textPayload = decorated(
        `_『 🛡️ VENAR PROTECTION SYSTEM 』_\n\n` +
        `🔗 _Anti-Link:_ *${p.linkProtection ? 'Active 🟢' : 'Disabled 🔴'}*\n` +
        `👤 _Anti-Contact:_ *${p.contactProtection ? 'Active 🟢' : 'Disabled 🔴'}*\n` +
        `🛡️ _Anti-Promote/Demote:_ *${p.linkProtection ? 'Active 🟢' : 'Disabled 🔴'}*\n\n` +
        `🗑️ _Remove VIP:_ *.remove*\n🗑️ _Remove Trusted:_ *.remove2*\n\n` +
        `_Select an option from the menu._`
    );

    return sock.sendMessage(jid, { text: textPayload }, { quoted: msg });
}

async function sendPunishment(mem, sock, jid, mentionJid, customText) {
    const text = customText || mem.punishmentText || '_Action taken for violating group protection rules._';
    if (mem.videoBuffer) await sock.sendMessage(jid, { video: mem.videoBuffer, mimetype: 'video/mp4', ptv: true }).catch(() => {});
    await sock.sendMessage(jid, { text: decorated(`_${text}_`), mentions: mentionJid ? [mentionJid] : [] }).catch(() => {});
}

module.exports = async (sock, msg, command, args, remoteJid, senderJid, isOwner, formatMsg, getAccess, saveAccess, getProtection, saveProtection, isAdmin = false, isVip = false, ownerNum = '', sessionId = 'default') => {
    const mem = getSessionMem(sessionId);
    const jid = remoteJid;
    const access = getAccess();
    const allowed = isOwner || isVip || (access.mode === 'all' && isAdmin);
    if (!allowed) return;

    if (['sections', 'اقسام', 'أقسام', 'sec_protection', 'حماية', 'الحماية'].includes(command)) return showProtection(mem, sock, jid, msg, getProtection);

    if (command === 'add') {
        if (!isOwner) return;
        const resolved = await resolveTargetIdentifiers(mem, sock, msg, jid, args);
        if (!resolved) return sock.sendMessage(jid, { text: decorated('_⚠️ منشن الشخص أو رد على رسالته._') }, { quoted: msg });
        const list = mem.vip;
        if (!list.some(n => resolved.aliases.includes(n))) { list.push(resolved.primary); saveVipList(mem, list); }
        const savedNum = list.find(n => resolved.aliases.includes(n)) || resolved.primary;
        return sock.sendMessage(jid, { text: decorated(`_⭐ تم إضافة @${savedNum} للقائمة المميزة._\n_🔢 رقمه:_ *${list.indexOf(savedNum) + 1}*`), mentions: [`${savedNum}@s.whatsapp.net`] }, { quoted: msg });
    }

    if (command === 'see') {
        const list = mem.vip;
        if (list.length === 0) return sendWithBotProfile(sock, jid, msg, decorated('_📋 القائمة فارغة._'), [], ownerNum);
        return sendWithBotProfile(sock, jid, msg, decorated(`_⭐ قائمة المميزين (${list.length})_\n\n` + list.map((num, i) => `*${i + 1}.* @${num}`).join('\n')), list.map(num => `${num}@s.whatsapp.net`), ownerNum);
    }

    if (command === 'remove') {
        if (!isOwner) return;
        const list = mem.vip;
        if (list.length === 0) return sock.sendMessage(jid, { text: decorated('_📋 القائمة فارغة._') }, { quoted: msg });
        if (args[0] && /^\d+$/.test(args[0]) && Number(args[0]) >= 1 && Number(args[0]) <= list.length) {
            const removedNum = list[Number(args[0]) - 1];
            saveVipList(mem, list.filter((_, idx) => idx !== Number(args[0]) - 1));
            return sock.sendMessage(jid, { text: decorated(`_🗑️ تم حذف @${removedNum}._`), mentions: [`${removedNum}@s.whatsapp.net`] }, { quoted: msg });
        }
        const resolved = await resolveTargetIdentifiers(mem, sock, msg, jid, args);
        if (!resolved || !list.some(n => resolved.aliases.includes(n))) return sock.sendMessage(jid, { text: decorated('_⚠️ غير موجود في القائمة._') }, { quoted: msg });
        const removedNum = list.find(n => resolved.aliases.includes(n));
        saveVipList(mem, list.filter(n => !resolved.aliases.includes(n)));
        return sock.sendMessage(jid, { text: decorated(`_🗑️ تم حذف @${removedNum}._`), mentions: [`${removedNum}@s.whatsapp.net`] }, { quoted: msg });
    }

    if (command === 'can') {
        if (!isOwner) return;
        const resolved = await resolveTargetIdentifiers(mem, sock, msg, jid, args);
        if (!resolved) return sock.sendMessage(jid, { text: decorated('_⚠️ منشن الشخص أو رد على رسالته._') }, { quoted: msg });
        const list = mem.can;
        if (!list.some(n => resolved.aliases.includes(n))) { list.push(resolved.primary); saveCanList(mem, list); }
        const savedNum = list.find(n => resolved.aliases.includes(n)) || resolved.primary;
        return sock.sendMessage(jid, { text: decorated(`_🛡️ تم منح @${savedNum} صلاحية الإشراف._`), mentions: [`${savedNum}@s.whatsapp.net`] }, { quoted: msg });
    }

    if (command === 'see2') {
        const list = mem.can;
        if (list.length === 0) return sendWithBotProfile(sock, jid, msg, decorated('_📋 القائمة فارغة._'), [], ownerNum);
        return sendWithBotProfile(sock, jid, msg, decorated(`_🛡️ قائمة المصرح لهم (${list.length})_\n\n` + list.map((num, i) => `*${i + 1}.* @${num}`).join('\n')), list.map(num => `${num}@s.whatsapp.net`), ownerNum);
    }

    if (command === 'remove2') {
        if (!isOwner) return;
        const list = mem.can;
        if (list.length === 0) return sock.sendMessage(jid, { text: decorated('_📋 القائمة فارغة._') }, { quoted: msg });
        if (args[0] && /^\d+$/.test(args[0]) && Number(args[0]) >= 1 && Number(args[0]) <= list.length) {
            const removedNum = list[Number(args[0]) - 1];
            saveCanList(mem, list.filter((_, idx) => idx !== Number(args[0]) - 1));
            return sock.sendMessage(jid, { text: decorated(`_🗑️ تم حذف @${removedNum} من الصلاحيات._`), mentions: [`${removedNum}@s.whatsapp.net`] }, { quoted: msg });
        }
        const resolved = await resolveTargetIdentifiers(mem, sock, msg, jid, args);
        if (!resolved || !list.some(n => resolved.aliases.includes(n))) return sock.sendMessage(jid, { text: decorated('_⚠️ غير موجود في القائمة._') }, { quoted: msg });
        const removedNum = list.find(n => resolved.aliases.includes(n));
        saveCanList(mem, list.filter(n => !resolved.aliases.includes(n)));
        return sock.sendMessage(jid, { text: decorated(`_🗑️ تم حذف @${removedNum} من الصلاحيات._`), mentions: [`${removedNum}@s.whatsapp.net`] }, { quoted: msg });
    }

    if (command === 'on' || command === 'off') {
        const enabled = command === 'on';
        const p = getProtection();
        p.linkProtection = enabled; p.contactProtection = enabled;
        saveProtection(p); mem.protection = p;
        return sock.sendMessage(jid, { text: decorated(enabled ? '_🟢 تم تفعيل الحماية (الروابط: 3 تحذيرات، جهات الاتصال: طرد فوري)._ ' : '_🔴 تم إيقاف الحماية._') }, { quoted: msg });
    }

    if (command === 'all' || command === 'self') {
        if (!isOwner) return;
        access.mode = command; saveAccess(access);
        return sock.sendMessage(jid, { text: decorated(command === 'all' ? '_👥 وضع المشرفين مفعل._' : '_👑 وضع المالك مفعل._') }, { quoted: msg });
    }

    if (command === 'mes') {
        const value = args.join(' ').trim();
        if (!value) return sock.sendMessage(jid, { text: decorated('_⚠️ الاستخدام: .mes <النص>_') }, { quoted: msg });
        mem.punishmentText = value;
        fs.promises.writeFile(mem.files.punishment, value, 'utf8').catch(() => {});
        return sock.sendMessage(jid, { text: decorated('_✅ تم حفظ رسالة العقوبة._') }, { quoted: msg });
    }

    if (command === 'ved') {
        const c = contentOf(msg);
        const ctx = c.extendedTextMessage?.contextInfo;
        const quoted = ctx?.quotedMessage;
        if (!quoted || !(normalizeMessageContent(quoted) || quoted).videoMessage) return sock.sendMessage(jid, { text: decorated('_⚠️ رد على فيديو مع كتابة .ved لحفظه._') }, { quoted: msg });
        
        try {
            const buffer = await downloadMediaMessage({
                key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant },
                message: quoted
            }, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage });

            fs.writeFileSync(mem.files.video, buffer);
            mem.videoBuffer = buffer;
            return sock.sendMessage(jid, { text: decorated('_✅ تم حفظ فيديو العقوبة بنجاح._') }, { quoted: msg });
        } catch (e) {
            return sock.sendMessage(jid, { text: decorated('_❌ فشل حفظ الفيديو._') }, { quoted: msg });
        }
    }
};

module.exports.isVipUser = async (sock, remoteJid, phoneNum, altNum = '', sessionId = 'default') => {
    const mem = getSessionMem(sessionId);
    if (!mem.vip.length) return false;
    if ((phoneNum && mem.vip.includes(phoneNum)) || (altNum && mem.vip.includes(altNum))) return true;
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
                if ((pId && mem.vip.includes(pId)) || (pLid && mem.vip.includes(pLid))) return true;
            }
        } catch {}
    }
    return false;
};

module.exports.handleAdminProtection = async (sock, update, ownerPhone = '', sessionId = 'default') => {
    try {
        const mem = getSessionMem(sessionId);
        const { id: jid, participants, action, author } = update;
        if (!jid || !jid.endsWith('@g.us') || (action !== 'promote' && action !== 'demote')) return;

        const p = mem.protection;
        if (!p.linkProtection && !p.contactProtection) return;
        if (!author) return;

        const authorNum = author.split('@')[0].split(':')[0];
        const botIdNum = (sock.user?.id || '').split(':')[0].split('@')[0];
        const botLidNum = (sock.user?.lid || '').split(':')[0].split('@')[0];
        if (authorNum === botIdNum || authorNum === botLidNum || (ownerPhone && authorNum === ownerPhone)) return;

        const metadata = await getFastGroupMetadata(mem, sock, jid, true);
        const authorParticipant = metadata.participants.find(x => {
            const pId = (x.id || '').split('@')[0].split(':')[0];
            const pLid = (x.lid || '').split('@')[0].split(':')[0];
            return pId === authorNum || (pLid && pLid === authorNum);
        });
        
        const authorIds = [authorNum];
        if (authorParticipant?.id) authorIds.push(authorParticipant.id.split('@')[0].split(':')[0]);
        if (authorParticipant?.lid) authorIds.push(authorParticipant.lid.split('@')[0].split(':')[0]);
        if (authorIds.some(id => mem.can.includes(id))) return;

        const bot = metadata.participants.find(x => {
            const pNum = (x.id || '').split(':')[0].split('@')[0];
            const pLid = (x.lid || '').split(':')[0].split('@')[0];
            return (botIdNum && (pNum === botIdNum || pLid === botIdNum)) || (botLidNum && (pNum === botLidNum || pLid === botLidNum));
        });
        if (!bot || (bot.admin !== 'admin' && bot.admin !== 'superadmin')) return;

        const toDemote = new Set([author]);
        if (action === 'promote' && Array.isArray(participants)) {
            for (const target of participants) {
                const tNum = target.split('@')[0].split(':')[0];
                if (tNum !== botIdNum && tNum !== botLidNum) toDemote.add(target);
            }
        }

        try { await sock.groupParticipantsUpdate(jid, Array.from(toDemote), 'demote'); } catch {}

        const remainingAdmins = metadata.participants.filter(x => (x.admin === 'admin' || x.admin === 'superadmin') && !toDemote.has(x.id)).map(x => x.id);
        await sock.sendMessage(jid, {
            text: decorated(`_🚨 تنبيه أمني للمشرفين!_\n\n_⚠️ محاولة ${action === 'promote' ? 'رفع' : 'سحب'} إشراف غير مصرح بها من:_ @${authorNum}\n_🛡️ تم سحب الإشراف تلقائياً._\n\n` + (remainingAdmins.length ? `_👮‍♂️ المشرفون:_ ${remainingAdmins.map(a => `@${a.split('@')[0].split(':')[0]}`).join(' ')}` : '')),
            mentions: [...remainingAdmins, author]
        });
    } catch {}
};

module.exports.handleAutoProtection = async (sock, msg, jid, senderJid, isOwner, sessionId = 'default') => {
    try {
        // تجاهل الرسائل التي ليست من جروب، أو من البوت نفسه، أو من المالك
        if (!jid.endsWith('@g.us') || msg.key.fromMe || isOwner) return false;

        const mem = getSessionMem(sessionId);
        const p = mem.protection;
        if (!p.linkProtection && !p.contactProtection) return false;

        const c = contentOf(msg);
        const badContact = p.contactProtection && hasContact(c);
        const badLink = !badContact && p.linkProtection && hasLink(extractAllText(c));
        if (!badLink && !badContact) return false;

        // جلب معلومات الجروب والتحقق الدقيق من المشرفين
        const senderNum = senderJid.split('@')[0].split(':')[0];
        const senderIds = new Set(
            [senderJid, msg.key.participant, msg.key.participantAlt]
                .filter(Boolean)
                .flatMap(id => {
                    const norm = jidNormalizedUser(id);
                    const num = norm.split('@')[0].split(':')[0];
                    return [norm, num];
                })
        );

        const findSender = (meta) => meta.participants.find(x => {
            const ids = [x.id, x.lid, x.phoneNumber].filter(Boolean).flatMap(id => {
                const norm = jidNormalizedUser(id);
                const num = norm.split('@')[0].split(':')[0];
                return [norm, num];
            });
            return ids.some(id => senderIds.has(id));
        });

        let metadata = await getFastGroupMetadata(mem, sock, jid);
        let sender = findSender(metadata);
        if (!sender || (sender.admin !== 'admin' && sender.admin !== 'superadmin')) {
            try {
                metadata = await getFastGroupMetadata(mem, sock, jid, true);
                sender = findSender(metadata);
            } catch {}
        }
        // السماح للمشرفين بإرسال الروابط وجهات الاتصال
        if (sender && (sender.admin === 'admin' || sender.admin === 'superadmin')) return false;

        // التحقق من أن البوت نفسه مشرف (ضروري للحذف والطرد)
        const botIdNum = (sock.user?.id || '').split(':')[0].split('@')[0];
        const botLidNum = (sock.user?.lid || '').split(':')[0].split('@')[0];
        const bot = metadata.participants.find(x => {
            const pNum = (x.id || '').split(':')[0].split('@')[0];
            const pLid = (x.lid || '').split(':')[0].split('@')[0];
            return (botIdNum && (pNum === botIdNum || pLid === botIdNum)) || (botLidNum && (pNum === botLidNum || pLid === botLidNum));
        });
        
        if (!bot || (bot.admin !== 'admin' && bot.admin !== 'superadmin')) {
            console.log(`❌ [AutoProtection] البوت ليس مشرفاً في ${jid}. لا يمكنه حذف الرسائل أو طرد الأعضاء.`);
            return true; // إيقاف المعالجة لمنع تنفيذ الكود كأمر
        }

        const targetId = sender?.id || senderJid;
        const lockKey = `${jid}_${senderNum}`;

        // تجهيز مفتاح الحذف بشكل دقيق لضمان الحذف
        const deleteKey = {
            remoteJid: jid,
            fromMe: msg.key.fromMe,
            id: msg.key.id,
            participant: msg.key.participant || senderJid
        };

        // --- حالة جهات الاتصال: حذف -> قفل -> فيديو/رسالة -> طرد ---
        if (badContact) {
            console.log(`⚠️ [AutoProtection] تم اكتشاف جهة اتصال من ${senderNum} في ${jid}. جاري الحذف والطرد...`);
            const deleteTask = sock.sendMessage(jid, { delete: deleteKey }).catch(e => console.log('❌ خطأ في الحذف:', e.message));
            
            if (mem.punishing.has(lockKey)) { await deleteTask; return true; }
            mem.punishing.add(lockKey);
            setTimeout(() => mem.punishing.delete(lockKey), 30000);

            await deleteTask;
            await sock.groupSettingUpdate(jid, 'announcement').catch(() => {});
            await sendPunishment(mem, sock, jid, targetId);
            await sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {});
            return true;
        }

        // --- حالة الروابط: تحذير 3 مرات ثم طرد ---
        if (badLink) {
            console.log(`⚠️ [AutoProtection] تم اكتشاف رابط من ${senderNum} في ${jid}. جاري الحذف...`);
            const deleteTask = sock.sendMessage(jid, { delete: deleteKey }).catch(e => console.log('❌ خطأ في الحذف:', e.message));
            
            if (mem.punishing.has(lockKey)) { await deleteTask; return true; }
            
            const warnings = mem.warnings;
            const key = `${jid}_${senderNum}`;
            warnings[key] = (warnings[key] || 0) + 1;
            const count = warnings[key];

            if (count < 3) {
                saveWarnings(mem, warnings);
                await deleteTask;
                sock.sendMessage(jid, {
                    text: decorated(`_⚠️ تحذير (${count}/3)_\n\n_@${senderNum}, الروابط غير مسموحة._\n_سيتم طردك في المرة الثالثة._`),
                    mentions: [targetId]
                }).catch(() => {});
            } else {
                console.log(`⛔ [AutoProtection] تم استنفاد التحذيرات لـ ${senderNum}. جاري الطرد...`);
                mem.punishing.add(lockKey);
                setTimeout(() => mem.punishing.delete(lockKey), 30000);
                delete warnings[key];
                saveWarnings(mem, warnings);
                await deleteTask;
                await sendPunishment(mem, sock, jid, targetId);
                await sock.groupParticipantsUpdate(jid, [targetId], 'remove').catch(() => {});
            }
            return true;
        }
        return false;
    } catch (e) {
        console.error('❌ [AutoProtection] خطأ:', e.message);
        return false;
    }
};
