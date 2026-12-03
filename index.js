const fs = require('fs');
const path = require('path');

// 🔧 إصلاح حرج: fallback من gifted-baileys إلى @whiskeysockets/baileys
let jidNormalizedUser;
try {
    ({ jidNormalizedUser } = require('gifted-baileys'));
} catch (e) {
    try {
        ({ jidNormalizedUser } = require('@whiskeysockets/baileys'));
        console.log('⚠️ gifted-baileys not found, using @whiskeysockets/baileys');
    } catch (e2) {
        jidNormalizedUser = (j) => j;
        console.warn('⚠️ No baileys package found, jidNormalizedUser is identity');
    }
}

const menuCommand = require('./commands/menu');
const protectionCommand = require('./commands/protection');

const BOT_NAME = "⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️";
const ZAKH = "⎈━━═☾• ❮❄️❯ •☽═━━⎈";

function formatMsg(text) {
    const full = `${ZAKH}\n${BOT_NAME}\n\n${text}\n\n${ZAKH}`;
    return full.split('\n').map(line => `> ${line}`).join('\n');
}

// مخزن معزول لكل جلسة (كل رقم له ملفاته وكاش خاص به)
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
        id,
        dir,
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
    console.log(`✅ Loaded ${commandsMap.size} extra commands.`);
}
loadCommands();

function attachHandlers(sock, ownerPhone = '') {
    const sessionId = String(ownerPhone || 'default').replace(/\D/g, '') || 'default';
    const store = getSessionStore(sessionId);

    console.log(`🔧 [handler] attachHandlers → session: ${sessionId}, owner: ${ownerPhone || 'unknown'}`);

    // حماية رفع وسحب الإشراف معزولة لهذه الجلسة
    sock.ev.on('group-participants.update', async (update) => {
        try {
            if (typeof protectionCommand.handleAdminProtection === 'function') {
                await protectionCommand.handleAdminProtection(sock, update, ownerPhone, sessionId);
            }
        } catch (e) {
            console.error('❌ [handler] adminProtection error:', e.message);
        }
    });

    sock.ev.on('messages.upsert', async (m) => {
        // 🔧 إصلاح: try/catch خارجي حتى لا تُعطل رسالة واحدة كل الأوامر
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

                    // 1) الحماية التلقائية للروابط وجهات الاتصال
                    if (remoteJid.endsWith('@g.us') && typeof protectionCommand.handleAutoProtection === 'function') {
                        const wasDeleted = await protectionCommand.handleAutoProtection(sock, msg, remoteJid, senderJid, isOwner, sessionId);
                        if (wasDeleted) continue;
                    }

                    // 2) استخراج النص أو زر القائمة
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

                    // منع البوت من قراءة رسائله المرسلة بنفسه
                    if (text.startsWith(`> ${ZAKH}`) || text.startsWith(ZAKH)) continue;

                    const isCommand = text.startsWith('.');
                    const cleanText = isCommand ? text.slice(1).trim() : (buttonId ? buttonId.replace(/^\./, '').trim() : '');
                    if (!cleanText) continue;

                    // 3) التحقق من VIP أو الإشراف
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

                    if (command === 'menu' || command === 'اوامر' || command === 'أوامر') {
                        // 🔧 إصلاح: try/catch حتى لا يُعطل menu بقية الأوامر
                        try {
                            await menuCommand(sock, msg, remoteJid, isOwner, formatMsg, ownerNum);
                        } catch (e) {
                            console.error('❌ [handler] menu error:', e.message);
                        }
                        continue;
                    }

                    const protectionCmds = [
                        'sections', 'اقسام', 'أقسام', 'sec_protection', 'حماية', 'الحماية',
                        'on', 'off', 'all', 'self', 'mes', 'ved',
                        'add', 'see', 'remove', 'can', 'see2', 'remove2'
                    ];

                    if (protectionCmds.includes(command)) {
                        // 🔧 إصلاح: try/catch
                        try {
                            await protectionCommand(
                                sock, msg, command, args, remoteJid, senderJid, isOwner,
                                formatMsg, store.getAccess, store.saveAccess, store.getProtection, store.saveProtection,
                                isAdmin, isVip, ownerNum, sessionId
                            );
                        } catch (e) {
                            console.error(`❌ [handler] protection cmd "${command}" error:`, e.message);
                        }
                        continue;
                    }

                    const cmdObj = commandsMap.get(command);
                    if (cmdObj) {
                        try {
                            await cmdObj.execute({
                                sock, msg, from: remoteJid, sender: senderJid,
                                args, text: cleanText, isOwner, isAdmin, isVip, canManage, sessionId
                            });
                        } catch (err) {
                            console.error(`❌ Error in ${command}:`, err.message);
                        }
                    }
                } catch (innerErr) {
                    // 🔧 إصلاح: خطأ في رسالة واحدة لا يوقف بقية الرسائل
                    console.error('❌ [handler] message processing error:', innerErr.message);
                }
            }
        } catch (outerErr) {
            console.error('❌ [handler] messages.upsert error:', outerErr.message);
        }
    });

    console.log(`✅ [handler] messages.upsert listener attached for session ${sessionId}`);
}

module.exports = { attachHandlers };

// 🔧 إصلاح: try/catch حول require telegram حتى لا يكسر الملف كله
try {
    require('./telegram');
} catch (e) {
    console.error('❌ [handler] failed to load telegram.js:', e.message);
    console.error('   Stack:', e.stack);
                }
