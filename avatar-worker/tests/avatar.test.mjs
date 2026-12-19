import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import worker, { renderAvatar } from '../src/index.js';
import { GLYPH_MASKS, LETTER_MASKS } from '../src/avatar-masks.js';

function pixels(png) {
    const data = Buffer.from(png), chunks = [];
    assert.deepEqual([...data.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(data.readUInt32BE(16), 128);
    assert.equal(data.readUInt32BE(20), 128);
    for (let i = 8; i < data.length;) {
        const length = data.readUInt32BE(i), type = data.toString('ascii', i + 4, i + 8);
        if (type === 'IDAT') chunks.push(data.subarray(i + 8, i + 8 + length));
        i += length + 12;
    }
    return inflateSync(Buffer.concat(chunks));
}
function pixel(raw, x, y) {
    const offset = y * (128 * 3 + 1) + 1 + x * 3;
    return [...raw.subarray(offset, offset + 3)];
}
const render = async query => pixels(await renderAvatar(new URLSearchParams(query)));

test('renders selected glyphs on the supplied solid colour', async () => {
    const raw = await render('glyph=crown&c1=12ab34');
    assert.deepEqual(pixel(raw, 0, 0), [18, 171, 52]);
    assert.ok(raw.filter(x => x === 255).length > 100);
    assert.ok(GLYPH_MASKS.crown);
});

test('gradient direction and initial change the image', async () => {
    const a = await render('letter=A&c1=ff0000&c2=0000ff&angle=90');
    const b = await render('letter=B&c1=ff0000&c2=0000ff&angle=90');
    assert.ok(pixel(a, 0, 0)[0] > pixel(a, 127, 0)[0]);
    assert.notDeepEqual(a, b);
    assert.ok(LETTER_MASKS['Ж']);
});

test('unknown shapes use a letter fallback and endpoint returns PNG', async () => {
    const response = await worker.fetch(new Request('https://example.com/v1/avatar.png?glyph=constructor&letter=A&c1=112233'));
    assert.equal(response.headers.get('Content-Type'), 'image/png');
    assert.deepEqual(pixel(pixels(await response.arrayBuffer()), 0, 0), [17, 34, 51]);
    assert.equal((await worker.fetch(new Request('https://example.com/'))).status, 404);
});
