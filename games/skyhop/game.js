// Skyhop: draws the flight, the lobby and the results. The rules and the physics live in engine.js.
import * as E from './engine.js';
import * as Art from './art.js?v=3';
import { reveal, confetti } from '../../assets/js/fx.js';
import { startGame, lobbyHtml, closePop, note, isMuted, now, reducedMotion, $, $$, esc, avatar, ic } from '../shared/room.js?v=2';

let G = null, ctx = null, canvas = null, view = { scale: 1, w: 1000 };
let mode = 'idle';                 // idle | practice | race
let flight = null, rivals = {}, raf = 0, last = 0, acc = 0, idleCam = 0, bits = [], shake = 0;
const me = () => G.user.uid;
const room = () => G?.room;
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
const today = () => { const d = new Date(); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};

const game = {
    id: 'skyhop', name: 'Skyhop', engine: E, seats: 6,
    tagline: 'One button, one swallow, a whole town of chimneys.',
    homeExtra: '<button class="btn" id="practice">Practice today’s course</button>',
    onHome(g) { G = g; stopLoop(); mode = 'idle'; $('#practice').onclick = practice; },
    onRoom, onPresence, onTick
};

// ── Screens ──
function stage() {
    if (canvas?.isConnected) return;
    closePop();
    $('#root').innerHTML = `<section class="sky"><canvas id="world"></canvas>
        <div class="hud"><ol class="racers" id="racers"></ol><div class="score" id="score">0</div>
        <div class="tools"><span class="round" id="round"></span><span id="chatSlot"></span><button class="tool" data-sound aria-label="Turn sound ${isMuted() ? 'on' : 'off'}" title="Sound">${ic(isMuted() ? 'sound-off' : 'sound', 19)}</button><button class="tool" id="exit" aria-label="Leave" title="Leave">${ic('x', 19)}</button></div></div>
        <div class="shout" id="big" aria-live="assertive"></div><div class="panel-slot" id="panel"></div></section>`;
    canvas = $('#world');
    ctx = canvas.getContext('2d', { alpha: false });
    $('#exit').onclick = () => { if (mode === 'practice') G.goHome(); else G.leave(); };
    canvas.addEventListener('pointerdown', (e) => { e.preventDefault(); closePop(); document.activeElement?.blur?.(); flap(); });
    new ResizeObserver(fit).observe(canvas);
    fit();
    cancelAnimationFrame(raf);
    last = performance.now();
    raf = requestAnimationFrame(frame);
}
function stopLoop() { cancelAnimationFrame(raf); canvas = null; flight = null; }
function fit() {
    const b = canvas?.getBoundingClientRect();
    if (!b?.width) return;
    const d = Math.min(1.5, devicePixelRatio || 1);
    canvas.width = Math.round(b.width * d); canvas.height = Math.round(b.height * d);
    const scale = canvas.height / E.HEIGHT;
    if (Math.abs(scale - view.scale) > .01 || !view.built) Art.build(scale);
    view = { scale, w: canvas.width / scale, built: true };
}

function drawLobby() {
    stopLoop(); mode = 'idle';
    const r = room(), host = r.hostId === me();
    $('#root').innerHTML = lobbyHtml(G, game, {
        canStart: true,
        startText: r.order.length > 1 ? 'Everyone flies the same course.' : 'Fly alone, or share the code first.',
        rules: `<label>Flights <select id="rounds"${host ? '' : ' disabled'}>${E.ROUND_CHOICES.map(n => `<option${n === r.settings.rounds ? ' selected' : ''}>${n}</option>`).join('')}</select></label><span>Press space, arrow up or click to flap.</span>`
    });
    $$('.seat-row:not(.open)').forEach((el, i) => el.style.setProperty('--bird', r.players[r.order[i]].color));
    $('#start')?.addEventListener('click', () => G.act(E.start, me(), newSeed(), now()));
    $('#rounds').onchange = (e) => G.act(E.setRounds, me(), +e.target.value);
}

// ── A flight ──
function takeOff(seed, color) {
    flight = { seed, course: E.makeCourse(seed), b: E.newBird(), flaps: [], color, beat: 1, live: false, landed: false, taken: new Set(), shown: -1, at: 0 };
    rivals = {}; bits = []; acc = 0; shake = 0;
    $('#panel').innerHTML = ''; $('#big').innerHTML = '';
    setScore(0);
}
function practice() {
    stage(); mode = 'practice';
    const seed = today(), best = store.get('skyhop.best');
    takeOff(seed, E.COLORS[0]);
    $('#chatSlot').innerHTML = ''; $('#round').textContent = ''; $('#racers').innerHTML = '';
    if (best?.seed === seed && best.flaps?.length) { // your best flight today flies along
        const log = [], end = E.replay(seed, best.flaps, (b) => log.push([b.tick, b.y, b.vy, 0]));
        log.push([end.tick, end.y, end.vy, 1]);
        rivals.best = { log, color: E.COLORS[5], name: 'Your best', lag: 0 };
        $('#racers').innerHTML = `<li><i style="--c:${E.COLORS[5]}"></i>Your best today<b>${best.score}</b></li>`;
    }
    $('#big').innerHTML = '<span class="ready">Flap to start</span>';
}
function race() {
    const r = room();
    stage(); mode = 'race';
    takeOff(r.seed, r.players[me()].color);
    flight.round = r.round; flight.at = r.startAt;
    if (me() in r.flown || now() > r.startAt + 4000) { // came back in the middle of a flight
        flight.landed = true; flight.watch = true; flight.b.dead = true; flight.final = 0;
        const behind = Math.max(0, Math.round((now() - r.startAt) / 1000 / E.STEP));
        for (let i = 0; i < Math.min(behind, E.MAX_TICKS); i++) advance();
        if (!(me() in r.flown)) sendScore(flight);
    }
    r.order.filter(u => u !== me() && !r.players[u].left).forEach((u, i) => { rivals[u] = { log: [], color: r.players[u].color, name: r.players[u].name, lag: 40 + i * 15 }; });
    $('#chatSlot').innerHTML = G.chatButton();
    $('#round').textContent = `Flight ${r.round} of ${r.settings.rounds}`;
    if (!flight.watch) G.sendLive({ r: r.round, m: [0, flight.b.y, 0, 0], s: 0 });
    drawRacers();
}
function flap() {
    if (!flight) return;
    if (flight.landed) { if (mode === 'practice' && performance.now() - flight.over > 700) practice(); return; }
    if (mode === 'practice' && !flight.live) { flight.live = true; $('#big').innerHTML = ''; }
    if (flight.live && !flight.b.dead) flight.want = true;
}
document.addEventListener('keydown', (e) => {
    if (!canvas?.isConnected || e.target.matches?.('input')) return;
    if (!['Space', 'ArrowUp', 'KeyW'].includes(e.code)) return;
    if (flight?.landed && e.target.matches?.('button')) return; // let a focused button work
    e.preventDefault();
    if (!e.repeat) flap();
});

function advance() {
    const f = flight, b = f.b;
    if (b.dead) { // keep the town moving so you can watch the others
        b.tick++; b.x += E.speedAt(b.passed) * E.STEP;
        while (f.course(b.passed).x < b.x - 37) b.passed++;
        if (f.fall) { f.fall.vy += 1150 * E.STEP; f.fall.y += f.fall.vy * E.STEP; f.fall.x += 60 * E.STEP; f.fall.spin += 7 * E.STEP; }
        return;
    }
    const flapping = f.want; f.want = false;
    const before = b.tick, event = E.step(b, flapping, f.course);
    if (flapping) {
        f.flaps.push(before); f.beat = 0;
        note(430, { to: 560, len: .06, gain: .028, type: 'triangle' });
        if (mode === 'race') G.sendLive({ r: f.round, m: [b.tick, Math.round(b.y * 10) / 10, b.vy, 0], s: E.scoreOf(b) });
    }
    if (event === 'seed') {
        f.taken.add(b.passed);
        note(880, { len: .07, gain: .045 }); note(1320, { len: .12, gain: .045, at: .06 });
        bits.push({ text: '+1', x: b.x, y: b.y - 26, life: 1 });
    }
    if (event === 'gate') note(660, { len: .06, gain: .03 });
    if (event === 'crash' || b.tick >= E.MAX_TICKS) touchDown(event === 'crash');
    else if (E.scoreOf(b) !== f.shown) setScore(E.scoreOf(b));
}
function setScore(n) {
    const el = $('#score');
    if (!el) return;
    if (flight) flight.shown = n;
    el.textContent = n;
    if (n && !reducedMotion()) el.animate([{ transform: 'translateX(-50%) scale(1.22)' }, { transform: 'translateX(-50%)' }], { duration: 180, easing: 'cubic-bezier(.23,1,.32,1)' });
}
function touchDown(hit) {
    const f = flight, b = f.b;
    b.dead = true; f.landed = true; f.over = performance.now(); f.final = E.scoreOf(b);
    f.fall = { x: b.x, y: b.y, vy: -220, spin: 0 };
    if (hit) {
        note(190, { to: 60, len: .22, gain: .1, type: 'square' });
        if (!reducedMotion()) {
            shake = 1;
            for (let i = 0; i < 16; i++) bits.push({ feather: ['#2b2f4b', '#fbf0da', f.color][i % 3], x: b.x, y: b.y, vx: (Math.random() - .2) * 190, vy: -Math.random() * 220, turn: Math.random() * 6, life: 1 });
        }
    }
    if (mode === 'race') {
        G.sendLive({ r: f.round, m: [b.tick, Math.round(b.y), b.vy, 1], s: f.final });
        sendScore(f);
    } else setTimeout(() => { if (flight === f) practiceOver(); }, 450);
}
// Keeps trying, because the round waits for this score.
async function sendScore(f, tries = 0) {
    if (flight !== f || room()?.status !== 'playing' || room().round !== f.round || me() in room().flown) return;
    if (G.isBusy() || !await G.act(E.land, me(), f.round, f.final, now())) {
        if (tries < 14) setTimeout(() => sendScore(f, tries + 1), 600 + Math.random() * 600);
    }
}
function practiceOver() {
    const best = store.get('skyhop.best'), same = best?.seed === flight.seed, n = flight.final, record = n > 0 && (!same || n > best.score);
    if (record) store.set('skyhop.best', { seed: flight.seed, score: n, flaps: flight.flaps });
    $('#panel').innerHTML = `<div class="sheet"><h2>${record ? 'New best today' : 'Feathers everywhere'}</h2>
        <dl><dt>This flight</dt><dd>${n}</dd><dt>Best today</dt><dd>${Math.max(n, same ? best.score : 0)}</dd></dl>
        <p>Everyone gets the same course today, and a new one tomorrow.</p>
        <div class="sheet-acts"><button class="btn primary" id="again">Fly again</button><button class="btn" id="menu">Menu</button></div></div>`;
    if (record && n > 4) [523, 659, 784].forEach((f, i) => note(f, { len: .16, gain: .04, at: i * .1 }));
    $('#again').onclick = practice;
    $('#menu').onclick = () => G.goHome();
}

// ── The loop ──
function frame(t) {
    if (!canvas?.isConnected) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(.1, Math.max(0, (t - last) / 1000)); last = t;
    const f = flight;
    if (f && mode === 'race' && !f.live && !f.watch) countdown(f);
    if (f?.live || f?.b.dead) { acc += dt; while (acc >= E.STEP) { acc -= E.STEP; advance(); } }
    if (f) f.beat = Math.min(1, f.beat + dt * 4.5);
    draw(t / 1000, dt);
}
function countdown(f) {
    const left = f.at - now(), n = Math.ceil((left - 600) / 1000), text = left <= 0 ? '' : n > 0 ? String(Math.min(3, n)) : 'Fly!';
    if (f.count !== text) {
        f.count = text;
        $('#big').innerHTML = text ? `<span>${text}</span>` : '';
        if (text) note(text === 'Fly!' ? 880 : 440, { len: .12, gain: .05 });
    }
    if (left <= 0) f.live = true;
}
// Where a rival was at `tick`, worked out from their last flap before it.
function rivalAt(v, tick) {
    let m = null;
    for (const x of v.log) if (x[0] <= tick) m = x; else break;
    if (!m) return null;
    if (m[3]) return { dead: true };
    const b = { tick: m[0], x: 0, y: m[1], vy: m[2], passed: 0 };
    for (let i = Math.min(260, tick - m[0]); i > 0; i--) E.step(b, false, null);
    return { y: Math.min(b.y, E.GROUND - 12), vy: b.vy, since: tick - m[0] };
}
function draw(t, dt) {
    const f = flight, g = ctx, w = view.w, at = Math.min(w * .36, 420);
    if (!f) idleCam += dt * 40;
    const cam = f ? f.b.x - at : idleCam;
    g.setTransform(view.scale, 0, 0, view.scale, 0, 0);
    if (shake > 0) { shake = Math.max(0, shake - dt * 5); g.translate(Math.sin(t * 90) * 7 * shake, Math.cos(t * 70) * 5 * shake); }
    Art.background(g, cam, w, t);
    if (!f) { Art.water(g, cam, w); return; }
    for (let i = Math.max(0, f.b.passed - 3); ; i++) {
        const o = f.course(i), x = o.x - cam;
        if (x > w + 60) break;
        if (x > -60) Art.gate(g, x, f.taken.has(i) ? { ...o, taken: true } : o, t);
    }
    Art.water(g, cam, w);
    const labels = []; // a name is left out when it would sit on top of another
    for (const v of Object.values(rivals)) {
        const tick = f.b.tick - v.lag, p = f.b.tick === 0 ? { y: 270, vy: 0, since: 99 } : rivalAt(v, Math.max(0, tick));
        if (!p || p.dead) continue;
        const x = at - v.lag * E.speedAt(f.b.passed) * E.STEP;
        Art.bird(g, x, p.y, { color: v.color, tilt: tilt(p.vy), beat: Math.min(1, p.since / 27), alpha: .55, size: 1.05 });
        const half = v.name.length * 3.6 + 4;
        if (labels.some(l => Math.abs(l.y - p.y) < 15 && Math.abs(l.x - x) < l.half + half)) continue;
        labels.push({ x, y: p.y, half });
        g.globalAlpha = .9; g.fillStyle = '#fff6e3'; g.font = '700 12px "Nunito Sans", sans-serif'; g.textAlign = 'center';
        g.fillText(v.name, x, p.y - 30);
        g.globalAlpha = 1;
    }
    if (!f.b.dead) Art.bird(g, at, f.b.y + (f.live ? 0 : Math.sin(t * 3.4) * 7), { color: f.color, tilt: f.live ? tilt(f.b.vy) : 0, beat: f.live ? f.beat : (Math.sin(t * 11) + 1) / 2, size: 1.32 });
    else if (f.fall && f.fall.y < E.HEIGHT + 60) Art.bird(g, f.fall.x - cam, f.fall.y, { color: f.color, tilt: f.fall.spin, beat: .2, size: 1.32 });
    bits = bits.filter(p => (p.life -= dt * (p.text ? 1.5 : .8)) > 0);
    for (const p of bits) {
        g.globalAlpha = Math.min(1, p.life * 2);
        if (p.text) {
            p.y -= dt * 46;
            g.fillStyle = '#ffe9ad'; g.font = '800 24px Grandstander, sans-serif'; g.textAlign = 'center';
            g.fillText(p.text, p.x - cam, p.y);
            continue;
        }
        p.vy = Math.min(90, p.vy + 420 * dt); p.vx *= 1 - dt * 1.6;
        p.x += (p.vx + Math.sin(t * 7 + p.turn) * 34) * dt; p.y += p.vy * dt;
        g.save(); g.translate(p.x - cam, p.y); g.rotate(p.turn + t * 3);
        g.fillStyle = p.feather; g.beginPath(); g.ellipse(0, 0, 8, 3, 0, 0, 7); g.fill();
        g.restore();
    }
    g.globalAlpha = 1;
}
const tilt = (vy) => Math.max(-.42, Math.min(.95, vy / 520));

// ── Race ──
function onPresence(g) {
    G = g;
    const r = room();
    if (r.status === 'lobby') { drawLobby(); return; }
    if (r.status !== 'playing' || mode !== 'race') return;
    for (const [u, v] of Object.entries(rivals)) {
        const p = G.presence[u], was = v.log.at(-1);
        if (p?.r !== r.round || !p.m || (was?.[0] === p.m[0] && was[3] === p.m[3])) continue;
        v.log.push(p.m); v.score = p.s;
        if (v.log.length > 60) v.log.splice(0, 30);
    }
    drawRacers();
}
function drawRacers() {
    const r = room(), el = $('#racers');
    if (!el || mode !== 'race' || r?.status !== 'playing') return;
    const html = r.order.filter(u => !r.players[u].left).map(u => {
        const mine = u === me(), out = u in r.flown || (mine ? flight?.b.dead : rivals[u]?.log.at(-1)?.[3] === 1);
        return `<li class="${out ? 'out' : ''}"><i style="--c:${r.players[u].color}"></i>${mine ? 'You' : esc(r.players[u].name)}<b>${r.flown[u] ?? (mine ? Math.max(0, flight?.shown ?? 0) : rivals[u]?.score || 0)}</b></li>`;
    }).join('');
    if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
}
function onRoom(g, prev) {
    G = g;
    const r = room();
    if (r.status === 'lobby') { drawLobby(); return; }
    if (r.status === 'playing') {
        if (mode !== 'race' || flight?.round !== r.round || flight?.seed !== r.seed) race();
        drawRacers();
        return;
    }
    stage(); mode = 'race';
    if (!$('#chatSlot').children.length) $('#chatSlot').innerHTML = G.chatButton();
    if (prev?.status === r.status) return;
    setTimeout(() => { if (room()?.status === r.status && room().round === r.round) results(); }, prev?.status === 'playing' ? 800 : 0);
}
function results() {
    const r = room(), done = r.status === 'finished', host = r.hostId === me(), order = E.ranking(r), win = order[0], alone = r.order.length === 1;
    $('#big').innerHTML = ''; $('#racers').innerHTML = ''; $('#racers').dataset.h = ''; $('#score').textContent = ''; $('#round').textContent = '';
    const title = !done ? `Flight ${r.round} of ${r.settings.rounds}` : alone ? 'All flights done' : `${win === me() ? 'You win' : `${esc(r.players[win].name)} wins`} the race`;
    $('#panel').innerHTML = `<div class="sheet wide"><h2>${title}</h2>
        <table><thead><tr><th colspan="2"></th>${r.players[win].scores.map((_, i) => `<th scope="col" aria-label="Flight ${i + 1}">${i + 1}</th>`).join('')}<th scope="col">Total</th></tr></thead>
        <tbody>${order.map(u => `<tr class="${u === me() ? 'own' : ''}"><td><span class="face" style="--bird:${r.players[u].color}">${avatar(r.players[u], 26)}</span></td><th scope="row">${u === me() ? 'You' : esc(r.players[u].name)}${r.players[u].left ? ' (left)' : ''}</th>${r.players[u].scores.map(s => `<td>${s}</td>`).join('')}<td class="t">${E.total(r, u)}</td></tr>`).join('')}</tbody></table>
        ${done ? '<div class="pay" id="pay"></div>' : ''}
        <div class="sheet-acts">${done ? `${host ? '<button class="btn primary" id="rematch">Fly again</button>' : ''}<button class="btn" data-leave>Leave</button>` : '<button class="btn primary" id="next">Next flight</button><span id="nextIn"></span>'}</div></div>`;
    $('#next')?.addEventListener('click', () => G.act(E.nextRound, newSeed(), now()));
    $('#rematch')?.addEventListener('click', () => G.act(E.rematch, me()));
    reveal($('#panel h2'));
    if (!done) return;
    if (win === me() && !alone) confetti(['#f2c14e', '#d9735a', '#fff6e3', '#5b6aa8']);
    (win === me() ? [523, 659, 784, 1046] : [392, 440]).forEach((n, i) => note(n, { len: .18, gain: .045, at: i * .11 }));
    if (r.finishedAt) G.payOut($('#pay'), E.payout(r, me()), `skyhop-${r.code}-${r.finishedAt}`);
}
function onTick(g) {
    G = g;
    const r = room(), people = r.order.filter(u => !r.players[u].left && (G.presence[u] || u === me()));
    const inCharge = (people.includes(r.hostId) ? r.hostId : people[0]) === me();
    if (r.status === 'playing') {
        drawRacers();
        if (inCharge && !G.isBusy() && now() > r.startAt + E.ROUND_MS) G.act(E.timeUp, now());
    } else if (r.status === 'round-end') {
        const s = Math.max(0, Math.ceil((r.nextAt - now()) / 1000)), el = $('#nextIn');
        if (el) el.textContent = `Starts in ${s}`;
        if (!s && inCharge && !G.isBusy()) G.act(E.nextRound, newSeed(), now());
    }
}

G = startGame(game);
