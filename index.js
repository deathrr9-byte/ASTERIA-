const fs = require('fs');
const path = require('path');
const { jidNormalizedUser } = require('gifted-baileys');

const menuCommand = require('./commands/menu');
const protectionCommand = require('./commands/protection');

const BOT_NAME = "⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️";
const ZAKH = "⎈━━═☾• ❮❄️❯ •☽═━━⎈";

function formatMsg(text) {
    const full = `${ZAKH}\n${BOT_NAME}\n\n${text}\n\n${ZAKH}`;
    return full.split('\n').map(line => `> ${line}`).join('\n');
}

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const accessFile = path.join(dataDir, 'access.json');
const protectionFile = path.join(dataDir, 'protection.json');

if (!fs.existsSync(accessFile)) {
    fs.writeFileSync(accessFile, JSON.stringify({ mode: 'self', owner: '' }, null, 2));
}
if (!fs.existsSync(protectionFile)) {
    fs.writeFileSync(protectionFile, JSON.stringify({ linkProtection: false, contactProtection: false }, null, 2));
}

const getAccess = () => JSON.parse(fs.readFileSync(accessFile, 'utf8'));
const saveAccess = (data) => fs.writeFileSync(accessFile, JSON.stringify(data, null, 2));
const getProtection = () => JSON.parse(fs.readFileSync(protectionFile, 'utf8'));
const saveProtection = (data) => fs.writeFileSync(protectionFile, JSON.stringify(data, null, 2));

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
    const startTime = Math.floor(Date.now() / 1000);

    sock.ev.on('group-participants.update', async (update) => {
        if (typeof protectionCommand.handleAdminProtection === 'function') {
            await protectionCommand.handleAdminProtection(sock, update, ownerPhone);
        }
    });

    sock.ev.on('messages.upsert', async (m) => {
        if (m.type !== 'notify') return;

        for (const msg of m.messages) {
            if (!msg.message) continue;

            const remoteJid = msg.key.remoteJid;
            if (!remoteJid || remoteJid === 'status@broadcast') continue;

            // تجاهل الرسائل القديمة قبل تشغيل البوت فقط
            const msgTime = Number(msg.messageTimestamp || 0);
            if (msgTime && msgTime < startTime - 15) continue;

            const rawSender = msg.key.participantAlt || msg.key.participant || remoteJid;
            const senderJid = jidNormalizedUser(rawSender);
            const altJid = msg.key.participant ? jidNormalizedUser(msg.key.participant) : senderJid;
            const isFromMe = Boolean(msg.key.fromMe);

            const access = getAccess();
            const senderNumber = senderJid.split('@')[0].split(':')[0];
            const altNumber = altJid.split('@')[0].split(':')[0];
            const botNumber = (sock.user?.id || '').split(':')[0].split('@')[0];
            const botLidNumber = (sock.user?.lid || '').split(':')[0].split('@')[0];
            const ownerNum = ownerPhone || access.owner || botNumber;

            if (!access.owner && ownerNum) {
                access.owner = ownerNum;
                saveAccess(access);
            }

            const isOwner = isFromMe ||
                (ownerNum !== '' && (senderNumber === ownerNum || altNumber === ownerNum)) ||
                (botNumber !== '' && (senderNumber === botNumber || altNumber === botNumber)) ||
                (botLidNumber !== '' && (senderNumber === botLidNumber || altNumber === botLidNumber));

            // 1) الحماية التلقائية للروابط وجهات الاتصال
            if (remoteJid.endsWith('@g.us') && typeof protectionCommand.handleAutoProtection === 'function') {
                const wasDeleted = await protectionCommand.handleAutoProtection(sock, msg, remoteJid, senderJid, isOwner);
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

            // منع البوت من قراءة رسائله المرسلة بنفسه (التي تبدأ بزخرفة البوت)
            if (text.startsWith(`> ${ZAKH}`) || text.startsWith(ZAKH)) continue;

            const isCommand = text.startsWith('.');
            const cleanText = isCommand ? text.slice(1).trim() : (buttonId ? buttonId.replace(/^\./, '').trim() : '');
            if (!cleanText) continue;

            // 3) التحقق من القائمة المميزة (VIP) أو الإشراف
            const isVip = typeof protectionCommand.isVipUser === 'function'
                ? await protectionCommand.isVipUser(sock, remoteJid, senderNumber, altNumber)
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
                await menuCommand(sock, msg, remoteJid, isOwner, formatMsg, ownerNum);
                continue;
            }

            const protectionCmds = [
                'sections', 'اقسام', 'أقسام', 'sec_protection', 'حماية', 'الحماية',
                'on', 'off', 'all', 'self', 'mes', 'ved',
                'add', 'see', 'remove', 'can', 'see2', 'remove2'
            ];

            if (protectionCmds.includes(command)) {
                await protectionCommand(
                    sock, msg, command, args, remoteJid, senderJid, isOwner,
                    formatMsg, getAccess, saveAccess, getProtection, saveProtection, isAdmin, isVip, ownerNum
                );
                continue;
            }

            const cmdObj = commandsMap.get(command);
            if (cmdObj) {
                try {
                    await cmdObj.execute({
                        sock, msg, from: remoteJid, sender: senderJid,
                        args, text: cleanText, isOwner, isAdmin, isVip, canManage
                    });
                } catch (err) {
                    console.error(`❌ Error in ${command}:`, err.message);
                }
            }
        }
    });
}

module.exports = { attachHandlers };

require('./telegram');
