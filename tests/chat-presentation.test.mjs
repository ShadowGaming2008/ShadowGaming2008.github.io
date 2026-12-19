import test from 'node:test';
import assert from 'node:assert/strict';
import { DISCORD_BRIDGE_SENDER, discordBridgeMessage, sameMessageSender, discordAvatar } from '../assets/js/discord-message.js';
import { fitImageScale, clampImagePan, zoomImageAt } from '../assets/js/image-viewer.js';

const bridge = (text, senderName = 'Discord Bridge') => ({ senderId: DISCORD_BRIDGE_SENDER, senderName, text });

test('Discord display separates the author without changing stored messages', () => {
    const data = bridge('Discord · Shadow: hello\nworld');
    assert.deepEqual(discordBridgeMessage(data), { name: 'Shadow', text: 'hello\nworld' });
    assert.equal(data.text, 'Discord · Shadow: hello\nworld');
    assert.equal(discordBridgeMessage({ senderId: 'player', text: data.text }), null);
    assert.deepEqual(discordBridgeMessage(bridge('older message')), { name: 'Discord Bridge', text: 'older message' });
});

test('different Discord authors are never grouped together', () => {
    assert.equal(sameMessageSender(bridge('Discord · A: one'), bridge('Discord · A: two')), true);
    assert.equal(sameMessageSender(bridge('Discord · A: one'), bridge('Discord · B: two')), false);
    assert.match(discordAvatar(20), /discord-avatar-face/);
});

test('Discord messages show their profile picture when available', () => {
    const data = { ...bridge('Discord · Shadow: hello'), senderPhotoURL: 'https://example.com/avatar.png' };
    const html = discordAvatar(40, data);
    assert.match(html, /<img src="https:\/\/example.com\/avatar.png"/);
    assert.match(discordAvatar(40, { ...data, senderPhotoURL: 'data:text/html,hello' }), /discord-avatar-face/);
});

test('image viewer fits large images without enlarging small ones', () => {
    assert.equal(fitImageScale(100, 50, 500, 300), 1);
    assert.equal(fitImageScale(1000, 500, 532, 400), .5);
    assert.equal(fitImageScale(500, 1000, 400, 532), .5);
    assert.equal(fitImageScale(0, 0, 400, 400), 1);
});

test('zoom keeps the pointed-at part of the image in place', () => {
    assert.deepEqual(zoomImageAt({ x: 20, y: -10 }, 1, 2, { x: 100, y: 50 }), { x: -60, y: -70 });
    assert.deepEqual(zoomImageAt({ x: 0, y: 0 }, 1, 2, { x: 10, y: 20 }, { x: 15, y: 25 }), { x: -5, y: -15 });
});

test('panning stops at image edges and centers images that fit', () => {
    assert.deepEqual(clampImagePan({ x: 900, y: -900 }, 1000, 500, 1, 532, 400), { x: 250, y: -66 });
    assert.deepEqual(clampImagePan({ x: 50, y: 50 }, 100, 50, 1, 500, 300), { x: 0, y: 0 });
});
