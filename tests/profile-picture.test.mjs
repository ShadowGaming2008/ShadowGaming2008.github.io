import test from 'node:test';
import assert from 'node:assert/strict';
import { PICTURE_COOLDOWN, pictureWait, pictureWaitText, prepareProfilePicture } from '../assets/js/profile-picture.js';

test('profile picture changes wait fourteen days after an upload', () => {
    const time = 100000000;
    assert.equal(pictureWait(null, time), 0);
    assert.equal(pictureWait(time, time), PICTURE_COOLDOWN);
    assert.equal(pictureWait({ toMillis: () => time }, time + PICTURE_COOLDOWN), 0);
    assert.equal(pictureWaitText(1000), '1 day');
});
test('unsupported files are rejected before image decoding', async () => {
    await assert.rejects(prepareProfilePicture({ type: 'image/svg+xml', size: 10 }));
    await assert.rejects(prepareProfilePicture({ type: 'image/png', size: 11 * 1024 * 1024 }));
});
