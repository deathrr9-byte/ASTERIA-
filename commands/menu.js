const fs = require('fs');
const path = require('path');

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';
const ZAKH = '⎈━━═☾• ❮❄️❯ •☽═━━⎈';
const SIGNATURE = '𝑽𝑬𝑵𝑨𝑹';

let zarfCache = null, zarfPathCache = null, zarfChecked = false;

function getZarfImage() {
    if (zarfChecked) return { buffer: zarfCache, filePath: zarfPathCache };
    zarfChecked = true;
    const paths = [path.join(__dirname, '../zarf.jpg'), path.join(__dirname, '../zarf.png'), path.join(process.cwd(), 'zarf.jpg'), path.join(process.cwd(), 'zarf.png')];
    for (const p of paths) {
        if (fs.existsSync(p)) {
            try {
                zarfPathCache = p; zarfCache = fs.readFileSync(p);
                return { buffer: zarfCache, filePath: zarfPathCache };
            } catch {}
        }
    }
    return { buffer: null, filePath: null };
}

async function menuCommand(sock, msg, remoteJid, isOwner, formatMsg, ownerNum = '') {
    const menuText = 
        `> *『 VENAR BOT MENU 』*\n> \n` +
        `> *🛡️ PROTECTION SYSTEM*\n` +
        `> > \`.sections\` | \`.on\` | \`.off\`\n` +
        `> > \`.mes\` | \`.ved\`\n> \n` +
        `> *👑 OWNER & ACCESS*\n` +
        `> > \`.self\` | \`.all\`\n` +
        `> > \`.add\` | \`.see\` | \`.remove\`\n` +
        `> > \`.can\` | \`.see2\` | \`.remove2\`\n> \n` +
        `> *⚙️ GENERAL*\n` +
        `> > \`.menu\` | \`.help\`\n> \n` +
        `> _💡 Type \`.help <command>\` for details._`;

    const fullText = `${ZAKH}\n${BOT_NAME}\n\n${menuText}\n\n${ZAKH}\n${SIGNATURE}`;
    const { buffer: zarfImage, filePath: zarfPath } = getZarfImage();

    if (zarfImage) {
        try { return await sock.sendMessage(remoteJid, { image: zarfImage, caption: fullText }, { quoted: msg }); } catch {}
        try { return await sock.sendMessage(remoteJid, { image: { url: zarfPath }, caption: fullText }, { quoted: msg }); } catch {}
    }
    return sock.sendMessage(remoteJid, { text: fullText }, { quoted: msg }).catch(() => {});
}
module.exports = menuCommand;
