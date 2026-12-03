const fs = require('fs');
const path = require('path');

// 🔧 استيراد sendButtons (الصحيحة لـ quick_reply) و sendInteractiveMessage (احتياطي)
let sendButtons = null;
let sendInteractiveMessage = null;
try {
    const gifted = require('gifted-btns');
    sendButtons = gifted.sendButtons || null;
    sendInteractiveMessage = gifted.sendInteractiveMessage || null;
    if (!sendButtons && !sendInteractiveMessage) {
        console.warn('⚠️ [menu] gifted-btns exports missing');
    }
} catch (e) {
    console.warn('⚠️ [menu] gifted-btns not installed — using text fallback');
}

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';

// 🚀 cache صورة zarf — تُقرأ من القرص مرة واحدة فقط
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

// ⚠️ تصدير كـ function (index.js يستدعيها كـ function)
module.exports = async (sock, msg, remoteJid, isOwner, formatMsg, ownerNum = '') => {
    const linkedOwner = ownerNum || (sock.user?.id || '').split(':')[0].split('@')[0] || '';

    const menuText = formatMsg(
        `_『 OWNER 👑 』_\n` +
        (linkedOwner ? `_+${linkedOwner}_\n\n` : '\n') +
        `_Welcome to the VENAR Control System._\n` +
        `_Tap the button below to access the sections._`
    );

    const zarfImage = getZarfImage();

    // 1️⃣ المحاولة الأولى: sendButtons (الصحيحة لـ quick_reply)
    if (sendButtons) {
        try {
            const payload = {
                text: menuText,
                footer: BOT_NAME,
                buttons: [
                    { id: '.sections', text: '📂 Sections ↪' }  // الشكل المبسط المدعوم
                ]
            };
            if (zarfImage) payload.image = zarfImage;
            return await sendButtons(sock, remoteJid, payload, { quoted: msg });
        } catch (e) {
            console.error('❌ [menu] sendButtons failed:', e.message);
        }
    }

    // 2️⃣ محاولة احتياطية: sendInteractiveMessage
    if (sendInteractiveMessage) {
        try {
            const payload = zarfImage
                ? {
                    image: zarfImage,
                    caption: menuText,
                    footer: BOT_NAME,
                    interactiveButtons: [{
                        name: 'quick_reply',
                        buttonParamsJson: JSON.stringify({ display_text: '📂 Sections ↪', id: '.sections' })
                    }]
                }
                : {
                    text: menuText,
                    footer: BOT_NAME,
                    interactiveButtons: [{
                        name: 'quick_reply',
                        buttonParamsJson: JSON.stringify({ display_text: '📂 Sections ↪', id: '.sections' })
                    }]
                };
            return await sendInteractiveMessage(sock, remoteJid, payload, { quoted: msg });
        } catch (e) {
            console.error('❌ [menu] sendInteractiveMessage failed:', e.message);
        }
    }

    // 3️⃣ الاحتياط الأخير: نص + صورة
    const fallbackText = menuText + '\n\n_📂 Sections: .sections_';
    if (zarfImage) {
        try {
            return await sock.sendMessage(remoteJid, { image: zarfImage, caption: fallbackText }, { quoted: msg });
        } catch {}
    }
    return sock.sendMessage(remoteJid, { text: fallbackText }, { quoted: msg }).catch(() => {});
};
