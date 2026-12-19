import { GLYPH_MASKS, LETTER_MASKS } from './avatar-masks.js';

const SIZE = 128;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});
const encoder = new TextEncoder();

function color(value) {
    return /^[0-9a-f]{6}$/i.test(value || '')
        ? [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16)) : null;
}

function unpack(value) {
    if (!value) return null;
    const packed = atob(value), pixels = new Uint8Array(SIZE * SIZE);
    let offset = 0;
    for (let i = 0; i < packed.length; i += 2) {
        const count = packed.charCodeAt(i), shade = packed.charCodeAt(i + 1);
        pixels.fill(shade, offset, offset + count);
        offset += count;
    }
    return pixels;
}

function join(parts) {
    const result = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) { result.set(part, offset); offset += part.length; }
    return result;
}

function chunk(type, data) {
    const name = encoder.encode(type), body = join([name, data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
    const result = new Uint8Array(data.length + 12), view = new DataView(result.buffer);
    view.setUint32(0, data.length);
    result.set(body, 4);
    view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
    return result;
}

async function png(pixels) {
    const header = new Uint8Array(13), view = new DataView(header.buffer);
    view.setUint32(0, SIZE); view.setUint32(4, SIZE);
    header[8] = 8; header[9] = 2;
    const compressed = new Uint8Array(await new Response(
        new Blob([pixels]).stream().pipeThrough(new CompressionStream('deflate'))
    ).arrayBuffer());
    return join([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
        chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array())]);
}

export async function renderAvatar(params) {
    const first = color(params.get('c1')) || [124, 106, 245];
    const second = color(params.get('c2')) || first;
    const suppliedAngle = Number(params.get('angle') ?? 135);
    const angle = (Number.isFinite(suppliedAngle) ? suppliedAngle % 360 : 135) * Math.PI / 180;
    const dx = Math.sin(angle), dy = -Math.cos(angle);
    const span = SIZE * (Math.abs(dx) + Math.abs(dy));
    const glyphName = params.get('glyph');
    const glyph = Object.hasOwn(GLYPH_MASKS, glyphName) ? GLYPH_MASKS[glyphName] : null;
    const letter = params.get('letter') || '?';
    const letterMask = Object.hasOwn(LETTER_MASKS, letter) ? LETTER_MASKS[letter] : LETTER_MASKS['?'];
    const base = unpack(glyph ? glyph[0] : letterMask);
    const detail = unpack(glyph?.[1]);
    const pixels = new Uint8Array(SIZE * (SIZE * 3 + 1));
    let pos = 0, mask = 0;
    for (let y = 0; y < SIZE; y++) {
        pixels[pos++] = 0;
        for (let x = 0; x < SIZE; x++, mask++) {
            const t = Math.max(0, Math.min(1, .5 + ((x + .5 - SIZE / 2) * dx + (y + .5 - SIZE / 2) * dy) / span));
            const white = base[mask] / 255, ink = detail ? detail[mask] * .62 / 255 : 0;
            for (let c = 0; c < 3; c++) {
                const bg = first[c] + (second[c] - first[c]) * t;
                const face = bg + (255 - bg) * white;
                pixels[pos++] = Math.round(face + ([20, 22, 28][c] - face) * ink);
            }
        }
    }
    return png(pixels);
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        if (url.pathname !== '/v1/avatar.png' || !['GET', 'HEAD'].includes(request.method))
            return new Response('Not found', { status: 404 });
        const headers = { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=31536000, immutable' };
        if (request.method === 'HEAD') return new Response(null, { headers });
        const cache = typeof caches !== 'undefined' ? caches.default : null;
        if (cache) {
            const hit = await cache.match(request);
            if (hit) return hit;
        }
        const response = new Response(await renderAvatar(url.searchParams), { headers });
        if (cache && ctx) ctx.waitUntil(cache.put(request, response.clone()).catch(() => {}));
        return response;
    }
};
