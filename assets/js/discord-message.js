import { ic } from './icons.js';
import { avatar } from './util.js';

export const DISCORD_BRIDGE_SENDER = '__chatloop_discord_bridge__';

// Older bridge messages store the Discord name in the text. Keep the stored
// message unchanged and only separate the name for display.
export function discordBridgeMessage(data) {
    if (data?.senderId !== DISCORD_BRIDGE_SENDER) return null;
    const text = String(data.text || '');
    const match = /^Discord · ([^\r\n]{1,64}?): ([\s\S]*)$/u.exec(text);
    return match
        ? { name: match[1], text: match[2] }
        : { name: data.senderName || 'Discord Bridge', text };
}

export function sameMessageSender(a, b) {
    if (!a || !b || a.senderId !== b.senderId) return false;
    if (a.senderId !== DISCORD_BRIDGE_SENDER) return true;
    return discordBridgeMessage(a).name === discordBridgeMessage(b).name;
}

export function discordAvatar(size = 40, data = {}) {
    let photoURL = '';
    try {
        const url = new URL(data.senderPhotoURL);
        if (url.protocol === 'https:') photoURL = url.href;
    } catch {}
    if (photoURL) return avatar({ username: discordBridgeMessage(data)?.name || data.senderName || 'Discord', photoURL }, size);
    return `<span class="discord-avatar-face" style="width:${size}px;height:${size}px" aria-hidden="true">${ic('chat', Math.round(size * .55))}</span>`;
}
