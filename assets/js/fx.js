// Small effects shared by the hub and the games. No library: the browser's own animation calls.
// Ideas from Magic UI's light cards and theme reveal (MIT), and Emil Kowalski's motion rules.
// Everything here is decoration: the site works the same with it switched off.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const KEY = 'hub.fx';
let wanted = true;
try { wanted = localStorage.getItem(KEY) !== '0'; } catch {}
export const fxOn = () => wanted && !calm.matches;
export const fxWanted = () => wanted;
export function setFx(v) {
    wanted = v;
    try { localStorage.setItem(KEY, v ? '1' : '0'); } catch {}
    paintSwitch();
    if (!v) document.querySelectorAll('.fx-light').forEach(n => n.remove());
    else scan();
}
const paintSwitch = () => document.documentElement.classList.toggle('fx', fxOn());
calm.addEventListener('change', paintSwitch);
paintSwitch();

const OUT = 'cubic-bezier(.23,1,.32,1)';
// A spring with one small overshoot, as a CSS easing.
export const SPRING = CSS.supports('transition-timing-function', 'linear(0, 1)')
    ? 'linear(0, .009, .035 2.1%, .141, .281 6.7%, .723 12.9%, .938 16.7%, 1.017, 1.077, 1.121, 1.149 24.3%, 1.159, 1.163, 1.161, 1.154 29.9%, 1.129 32.8%, 1.051 39.6%, 1.017 43.1%, .991, .977 51%, .974 53.8%, .975 57.1%, .997 69.8%, 1.003 76.9%, 1.004 83.8%, 1)'
    : OUT;

// ── Pills that slide between tabs ──
const PILLS = [['.seg', '.on'], ['.f-tabs', '.f-tab.is-active:not(.add)'], ['.gif-tabs', '.gif-tab.active'], ['.emo .pk-cats', '.on'], ['.store-tabs', '.on'], ['.set-list', 'button.on'], ['#sideBody', '.nav-row.is-active']];
document.addEventListener('click', (e) => {
    if (!fxOn()) return;
    for (const [group, active] of PILLS) {
        const box = e.target.closest?.(group); if (!box) continue;
        const id = box.id, old = box.querySelector(active); if (!old) return;
        const from = old.getBoundingClientRect(), oldText = old.textContent;
        const look = (tries) => {
            // The whole row is often drawn again, so find it by name.
            const home = box.isConnected ? box : document.querySelector(id ? `#${id}` : group);
            const now = home?.querySelector(active);
            if (!now || now.textContent === oldText && now === old) { if (tries) requestAnimationFrame(() => look(tries - 1)); return; }
            const to = now.getBoundingClientRect(); if (!to.width || !from.width) return;
            const line = group === '.store-tabs';
            now.animate([{ transform: `translate(${from.left - to.left}px,${line ? 0 : from.top - to.top}px) scale(${from.width / to.width},${line ? 1 : from.height / to.height})` }, { transform: 'none' }],
                { duration: 420, easing: SPRING, pseudoElement: '::before' });
        };
        requestAnimationFrame(() => look(8));
        return;
    }
}, true);

// ── Light that runs along the gaps between cards ──
const GRIDS = '.lg-grid,.sgrid,.qgrid';
const lit = new WeakSet();
const seen = new IntersectionObserver((es) => es.forEach(e => { e.target._fxShow?.(e.isIntersecting); }));
function light(grid) {
    if (lit.has(grid) && grid.querySelector(':scope > .fx-light')) return;
    const cards = () => [...grid.children].filter(c => !c.classList.contains('fx-light') && c.offsetWidth && !c.hidden);
    if (cards().length < 2) return;
    lit.add(grid);
    const layer = document.createElement('div');
    layer.className = 'fx-light'; layer.setAttribute('aria-hidden', 'true');
    // Shop and quest cards light up only as the pointer moves over them.
    const pointerOnly = grid.matches('.sgrid,.qgrid');
    layer.innerHTML = pointerOnly
        ? '<div class="fx-edges"><i class="hand"></i></div>'
        : '<div class="fx-edges"><i class="warm"></i><i class="cool"></i><i class="hand"></i></div><b class="warm"></b><b class="cool"></b>';
    grid.append(layer);
    const edges = layer.firstChild, hand = layer.querySelector('.hand');
    let xs = [], ys = [], shape = '', on = false;
    const measure = () => {
        const list = cards(); if (!list.length) return;
        const W = grid.clientWidth, H = grid.clientHeight, r = parseFloat(getComputedStyle(list[0]).borderTopLeftRadius) || 12;
        const boxes = list.map(c => [c.offsetLeft, c.offsetTop, c.offsetWidth, c.offsetHeight]);
        const key = W + 'x' + H + boxes.join(); if (key === shape) return;
        shape = key;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${boxes.map(([x, y, w, h]) => `<rect x="${x + .75}" y="${y + .75}" width="${w - 1.5}" height="${h - 1.5}" rx="${r}" fill="none" stroke="#fff" stroke-width="1.5"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="#fff" fill-opacity=".07"/>`).join('')}</svg>`;
        edges.style.maskImage = edges.style.webkitMaskImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
        const mids = (a, b) => { const s = [...new Set(boxes.map(q => Math.round(q[a])))].sort((m, n) => m - n), size = boxes[0][b]; return [...s.map(v => v - 6), s.at(-1) + size + 6]; };
        xs = mids(0, 2); ys = mids(1, 3);
    };
    measure();
    const sizes = new ResizeObserver(measure); sizes.observe(grid);
    const walk = (name, i, j) => {
        const parts = layer.querySelectorAll('.' + name);
        let last = null, running = null;
        const step = () => {
            if (!layer.isConnected) { sizes.disconnect(); return; }
            if (!on || document.hidden) { running = null; return; }
            i = Math.min(i, xs.length - 1); j = Math.min(j, ys.length - 1);
            const next = [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]].filter(([a, b]) => xs[a] != null && ys[b] != null && `${a},${b}` !== last);
            const [a, b] = next[Math.floor(Math.random() * next.length)] || [i, j];
            const from = `translate(${xs[i]}px,${ys[j]}px)`, to = `translate(${xs[a]}px,${ys[b]}px)`;
            const far = Math.abs(xs[a] - xs[i]) + Math.abs(ys[b] - ys[j]);
            last = `${i},${j}`; i = a; j = b;
            parts.forEach((p, k) => { const an = p.animate([{ transform: from }, { transform: to }], { duration: Math.max(900, far * 9), easing: 'cubic-bezier(.45,0,.55,1)', fill: 'forwards' }); if (!k) { running = an; an.onfinish = step; } });
        };
        return () => { if (!running) step(); };
    };
    const warm = pointerOnly ? () => {} : walk('warm', 1, 1);
    const cool = pointerOnly ? () => {} : walk('cool', Math.max(0, xs.length - 2), ys.length - 1);
    layer._fxShow = (v) => { on = v; layer.classList.toggle('is-on', v); if (v) { measure(); warm(); cool(); } };
    document.addEventListener('visibilitychange', () => { if (!document.hidden && on && layer.isConnected) { warm(); cool(); } });
    seen.observe(layer);
    grid.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch') return;
        const g = grid.getBoundingClientRect();
        hand.style.transform = `translate(${e.clientX - g.left}px,${e.clientY - g.top}px)`; hand.style.opacity = 1;
    }, { passive: true });
    grid.addEventListener('pointerleave', () => { hand.style.opacity = 0; });
}

// ── Cards tilt under the pointer, main buttons lean towards it ──
const TILT = '.lg-game,.sitem,.cf-card.is-mid,.cpv-thumb', PULL = '[data-lib-host],.lg-now .btn,.vl-join,[data-magnet]';
let tilted = null, pulled = null;
const flat = (n) => { n.style.transform = n._fxRest || ''; n.classList.remove('fx-tilt'); };
document.addEventListener('pointermove', (e) => {
    if (!fxOn() || e.pointerType === 'touch' || !e.target.closest) return;
    const card = e.target.closest(TILT);
    if (tilted && tilted !== card) { flat(tilted); tilted = null; }
    if (card) {
        const b = card.getBoundingClientRect(), x = (e.clientX - b.left) / b.width - .5, y = (e.clientY - b.top) / b.height - .5;
        if (tilted !== card) { card._fxRest = card.classList.contains('cf-card') ? card.style.transform.replace(/ ?perspective.*$/, '') : ''; card.classList.add('fx-tilt'); tilted = card; }
        card.style.transform = `${card._fxRest} perspective(800px) rotateX(${(-y * 9).toFixed(1)}deg) rotateY(${(x * 11).toFixed(1)}deg)`;
        card.style.setProperty('--gx', `${Math.round((x + .5) * 100)}%`); card.style.setProperty('--gy', `${Math.round((y + .5) * 100)}%`);
    }
    const btn = e.target.closest(PULL);
    if (pulled && pulled !== btn) { pulled.style.translate = ''; pulled = null; }
    if (btn && !btn.disabled) {
        const b = btn.getBoundingClientRect(); pulled = btn; btn.classList.add('fx-pull');
        btn.style.translate = `${((e.clientX - b.left - b.width / 2) * .14).toFixed(1)}px ${((e.clientY - b.top - b.height / 2) * .22).toFixed(1)}px`;
    }
}, { passive: true });
document.documentElement.addEventListener('pointerleave', () => { if (tilted) flat(tilted); if (pulled) pulled.style.translate = ''; tilted = pulled = null; });

// ── Bursts ──
export function burst(x, y, what, { n = 12, spread = 70, size = 18, life = 750 } = {}) {
    if (!fxOn()) return;
    const box = document.createElement('div'); box.className = 'fx-burst'; box.setAttribute('aria-hidden', 'true'); box.style.cssText = `position:fixed;z-index:200;width:0;height:0;pointer-events:none;left:${x}px;top:${y}px`;
    document.body.append(box);
    for (let i = 0; i < n; i++) {
        const p = document.createElement('b'), a = i / n * Math.PI * 2 + Math.random() * .5, far = spread * (.55 + Math.random() * .6);
        const pick = Array.isArray(what) ? what[i % what.length] : what;
        if (/^#|^var/.test(pick)) { p.style.cssText = `width:7px;height:${i % 2 ? 7 : 11}px;border-radius:${i % 3 ? 2 : 50}${i % 3 ? 'px' : '%'};background:${pick}`; }
        else { p.textContent = pick; p.style.fontSize = `${size * (.6 + Math.random() * .5)}px`; }
        p.style.position = 'absolute'; p.style.lineHeight = 1;
        box.append(p);
        const dx = Math.cos(a) * far, dy = Math.sin(a) * far - 18, turn = Math.random() * 240 - 120;
        p.animate([{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 1 }, { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px)) rotate(${turn}deg) scale(1)`, opacity: 1, offset: .55 }, { transform: `translate(calc(-50% + ${dx * 1.1}px),calc(-50% + ${dy + 46}px)) rotate(${turn * 1.6}deg) scale(.6)`, opacity: 0 }],
            { duration: life * (.8 + Math.random() * .4), easing: OUT, fill: 'forwards' });
    }
    setTimeout(() => box.remove(), life * 1.3);
}
export const burstFrom = (node, what, opts) => { const b = node.getBoundingClientRect(); burst(b.left + b.width / 2, b.top + b.height / 2, what, opts); };
// Paper thrown up from both bottom corners, for a win.
export function confetti(colors = ['#f2c14e', '#e4572e', '#4d9de0', '#3bb273', '#f6f1e7']) {
    if (!fxOn()) return;
    const c = document.createElement('canvas'); c.className = 'fx-confetti'; c.style.cssText = 'position:fixed;inset:0;z-index:190;pointer-events:none';
    const w = c.width = innerWidth, h = c.height = innerHeight, g = c.getContext('2d'); document.body.append(c);
    const bits = Array.from({ length: 130 }, (_, i) => { const left = i % 2, a = (left ? -62 : -118) * Math.PI / 180 + (Math.random() - .5) * .75, v = h * (1 + Math.random() * .9); return { x: left ? 0 : w, y: h * .92, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 6, vr: (Math.random() - .5) * 12, s: 6 + Math.random() * 6, c: colors[i % colors.length] }; });
    let last = performance.now(); const t0 = last;
    const draw = (t) => {
        const d = Math.min(.033, (t - last) / 1000); last = t; g.clearRect(0, 0, w, h);
        for (const b of bits) { b.vy += h * 1.5 * d; b.vx *= 1 - 1.1 * d; b.vy *= 1 - .7 * d; b.x += b.vx * d; b.y += b.vy * d; b.r += b.vr * d; g.save(); g.globalAlpha = Math.max(0, Math.min(1, (3000 - (t - t0)) / 700)); g.translate(b.x, b.y); g.rotate(b.r); g.scale(1, Math.cos(b.r * 2.3)); g.fillStyle = b.c; g.fillRect(-b.s / 2, -b.s / 3, b.s, b.s * .66); g.restore(); }
        if (t - t0 < 3000 && c.isConnected) requestAnimationFrame(draw); else c.remove();
    };
    requestAnimationFrame(draw);
}
// Words rise into place one after another.
export function reveal(node) {
    if (!fxOn() || !node || node.dataset.fxWords || node.children.length) return;
    node.dataset.fxWords = 1;
    const words = node.textContent.split(' ');
    node.setAttribute('aria-label', node.textContent);
    node.innerHTML = '';
    words.forEach((w, i) => {
        const s = document.createElement('span'), n = document.createElement('span'); s.style.cssText = 'display:inline-block;overflow:hidden;vertical-align:bottom;padding:.1em .04em;margin:-.1em -.04em'; n.style.display = 'inline-block'; s.setAttribute('aria-hidden', 'true'); n.textContent = w; s.append(n); node.append(s, i < words.length - 1 ? ' ' : '');
        n.animate([{ transform: 'translateY(110%) rotate(5deg)' }, { transform: 'none' }], { duration: 520, delay: i * 55, easing: OUT, fill: 'backwards' });
    });
}

// ── Theme change spreads out from the button as a circle ──
export function spread(x, y, change) {
    if (!fxOn() || !document.startViewTransition) { change(); return; }
    const root = document.documentElement, far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.classList.add('fx-theme');
    const t = document.startViewTransition(change);
    const at = `${x / innerWidth * 100}% ${y / innerHeight * 100}%`;
    t.ready.then(() => root.animate({ clipPath: [`circle(0% at ${at})`, `circle(${far / (Math.hypot(innerWidth, innerHeight) / Math.SQRT2) * 100}% at ${at})`] }, { duration: 520, easing: 'cubic-bezier(.77,0,.175,1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
    t.finished.finally(() => root.classList.remove('fx-theme'));
}

// ── Buttons that show their own progress: spinner, then a drawn tick ──
export function working(btn) { if (btn) { btn.style.minWidth = `${btn.offsetWidth}px`; btn.classList.add('fx-work'); } }
export function ticked(btn, ms = 1100) {
    if (!btn?.isConnected) return;
    btn.classList.remove('fx-work', 'fx-tick'); void btn.offsetWidth; btn.classList.add('fx-tick');
    btn.querySelector(':scope > .fx-check')?.remove();
    btn.insertAdjacentHTML('beforeend', '<svg class="fx-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.6 4.6L19 7.5" pathLength="1"/></svg>');
    setTimeout(() => { btn.classList.remove('fx-tick'); btn.querySelector(':scope > .fx-check')?.remove(); }, ms);
}

// ── Numbers that went up since they were last drawn ──
const numbers = new Map();
function nameOf(n) {
    const row = n.closest('[data-react],[data-dm],[data-ch],[data-server],[data-sid],[data-nav],[data-home]'), msg = n.closest('[data-mid]');
    return (msg ? msg.dataset.mid : '') + '|' + (row ? Object.entries(row.dataset).filter(([k]) => !/tip|fx/i.test(k)).map(String).join() : n.parentElement?.id || '');
}
function roll(n) {
    const v = parseInt(n.textContent, 10); if (!Number.isFinite(v)) return;
    const react = n.classList.contains('n'), key = (react ? 'r' : 'c') + nameOf(n), was = numbers.get(key);
    numbers.set(key, v);
    if (!fxOn() || was === v) return;
    if (react) {
        if (was === undefined && !fresh.has(n.closest('[data-mid]')?.dataset.mid)) return;
        const up = v > (was || 0);
        n.animate([{ transform: `translateY(${up ? 9 : -9}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: OUT });
        if (up) n.parentElement.animate([{ transform: 'scale(.8)' }, { transform: 'none' }], { duration: 480, easing: SPRING });
    } else if (v > (was || 0) && started) n.animate([{ transform: 'scale(.4)' }, { transform: 'none' }], { duration: 500, easing: SPRING });
}
export function countTo(node, from, to, ms = 700) {
    if (!fxOn() || from === to) { node.textContent = to; return; }
    const t0 = performance.now(), tick = (t) => { const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 4; node.textContent = Math.round(from + (to - from) * e); if (k < 1 && node.isConnected) requestAnimationFrame(tick); else node.textContent = to; };
    node.textContent = from; requestAnimationFrame(tick);
}
let purse = null;
function wallet(node) {
    const t = [...node.childNodes].find(c => c.nodeType === 3 && /\d/.test(c.data)) || node.querySelector('b,span'); if (!t) return;
    const v = parseInt(t.textContent.replace(/\D/g, ''), 10); if (!Number.isFinite(v) || node._fxSeen) return;
    node._fxSeen = true;
    if (purse !== null && purse !== v) { countTo(t, purse, v); node.animate([{ transform: 'scale(1.14)' }, { transform: 'none' }], { duration: 520, easing: SPRING }); }
    purse = v;
}

// ── New messages land instead of just appearing ──
const fresh = new Set();
let lastIds = [], lastRoom = '';
function messages(list) {
    const rows = [...list.querySelectorAll('[data-mid]')], ids = rows.map(r => r.dataset.mid), room = location.hash;
    const same = room === lastRoom && lastIds.length && ids.includes(lastIds[0]);
    if (same && ids.length > lastIds.length && fxOn()) {
        const added = rows.slice(lastIds.length);
        if (added.length < 4 && ids[0] === lastIds[0]) added.forEach(r => {
            const mine = r.dataset.local === '1';
            r.animate([{ transform: `translateY(${mine ? 26 : 14}px) scale(${mine ? .97 : 1})`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: mine ? 420 : 280, easing: mine ? SPRING : OUT });
        });
    }
    ids.forEach(i => fresh.add(i));
    lastIds = ids; lastRoom = room;
}

// ── Sliders fill up to the knob ──
const fill = (r) => r.style.setProperty('--fill', `${(r.value - r.min) / ((r.max || 100) - r.min) * 100}%`);
document.addEventListener('input', (e) => { if (e.target.type === 'range') fill(e.target); }, true);

// ── Watch the page for new parts ──
let due = false, started = false;
function scan() {
    due = false;
    document.querySelectorAll('input[type=range]').forEach(fill);
    document.querySelectorAll('.count,.rail-badge,.react .n').forEach(roll);
    const list = document.getElementById('msgs'); if (list) messages(list);
    document.querySelectorAll('.cos-balance').forEach(wallet);
    if (fxOn()) document.querySelectorAll(GRIDS).forEach(light);
}
new MutationObserver((ms) => {
    if (due || !ms.some(m => m.addedNodes.length && !m.target.closest?.('.fx-burst,.fx-light,iframe'))) return;
    due = true; requestAnimationFrame(scan);
}).observe(document.body, { childList: true, subtree: true });
scan();
setTimeout(() => { started = true; }, 2500);
