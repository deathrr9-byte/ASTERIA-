const { sendInteractiveMessage } = require('gifted-btns');

const BOT_NAME = '⏤͟͟͞͞𝑽𝑬𝑵𝑨𝑹↯⃝❄️';

module.exports = async (sock, msg, remoteJid, isOwner, formatMsg, ownerNum = '') => {
    const linkedOwner = ownerNum || (sock.user?.id || '').split(':')[0].split('@')[0] || 'Unknown';

    const buttons = [{
        name: 'single_select',
        buttonParamsJson: JSON.stringify({
            title: '❄️ VENAR MENU',
            sections: [{
                title: 'Main Sections',
                rows: [
                    { header: 'Protection', title: '🛡️ Protection Panel', description: 'Anti-Link, Anti-Contact, VIP & Admin Trust', id: '.sections' }
                ]
            }]
        })
    }];

    return sendInteractiveMessage(sock, remoteJid, {
        text: formatMsg(
            `_『 ❄️ VENAR BOT MENU 』_\n\n` +
            `👑 _OWNER:_ *+${linkedOwner}*\n` +
            `⚡ _STATUS:_ *Online 🟢*\n\n` +
            `_Select a section from the menu below._`
        ),
        footer: BOT_NAME,
        interactiveButtons: buttons
    }, { quoted: msg });
};
