import test from 'node:test';
import assert from 'node:assert/strict';
import { build, background, water, gate, bird } from '../games/skyhop/art.js';

test('Skyhop draws its cached town, chimneys and birds at multiple resolutions', () => {
    let draws = 0;
    const context = () => new Proxy({
        createLinearGradient: () => ({ addColorStop() {} }),
        drawImage(image, ...args) {
            draws++;
            if (args.length === 8) {
                const [x, y, w, h] = args;
                assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0);
                assert.ok(x + w <= image.width + 0.01 && y + h <= image.height + 0.01);
            }
        }
    }, { get: (obj, key) => obj[key] ?? (() => {}) });
    const previous = globalThis.document;
    globalThis.document = {
        createElement: () => ({ width: 0, height: 0, getContext: context })
    };
    try {
        for (const scale of [0.6, 1, 1.5]) {
            build(scale);
            const g = context();
            background(g, 345, 1000, 1);
            gate(g, 300, { mid: 280, gap: 170, seed: 280, x: 300 }, 1);
            water(g, 345, 1000);
            bird(g, 180, 260, { color: '#f3c765', beat: 0.5 });
        }
        assert.ok(draws > 20);
    } finally {
        if (previous === undefined) delete globalThis.document;
        else globalThis.document = previous;
    }
});
