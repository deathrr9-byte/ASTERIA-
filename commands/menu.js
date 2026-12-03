const fs = require('fs');
const path = require('path');

let sendInteractiveMessage = null;
try {
    ({ sendInteractiveMessage } = require('gifted-btns'));
} catch (e) {
    console.warn('⚠️ [menu] gifted-btns not installed — using text fallback');
}

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';

let zarfCache = null;
let zarfPathCache = null;
let zarfChecked = false;

function getZarfImage() {
    if (zarfChecked) return { buffer: zarfCache, filePath: zarfPathCache };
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
            try {
                zarfPathCache = p;
                zarfCache = fs.readFileSync(p);
                return { buffer: zarfCache, filePath: zarfPathCache };
            } catch {}
        }
    }
    return { buffer: null, filePath: null };
}

async function menuCommand(sock, msg, remoteJid, isOwner, formatMsg, ownerNum = '') {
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

    const { buffer: zarfImage, filePath: zarfPath } = getZarfImage();

    if (typeof sendInteractiveMessage === 'function') {
        if (zarfImage) {
            try {
                return await sendInteractiveMessage(sock, remoteJid, {
                    image: zarfImage,
                    text: menuText,
                    footer: BOT_NAME,
                    interactiveButtons: buttons
                }, { quoted: msg });
            } catch (e) {
                console.error('❌ [menu] Image Buffer + Buttons failed:', e.message);
            }

            try {
                return await sendInteractiveMessage(sock, remoteJid, {
                    image: { url: zarfPath },
                    text: menuText,
                    footer: BOT_NAME,
                    interactiveButtons: buttons
                }, { quoted: msg });
            } catch (e) {
                console.error('❌ [menu] Image Path + Buttons failed:', e.message);
            }
        } else {
            try {
                return await sendInteractiveMessage(sock, remoteJid, {
                    text: menuText,
                    footer: BOT_NAME,
                    interactiveButtons: buttons
                }, { quoted: msg });
            } catch (e) {
                console.error('❌ [menu] Text + Buttons failed:', e.message);
            }
        }
    }

    const fallbackText = menuText + '\n\n_📂 Sections: .sections_';
    if (zarfImage) {
        try {
            return await sock.sendMessage(remoteJid, { image: zarfImage, caption: fallbackText }, { quoted: msg });
        } catch {}
    }
    return sock.sendMessage(remoteJid, { text: fallbackText }, { quoted: msg }).catch(() => {});
}

module.exports = menuCommand;
