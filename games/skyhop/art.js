// The cut-paper town. Everything that repeats is painted once on its own canvas and then only moved,
// which keeps the flight smooth on slow laptops.
import { HEIGHT, GROUND, HALF_WIDTH, rng } from './engine.js';
const TILE = 1200;
let Q = 1, layers = null;

function sheet(w, h, paint) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * Q); c.height = Math.ceil(h * Q);
    const g = c.getContext('2d');
    g.scale(Q, Q);
    paint(g);
    return c;
}
// A torn paper band across the tile. Both ends meet so it repeats without a seam.
function ridge(g, color, base, size, seed, points = 9) {
    const r = rng(seed), ys = Array.from({ length: points }, () => base - r() * size), step = TILE / points;
    g.fillStyle = color;
    g.beginPath(); g.moveTo(0, HEIGHT); g.lineTo(0, ys[0]);
    for (let i = 0; i < points; i++) {
        const x0 = i * step, y0 = ys[i], y1 = ys[(i + 1) % points];
        g.bezierCurveTo(x0 + step * .5, y0, x0 + step * .5, y1, x0 + step, y1);
    }
    g.lineTo(TILE, HEIGHT); g.closePath(); g.fill();
}
// A row of canal houses with stepped, pointed and bell gables.
function houses(g, { wall, roof, light, base, min, max, seed, lit }) {
    const r = rng(seed);
    let x = 0;
    while (x < TILE) {
        let w = 54 + Math.round(r() * 5) * 8;
        if (TILE - x - w < 54) w = TILE - x;
        const top = base - min - r() * (max - min), kind = Math.floor(r() * 3), s = w / 8;
        g.fillStyle = wall[Math.floor(r() * wall.length)];
        g.beginPath(); g.moveTo(x, HEIGHT); g.lineTo(x, top);
        if (kind === 0) {
            for (let k = 1; k <= 3; k++) { g.lineTo(x + s * (k - 1), top - 11 * k); g.lineTo(x + s * k, top - 11 * k); }
            for (let k = 3; k >= 1; k--) { g.lineTo(x + w - s * k, top - 11 * k); g.lineTo(x + w - s * (k - 1), top - 11 * k); }
        } else if (kind === 1) g.lineTo(x + w / 2, top - w * .5);
        else { g.quadraticCurveTo(x + w * .22, top - 4, x + w * .28, top - 26); g.quadraticCurveTo(x + w / 2, top - 46, x + w * .72, top - 26); g.quadraticCurveTo(x + w * .78, top - 4, x + w, top); }
        g.lineTo(x + w, top); g.lineTo(x + w, HEIGHT); g.closePath(); g.fill();
        const cols = Math.max(2, Math.floor(w / 24));
        for (let row = 0; top + 14 + row * 34 < base - 22; row++) for (let c = 0; c < cols; c++) {
            g.fillStyle = r() < lit ? light : roof;
            g.fillRect(x + (c + .5) * w / cols - 5, top + 14 + row * 34, 10, 17);
        }
        x += w;
    }
}
export function build(scale) {
    Q = Math.min(1.5, Math.max(.6, scale));
    const W = HALF_WIDTH * 2;
    layers = {
        sky: sheet(TILE, HEIGHT, g => {
            g.fillStyle = '#4b5a7c'; g.fillRect(0, 0, TILE, HEIGHT);
            ridge(g, '#66678a', 150, 34, 21, 5); ridge(g, '#8d7590', 235, 34, 22, 6); ridge(g, '#b98390', 315, 30, 23, 5);
            ridge(g, '#dd9e86', 385, 26, 24, 6); ridge(g, '#f1c097', 450, 22, 25, 5);
        }),
        cloud: sheet(TILE, 260, g => {
            const puff = (x, y, w, c) => {
                g.fillStyle = c; g.beginPath();
                for (const [dx, dy, rx, ry] of [[0, 0, 1, .12], [-.25, -.07, .42, .13], [.3, -.05, .34, .1]]) { g.moveTo(x + dx * w + rx * w, y + dy * w); g.ellipse(x + dx * w, y + dy * w, w * rx, w * ry, 0, 0, 7); }
                g.fill();
            };
            puff(210, 90, 110, '#7d7896'); puff(640, 170, 130, '#a7829a'); puff(1010, 70, 90, '#7d7896');
        }),
        hills: sheet(TILE, HEIGHT, g => { ridge(g, '#a9718a', 440, 60, 31, 6); ridge(g, '#7f5878', 480, 50, 32, 7); }),
        far: sheet(TILE, HEIGHT, g => houses(g, { wall: ['#64587d', '#5c5478', '#6b5c80'], roof: '#524b6d', light: '#e0aa71', base: 545, min: 70, max: 130, seed: 41, lit: .22 })),
        near: sheet(TILE, HEIGHT, g => houses(g, { wall: ['#454469', '#3f4064', '#4d486d'], roof: '#34365a', light: '#f3c765', base: 560, min: 30, max: 82, seed: 42, lit: .5 })),
        water: sheet(TILE, HEIGHT - GROUND, g => {
            g.fillStyle = '#2c3050'; g.fillRect(0, 0, TILE, 60);
            g.fillStyle = '#8a6a62'; g.fillRect(0, 0, TILE, 9);
            g.fillStyle = '#6d5358'; for (let x = 0; x < TILE; x += 24) g.fillRect(x, 0, 2, 9);
            const r = rng(43);
            for (let i = 0; i < 46; i++) { g.fillStyle = r() < .35 ? '#c79a62' : '#414769'; g.fillRect(r() * (TILE - 60), 16 + r() * 26, 14 + r() * 46, 2.5); }
        }),
        brick: sheet(W + 16, HEIGHT, g => {
            g.fillStyle = '#5d3544'; g.fillRect(11, 0, W, HEIGHT); // paper shadow
            g.fillStyle = '#93504c'; g.fillRect(8, 0, W, HEIGHT);
            const r = rng(44);
            for (let y = 26, row = 0; y < HEIGHT; y += 13, row++) for (let x = row % 2 ? -11 : 0; x < W; x += 22) {
                g.fillStyle = ['#a65f55', '#9c5750', '#b06a5b'][Math.floor(r() * 3)];
                const a = Math.max(0, x) + 8, b = Math.min(W, x + 20) + 8;
                g.fillRect(a, y, b - a, 10.5);
            }
            g.fillStyle = '#34365a'; g.fillRect(2, 0, W + 12, 20);
            g.fillStyle = '#4a5078'; g.fillRect(2, 0, W + 12, 14);
        }),
        // Crates hoisted on ropes, the way canal houses bring up furniture. Drawn from the bottom crate up.
        crate: sheet(W + 16, HEIGHT, g => {
            for (let y = HEIGHT - 50; y > -50; y -= 54) {
                g.fillStyle = '#4a3a4d'; g.fillRect(22, y - 6, 3, 8); g.fillRect(W - 9, y - 6, 3, 8);
                g.fillStyle = '#6e4a3f'; g.fillRect(11, y + 2, W, 48);
                g.fillStyle = '#c08b55'; g.fillRect(8, y, W, 48);
                g.fillStyle = '#a97444'; for (let k = 1; k < 4; k++) g.fillRect(8, y + k * 12 - 1, W, 2);
                g.strokeStyle = '#d9a66b'; g.lineWidth = 7; g.strokeRect(11.5, y + 3.5, W - 7, 41);
                g.beginPath(); g.moveTo(14, y + 42); g.lineTo(W + 2, y + 6); g.stroke();
            }
        })
    };
}

const tile = (g, img, shift, y, h, viewW) => { for (let x = -(((shift % TILE) + TILE) % TILE); x < viewW; x += TILE) g.drawImage(img, x, y, TILE + .6, h); };
export function background(g, cam, viewW, t) {
    tile(g, layers.sky, 0, 0, HEIGHT, viewW);
    g.fillStyle = '#fbe3b6'; g.beginPath(); g.arc(viewW * .72, 372, 58, 0, 7); g.fill();
    tile(g, layers.cloud, cam * .04 + t * 4, 30, 260, viewW);
    tile(g, layers.hills, cam * .1, 0, HEIGHT, viewW);
    tile(g, layers.far, cam * .28, 0, HEIGHT, viewW);
    tile(g, layers.near, cam * .55, 0, HEIGHT, viewW);
}
export const water = (g, cam, viewW) => tile(g, layers.water, cam, GROUND, HEIGHT - GROUND, viewW);
export function gate(g, x, o, t) {
    const w = HALF_WIDTH * 2 + 16, left = x - w / 2, top = o.mid - o.gap / 2, bottom = o.mid + o.gap / 2;
    g.drawImage(layers.crate, 0, (HEIGHT - top) * Q, w * Q, top * Q, left, 0, w, top);
    g.drawImage(layers.brick, 0, 0, w * Q, (GROUND - bottom) * Q, left, bottom, w, GROUND - bottom);
    if (o.seed === null || o.taken) return;
    const y = o.seed + Math.sin(t * 3 + o.x) * 3, dot = (color, rx, ry) => { g.fillStyle = color; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); };
    g.fillStyle = '#4a3a4d'; g.fillRect(x - 5, y - 16, 10, 5);
    dot('#c98a3b', 12, 13); dot('#ffd978', 8, 11); dot('#fff3cf', 3, 6);
}
// A swallow in a few pieces of paper. `beat` is 0 when the wing is up and 1 when it is pushed down.
export function bird(g, x, y, { color, tilt = 0, beat = .5, alpha = 1, size = 1 }) {
    g.save();
    g.globalAlpha = alpha;
    g.translate(x, y); g.rotate(tilt); g.scale(size, size);
    const shape = (fill, draw) => { g.fillStyle = fill; g.beginPath(); draw(); g.closePath(); g.fill(); };
    shape('#2b2f4b', () => { g.moveTo(-10, -2); g.lineTo(-34, -9); g.lineTo(-21, 0); g.lineTo(-33, 8); g.lineTo(-9, 5); });
    shape('#2b2f4b', () => g.ellipse(0, 0, 16, 11, 0, 0, 7));
    shape('#fbf0da', () => { g.moveTo(-12, 4); g.quadraticCurveTo(2, 14, 14, 3); g.quadraticCurveTo(2, 4, -12, 4); });
    shape(color, () => g.ellipse(9, 2.5, 6, 4.5, .3, 0, 7));
    shape('#e08a4c', () => { g.moveTo(15, -3); g.lineTo(23, 0); g.lineTo(15, 3); });
    shape('#fbf0da', () => g.arc(9, -4, 2.6, 0, 7));
    shape('#1c1f35', () => g.arc(9.6, -4, 1.4, 0, 7));
    const lift = -24 + beat * 42;
    shape('#20233c', () => { g.moveTo(5, -3); g.quadraticCurveTo(-4, lift * .9, -20, lift); g.quadraticCurveTo(-13, lift * .3, -8, 3); });
    shape(color, () => { g.moveTo(3, -2); g.quadraticCurveTo(-4, lift * .62, -13, lift * .72); g.quadraticCurveTo(-8, lift * .2, -5, 2); });
    g.restore();
}
