const giftedBaileys = require('gifted-baileys');
const makeWASocket = giftedBaileys.default || giftedBaileys.makeWASocket;
const {
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestWaWebVersion,
    makeCacheableSignalKeyStore
} = giftedBaileys;

const P = require('pino');
const fs = require('fs');
const path = require('path');
const { attachHandlers } = require('./index');

const TOKEN = '8825788495:AAEr_U0uZd9xBulwvTRkkIFR9OwFU-RNeYc';
const API = `https://api.telegram.org/bot${TOKEN}`;
const MAX_USERS = 5;
const SESSIONS_ROOT = path.join(__dirname, 'tg_sessions');
const LINKED_DB = path.join(__dirname, 'data', 'tg_linked.json');

fs.mkdirSync(SESSIONS_ROOT, { recursive: true });
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
if (!fs.existsSync(LINKED_DB)) fs.writeFileSync(LINKED_DB, JSON.stringify([]), 'utf8');

const logger = P({ level: 'silent' });
const waitingPhone = new Map();
const activeSockets = new Map();
let cachedWaVersion = null;

(async () => {
    try { cachedWaVersion = (await fetchLatestWaWebVersion()).version; } catch {}
})();

const getLinked = () => { try { return JSON.parse(fs.readFileSync(LINKED_DB, 'utf8')); } catch { return []; } };
const saveLinked = (list) => fs.writeFileSync(LINKED_DB, JSON.stringify(list, null, 2), 'utf8');

function getZarfImage() {
    const paths = [
        path.join(__dirname, 'zarf.jpg'),
        path.join(__dirname, 'MyBot', 'zarf.jpg'),
        '/storage/emulated/0/MyBot/zarf.jpg',
        path.join(process.cwd(), 'zarf.jpg')
    ];
    for (const p of paths) if (fs.existsSync(p)) return p;
    return null;
}

async function tgCall(method, body) {
    try {
        const res = await fetch(`${API}/${method}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        return await res.json();
    } catch { return { ok: false }; }
}

const MAIN_CAPTION =
`✨ ⎈━━═☾• ❮❄️ V E N A R ❄️❯ •☽═━━⎈ ✨

👋 Welcome to Venar Bot
🔥 The ultimate WhatsApp management tool.

👇 Please click the "Link WhatsApp Account" button below to get started. 🥂`;

const MAIN_KEYBOARD = {
    inline_keyboard: [
        [{ text: '🔗 Link WhatsApp Account 🔗', callback_data: 'link_wa' }],
        [
            { text: '📊 Bot Status', callback_data: 'bot_status' },
            { text: '💡 Help', callback_data: 'bot_help' }
        ]
    ]
};

const BACK_KEYBOARD = {
    inline_keyboard: [[{ text: '🔙 Back to Main Menu', callback_data: 'main_menu' }]]
};

async function sendPhotoMenu(chatId) {
    const imgPath = getZarfImage();
    if (imgPath) {
        try {
            const form = new FormData();
            form.append('chat_id', String(chatId));
            form.append('caption', MAIN_CAPTION);
            form.append('reply_markup', JSON.stringify(MAIN_KEYBOARD));
            form.append('photo', new Blob([fs.readFileSync(imgPath)], { type: 'image/jpeg' }), 'zarf.jpg');
            const res = await fetch(`${API}/sendPhoto`, { method: 'POST', body: form });
            const data = await res.json();
            if (data.ok) return data;
        } catch {}
    }
    return tgCall('sendMessage', { chat_id: chatId, text: MAIN_CAPTION, reply_markup: MAIN_KEYBOARD });
}

async function editSmooth(chatId, messageId, isPhoto, text, reply_markup) {
    const method = isPhoto ? 'editMessageCaption' : 'editMessageText';
    const payload = isPhoto
        ? { chat_id: chatId, message_id: messageId, caption: text, reply_markup }
        : { chat_id: chatId, message_id: messageId, text, reply_markup };
    return tgCall(method, payload);
}

async function connectUserSession(phone, chatId, loadingId, isRetry = false) {
    const sessionDir = path.join(SESSIONS_ROOT, phone);
    fs.mkdirSync(sessionDir, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
    const sock = makeWASocket({
        ...(cachedWaVersion ? { version: cachedWaVersion } : {}),
        auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
        printQRInTerminal: false,
        logger,
        browser: ['Linux', 'Chrome', ''],
        getMessage: async () => ({ conversation: '' })
    });

    activeSockets.set(phone, sock);
    sock.ev.on('creds.update', saveCreds);

    // تفعيل الأوامر والحماية لهذا الحساب المربوط
    attachHandlers(sock, phone);

    let expireTimer = null;

    if (!state.creds.registered && !isRetry && chatId) {
        await new Promise(r => setTimeout(r, 1500));
        try {
            const code = await sock.requestPairingCode(phone);
            const formatted = code?.match(/.{1,4}/g)?.join('-') || code;
            const codeText =
`✨ ⎈━━═☾• ❮❄️ C O D E ❄️❯ •☽═━━⎈ ✨

🔑 Your Pairing Code:
\`${formatted}\`

📱 Number: +${phone}
⏰ Valid for 2 minutes.

Open WhatsApp > Linked Devices > Link with phone number.`;

            if (loadingId) {
                await tgCall('editMessageText', { chat_id: chatId, message_id: loadingId, text: codeText, parse_mode: 'Markdown' });
            } else {
                await tgCall('sendMessage', { chat_id: chatId, text: codeText, parse_mode: 'Markdown' });
            }

            expireTimer = setTimeout(() => {
                if (!state.creds.registered) {
                    try { sock.end(); } catch {}
                    activeSockets.delete(phone);
                    tgCall('sendMessage', { chat_id: chatId, text: `⏰ Pairing code for +${phone} expired. Please try again.` });
                }
            }, 2 * 60 * 1000);
        } catch (err) {
            if (loadingId) {
                await tgCall('editMessageText', { chat_id: chatId, message_id: loadingId, text: `❌ Failed: ${err.message}` });
            }
            return;
        }
    }

    sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
        if (connection === 'open') {
            if (expireTimer) clearTimeout(expireTimer);
            console.log(`✅ WhatsApp Connected: +${phone}`);
            if (chatId) {
                let list = getLinked().filter(u => u.phone !== phone && u.chatId !== chatId);
                list.push({ chatId, phone, connectedAt: Date.now() });
                saveLinked(list);
                if (!isRetry) {
                    await tgCall('sendMessage', { chat_id: chatId, text: `✅ WhatsApp account +${phone} linked and ready! Try sending .menu` });
                }
            }
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            if (statusCode === DisconnectReason.loggedOut) {
                if (expireTimer) clearTimeout(expireTimer);
                activeSockets.delete(phone);
                saveLinked(getLinked().filter(u => u.phone !== phone));
            } else if (statusCode === 515 || state.creds.registered) {
                setTimeout(() => connectUserSession(phone, chatId, null, true), 2000);
            }
        }
    });
}

async function handleCallback(query) {
    const chatId = query.message.chat.id;
    const msgId = query.message.message_id;
    const isPhoto = Boolean(query.message.photo);
    const data = query.data;

    await tgCall('answerCallbackQuery', { callback_query_id: query.id });

    if (data === 'main_menu') {
        waitingPhone.delete(chatId);
        return editSmooth(chatId, msgId, isPhoto, MAIN_CAPTION, MAIN_KEYBOARD);
    }

    if (data === 'bot_status') {
        const linked = getLinked();
        const uptimeMin = Math.floor(process.uptime() / 60);
        const statusText =
`✨ ⎈━━═☾• ❮❄️ S T A T U S ❄️❯ •☽═━━⎈ ✨

🟢 System Status: Online
👥 Linked Accounts: ${linked.length} / ${MAX_USERS}
⚡ Slots Available: ${Math.max(0, MAX_USERS - linked.length)}
⏱️ Uptime: ${uptimeMin} min`;
        return editSmooth(chatId, msgId, isPhoto, statusText, BACK_KEYBOARD);
    }

    if (data === 'bot_help') {
        const helpText =
`✨ ⎈━━═☾• ❮❄️ H E L P ❄️❯ •☽═━━⎈ ✨

📌 How to Link WhatsApp:
1. Click "Link WhatsApp Account".
2. Send your phone number with country code (digits only, e.g. 967714267077).
3. Enter the 8-digit code in WhatsApp > Linked Devices within 2 minutes.`;
        return editSmooth(chatId, msgId, isPhoto, helpText, BACK_KEYBOARD);
    }

    if (data === 'link_wa') {
        const linked = getLinked();
        const alreadyLinked = linked.find(u => u.chatId === chatId);
        if (!alreadyLinked && linked.length >= MAX_USERS) {
            return editSmooth(chatId, msgId, isPhoto, `❌ Maximum limit reached (${MAX_USERS}/${MAX_USERS} users).`, BACK_KEYBOARD);
        }
        waitingPhone.set(chatId, { msgId, isPhoto });
        const promptText =
`✨ ⎈━━═☾• ❮❄️ L I N K ❄️❯ •☽═━━⎈ ✨

📱 Send your WhatsApp phone number with country code.
Example: 967714267077

⚠️ Digits only, without "+" or spaces.`;
        return editSmooth(chatId, msgId, isPhoto, promptText, BACK_KEYBOARD);
    }
}

async function handleMessage(msg) {
    const chatId = msg.chat.id;
    const text = (msg.text || '').trim();
    if (!text) return;

    if (/^\/(start|menu)/i.test(text)) {
        waitingPhone.delete(chatId);
        return sendPhotoMenu(chatId);
    }

    if (text.startsWith('/') || !waitingPhone.has(chatId)) return;

    const phone = text.replace(/\D/g, '');
    if (phone.length < 8 || phone.length > 15 || phone.startsWith('0')) {
        return tgCall('sendMessage', { chat_id: chatId, text: '❌ Invalid number. Example: 967714267077' });
    }

    const linked = getLinked();
    const already = linked.find(u => u.phone === phone || u.chatId === chatId);
    if (!already && linked.length >= MAX_USERS) {
        waitingPhone.delete(chatId);
        return tgCall('sendMessage', { chat_id: chatId, text: `❌ Limit reached (${MAX_USERS}/${MAX_USERS}).` });
    }

    waitingPhone.delete(chatId);
    const loading = await tgCall('sendMessage', { chat_id: chatId, text: `⚡ Generating pairing code for +${phone}...` });
    const sessionDir = path.join(SESSIONS_ROOT, phone);
    if (fs.existsSync(sessionDir)) fs.rmSync(sessionDir, { recursive: true, force: true });

    await connectUserSession(phone, chatId, loading?.result?.message_id, false);
}

// إعادة تشغيل جميع الحسابات المربوطة مسبقاً عند بدء السيرفر
for (const user of getLinked()) {
    if (user.phone && fs.existsSync(path.join(SESSIONS_ROOT, user.phone))) {
        connectUserSession(user.phone, user.chatId, null, true).catch(() => {});
    }
}

let offset = 0;
async function pollTelegram() {
    while (true) {
        try {
            const res = await fetch(`${API}/getUpdates?offset=${offset}&timeout=25`);
            const data = await res.json();
            if (data.ok && Array.isArray(data.result)) {
                for (const update of data.result) {
                    offset = update.update_id + 1;
                    if (update.callback_query) handleCallback(update.callback_query).catch(() => {});
                    else if (update.message) handleMessage(update.message).catch(() => {});
                }
            }
        } catch {
            await new Promise(r => setTimeout(r, 3000));
        }
    }
}

console.log('🤖 Telegram Bot is running...');
pollTelegram();
