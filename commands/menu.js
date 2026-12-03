const fs = require('fs');
const path = require('path');
const { sendInteractiveMessage } = require('gifted-btns');

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';

module.exports = async (sock, msg, remoteJid, isOwner, formatMsg, ownerNum = '') => {
    const linkedOwner = ownerNum || (sock.user?.id || '').split(':')[0].split('@')[0] || '';
    const zarfPath = path.join(__dirname, '../zarf.jpg');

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

    const payload = {
        caption: menuText,
        text: menuText,
        footer: BOT_NAME,
        interactiveButtons: buttons
    };

    if (fs.existsSync(zarfPath)) {
        payload.image = fs.readFileSync(zarfPath);
    }

    return sendInteractiveMessage(sock, remoteJid, payload, { quoted: msg });
};
