const fs = require('fs');
const path = require('path');

// 🔧 نفس الـ fallback
let sendInteractiveMessage;
try { ({ sendInteractiveMessage } = require('gifted-btns')); }
catch {
    sendInteractiveMessage = async () => {
        throw new Error('gifted-btns not installed');
    };
}

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';

// 🚀 Cache لصورة zarf — يُقرأ من القرص مرة واحدة فقط
let menuImageCache = null;
let menuImageChecked = false;

function getZarfImage() {
    if (menuImageChecked) return menuImageCache;
    menuImageChecked = true;
    const paths = [
        path.join(__dirname, '../zarf.jpg'),
        path.join(__dirname, '../zarf.png'),
        path.join(__dirname, '../zarf.jpeg'),
        path.join(process.cwd(), 'zarf.jpg'),
        path.join(process.cwd(), 'zarf.png'),
        path.join(process.cwd(), 'zarf.jpeg')
    ];
    for (const p of paths) {
        if (fs.existsSync(p)) {
            try { menuImageCache = fs.readFileSync(p); return menuImageCache; } catch {}
        }
    }
    return null;
}

module.exports = async (sock, msg, remoteJid, isOwner, formatMsg, ownerNum = '') => {
    const linkedOwner = ownerNum || (sock.user?.id || '').split(':')[0].split('@')[0] || '';

    const menuText = formatMsg(
        `_『 OWNER 👑 』_\n` +
        (linkedOwner ? `_+${linkedOwner}_\n\n` : '\n') +
        `_Welcome to the VENAR Control System._\n` +
        `_Tap the button below to access the sections._`
    );

    const buttons = [{
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
            display_text: '📂 Sections ↪',
            id: '.sections'
        })
    }];

    const zarfImage = getZarfImage();

    const payload = zarfImage
        ? {
            image: zarfImage,
            caption: menuText,
            footer: BOT_NAME,
            interactiveButtons: buttons
        }
        : {
            text: menuText,
            footer: BOT_NAME,
            interactiveButtons: buttons
        };

    try {
        return await sendInteractiveMessage(sock, remoteJid, payload, { quoted: msg });
    } catch (e) {
        // 🔧 fallback: لو الأزرار غير مدعومة، أرسل نصاً مع تلميح
        console.error('❌ [menu] sendInteractiveMessage failed:', e.message);
        const fallbackText = menuText + '\n\n_📂 Sections: .sections_';
        if (zarfImage) {
            return sock.sendMessage(remoteJid, {
                image: zarfImage,
                caption: fallbackText
            }, { quoted: msg }).catch(() => {
                return sock.sendMessage(remoteJid, { text: fallbackText }, { quoted: msg }).catch(() => {});
            });
        }
        return sock.sendMessage(remoteJid, { text: fallbackText }, { quoted: msg }).catch(() => {});
    }
};
