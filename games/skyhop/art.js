// The illustrated town. Everything that repeats is painted once on its own canvas and then only moved,
// which keeps the flight smooth on slow laptops.
import { HEIGHT, GROUND, HALF_WIDTH, rng } from './engine.js';
import { GAME_ART } from './art-config.js?v=2';
const TILE = 1200;
let Q = 1, layers = null;
const sprites = {};
for (const [name, path] of Object.entries(typeof Image === 'undefined' ? {} : GAME_ART)) {
    if (!path || name === 'cover') continue;
    const img = new Image();
    img.onload = () => { sprites[name] = img; };
    img.src = new URL(path, import.meta.url).href;
}

function sheet(w, h, paint) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * Q); c.height = Math.ceil(h * Q);
    const g = c.getContext('2d');
    g.scale(Q, Q);
    paint(g);
    return c;
}
// A distant ridge across the tile. Both ends meet so it repeats without a seam.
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
        g.fillStyle = roof;
        g.fillRect(x, top + 2, w, 4);
        g.fillStyle = light;
        g.fillRect(x + 3, top + 7, w - 6, 1.5);
        if (w > 70) {
            const cx = x + w * .7;
            g.fillStyle = roof; g.fillRect(cx, top - 25, 9, 20);
            g.fillStyle = light; g.fillRect(cx - 2, top - 25, 13, 3);
        }
        const cols = Math.max(2, Math.floor(w / 24));
        for (let row = 0; top + 14 + row * 34 < base - 22; row++) for (let c = 0; c < cols; c++) {
            const wx = x + (c + .5) * w / cols - 5, wy = top + 14 + row * 34;
            g.fillStyle = roof; g.fillRect(wx - 2, wy - 2, 14, 20);
            g.fillStyle = r() < lit ? light : '#527b91'; g.fillRect(wx, wy, 10, 16);
            g.fillStyle = roof; g.fillRect(wx + 4, wy, 2, 16); g.fillRect(wx, wy + 8, 10, 2);
            g.fillStyle = light; g.fillRect(wx - 2, wy + 17, 14, 2);
        }
        x += w;
    }
}
export function build(scale) {
    Q = Math.min(1.5, Math.max(.6, scale));
    const W = HALF_WIDTH * 2;
    layers = {
        sky: sheet(TILE, HEIGHT, g => {
            const sky = g.createLinearGradient(0, 0, 0, HEIGHT);
            sky.addColorStop(0, '#26759b'); sky.addColorStop(.46, '#6dc9ce'); sky.addColorStop(.83, '#f6c38f'); sky.addColorStop(1, '#ffe3a8');
            g.fillStyle = sky; g.fillRect(0, 0, TILE, HEIGHT);
            ridge(g, '#87c8c8', 390, 24, 21, 5); ridge(g, '#95b9b6', 425, 28, 22, 6);
        }),
        cloud: sheet(TILE, 260, g => {
            const puff = (x, y, w, c) => {
                g.fillStyle = c; g.beginPath();
                for (const [dx, dy, rx, ry] of [[0, 0, 1, .12], [-.25, -.07, .42, .13], [.3, -.05, .34, .1]]) { g.moveTo(x + dx * w + rx * w, y + dy * w); g.ellipse(x + dx * w, y + dy * w, w * rx, w * ry, 0, 0, 7); }
                g.fill();
            };
            puff(210, 90, 110, '#b6e7dc'); puff(640, 170, 130, '#cfebd6'); puff(1010, 70, 90, '#b6e7dc');
            g.fillStyle = '#d9f3df';
            g.fillRect(143, 113, 102, 3); g.fillRect(580, 192, 110, 3); g.fillRect(979, 92, 65, 3);
        }),
        hills: sheet(TILE, HEIGHT, g => { ridge(g, '#6ca5a9', 440, 60, 31, 6); ridge(g, '#4b8899', 480, 50, 32, 7); }),
        far: sheet(TILE, HEIGHT, g => houses(g, { wall: ['#779db1', '#648da5', '#819eaa'], roof: '#4c7692', light: '#f6d49a', base: 545, min: 70, max: 130, seed: 41, lit: .22 })),
        near: sheet(TILE, HEIGHT, g => houses(g, { wall: ['#c16f5b', '#b76758', '#cd785e'], roof: '#345775', light: '#ffe0a0', base: 560, min: 30, max: 82, seed: 42, lit: .7 })),
        water: sheet(TILE, HEIGHT - GROUND, g => {
            g.fillStyle = '#276e88'; g.fillRect(0, 0, TILE, 60);
            g.fillStyle = '#d78b64'; g.fillRect(0, 0, TILE, 9);
            g.fillStyle = '#a85b50'; for (let x = 0; x < TILE; x += 24) g.fillRect(x, 0, 2, 9);
            const r = rng(43);
            for (let i = 0; i < 46; i++) { g.fillStyle = r() < .35 ? '#f6d49a' : '#63b6be'; g.fillRect(r() * (TILE - 60), 16 + r() * 26, 14 + r() * 46, 2.5); }
        }),
        brick: sheet(W + 16, HEIGHT, g => {
            g.fillStyle = '#593747'; g.fillRect(6, 0, W + 4, HEIGHT);
            g.fillStyle = '#a94e42'; g.fillRect(9, 0, W - 2, HEIGHT);
            const r = rng(44);
            for (let y = 1, row = 0; y < HEIGHT; y += 16, row++) for (let x = row % 2 ? -14 : 0; x < W - 2; x += 28) {
                const a = Math.max(0, x) + 9, b = Math.min(W - 2, x + 26) + 9;
                g.fillStyle = ['#df7354', '#e6815d', '#d96a50'][Math.floor(r() * 3)];
                g.fillRect(a, y, b - a, 13);
                g.fillStyle = '#f39a70'; g.fillRect(a + 1, y + 1, Math.max(0, b - a - 3), 1.5);
            }
            g.fillStyle = '#6c354c65'; g.fillRect(W - 2, 0, 9, HEIGHT);
        }),
        cap: sheet(W + 16, 16, g => {
            const rim = (fill, points) => {
                g.fillStyle = fill; g.beginPath(); g.moveTo(...points[0]);
                for (const point of points.slice(1)) g.lineTo(...point);
                g.closePath(); g.fill();
            };
            rim('#593747', [[0,3],[4,0],[W+12,0],[W+16,3],[W+16,13],[W+12,16],[4,16],[0,13]]);
            rim('#e77d54', [[3,4],[6,2],[W+10,2],[W+13,4],[W+13,10],[3,10]]);
            g.fillStyle = '#ffb477'; g.fillRect(7, 3, W + 1, 2);
            g.fillStyle = '#a44b40'; g.fillRect(4, 11, W + 8, 2);
        })
    };
}

const tile = (g, img, shift, y, h, viewW) => { for (let x = -(((shift % TILE) + TILE) % TILE); x < viewW; x += TILE) g.drawImage(img, x, y, TILE + .6, h); };
// Alternate the artwork's direction so the town joins smoothly as it scrolls.
function mirroredTile(g, img, shift, viewW) {
    let x = -(((shift % TILE) + TILE) % TILE), n = Math.floor(shift / TILE);
    for (; x < viewW; x += TILE, n++) {
        if (n % 2) {
            g.save(); g.translate(x + TILE, 0); g.scale(-1, 1);
            g.drawImage(img, 0, 0, TILE + .6, HEIGHT); g.restore();
        } else g.drawImage(img, x, 0, TILE + .6, HEIGHT);
    }
}
export function background(g, cam, viewW, t) {
    if (sprites.backdrop) { mirroredTile(g, sprites.backdrop, cam * .18, viewW); return; }
    tile(g, layers.sky, 0, 0, HEIGHT, viewW);
    g.fillStyle = '#ffeab5'; g.beginPath(); g.arc(viewW * .72, 330, 51, 0, 7); g.fill();
    tile(g, layers.cloud, cam * .04 + t * 4, 30, 260, viewW);
    tile(g, layers.hills, cam * .1, 0, HEIGHT, viewW);
    tile(g, layers.far, cam * .28, 0, HEIGHT, viewW);
    tile(g, layers.near, cam * .55, 0, HEIGHT, viewW);
}
export const water = (g, cam, viewW) => tile(g, layers.water, cam, GROUND, HEIGHT - GROUND, viewW);
export function gate(g, x, o, t) {
    const w = HALF_WIDTH * 2 + 16, left = x - w / 2, top = o.mid - o.gap / 2, bottom = o.mid + o.gap / 2;
    if (sprites.chimney && sprites.cap) {
        const capH = w * sprites.cap.height / sprites.cap.width;
        const bodyW = w - 8, bodyH = bodyW * sprites.chimney.height / sprites.chimney.width;
        const body = (y, h) => {
            for (let at = 0; at < h; at += bodyH) {
                const dh = Math.min(bodyH, h - at);
                g.drawImage(sprites.chimney, 0, 0, sprites.chimney.width, sprites.chimney.height * dh / bodyH, left + 4, y + at, bodyW, dh);
            }
        };
        body(0, Math.max(0, top - capH));
        body(bottom + capH, Math.max(0, GROUND - bottom - capH));
        g.drawImage(sprites.cap, left, bottom, w, capH);
        g.save(); g.translate(x, top); g.rotate(Math.PI); g.drawImage(sprites.cap, -w / 2, 0, w, capH); g.restore();
    } else {
        const capH = 16, body = (y, h) => {
            if (h > 0) g.drawImage(layers.brick, 0, 0, w * Q, h * Q, left, y, w, h);
        };
        body(0, top - capH);
        body(bottom + capH, GROUND - bottom - capH);
        g.drawImage(layers.cap, left, bottom, w, capH);
        g.save(); g.translate(x, top); g.rotate(Math.PI);
        g.drawImage(layers.cap, -w / 2, 0, w, capH); g.restore();
    }
    if (o.seed === null || o.taken) return;
    const y = o.seed + Math.sin(t * 3 + o.x) * 3, dot = (color, rx, ry) => { g.fillStyle = color; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); };
    if (sprites.seed) { g.drawImage(sprites.seed, x - 14, y - 14, 28, 28); return; }
    const star = (fill, outer, inner) => {
        g.fillStyle = fill; g.beginPath();
        for (let i = 0; i < 10; i++) {
            const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? inner : outer;
            const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
            if (i) g.lineTo(px, py); else g.moveTo(px, py);
        }
        g.closePath(); g.fill();
    };
    star('#815038', 15, 8); star('#ffca59', 12, 6.5); dot('#fff3cf', 2.5, 4);
}
// A swallow in a few pieces of paper. `beat` is 0 when the wing is up and 1 when it is pushed down.
export function bird(g, x, y, { color, tilt = 0, beat = .5, alpha = 1, size = 1 }) {
    g.save();
    g.globalAlpha = alpha;
    g.translate(x, y); g.rotate(tilt); g.scale(size, size);
    if (sprites.swallow) {
        g.fillStyle = color; g.beginPath(); g.ellipse(1, 8, 16, 4, 0, 0, 7); g.fill();
        g.drawImage(sprites.swallow, -32, -20 + Math.sin(beat * Math.PI) * 2, 64, 40);
        g.restore(); return;
    }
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
    shape('#ffffff85', () => { g.moveTo(1, -3); g.quadraticCurveTo(-5, lift * .48, -11, lift * .58); g.quadraticCurveTo(-5, lift * .24, 1, -3); });
    g.restore();
}
