const fs = require('fs');
const path = require('path');
const { sendButtons } = require('gifted-btns');

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';
const ZAKH = '⎈━━═☾• ❮❄️❯ •☽═━━⎈';

function getZarfImage() {
    const paths = [
        path.join(__dirname, '../zarf.jpg'),
        path.join(__dirname, '../MyBot/zarf.jpg'),
        '/storage/emulated/0/MyBot/zarf.jpg',
        path.join(process.cwd(), 'zarf.jpg')
    ];
    for (const p of paths) if (fs.existsSync(p)) return p;
    return null;
}

module.exports = async (sock, msg, jid, isOwner) => {
    const payload = {
        text:
            `${ZAKH}\n${BOT_NAME}\n\n` +
            `_『 ${isOwner ? 'OWNER 👑' : 'ADMIN ❄️'} 』_\n\n` +
            `_Welcome to the VENAR Control System._\n` +
            `_Tap the button below to access the sections._\n\n${ZAKH}`,
        footer: BOT_NAME,
        buttons: [
            { id: '.sections', text: '📂 Sections' }
        ]
    };

    const imgPath = getZarfImage();
    if (imgPath) payload.image = { buffer: fs.readFileSync(imgPath) };

    return sendButtons(sock, jid, payload, { quoted: msg });
};
