'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');

// معالجة الأخطاء لمنع الانهيار المفاجئ
process.on('uncaughtException', (err) => {
    console.error('⚠️ خطأ غير معالج (تم منع الانهيار):', err.message);
});
process.on('unhandledRejection', (reason, promise) => {
    console.error('⚠️ وعد مرفوض غير معالج:', reason);
});

// استخدام Baileys الأصلية
const baileys = require('@whiskeysockets/baileys');
const { jidNormalizedUser } = baileys;

const menuCommand = require('./commands/menu');
const protectionCommand = require('./commands/protection');

const BOT_NAME = "⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️";
const ZAKH = "⎈━━═☾• ❮❄️❯ •☽═━━⎈";
const SIGNATURE = "𝑽𝑬𝑵𝑨𝑹";

// دالة الزخرفة الأساسية لكل الرسائل
function formatMsg(text) {
    const full = `${ZAKH}\n${BOT_NAME}\n\n${text}\n\n${ZAKH}\n${SIGNATURE}`;
    return full.split('\n').map(line => line.startsWith('>') ? line : `> ${line}`).join('\n');
}

const sessionStores = new Map();

function getSessionStore(sessionId) {
    const id = String(sessionId || 'default').replace(/\D/g, '') || 'default';
    if (sessionStores.has(id)) return sessionStores.get(id);

    const dir = path.join(__dirname, 'data', 'sessions', id);
    fs.mkdirSync(dir, { recursive: true });

    const accessFile = path.join(dir, 'access.json');
    const protectionFile = path.join(dir, 'protection.json');

    let access = { mode: 'self', owner: id === 'default' ? '' : id };
    if (fs.existsSync(accessFile)) {
        try { access = JSON.parse(fs.readFileSync(accessFile, 'utf8')); } catch {}
    } else {
        fs.writeFileSync(accessFile, JSON.stringify(access, null, 2));
    }

    let protection = { linkProtection: false, contactProtection: false };
    if (fs.existsSync(protectionFile)) {
        try { protection = JSON.parse(fs.readFileSync(protectionFile, 'utf8')); } catch {}
    } else {
        fs.writeFileSync(protectionFile, JSON.stringify(protection, null, 2));
    }

    const store = {
        id, dir,
        getAccess: () => access,
        saveAccess: (data) => {
            access = data;
            fs.promises.writeFile(accessFile, JSON.stringify(data, null, 2)).catch(() => {});
        },
        getProtection: () => protection,
        saveProtection: (data) => {
            protection = data;
            fs.promises.writeFile(protectionFile, JSON.stringify(data, null, 2)).catch(() => {});
        }
    };
    sessionStores.set(id, store);
    return store;
}

const commandsMap = new Map();
const commandsDir = path.join(__dirname, 'commands');

function loadCommands() {
    commandsMap.clear();
    if (!fs.existsSync(commandsDir)) return;
    const files = fs.readdirSync(commandsDir).filter(f => f.endsWith('.js'));
    for (const file of files) {
        if (file === 'menu.js' || file === 'protection.js') continue;
        try {
            const cmdPath = path.join(commandsDir, file);
            delete require.cache[require.resolve(cmdPath)];
            const cmd = require(cmdPath);
            if (cmd && cmd.name && typeof cmd.execute === 'function') {
                commandsMap.set(cmd.name.toLowerCase(), cmd);
                if (Array.isArray(cmd.aliases)) {
                    for (const alias of cmd.aliases) commandsMap.set(alias.toLowerCase(), cmd);
                }
            }
        } catch (err) {
            console.error(`⚠️ Failed to load ${file}:`, err.message);
        }
    }
}
loadCommands();

const attachedSockets = new WeakSet();

function attachHandlers(sock, ownerPhone = '') {
    if (attachedSockets.has(sock)) return;
    attachedSockets.add(sock);

    const sessionId = String(ownerPhone || 'default').replace(/\D/g, '') || 'default';
    const store = getSessionStore(sessionId);

    sock.ev.on('group-participants.update', async (update) => {
        try {
            if (typeof protectionCommand.handleAdminProtection === 'function') {
                await protectionCommand.handleAdminProtection(sock, update, ownerPhone, sessionId);
            }
        } catch (e) {}
    });

    sock.ev.on('messages.upsert', async (m) => {
        try {
            if (m.type !== 'notify') return;

            for (const msg of m.messages) {
                try {
                    if (!msg.message) continue;
                    const remoteJid = msg.key.remoteJid;
                    if (!remoteJid || remoteJid === 'status@broadcast') continue;

                    const rawSender = msg.key.participantAlt || msg.key.participant || remoteJid;
                    const senderJid = jidNormalizedUser(rawSender);
                    const altJid = msg.key.participant ? jidNormalizedUser(msg.key.participant) : senderJid;
                    const isFromMe = Boolean(msg.key.fromMe);

                    const access = store.getAccess();
                    const senderNumber = senderJid.split('@')[0].split(':')[0];
                    const altNumber = altJid.split('@')[0].split(':')[0];
                    const botNumber = (sock.user?.id || '').split(':')[0].split('@')[0];
                    const botLidNumber = (sock.user?.lid || '').split(':')[0].split('@')[0];
                    const ownerNum = ownerPhone || access.owner || botNumber;

                    if (!access.owner && ownerNum) {
                        access.owner = ownerNum;
                        store.saveAccess(access);
                    }

                    const isOwner = isFromMe ||
                        (ownerNum !== '' && (senderNumber === ownerNum || altNumber === ownerNum)) ||
                        (botNumber !== '' && (senderNumber === botNumber || altNumber === botNumber)) ||
                        (botLidNumber !== '' && (senderNumber === botLidNumber || altNumber === botLidNumber));

                    if (remoteJid.endsWith('@g.us') && typeof protectionCommand.handleAutoProtection === 'function') {
                        const wasDeleted = await protectionCommand.handleAutoProtection(sock, msg, remoteJid, senderJid, isOwner, sessionId);
                        if (wasDeleted) continue;
                    }

                    const nativeParams = msg.message.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
                    let nativeButtonId = '';
                    if (nativeParams) {
                        try {
                            const parsed = JSON.parse(nativeParams);
                            nativeButtonId = parsed.id || parsed.selectedId || parsed.row_id || '';
                        } catch {}
                    }

                    const buttonId =
                        msg.message.buttonsResponseMessage?.selectedButtonId ||
                        msg.message.templateButtonReplyMessage?.selectedId ||
                        msg.message.listResponseMessage?.singleSelectReply?.selectedRowId ||
                        nativeButtonId || '';

                    const rawText =
                        msg.message.conversation ||
                        msg.message.extendedTextMessage?.text ||
                        msg.message.imageMessage?.caption ||
                        msg.message.videoMessage?.caption ||
                        buttonId || '';

                    const text = rawText.trim();
                    if (!text) continue;
                    if (text.startsWith(`> ${ZAKH}`) || text.startsWith(ZAKH)) continue;

                    const isCommand = text.startsWith('.');
                    const cleanText = isCommand ? text.slice(1).trim() : (buttonId ? buttonId.replace(/^\./, '').trim() : '');
                    if (!cleanText) continue;

                    const isVip = typeof protectionCommand.isVipUser === 'function'
                        ? await protectionCommand.isVipUser(sock, remoteJid, senderNumber, altNumber, sessionId)
                        : false;

                    let isAdmin = false;
                    if (!isOwner && !isVip && access.mode === 'all' && remoteJid.endsWith('@g.us')) {
                        try {
                            const metadata = await sock.groupMetadata(remoteJid);
                            const participant = metadata.participants.find(p => {
                                const pNum = (p.id || '').split('@')[0].split(':')[0];
                                const pLid = (p.lid || '').split('@')[0].split(':')[0];
                                return pNum === senderNumber || pNum === altNumber || (pLid && (pLid === senderNumber || pLid === altNumber));
                            });
                            isAdmin = participant?.admin === 'admin' || participant?.admin === 'superadmin';
                        } catch {}
                    }

                    const canManage = isOwner || isVip || (access.mode === 'all' && isAdmin);
                    if (!canManage) continue;

                    const args = cleanText.split(/\s+/);
                    const command = args.shift().toLowerCase();

                    // أمر المساعدة
                    if (command === 'help') {
                        const helpMap = {
                            'sections': 'يعرض لوحة الحماية والإعدادات.',
                            'on': 'يقوم بتفعيل الحماية ضد الروابط وجهات الاتصال.',
                            'off': 'يقوم بإيقاف الحماية.',
                            'mes': 'يحدد رسالة العقوبة المخصصة.',
                            'ved': 'يحفظ فيديو العقوبة (بالرد على الفيديو).',
                            'all': 'يسمح للمشرفين بإدارة البوت.',
                            'self': 'يقيد التحكم بالمالك فقط.',
                            'add': 'يضيف مستخدم إلى قائمة VIP.',
                            'see': 'يعرض قائمة VIP.',
                            'remove': 'يحذف مستخدم من قائمة VIP.',
                            'can': 'يمنح صلاحية الإشراف.',
                            'see2': 'يعرض قائمة المصرح لهم.',
                            'remove2': 'يحذف مستخدم من الصلاحيات.',
                            'menu': 'يعرض القائمة الرئيسية.',
                            'help': 'يعرض هذه القائمة.'
                        };
                        const target = args[0] ? args[0].toLowerCase() : '';
                        if (!target) {
                            return sock.sendMessage(remoteJid, { text: formatMsg(`*『 HELP MENU 』*\n> Type \`.help <command>\` to get details.`) }, { quoted: msg });
                        }
                        const desc = helpMap[target] || 'No description found for this command.';
                        return sock.sendMessage(remoteJid, { text: formatMsg(`*Command:* .${target}\n*Description:* ${desc}`) }, { quoted: msg });
                    }

                    if (command === 'menu' || command === 'اوامر' || command === 'أوامر') {
                        try { await menuCommand(sock, msg, remoteJid, isOwner, formatMsg, ownerNum); } catch (e) {}
                        continue;
                    }

                    const protectionCmds = [
                        'sections', 'اقسام', 'أقسام', 'sec_protection', 'حماية', 'الحماية',
                        'on', 'off', 'all', 'self', 'mes', 'ved',
                        'add', 'see', 'remove', 'can', 'see2', 'remove2'
                    ];

                    if (protectionCmds.includes(command)) {
                        try {
                            await protectionCommand(
                                sock, msg, command, args, remoteJid, senderJid, isOwner,
                                formatMsg, store.getAccess, store.saveAccess, store.getProtection, store.saveProtection,
                                isAdmin, isVip, ownerNum, sessionId
                            );
                        } catch (e) {}
                        continue;
                    }

                    const cmdObj = commandsMap.get(command);
                    if (cmdObj) {
                        try {
                            await cmdObj.execute({
                                sock, msg, from: remoteJid, sender: senderJid,
                                args, text: cleanText, isOwner, isAdmin, isVip, canManage, sessionId
                            });
                        } catch (err) {}
                    }
                } catch (innerErr) {}
            }
        } catch (outerErr) {}
    });
}

module.exports = { attachHandlers };

// ==========================================
// 🚀 خادم الويب (يمنع الإغلاق المفاجئ Exit 0)
// ==========================================
const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => res.send('Venar Bot is Running!'));
app.get('/health', (req, res) => res.status(200).send('OK'));

app.listen(PORT, '0.0.0.0', () => {
    console.log(`🌐 Web server running on port ${PORT}`);
});

// تشغيل بوت التيليجرام
try {
    require('./telegram');
    console.log('✅ Telegram module loaded successfully.');
} catch (error) {
    console.error('❌ Failed to load Telegram module:', error.message);
}

// إبقاء العملية نشطة دائماً
setInterval(() => {}, 1000 * 60 * 60); 
