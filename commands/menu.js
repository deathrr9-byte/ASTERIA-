const fs = require('fs');
const path = require('path');

let sendInteractiveMessage = null;
try { ({ sendInteractiveMessage } = require('gifted-btns')); }
catch { console.warn('⚠️ gifted-btns not installed, using text fallback'); }

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';
const ZAKH = '❐═━━━═╊⊰🍷⊱╉═━━━═❐';
const formatMsg = (text) => `${ZAKH}\n\n${text}\n\n${ZAKH}\n> 𝑶𝑹𝑬𝑵`;

// Cache صورة zarf (تُقرأ مرة واحدة)
let zarfCache = null, zarfChecked = false;
function getZarfImage() {
    if (zarfChecked) return zarfCache;
    zarfChecked = true;
    const paths = [
        path.join(__dirname, '../zarf.jpg'),
        path.join(__dirname, '../zarf.png'),
        path.join(__dirname, '../zarf.jpeg'),
        path.join(process.cwd(), 'zarf.jpg'),
        path.join(process.cwd(), 'zarf.png')
    ];
    for (const p of paths) {
        if (fs.existsSync(p)) {
            try { zarfCache = fs.readFileSync(p); return zarfCache; } catch {}
        }
    }
    return null;
}

module.exports = {
    name: 'menu',
    aliases: ['قائمة', 'القائمة', 'menue', 'help_menu'],
    execute: async ({ sock, msg, from, sender, args }) => {
        const botPhone = (sock.user?.id || '').split(':')[0].split('@')[0] || '';
        const menuText = formatMsg(
            `_『 OWNER 👑 』_\n` +
            (botPhone ? `_+${botPhone}_\n\n` : '\n') +
            `_Welcome to the VENAR Control System._\n` +
            `_Tap the button below to access the sections._`
        );
        const buttons = [{
            name: 'quick_reply',
            buttonParamsJson: JSON.stringify({ display_text: '📂 Sections ↪', id: '.sections' })
        }];
        const img = getZarfImage();

        if (sendInteractiveMessage) {
            try {
                const payload = img
                    ? { image: img, caption: menuText, footer: BOT_NAME, interactiveButtons: buttons }
                    : { text: menuText, footer: BOT_NAME, interactiveButtons: buttons };
                return await sendInteractiveMessage(sock, from, payload, { quoted: msg });
            } catch (e) {
                console.error('❌ [menu] interactive:', e.message);
            }
        }
        const fbText = menuText + '\n\n_📂 Sections: .sections_';
        if (img) {
            try { return await sock.sendMessage(from, { image: img, caption: fbText }, { quoted: msg }); } catch {}
        }
        return sock.sendMessage(from, { text: fbText }, { quoted: msg }).catch(() => {});
    }
};
