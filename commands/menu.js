const fs = require('fs');
const path = require('path');

let sendInteractiveMessage = null;
try {
    ({ sendInteractiveMessage } = require('gifted-btns'));
    if (!sendInteractiveMessage) {
        console.warn('⚠️ [menu] gifted-btns has no sendInteractiveMessage export');
    }
} catch (e) {
    console.warn('⚠️ [menu] gifted-btns not installed — using text fallback');
}

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';

let zarfCache = null;
let zarfChecked = false;
function getZarfImage() {
    if (zarfChecked) return zarfCache;
    zarfChecked = true;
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
            try { zarfCache = fs.readFileSync(p); return zarfCache; } catch {}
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

    // 1️⃣ المحاولة الأولى: صورة + زر تفاعلي (باستخدام text بدلاً من caption)
    if (sendInteractiveMessage) {
        if (zarfImage) {
            try {
                return await sendInteractiveMessage(sock, remoteJid, {
                    image: zarfImage,
                    text: menuText,
                    footer: BOT_NAME,
                    interactiveButtons: buttons
                }, { quoted: msg });
            } catch (e) {
                console.error('❌ [menu] Image+Buttons failed:', e.message);
            }
        }

        // 2️⃣ المحاولة الثانية: نص + زر تفاعلي (إذا رفضت المكتبة الصورة)
        try {
            return await sendInteractiveMessage(sock, remoteJid, {
                text: menuText,
                footer: BOT_NAME,
                interactiveButtons: buttons
            }, { quoted: msg });
        } catch (e) {
            console.error('❌ [menu] Text+Buttons failed:', e.message);
        }
    }

    // 3️⃣ الاحتياط الأخير: صورة + نص بدون زر
    const fallbackText = menuText + '\n\n_📂 Sections: .sections_';
    if (zarfImage) {
        try {
            return await sock.sendMessage(remoteJid, { image: zarfImage, caption: fallbackText }, { quoted: msg });
        } catch {}
    }
    return sock.sendMessage(remoteJid, { text: fallbackText }, { quoted: msg }).catch(() => {});
};
