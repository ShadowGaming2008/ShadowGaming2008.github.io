import test from 'node:test';
import assert from 'node:assert/strict';
import { isImageAttachment, MAX_IMAGE_BYTES, prepareImageAttachment } from '../assets/js/image-attachments.js';

test('accepts bounded image data URLs and rejects other sources', () => {
    assert.equal(isImageAttachment('data:image/webp;base64,YWJj'), true);
    assert.equal(isImageAttachment('data:image/gif;base64,YWJj'), true);
    assert.equal(isImageAttachment('data:image/gif;base64,' + 'A'.repeat(150 * 1024)), false);
    assert.equal(isImageAttachment('https://example.com/image.png'), false);
    assert.equal(isImageAttachment('data:image/svg+xml;base64,YWJj'), false);
    assert.equal(isImageAttachment('data:image/png;base64,' + 'A'.repeat(200 * 1024)), true);
    assert.equal(isImageAttachment('data:image/png;base64,' + 'A'.repeat(400 * 1024)), false);
});

test('rejects unsupported and oversized source files', async () => {
    await assert.rejects(prepareImageAttachment({ type: 'image/svg+xml', size: 10 }), /PNG, JPEG, WebP, or GIF/);
    await assert.rejects(prepareImageAttachment({ type: 'image/gif', size: MAX_IMAGE_BYTES + 1 }), /96 KiB/);
    await assert.rejects(prepareImageAttachment({ type: 'image/png', size: 16 * 1024 * 1024 }), /15 MB/);
});

test('keeps a small GIF animated without converting it to a still', async t => {
    const oldReader = globalThis.FileReader;
    t.after(() => { globalThis.FileReader = oldReader; });
    globalThis.FileReader = class {
        async readAsDataURL(blob) {
            this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
            this.onload();
        }
    };
    const result = await prepareImageAttachment(new Blob(['GIF89a'], { type: 'image/gif' }));
    assert.equal(result, 'data:image/gif;base64,R0lGODlh');
});

test('resizes and reduces an image to the attachment limit', async t => {
    const original = { Image: globalThis.Image, FileReader: globalThis.FileReader, document: globalThis.document };
    t.after(() => Object.assign(globalThis, original));
    let canvas, draws = 0, encodes = 0;
    globalThis.Image = class {
        naturalWidth = 3200;
        naturalHeight = 1600;
        set src(_value) { queueMicrotask(() => this.onload()); }
    };
    globalThis.FileReader = class {
        async readAsDataURL(blob) {
            this.result = 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
            this.onload();
        }
    };
    globalThis.document = {
        createElement: () => (canvas = {
            getContext: () => ({ drawImage: () => draws++ }),
            toBlob: callback => {
                encodes++;
                callback(new Blob([new Uint8Array(encodes === 1 ? MAX_IMAGE_BYTES + 1 : 100)], { type: 'image/webp' }));
            }
        })
    };
    const result = await prepareImageAttachment(new Blob(['image'], { type: 'image/png' }));
    assert.equal(canvas.width, 1280);
    assert.equal(canvas.height, 640);
    assert.equal(draws, 1);
    assert.equal(encodes, 2);
    assert.equal(isImageAttachment(result), true);
});
