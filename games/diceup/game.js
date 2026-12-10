// DiceUp client: Firebase sync, screens and animation. All rules live in
// engine.js and every move runs inside a Firestore transaction.
import {
    db, auth, rtdb, doc, getDoc, setDoc, updateDoc, onSnapshot, collection, addDoc, query,
    orderBy, limitToLast, serverTimestamp, runTransaction, onAuthStateChanged,
    ref, set, onValue, onDisconnect, remove
} from '../../assets/js/firebase.js';
import * as E from './engine.js';
import * as Dice3D from './dice3d.js';
import { ic, glyph, glyphKey, TOKEN_GLYPHS } from '../../assets/js/icons.js';
import { diceupPayout, awardShards, PER_DAY_MAX } from '../../assets/js/shards.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const params = new URLSearchParams(location.search);
const EMBED = params.get('embed') === '1';
const IN_FRAME = window.parent !== window;
const HUB = '../../index.html';

let user = null, profile = null;
let code = null, room = null, unsubRoom = null, unsubPresence = null, unsubChat = null;
let presence = {};
let busy = false;
let clockOffset = 0;
const now = () => Date.now() + clockOffset;
let seenEvent = 0, firstSnap = true;
let shownPos = {};          // uid -> tile currently drawn
let animating = false;

let chatMsgs = [], unreadChat = 0;
let absentSince = {};
let lastStatus = null;

onValue(ref(rtdb, '.info/serverTimeOffset'), s => { clockOffset = s.val() || 0; });

// ── Small UI helpers ──────────────────────────────────────────────
function toast(text, kind = '') {
    const t = document.createElement('div');
    t.className = `toast ${kind}`;
    t.textContent = text;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), 3000);
}
// A popout: a small panel that floats over the game next to what you clicked, like a right-click
// menu. Nothing behind it is dimmed or blocked; clicking anywhere else or pressing Escape closes it.
let openPop = null, lastPop = { key: '', at: 0 };
function closePop() { openPop?.close(); }
function popout(html, anchor, { key = '', cls = '', onClose, side } = {}) {
    // Clicking the thing that opened it closes it instead of opening it again.
    if (key && lastPop.key === key && performance.now() - lastPop.at < 250) return null;
    closePop();
    const el = document.createElement('div');
    el.className = `dlg pop ${cls}`;
    el.setAttribute('role', 'dialog');
    el.innerHTML = html;
    $('#overlay').appendChild(el);
    const onDown = (e) => { if (!el.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => {
        if (!el.isConnected) return;
        el.remove();
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey);
        if (openPop?.node === el) openPop = null;
        lastPop = { key, at: performance.now() };
        onClose?.();
    };
    setTimeout(() => { document.addEventListener('pointerdown', onDown, true); document.addEventListener('keydown', onKey); });
    const place = () => {
        const a = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
        const w = el.offsetWidth, h = el.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 8, pad = 8;
        let x, y;
        if (!a) { x = (vw - w) / 2; y = (vh - h) / 2; }
        else {
            // Open on the side with more room (left of the sidebar, beside a tile), top-aligned with it.
            const goLeft = side ? side === 'left' : a.left + a.width / 2 > vw / 2;
            x = goLeft ? a.left - gap - w : a.right + gap;
            if (x < pad || x + w > vw - pad) x = Math.min(Math.max(pad, a.left + a.width / 2 - w / 2), vw - w - pad);
            y = a.top;
            if (x + w > a.left && x < a.right) y = a.bottom + gap; // could not sit beside it, so sit below
        }
        el.style.left = `${Math.round(Math.max(pad, Math.min(x, vw - w - pad)))}px`;
        el.style.top = `${Math.round(Math.max(pad, Math.min(y, vh - h - pad)))}px`;
        el.style.transformOrigin = a && a.left + a.width / 2 > vw / 2 ? 'right top' : 'left top';
    };
    place();
    const ro = new ResizeObserver(place); ro.observe(el);
    const pop = { node: el, close, place };
    openPop = pop;
    return pop;
}
function dialog(html, { onClose, dismiss = true } = {}) {
    closePop();
    const back = document.createElement('div');
    back.className = 'back';
    back.innerHTML = `<div class="dlg" role="dialog" aria-modal="true">${html}</div>`;
    const close = () => { back.remove(); onClose?.(); };
    if (dismiss) back.addEventListener('mousedown', e => { if (e.target === back) close(); });
    $('#overlay').appendChild(back);
    setTimeout(() => back.querySelector('input, .btn-gold, .btn')?.focus(), 30);
    return { node: back.firstElementChild, close };
}
const money = (n) => `$${Math.round(n).toLocaleString()}`;
const tokenHtml = (value, size = 22) => `<span class="piece-glyph">${glyph(glyphKey(value) || TOKEN_GLYPHS[0], size)}</span>`;
const pips = { 1: [[50, 50]], 2: [[25, 25], [75, 75]], 3: [[25, 25], [50, 50], [75, 75]], 4: [[25, 25], [75, 25], [25, 75], [75, 75]], 5: [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]], 6: [[25, 22], [75, 22], [25, 50], [75, 50], [25, 78], [75, 78]] };
const pipHtml = (n) => (pips[n] || pips[1]).map(([x, y]) => `<i style="left:calc(${x}% - .42em);top:calc(${y}% - .42em)"></i>`).join('');
// skin: the thrower's dice from the hub shop (players[uid].diceSkin).
const DICE_SKINS = ['obsidian', 'ruby', 'jade-stone', 'glacier', 'bullion', 'starlit'];
// A real cube: six faces, opposite sides add up to 7. FACE_AT turns the cube so face n looks at you.
const FACE_AT = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
const cubeTurn = (x, y, z = 0) => `rotateX(${x}deg) rotateY(${y}deg) rotateZ(${z}deg)`;
const dieHtml = (n, rolling, skin) => {
    const [x, y] = FACE_AT[n] || FACE_AT[1];
    const faces = [1, 2, 3, 4, 5, 6].map(f => `<div class="face f${f}">${pipHtml(f)}</div>`).join('');
    return `<div class="die${rolling ? ' rolling' : ''}" data-v="${n}"${DICE_SKINS.includes(skin) ? ` data-dice="${skin}"` : ''}><div class="die-shadow"></div><div class="cube" style="transform:${cubeTurn(x, y)}">${[1, 2, 3, 4, 5, 6].map(f => `<div class="in f${f}"></div>`).join('')}${faces}</div></div>`;
};
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const THROW_MS = 1150;
// WebGL dice once three.js has loaded; the CSS cubes above are the fallback.
let use3d = false;
Dice3D.load().then(ok => { use3d = ok; if (ok && room) renderCenter(); });
// Throw: each cube starts at a random angle and tumbles two to three full turns on every axis,
// slowing down until the rolled face points at the players.
async function throwDice(final) {
    if (use3d) {
        const thrower = room?.players?.[room.order[room.turn.idx]];
        setTimeout(() => sfx('step'), 900);
        await Dice3D.roll(final, thrower?.diceSkin);
        return;
    }
    const dice = [...document.querySelectorAll('#centerPlay .dice .die')];
    if (dice.length !== 2) return;
    if (reducedMotion()) {
        dice.forEach((d, i) => { const [x, y] = FACE_AT[final[i]]; d.querySelector('.cube').style.transform = cubeTurn(x, y); d.classList.remove('rolling'); });
        return;
    }
    dice.forEach((d, i) => {
        const cube = d.querySelector('.cube');
        const [x, y] = FACE_AT[final[i]] || FACE_AT[1];
        const dir = i ? -1 : 1;
        const sx = x - 720 - Math.random() * 300, sy = y + dir * (720 + Math.random() * 300), sz = dir * (360 + Math.random() * 200);
        cube.style.transition = 'none';
        cube.style.transform = cubeTurn(sx, sy, sz);
        void cube.offsetWidth;
        cube.style.transition = `transform ${THROW_MS - i * 60}ms cubic-bezier(.12,.62,.22,1)`;
        cube.style.transform = cubeTurn(x, y, 0);
    });
    await wait(THROW_MS - 380);
    sfx('step');
    await wait(380);
    dice.forEach((d, i) => { d.dataset.v = final[i]; d.classList.remove('rolling'); d.classList.add('landed'); });
    await wait(180);
}

// Sound: short synthesized clicks so there is nothing to download.
let actx = null;
function sfx(kind) {
    if (localStorage.getItem('diceup.mute') === '1') return;
    try {
        actx = actx || new (window.AudioContext || window.webkitAudioContext)();
        const t = actx.currentTime;
        const tone = (f, at, d = 0.08, type = 'triangle', g0 = 0.08) => {
            const o = actx.createOscillator(), g = actx.createGain();
            o.type = type; o.frequency.value = f;
            g.gain.setValueAtTime(0.0001, t + at); g.gain.exponentialRampToValueAtTime(g0, t + at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + at + d);
            o.connect(g).connect(actx.destination); o.start(t + at); o.stop(t + at + d + 0.02);
        };
        if (kind === 'roll') for (let i = 0; i < 7; i++) tone(180 + Math.random() * 220, i * 0.07, 0.05, 'square', 0.03);
        else if (kind === 'step') tone(520, 0, 0.05, 'sine', 0.03);
        else if (kind === 'buy') { tone(660, 0); tone(990, 0.08); }
        else if (kind === 'pay') { tone(440, 0); tone(330, 0.09); }
        else if (kind === 'card') { tone(780, 0, 0.12, 'sine'); tone(1040, 0.1, 0.12, 'sine'); }
        else if (kind === 'turn') { tone(587, 0, 0.1, 'sine'); tone(880, 0.1, 0.14, 'sine'); }
        else if (kind === 'win') [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.12, 0.2, 'sine', 0.1));
        else if (kind === 'bad') { tone(300, 0, 0.15); tone(200, 0.12, 0.2); }
    } catch {}
}

function post(msg) {
    if (!IN_FRAME) return;
    try { window.parent.postMessage({ source: 'gamehub-activity', game: 'diceup', ...msg }, location.origin); } catch {}
}

// ── Auth and profile ──────────────────────────────────────────────
onAuthStateChanged(auth, async (u) => {
    user = u;
    if (!u) { renderSignedOut(); return; }
    try {
        const s = await getDoc(doc(db, 'users', u.uid));
        profile = s.exists() ? s.data() : { username: u.displayName || 'Player' };
    } catch { profile = { username: u.displayName || 'Player' }; }
    const saved = sessionStorage.getItem('diceup.room');
    if (params.get('join')) joinRoom(params.get('join').toUpperCase());
    else if (params.get('host') === '1') hostRoom();
    else if (saved) joinRoom(saved, { quiet: true });
    else renderHome();
});

function renderSignedOut() {
    $('#root').innerHTML = `<div class="home"><div class="home-card">
        <h1 class="wordmark">Dice<span>Up</span></h1>
        <p>Sign in on ChatLoop to play. Your account, friends and stats are shared across every game.</p>
        <a class="btn btn-gold btn-lg" href="${HUB}" target="${IN_FRAME ? '_top' : '_self'}">Sign in on ChatLoop</a>
    </div></div>`;
}

function myProfile() {
    return { name: profile?.username || user.displayName || 'Player', avatarEmoji: profile?.avatarEmoji || null, diceSkin: profile?.diceSkin || null };
}

// ── Home ──────────────────────────────────────────────────────────
function renderHome() {
    leaveRoomLocal();
    const tokens = profile?.bypassTokens ? 'Unlimited' : (profile?.tokens ?? 0);
    $('#root').innerHTML = `<div class="home"><div class="home-card">
        <h1 class="wordmark">Dice<span>Up</span></h1>
        <p>Roll the dice, buy streets, build hotels and trade your way to being the last fortune standing.</p>
        <div class="home-actions">
            <div class="home-box">
                <h2>Host a game</h2>
                <p>Make a room, then share the code or post an invite in chat. 2 to 6 players.</p>
                <button class="btn btn-gold btn-block btn-lg" id="hostBtn">Create a room</button>
                <div class="tokens">Host tokens: <b id="tokCount">${tokens}</b>${!profile?.bypassTokens ? `. Hosting uses one. <button class="link" id="freeTok">Get a free token</button>` : ''}</div>
            </div>
            <div class="home-box">
                <h2>Join a game</h2>
                <p>Enter the 5-letter room code your friend shared.</p>
                <div class="join-row"><input class="input" id="joinIn" maxlength="5" placeholder="CODE" aria-label="Room code" autocomplete="off"><button class="btn btn-ghost" id="joinBtn">Join</button></div>
            </div>
        </div>
        <a class="back-link" href="${HUB}">${ic('arrow-left')} Back to ChatLoop</a>
    </div></div>`;
    $('#hostBtn').onclick = hostRoom;
    const go = () => { const c = $('#joinIn').value.trim().toUpperCase(); if (c.length === 5) joinRoom(c); else toast('Room codes have 5 letters.'); };
    $('#joinBtn').onclick = go;
    $('#joinIn').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    $('#freeTok')?.addEventListener('click', freeToken);
}

async function freeToken() {
    const last = profile?.lastAdGrant;
    const lastMs = last?.toMillis ? last.toMillis() : 0;
    if (lastMs && Date.now() - lastMs < 60000) { toast(`You can get another token in ${Math.ceil((60000 - (Date.now() - lastMs)) / 1000)}s.`); return; }
    try {
        await updateDoc(doc(db, 'users', user.uid), { tokens: (profile?.tokens ?? 0) + 1, lastAdGrant: serverTimestamp() });
        const s = await getDoc(doc(db, 'users', user.uid)); profile = s.data();
        toast('+1 host token.', 'good');
        const c = $('#tokCount'); if (c) c.textContent = profile.tokens;
    } catch (e) { console.warn(e); toast('Could not add a token right now. Try again in a minute.', 'err'); }
}

async function spendToken() {
    if (profile?.bypassTokens) return true;
    try {
        await runTransaction(db, async (tx) => {
            const r = doc(db, 'users', user.uid);
            const s = await tx.get(r);
            const d = s.data() || {};
            if (d.bypassTokens) return;
            if ((d.tokens ?? 0) <= 0) throw new Error('no-tokens');
            tx.update(r, { tokens: d.tokens - 1 });
        });
        if (profile && !profile.bypassTokens) profile.tokens = Math.max(0, (profile.tokens ?? 1) - 1);
        return true;
    } catch (e) {
        if (e.message === 'no-tokens') {
            const d = dialog(`<h2>No host tokens left</h2><p>Hosting a room uses one token. You can get a free one every minute, or join a friend's room instead.</p><div class="dlg-foot"><button class="btn btn-ghost" data-x>Not now</button><button class="btn btn-gold" data-free>Get a free token</button></div>`);
            d.node.querySelector('[data-x]').onclick = d.close;
            d.node.querySelector('[data-free]').onclick = async () => { d.close(); await freeToken(); };
        } else toast('Could not check your tokens. Try again.', 'err');
        return false;
    }
}

function genCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const b = crypto.getRandomValues(new Uint32Array(5));
    return [...b].map(x => chars[x % chars.length]).join('');
}

async function hostRoom() {
    if (busy) return;
    busy = true;
    try {
        if (!await spendToken()) { renderHome(); return; }
        for (let tries = 0; tries < 5; tries++) {
            const c = genCode();
            const r = doc(db, 'rooms', c);
            const ok = await runTransaction(db, async (tx) => {
                const s = await tx.get(r);
                if (s.exists()) return false;
                tx.set(r, { ...E.newRoom({ code: c, host: user.uid, profile: myProfile(), now: now() }), updatedAt: serverTimestamp() });
                return true;
            });
            if (ok) { busy = false; openRoom(c); return; }
        }
        toast('Could not make a room. Try again.', 'err');
    } catch (e) { console.warn(e); toast('Could not make a room. Check your connection.', 'err'); renderHome(); }
    finally { busy = false; }
}

async function joinRoom(c, { quiet } = {}) {
    try {
        const r = doc(db, 'rooms', c);
        await runTransaction(db, async (tx) => {
            const s = await tx.get(r);
            if (!s.exists() || s.data().gameType !== 'diceup') throw new E.RuleError(`No DiceUp room uses the code ${c}.`);
            const { updatedAt, ...data } = s.data();
            const next = E.join(data, user.uid, myProfile());
            tx.set(r, { ...next, v: (data.v || 0) + 1, updatedAt: serverTimestamp() });
        });
        openRoom(c);
    } catch (e) {
        sessionStorage.removeItem('diceup.room');
        if (!quiet) toast(e instanceof E.RuleError ? e.message : 'Could not join. Check the code and try again.', 'err');
        if (e instanceof E.RuleError && /already started/.test(e.message)) {
            // Let people watch a running game.
            openRoom(c, { spectate: true });
            return;
        }
        renderHome();
    }
}

// ── Room subscription ─────────────────────────────────────────────
function leaveRoomLocal() {
    unsubRoom?.(); unsubRoom = null;
    unsubPresence?.(); unsubPresence = null;
    unsubChat?.(); unsubChat = null;
    if (code && user) remove(ref(rtdb, `presence/${code}/${user.uid}`)).catch(() => {});
    code = null; room = null; firstSnap = true; shownPos = {}; seenEvent = 0; lastStatus = null;
    clearInterval(tickT);
}

let tickT = null;
function openRoom(c, { spectate } = {}) {
    leaveRoomLocal();
    code = c;
    sessionStorage.setItem('diceup.room', c);
    const myCode = c;
    unsubRoom = onSnapshot(doc(db, 'rooms', c), (s) => {
        if (code !== myCode) return;
        if (!s.exists()) { toast('This room was closed.'); sessionStorage.removeItem('diceup.room'); post({ type: 'left' }); renderHome(); return; }
        const { updatedAt, ...data } = s.data();
        const prev = room;
        room = data;
        if (!room.players[user.uid] && !spectate && prev?.players?.[user.uid]) {
            toast('You were removed from the room.');
            sessionStorage.removeItem('diceup.room');
            post({ type: 'left' });
            renderHome();
            return;
        }
        onRoom(prev);
    }, (e) => { console.warn(e); toast('Lost the connection to this room.', 'err'); });
    const pr = ref(rtdb, `presence/${c}/${user.uid}`);
    onDisconnect(pr).remove().then(() => set(pr, true)).catch(() => {});
    unsubPresence = onValue(ref(rtdb, `presence/${c}`), (s) => {
        presence = s.val() || {};
        const t = now();
        for (const u of Object.keys(room?.players || {})) {
            if (presence[u]) delete absentSince[u];
            else if (!absentSince[u]) absentSince[u] = t;
        }
        if (room?.status === 'playing') { renderPlayers(); renderCenter(); }
        else if (room?.status === 'lobby') renderLobby();
    });
    unsubChat = onSnapshot(query(collection(db, 'rooms', c, 'chat'), orderBy('ts', 'asc'), limitToLast(60)), (s) => {
        const before = chatMsgs.length;
        chatMsgs = s.docs.map(d => d.data());
        if (chatMsgs.length > before && before) unreadChat += chatMsgs.length - before;
        if (room?.status !== 'lobby') renderFeed();
    }, () => {});
    tickT = setInterval(tick, 250);
}

function onRoom(prev) {
    const st = room.status;
    const n = room.order.length;
    if (st !== lastStatus || !prev || prev.order.length !== n) {
        post({ type: 'room', code, status: st === 'finished' ? 'finished' : st });
        post({ type: 'players', count: room.order.filter(u => !room.players[u].bankrupt).length });
    }
    if (st === 'lobby') {
        if (lastStatus !== 'lobby') $('#root').innerHTML = '';
        lastStatus = st;
        renderLobby();
        return;
    }
    if (lastStatus !== 'playing' && lastStatus !== 'finished') buildGame();
    lastStatus = st;
    // events and animation
    const ev = room.lastEvent;
    const isNew = ev && ev.id !== seenEvent;
    if (firstSnap) {
        Object.entries(room.players).forEach(([u, p]) => { shownPos[u] = p.pos; });
        seenEvent = ev?.id || 0;
        firstSnap = false;
        renderAll();
    } else {
        if (isNew) { seenEvent = ev.id; playEvent(ev, prev); }
        else { renderAll(); if (!animating) boardFx(prev, room); }
    }
    if (prev && prev.turn && room.turn && prev.order[prev.turn.idx] !== room.order[room.turn.idx] && room.order[room.turn.idx] === user.uid && st === 'playing') {
        sfx('turn');
        if (document.hidden) document.title = 'Your turn in DiceUp';
    }
    if (st === 'finished' && prev?.status === 'playing') showWinner();
    else if (st === 'finished' && !prev) showWinner(true);
    if (st === 'playing' && prev) {
        const before = new Set(E.openTrades(prev).map(t => t.id));
        E.openTrades(room).filter(t => t.to === user.uid && !before.has(t.id)).forEach(noticeIncoming);
    }
}
addEventListener('focus', () => { document.title = 'DiceUp'; });

// Moves needing the latest state run in a transaction with the engine.
async function act(fn, ...args) {
    if (busy || !code) return false;
    busy = true;
    document.body.classList.add('busy');
    $$('.act-btn').forEach(b => b.disabled = true);
    // Show the result straight away; the server write follows. Same dice and draws are written
    // when nobody else changed the room in between, so the screen never jumps.
    const before = room, baseV = before?.v || 0;
    let early = null;
    if (before) {
        try { early = fn(structuredClone(before), ...args); }
        catch (e) { if (e instanceof E.RuleError) { busy = false; document.body.classList.remove('busy'); renderCenter(); if (!e.quiet) toast(e.message); return false; } }
        if (early) { room = { ...early, v: baseV }; onRoom(before); }
    }
    try {
        const r = doc(db, 'rooms', code);
        await runTransaction(db, async (tx) => {
            const s = await tx.get(r);
            if (!s.exists()) throw new E.RuleError('This room no longer exists.');
            const { updatedAt, ...data } = s.data();
            const next = early && (data.v || 0) === baseV ? early : fn(data, ...args);
            tx.set(r, { ...next, v: (data.v || 0) + 1, updatedAt: serverTimestamp() });
        });
        return true;
    } catch (e) {
        if (early && room && (room.v || 0) === baseV) { const shown = room; room = before; onRoom(shown); }
        if (e instanceof E.RuleError) { if (!e.quiet) toast(e.message); }
        else { console.warn(e); toast('That did not go through. Check your connection.', 'err'); }
        return false;
    } finally {
        busy = false;
        document.body.classList.remove('busy');
        renderCenter();
    }
}
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// Fair die: reject the few top values that would make 1-4 slightly likelier than 5-6.
function randDie() {
    const buf = new Uint32Array(1);
    do crypto.getRandomValues(buf); while (buf[0] >= 4294967292);
    return 1 + (buf[0] % 6);
}
const cryptoRandom = () => { const b = new Uint32Array(1); crypto.getRandomValues(b); return b[0] / 4294967296; };

// ── Lobby ─────────────────────────────────────────────────────────
function renderLobby() {
    const s = room;
    const host = s.hostId === user.uid;
    const me = s.players[user.uid];
    const seats = s.order.map(u => {
        const p = s.players[u];
        return `<div class="seat${u === user.uid ? ' me' : ''}" style="--seat:${p.color}">
            <div class="tok" style="--pc:${p.color}">${tokenHtml(p.token, 24)}</div>
            <div><b>${esc(p.name)}</b><small>${u === s.hostId ? 'Host' : 'Ready'}${presence[u] ? '' : ', away'}</small></div>
            ${host && u !== user.uid ? `<button class="kick" data-kick="${u}" aria-label="Remove ${esc(p.name)}">${ic('x', 18)}</button>` : ''}
        </div>`;
    }).join('') + Array.from({ length: Math.max(0, s.settings.maxPlayers - s.order.length) }, () => `<div class="seat empty">Open seat</div>`).join('');
    const set = s.settings;
    const sw = (k, label, sub) => `<div class="rule"><div>${label}<small>${sub}</small></div><label class="switch"><input type="checkbox" data-set="${k}" ${set[k] ? 'checked' : ''} ${host ? '' : 'disabled'}><span></span></label></div>`;
    $('#root').innerHTML = `<div class="lobby">
        <div class="lobby-head">
            <h1>Lobby</h1>
            <div class="code-pill"><span style="color:var(--muted);font-size:13px">Room code</span><b>${esc(code)}</b><button class="btn btn-ghost btn-sm" id="copyCode">Copy</button></div>
            <button class="btn btn-ghost btn-sm" id="leaveBtn">Leave</button>
        </div>
        <div class="lobby-invite panel">
            <div class="panel-head"><h3>Invite players</h3></div>
            <p>Share your room code so friends can join this table.</p>
            <button class="btn btn-coral btn-block" id="copyInvite">Copy invite code</button>
            <small>2 to 6 players</small>
        </div>
        <div class="lobby-preview panel"><div class="preview-board"><div class="preview-grid"></div><div class="preview-center"><b>Dice<span>Up</span></b><small>Night Arcade</small></div></div></div>
        <div class="lobby-roster">
            <div class="seats">${seats}</div>
            ${me ? `<div class="pickers">
                <h3>Your piece</h3>
                <div class="pick-row">${E.TOKENS.map(t => { const taken = Object.entries(s.players).some(([u, p]) => u !== user.uid && glyphKey(p.token) === t); return `<button data-tok="${t}" class="${glyphKey(me.token) === t ? 'on' : ''}${taken ? ' taken' : ''}" ${taken ? 'disabled' : ''} aria-label="Piece ${t}">${tokenHtml(t, 24)}</button>`; }).join('')}</div>
                <h3>Your colour</h3>
                <div class="pick-row">${E.PLAYER_COLORS.map(c => { const taken = Object.entries(s.players).some(([u, p]) => u !== user.uid && p.color === c); return `<button data-col="${c}" class="${me.color === c ? 'on' : ''}${taken ? ' taken' : ''}" ${taken ? 'disabled' : ''} style="background:${c}" aria-label="Colour ${c}"></button>`; }).join('')}</div>
            </div>` : ''}
        <div class="rules">
            <h3>House rules${host ? '' : ' (set by the host)'}</h3>
            <div class="rule"><div>Starting cash<small>Money each player begins with</small></div><select data-set="startCash" ${host ? '' : 'disabled'}>${[1000, 1500, 2000, 2500].map(v => `<option value="${v}" ${set.startCash == v ? 'selected' : ''}>${money(v)}</option>`).join('')}</select></div>
            <div class="rule"><div>Max players<small>Seats in this room</small></div><select data-set="maxPlayers" ${host ? '' : 'disabled'}>${[2, 3, 4, 5, 6].map(v => `<option value="${v}" ${set.maxPlayers == v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
            ${sw('auctions', 'Auctions', 'Unbought streets go to auction')}
            ${sw('doubleSetRent', 'Double rent on full sets', 'Owning a whole colour doubles base rent')}
            ${sw('vacationPot', 'Vacation jackpot', 'Taxes and fines collect on Vacation')}
            ${sw('evenBuild', 'Build evenly', 'Houses spread across a set')}
            ${sw('rentInJail', 'Collect rent in lockup', 'Owners in lockup still get rent')}
            <div class="rule"><div>Game length<small>End early and rank by net worth</small></div><select data-set="turnLimit" ${host ? '' : 'disabled'}>${[[0, 'Until one is left'], [20, '20 rounds'], [30, '30 rounds'], [45, '45 rounds']].map(([v, l]) => `<option value="${v}" ${set.turnLimit == v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
            <div class="start-row">
                ${host ? `<button class="btn btn-gold btn-block btn-lg act-btn" id="startBtn" ${s.order.length < 2 ? 'disabled' : ''}>Start game</button><p>${s.order.length < 2 ? 'Waiting for at least one more player.' : `${s.order.length} players ready.`}</p>` : `<p>Waiting for ${esc(s.players[s.hostId]?.name || 'the host')} to start.</p>`}
            </div>
        </div>
        </div>
    </div>`;
    $('#copyCode').onclick = async () => { try { await navigator.clipboard.writeText(code); toast('Room code copied.', 'good'); } catch { toast(code); } };
    $('#copyInvite').onclick = $('#copyCode').onclick;
    $('#leaveBtn').onclick = leaveGame;
    $$('[data-kick]').forEach(b => b.onclick = () => act(E.kick, user.uid, b.dataset.kick, now()));
    $$('[data-tok]').forEach(b => b.onclick = () => act(E.setLook, user.uid, { token: b.dataset.tok }));
    $$('[data-col]').forEach(b => b.onclick = () => act(E.setLook, user.uid, { color: b.dataset.col }));
    $$('[data-set]').forEach(inp => inp.onchange = () => {
        const k = inp.dataset.set;
        const v = inp.type === 'checkbox' ? inp.checked : Number(inp.value);
        act(E.setSettings, user.uid, { [k]: v });
    });
    $('#startBtn')?.addEventListener('click', () => act(E.start, user.uid, cryptoRandom, now()));
}

async function leaveGame(ev) {
    if (room?.status === 'playing' && room.players[user.uid] && !room.players[user.uid].bankrupt) {
        const d = popout(`<h2>Leave the game?</h2><p>Leaving counts as going bankrupt. Your property goes back to the bank.</p><div class="dlg-foot"><button class="btn btn-ghost" data-x>Stay</button><button class="btn btn-danger" data-y>Leave game</button></div>`, ev?.currentTarget, { key: 'leave', cls: 'pop-confirm' });
        if (!d) return;
        d.node.querySelector('[data-x]').onclick = d.close;
        d.node.querySelector('[data-y]').onclick = async () => { d.close(); await act(E.leave, user.uid, now()); finishLeave(); };
        return;
    }
    if (room?.players[user.uid] && room.status === 'lobby') await act(E.leave, user.uid, now());
    finishLeave();
}
function finishLeave() {
    sessionStorage.removeItem('diceup.room');
    post({ type: 'left' });
    renderHome();
}

// ── Game screen ───────────────────────────────────────────────────
// Start sits top-left and play runs clockwise. Returns the first [row, column] of a tile on the 13x13 grid.
function rc(i) {
    if (i === 0) return [1, 1];
    if (i < 10) return [1, 2 + i];
    if (i === 10) return [1, 12];
    if (i < 20) return [2 + (i - 10), 12];
    if (i === 20) return [12, 12];
    if (i < 30) return [12, 12 - (i - 20)];
    if (i === 30) return [12, 1];
    return [12 - (i - 30), 1];
}
// Corners are 2x2 cells; edge tiles are 1 cell wide and 2 cells deep, so the ring has no gaps.
const side = (i) => i % 10 === 0 ? 'corner' : i < 10 ? 's-top' : i < 20 ? 's-right' : i < 30 ? 's-bottom' : 's-left';
const placeRow = (i, r) => (i % 10 === 0 || i < 10 || (i > 20 && i < 30)) ? `${r} / span 2` : `${r}`;
const placeCol = (i, c) => (i % 10 === 0 || (i > 10 && i < 20) || i > 30) ? `${c} / span 2` : `${c}`;
// Simplified country flags, drawn by hand (30x20).
const FLAGS = {
    pt: '<rect width="30" height="20" fill="#d4202a"/><rect width="12" height="20" fill="#0a6a3a"/><circle cx="12" cy="10" r="4.2" fill="#f6c431"/><circle cx="12" cy="10" r="2.4" fill="#d4202a"/>',
    mx: '<rect width="30" height="20" fill="#fff"/><rect width="10" height="20" fill="#0a7a46"/><rect x="20" width="10" height="20" fill="#cf2a36"/><circle cx="15" cy="10" r="2.6" fill="#8a5a2c"/>',
    es: '<rect width="30" height="20" fill="#c8202e"/><rect y="5" width="30" height="10" fill="#f6c431"/><rect x="7" y="7.5" width="3" height="5" rx=".6" fill="#c8202e"/>',
    in: '<rect width="30" height="20" fill="#fff"/><rect width="30" height="6.7" fill="#f2912b"/><rect y="13.3" width="30" height="6.7" fill="#148a3c"/><circle cx="15" cy="10" r="2.5" fill="none" stroke="#1d3a8f" stroke-width=".9"/>',
    au: '<rect width="30" height="20" fill="#1e2f86"/><path d="M0 0l15 10M15 0L0 10" stroke="#fff" stroke-width="2"/><path d="M7.5 0v10M0 5h15" stroke="#fff" stroke-width="3"/><path d="M7.5 0v10M0 5h15" stroke="#d4202a" stroke-width="1.5"/><g fill="#fff"><circle cx="7.5" cy="15" r="1.6"/><circle cx="23" cy="4" r="1"/><circle cx="20" cy="9" r="1"/><circle cx="26" cy="8" r="1"/><circle cx="23" cy="16" r="1.2"/></g>',
    ca: '<rect width="30" height="20" fill="#fff"/><rect width="7.5" height="20" fill="#d4202a"/><rect x="22.5" width="7.5" height="20" fill="#d4202a"/><path d="M15 4l1.2 2.4 1.6-.6-.5 3.4 1.9-1.4.6 1.2 1.6-.3-.9 2 .8.6-3.6 2.4.3 1.3H15.9v2h-1.8v-2h-2.1l.3-1.3-3.6-2.4.8-.6-.9-2 1.6.3.6-1.2 1.9 1.4-.5-3.4 1.6.6z" fill="#d4202a"/>',
    kr: '<rect width="30" height="20" fill="#fff"/><path d="M11 10a4 4 0 0 1 8 0z" fill="#cd2e3a"/><path d="M11 10a4 4 0 0 0 8 0z" fill="#0047a0"/><g stroke="#111" stroke-width="1"><path d="M3.5 4.5l3-2M4.5 6l3-2M24.5 2.5l3 2M23.5 4l3 2M3.5 15.5l3 2M4.5 14l3 2M24.5 17.5l3-2M23.5 16l3-2"/></g>',
    jp: '<rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="5.4" fill="#bc002d"/>'
};
const flag = (code) => FLAGS[code] ? `<svg class="flag" viewBox="0 0 30 20" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${FLAGS[code]}</svg>` : '';
const ICON = { start: 'arrow', jail: 'bars', vacation: 'umbrella', gotojail: 'whistle', station: 'train', lucky: 'question', treasury: 'chest', tax: 'receipt' };

function buildGame() {
    const muted = localStorage.getItem('diceup.mute') === '1';
    $('#root').innerHTML = `<div class="game v2">
        <div class="board-wrap"><div class="board" id="board">
            ${E.TILES.map((t, i) => {
                const [r, c] = rc(i);
                const corner = i % 10 === 0;
                const g = t.group ? E.GROUPS[t.group].color : null;
                const icon = t.type === 'utility' ? (t.name.startsWith('Power') ? 'bolt' : 'drop') : ICON[t.type];
                const shortName = t.name.replace(' Boulevard', ' Blvd').replace(' Gardens', ' Gdns').replace(' Avenue', ' Ave').replace(' Airport', ' Air').replace('Guadalajara', 'Guadal.').replace('Mexico City', 'Mexico C.').replace(' Airfield', ' Airfld').replace(' Square', ' Sq').replace(' Street', ' St').replace(' Lane', ' Ln').replace(' Road', ' Rd');
                return `<button class="tile ${side(i)}${corner ? ' corner' : ''}${!t.group && !corner ? ' special' : ''}" data-t="${i}" style="grid-row:${placeRow(i, r)};grid-column:${placeCol(i, c)};${g ? `--g:${g}` : ''}" aria-label="${esc(t.name)}">
                    ${g ? '<span class="bar"></span>' : ''}
                    ${icon && !t.group ? `<span class="tile-icon">${ic(icon, corner ? 28 : 18)}</span>` : ''}
                    ${t.group ? `<span class="tile-flag" title="${esc(E.GROUPS[t.group].name)}">${flag(E.GROUPS[t.group].flag)}</span>` : ''}
                    <span class="nm"><span class="full-name">${esc(t.name)}</span><span class="short-name">${esc(shortName)}</span></span>
                    ${i === 0 ? '<span class="pr">Collect $200</span>' : t.price ? `<span class="pr">${money(t.price)}</span>` : t.amount ? `<span class="pr">${money(t.amount)}</span>` : t.type === 'vacation' ? '<span class="pot" data-pot></span>' : '<span></span>'}
                    <span class="houses"></span>
                </button>`;
            }).join('')}
            <div class="center" id="center"><div class="center-play" id="centerPlay"></div>
                <div class="feed-box"><div class="feed" id="feedCenter" aria-live="polite"></div>
                <form class="feed-form" id="feedForm"><input class="input" id="feedIn" maxlength="200" placeholder="Message the table" aria-label="Chat message" autocomplete="off"><button class="icon-btn" aria-label="Send">${ic('send', 16)}</button></form></div>
            </div>
            <div class="tokens-layer" id="tokens"></div>
        </div></div>
        <aside class="rail">
            <header class="rail-head">
                <button class="room-code" id="copyRoomCode" title="Copy the room code">Room <b>${esc(code)}</b>${ic('copy', 14)}</button>
                <button class="icon-btn" id="muteBtn" aria-label="${muted ? 'Turn sound on' : 'Turn sound off'}" title="${muted ? 'Sound off' : 'Sound on'}">${ic(muted ? 'sound-off' : 'sound', 18)}</button>
                <button class="icon-btn" id="leaveGameBtn" aria-label="Leave game" title="Leave game">${ic('leave', 18)}</button>
            </header>
            <section class="rail-sec"><div class="players" id="players"></div></section>
            <section class="rail-sec" id="tradeSec"></section>
            <section class="rail-sec grow" id="mineSec"></section>
            <section class="rail-sec rail-feed"><h3>Table chat</h3><div class="feed" id="feedRail"></div>
                <form class="feed-form" id="feedFormRail"><input class="input" id="feedInRail" maxlength="200" placeholder="Message the table" aria-label="Chat message" autocomplete="off"><button class="icon-btn" aria-label="Send">${ic('send', 16)}</button></form></section>
        </aside>
    </div>`;
    $('#board').addEventListener('click', e => { const t = e.target.closest('[data-t]'); if (t) tileInfo(+t.dataset.t, t); });
    $('#players').addEventListener('click', e => { const p = e.target.closest('[data-pl]'); if (p) playerMenu(p.dataset.pl, p); });
    $('#leaveGameBtn').onclick = leaveGame;
    $('#muteBtn').onclick = (e) => {
        const m = localStorage.getItem('diceup.mute') === '1';
        localStorage.setItem('diceup.mute', m ? '0' : '1');
        const b = e.currentTarget;
        b.innerHTML = ic(m ? 'sound' : 'sound-off', 18);
        b.title = m ? 'Sound on' : 'Sound off';
        b.setAttribute('aria-label', m ? 'Turn sound off' : 'Turn sound on');
    };
    $('#feedForm').addEventListener('submit', e => sendChat(e, '#feedIn'));
    $('#feedFormRail').addEventListener('submit', e => sendChat(e, '#feedInRail'));
    $('#copyRoomCode').onclick = async () => { try { await navigator.clipboard.writeText(code); toast('Room code copied.', 'good'); } catch { toast(code); } };
    new ResizeObserver(() => placeTokens(true)).observe($('#board'));
}

function renderAll() {
    renderPlayers();
    renderTiles();
    renderCenter();
    renderSide();
    placeTokens();
}

let prevCash = {};
function renderPlayers() {
    const host = $('#players');
    if (!host || !room) return;
    const s = room;
    const turnUid = s.status === 'playing' ? s.order[s.turn.idx] : null;
    host.innerHTML = s.order.map(u => {
        const p = s.players[u];
        const delta = prevCash[u] !== undefined ? p.cash - prevCash[u] : 0;
        const away = !presence[u] && !p.bankrupt;
        return `<button class="pl${u === turnUid ? ' turn' : ''}${p.bankrupt ? ' out' : ''}" data-pl="${u}" style="--pc:${p.color}">
            <span class="tok" style="--pc:${p.color}">${tokenHtml(p.token, 24)}</span>
            <span class="nm"><span>${esc(p.name)}${u === user.uid ? ' (you)' : ''}</span><small>${p.bankrupt ? 'Bankrupt' : `Worth ${money(E.netWorth(s, u))}`}${p.inJail ? '<span class="badge jail">Lockup</span>' : ''}${p.debt ? `<span class="badge away">Owes ${money(p.debt.amount)}</span>` : ''}${away ? '<span class="badge away">Away</span>' : ''}${p.jailFree ? `<span class="badge">${ic('key', 14)}${p.jailFree > 1 ? ' x' + p.jailFree : ''}</span>` : ''}</small></span>
            <span class="cash${delta > 0 ? ' up' : delta < 0 ? ' down' : ''}">${money(p.cash)}</span>
        </button>`;
    }).join('');
    prevCash = Object.fromEntries(s.order.map(u => [u, s.players[u].cash]));
}

function renderTiles() {
    const s = room;
    $$('#board .tile').forEach(el => {
        const i = +el.dataset.t;
        const p = s.props[i];
        el.classList.toggle('mort', !!p?.mortgaged);
        // An owned tile fills with its owner's colour.
        el.classList.toggle('owned', !!p);
        if (p) el.style.setProperty('--oc', s.players[p.owner]?.color || '#999'); else el.style.removeProperty('--oc');
        el.title = p ? `${E.TILES[i].name}, owned by ${s.players[p.owner]?.name || 'someone'}` : '';
        const h = el.querySelector('.houses');
        const n = p?.houses || 0;
        h.innerHTML = n === 5 ? BUILD_SVG.hotel : BUILD_SVG.house.repeat(n);
        el.classList.toggle('built', n > 0);
        el.classList.toggle('hl', s.status === 'playing' && (s.turn?.phase === 'buy' && s.turn.offer === i || s.auction?.tile === i));
    });
    const pot = $('[data-pot]');
    if (pot) pot.textContent = s.settings.vacationPot && s.pot ? money(s.pot) : '';
}

const BUILD_SVG = {
    house: '<svg class="b-house" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.2L11 5.6V11H1V5.6z"/></svg>',
    hotel: '<svg class="b-hotel" viewBox="0 0 16 12" aria-hidden="true"><path d="M1 11V3.5L8 .8l7 2.7V11z"/><path class="w" d="M4 5h2v2H4zM10 5h2v2h-2zM7 7.5h2V11H7z"/></svg>'
};

// Where a token stands on a tile: over the tile's flag or icon (the end that
// faces the middle), so the name and price stay readable. Corners hold it in the
// centre. Returns [x, y, axis], axis being the direction to spread shared tokens.
function tileSpot(i) {
    const el = $(`#board .tile[data-t="${i}"]`);
    if (!el) return [0, 0, 'x'];
    const x = el.offsetLeft, y = el.offsetTop, w = el.offsetWidth, h = el.offsetHeight;
    const axis = el.classList.contains('s-left') || el.classList.contains('s-right') ? 'y' : 'x';
    const a = i % 10 === 0 ? null : el.querySelector('.tile-flag, .tile-icon');
    if (!a || !a.offsetWidth) return [x + w / 2, y + h / 2, axis];
    return [x + a.offsetLeft + a.offsetWidth / 2, y + a.offsetTop + a.offsetHeight / 2, axis];
}

function placeTokens(instant) {
    const layer = $('#tokens');
    if (!layer || !room) return;
    const s = room;
    const live = s.order.filter(u => !s.players[u].bankrupt);
    layer.querySelectorAll('.token').forEach(t => { if (!live.includes(t.dataset.u)) t.remove(); });
    const byTile = {};
    live.forEach(u => { const pos = shownPos[u] ?? s.players[u].pos; (byTile[pos] ||= []).push(u); });
    const size = layer.querySelector('.token')?.offsetWidth || 30;
    for (const [pos, us] of Object.entries(byTile)) {
        const [cx, cy, axis] = tileSpot(+pos);
        us.forEach((u, k) => {
            let t = layer.querySelector(`.token[data-u="${u}"]`);
            if (!t) {
                t = document.createElement('div');
                t.className = `token${u === user.uid ? ' me' : ''}`;
                t.dataset.u = u;
                layer.appendChild(t);
            }
            const p = s.players[u];
            t.style.setProperty('--pc', p.color);
            t.innerHTML = `<span class="token-disc" style="--pc:${p.color}">${tokenHtml(p.token, 20)}</span>`;
            // Shared tiles fan the tokens out along the board edge.
            const spread = us.length > 1 ? (k - (us.length - 1) / 2) * size * .5 : 0;
            const lift = us.length > 2 ? (k % 2 ? 1 : -1) * size * .18 : 0;
            if (instant) t.style.transition = 'none';
            t.style.left = `${cx + (axis === 'x' ? spread : lift)}px`;
            t.style.top = `${cy + (axis === 'x' ? lift : spread)}px`;
            if (instant) { void t.offsetWidth; t.style.transition = ''; }
        });
    }
}

// Animates one token along the board one tile at a time.
async function walk(uid, from, to, dir = 1, jump = false) {
    if (jump || from === to) { shownPos[uid] = to; placeTokens(); return; }
    let i = from;
    let guard = 0;
    while (i !== to && guard++ < 45) {
        i = (i + dir + 40) % 40;
        shownPos[uid] = i;
        placeTokens();
        const t = $(`#tokens .token[data-u="${uid}"]`);
        t?.classList.remove('hop'); void t?.offsetWidth; t?.classList.add('hop');
        sfx('step');
        await wait(reducedMotion() ? 0 : 115);
    }
    shownPos[uid] = to;
    placeTokens();
}

async function playEvent(ev, prev) {
    const s = room;
    // A roll can end in rent, a card or a buy, which replace lastEvent.kind, so
    // spot rolls by the roll counter instead.
    const rolled = s.status === 'playing' && s.turn?.rollN && (prev?.turn?.rollN !== s.turn.rollN || prev?.turn?.idx !== s.turn.idx);
    if (rolled && ev.kind !== 'start') {
        animating = true;
        sfx('roll');
        renderCenter(true);
        await throwDice(s.turn.dice || [1, 1]);
        const path = s.turn?.path;
        // walk every token whose position changed (normally just the roller)
        for (const u of s.order) {
            const from = shownPos[u] ?? prev?.players?.[u]?.pos ?? 0;
            const to = s.players[u].pos;
            if (from === to) continue;
            if (path && path.uid === u) {
                const p1 = prev?.players?.[u]?.pos ?? from;
                const rolled = (s.turn.dice || [0, 0]).reduce((a, b) => a + b, 0);
                const mid = (p1 + rolled) % 40;
                if (mid !== to && !s.players[u].inJail) { await walk(u, from, mid, 1); await wait(180); await walk(u, mid, to, path.dir, path.jump); }
                else if (s.players[u].inJail && to === E.JAIL && prev && !prev.players[u].inJail) { await walk(u, from, mid, 1); await new Promise(r => setTimeout(r, 300)); await walk(u, mid, to, 1, true); }
                else await walk(u, from, to, path.dir || 1, false);
            } else await walk(u, from, to, 1, true);
        }
        animating = false;
        renderAll();
        boardFx(prev, s);
        if (s.turn?.card) showCard(s.turn.card, s.order[s.turn.idx] === user.uid);
        if (ev.kind === 'pay') sfx('pay'); else if (ev.kind === 'buy') sfx('buy');
        return;
    }
    if (ev.kind === 'buy') sfx('buy');
    if (ev.kind === 'pay') sfx('pay');
    if (ev.kind === 'bankrupt') sfx('bad');
    for (const u of s.order) if (shownPos[u] !== s.players[u].pos) shownPos[u] = s.players[u].pos;
    renderAll();
    boardFx(prev, s);
}

// Small moments on the board: cash changes float up from the player's piece and their row,
// new buildings pop onto the tile and a bought tile flashes in its owner's colour.
function boardFx(prev, s) {
    if (!prev?.players || !s?.players || reducedMotion()) return;
    for (const u of s.order) {
        const a = prev.players[u], b = s.players[u];
        if (!a || !b) continue;
        const d = Math.round(b.cash - a.cash);
        if (!d) continue;
        const tok = document.querySelector(`#tokens .token[data-u="${u}"]`);
        if (tok) floatCash(tok.parentElement, d, tok.style.left, tok.style.top);
        const row = document.querySelector(`#players [data-pl="${u}"]`);
        if (row) { row.classList.remove('cash-up', 'cash-down'); void row.offsetWidth; row.classList.add(d > 0 ? 'cash-up' : 'cash-down'); }
    }
    for (const [i, p] of Object.entries(s.props || {})) {
        const was = prev.props?.[i];
        const el = document.querySelector(`#board .tile[data-t="${i}"]`);
        if (!el) continue;
        const pop = (cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), 1200); };
        if (!was || was.owner !== p.owner) pop('claimed');
        else if ((p.houses || 0) > (was.houses || 0)) pop('build-up');
        else if ((p.houses || 0) < (was.houses || 0)) pop('build-down');
    }
}
function floatCash(layer, d, left, top) {
    const n = document.createElement('div');
    n.className = `cash-fx ${d > 0 ? 'up' : 'down'}`;
    n.textContent = `${d > 0 ? '+' : '-'}${money(Math.abs(d))}`;
    n.style.left = left; n.style.top = top;
    layer.appendChild(n);
    setTimeout(() => n.remove(), 1600);
}

function showCard(card, mine = true) {
    const c = $('#center');
    if (!c) return;
    if (!mine) {
        const slip = document.createElement('div');
        slip.className = 'card-slip';
        slip.innerHTML = `${ic(card.deck === 'lucky' ? 'question' : 'chest', 16)}<span>${esc(card.text)}</span>`;
        c.appendChild(slip);
        setTimeout(() => slip.remove(), 3200);
        return;
    }
    sfx('card');
    const pop = document.createElement('div');
    pop.className = 'card-pop';
    pop.innerHTML = `<div class="cp ${card.deck}"><h4>${card.deck === 'lucky' ? `${ic('question')} Lucky draw` : `${ic('chest')} Treasury`}</h4><p>${esc(card.text)}</p><button class="btn btn-ghost btn-sm">OK</button></div>`;
    pop.querySelector('button').onclick = () => pop.remove();
    c.appendChild(pop);
    setTimeout(() => pop.remove(), 4500);
}

function renderCenter(rolling) {
    const c = $('#centerPlay');
    if (!c || !room) return;
    const keepCard = c.querySelector('.card-pop');
    // A snapshot can land mid-throw or mid-walk. Leave the centre alone until the move finishes
    // (playEvent redraws everything then): moving the dice out of the page would stop their spin.
    if (animating && !rolling && c.querySelector('.dice')) return;
    const s = room;
    if (s.status === 'finished') { c.innerHTML = `<div class="turn-line">Game over. <b>${esc(s.players[s.winner]?.name || 'Nobody')}</b> wins.</div><div class="actions"><button class="btn btn-gold act-btn" id="showWin">See results</button></div>`; $('#showWin').onclick = () => showWinner(true); return; }
    const uid = s.order[s.turn.idx];
    const pl = s.players[uid];
    const mine = uid === user.uid;
    const me = s.players[user.uid];
    const dice = s.turn.dice || [1, 1];
    const ph = s.turn.phase;
    let body = '';
    if (s.auction) {
        const a = s.auction;
        const t = E.TILES[a.tile];
        const out = a.out[user.uid] || !me || me.bankrupt;
        const leader = a.bidder ? s.players[a.bidder] : null;
        body = `<div class="auction">
            <div class="a-top"><span>Auction: <b>${esc(t.name)}</b></span><span style="color:var(--faint);font-size:12px">Worth ${money(t.price)}</span></div>
            <div class="a-top"><span class="a-bid">${money(a.bid)}</span><span>${leader ? `${esc(leader.name)} leads` : 'No bids yet'}</span></div>
            <div class="timer"><i id="aTimer"></i></div>
            ${out ? `<p class="hint" style="margin:0;color:var(--muted)">${me && !me.bankrupt ? 'You dropped out.' : 'Watching.'}</p>` : `<div class="a-btns">
                ${[10, 50, 100].map(d => `<button class="btn btn-gold btn-sm act-btn" data-bid="${a.bid + d}" ${a.bid + d > me.cash ? 'disabled' : ''}>${money(a.bid + d)}</button>`).join('')}
                <button class="btn btn-ghost btn-sm act-btn" id="bidCustom">Other</button>
                <button class="btn btn-ghost btn-sm act-btn" id="dropOut">Drop out</button>
            </div>`}
        </div>`;
    } else if (mine && ph === 'roll') {
        body = `<div class="actions">
            ${pl.inJail ? `<p class="hint">You're in lockup (try ${pl.jailTries + 1} of 3). Roll doubles to get out, or pay.</p>
                <button class="btn btn-gold btn-lg act-btn" id="rollBtn">Roll for doubles</button>
                <button class="btn btn-ghost act-btn" id="payJail" ${pl.cash < E.JAIL_FINE ? 'disabled' : ''}>Pay ${money(E.JAIL_FINE)}</button>
                ${pl.jailFree ? '<button class="btn btn-ghost act-btn" id="useCard">Use free card</button>' : ''}`
            : `<button class="btn btn-gold btn-lg act-btn" id="rollBtn">${s.turn.doubles ? 'Doubles! Roll again' : 'Roll the dice'}</button>`}
        </div>`;
    } else if (mine && ph === 'buy') {
        const i = s.turn.offer;
        body = `${offerCard(i)}<div class="actions">
            <button class="btn btn-gold act-btn" id="buyBtn" ${pl.cash < E.TILES[i].price ? 'disabled' : ''}>Buy for ${money(E.TILES[i].price)}</button>
            <button class="btn btn-ghost act-btn" id="passBtn">${s.settings.auctions ? 'Auction it' : 'Pass'}</button>
            ${pl.cash < E.TILES[i].price ? `<p class="hint">You need ${money(E.TILES[i].price - pl.cash)} more. Mortgage something in Your property on the right, or auction it.</p>` : ''}
        </div>`;
    } else if (mine && (ph === 'debt' || pl.debt)) {
        const need = pl.debt.amount - pl.cash;
        body = `<div class="actions">
            <p class="hint" style="font-size:15px;color:var(--text)">You owe <b>${money(pl.debt.amount)}</b>${pl.debt.reason ? ` (${esc(pl.debt.reason)})` : ''}.</p>
            <p class="hint">${need > 0 ? `Raise ${money(need)} more by selling buildings or mortgaging in Your property on the right. You could raise up to ${money(E.liquidValue(s, uid) - pl.cash)}.` : 'You have enough cash now.'}</p>
            <button class="btn btn-gold act-btn" id="payDebt" ${need > 0 ? 'disabled' : ''}>Pay ${money(pl.debt.amount)}</button>
            <button class="btn btn-danger act-btn" id="bankrupt">Declare bankruptcy</button>
        </div>`;
    } else if (mine && ph === 'end') {
        body = `<div class="actions"><button class="btn btn-gold btn-lg act-btn" id="endBtn">End turn</button></div>`;
    } else {
        const away = absentSince[uid] && now() - absentSince[uid] > 45000;
        body = `<div class="actions"><p class="hint">Waiting for ${esc(pl.name)}${ph === 'buy' ? ' to decide on ' + esc(E.TILES[s.turn.offer].name) : ph === 'debt' ? ' to pay their debt' : ''}…</p>
            ${away && me && !me.bankrupt ? `<button class="btn btn-ghost btn-sm act-btn" id="skipBtn">${esc(pl.name)} is away. Skip their turn</button>` : ''}
            ${me?.debt && !mine ? `<p class="hint" style="color:var(--danger)">You owe ${money(me.debt.amount)}. <button class="link" id="payDebt2">Pay now</button></p>` : ''}</div>`;
    }
    c.innerHTML = `<div class="turn-line">${mine ? '<b>Your turn</b>' : `<b style="color:${pl.color}">${esc(pl.name)}</b>'s turn`}${s.settings.turnLimit ? `, Round ${Math.ceil(s.turn.n / s.order.filter(u => !s.players[u].bankrupt).length)} of ${s.settings.turnLimit}` : ''}</div>
        <div class="dice${use3d ? ' is-3d' : ''}">${use3d ? '' : rolling ? dieHtml(randDie(), true, pl?.diceSkin) + dieHtml(randDie(), true, pl?.diceSkin) : dieHtml(dice[0], false, pl?.diceSkin) + dieHtml(dice[1], false, pl?.diceSkin)}</div>
        ${animating && !rolling ? '' : body}`;
    if (keepCard) c.appendChild(keepCard);
    const on = (id, f) => { const b = $(`#${id}`); if (b) b.onclick = f; };
    on('rollBtn', () => act(E.roll, user.uid, [randDie(), randDie()], now()));
    on('payJail', () => act(E.payJail, user.uid, now()));
    on('useCard', () => act(E.useJailCard, user.uid, now()));
    on('buyBtn', () => act(E.buy, user.uid, now()));
    on('passBtn', () => act(E.decline, user.uid, now()));
    on('endBtn', () => act(E.endTurn, user.uid, now()));
    on('payDebt', () => act(E.payDebt, user.uid, now()));
    on('payDebt2', () => act(E.payDebt, user.uid, now()));
    on('bankrupt', confirmBankrupt);
    on('openMine', () => { const m = $('#mineSec'); m?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); m?.classList.add('flash'); setTimeout(() => m?.classList.remove('flash'), 900); });
    on('openTrade', () => tradeDialog());
    on('skipBtn', () => act(E.skipAbsent, user.uid, now()));
    on('dropOut', () => act(E.dropOut, user.uid, now()));
    on('bidCustom', async (ev) => {
        const d = popout(`<h2>Place a bid</h2><p>Current bid ${money(s.auction.bid)}. You have ${money(me.cash)}.</p><input class="input" type="number" id="bidIn" min="${s.auction.bid + 1}" max="${me.cash}" value="${s.auction.bid + 1}"><div class="dlg-foot"><button class="btn btn-ghost" data-x>Cancel</button><button class="btn btn-gold" data-y>Bid</button></div>`, ev.currentTarget, { key: 'bid', cls: 'pop-confirm' });
        if (!d) return;
        d.node.querySelector('[data-x]').onclick = d.close;
        const go = () => { const v = +d.node.querySelector('#bidIn').value; d.close(); act(E.bid, user.uid, v, now()); };
        d.node.querySelector('[data-y]').onclick = go;
        d.node.querySelector('#bidIn').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    });
    $$('[data-bid]').forEach(b => b.onclick = () => act(E.bid, user.uid, +b.dataset.bid, now()));
    if (busy) $$('.act-btn').forEach(b => b.disabled = true);
    const box = c.querySelector('.dice.is-3d');
    if (box) Dice3D.show(box, rolling ? null : dice, pl?.diceSkin);
}

function offerCard(i, { owner } = {}) {
    const t = E.TILES[i];
    const s = room;
    const p = s?.props[i];
    const g = t.group ? E.GROUPS[t.group].color : '#5a5277';
    let rows = '';
    if (t.type === 'prop') {
        const labels = ['Rent', 'With 1 house', 'With 2 houses', 'With 3 houses', 'With 4 houses', 'With a hotel'];
        rows = t.rent.map((r, k) => `<tr class="${p && (p.houses || 0) === k ? 'cur' : ''}"><td>${labels[k]}</td><td>${money(r)}</td></tr>`).join('');
        rows += `<tr><td>Full set, no houses</td><td>${money(t.rent[0] * (s?.settings.doubleSetRent === false ? 1 : 2))}</td></tr>`;
        rows += `<tr><td>Each house costs</td><td>${money(E.GROUPS[t.group].house)}</td></tr>`;
    } else if (t.type === 'station') {
        rows = E.STATION_RENT.map((r, k) => `<tr><td>${k + 1} station${k ? 's' : ''} owned</td><td>${money(r)}</td></tr>`).join('');
    } else if (t.type === 'utility') {
        rows = `<tr><td>One utility owned</td><td>4 × dice</td></tr><tr><td>Both owned</td><td>10 × dice</td></tr>`;
    }
    return `<div class="offer" style="--g:${g}"><div class="o-bar">${esc(t.name)}</div><div class="o-body">
        <table>${rows}${t.price ? `<tr><td>Mortgage value</td><td>${money(E.mortgageValue(i))}</td></tr>` : ''}</table>
        ${owner ? `<div class="o-note">Owned by ${esc(owner)}${p?.mortgaged ? ', mortgaged' : ''}</div>` : t.price ? `<div class="o-note">Price ${money(t.price)}</div>` : ''}
    </div></div>`;
}

function tileInfo(i, anchor) {
    const t = E.TILES[i];
    const s = room;
    const p = s.props[i];
    let html;
    if (E.buyable(i)) html = offerCard(i, { owner: p ? s.players[p.owner]?.name : null }).replace('class="offer"', 'class="offer" style="width:100%;--g:' + (t.group ? E.GROUPS[t.group].color : '#5a5277') + '"');
    else {
        const what = { start: `Collect ${money(E.PASS_START)} every time you pass.`, jail: 'Just visiting, unless you were sent here. Roll doubles, pay $50 or use a free card to leave.', vacation: s.settings.vacationPot ? `Land here to collect the jackpot${s.pot ? ` (${money(s.pot)} right now)` : ''}.` : 'Nothing happens here. Relax.', gotojail: 'Go straight to lockup. Do not collect $200.', lucky: 'Draw a Lucky draw card.', treasury: 'Draw a Treasury card.', tax: `Pay ${money(t.amount)}${s.settings.vacationPot ? ' into the Vacation jackpot' : ''}.` };
        html = `<h2>${esc(t.name)}</h2><p>${what[t.type] || ''}</p>`;
    }
    const mineP = p?.owner === user.uid && s.status === 'playing';
    const d = popout(`${html}${mineP ? `<div class="dlg-foot pop-acts">${propButtons(i)}</div>` : ''}`, anchor, { key: `t:${i}`, cls: 'pop-tile' });
    if (!d) return;
    wirePropButtons(d.node, d.close);
}

function propButtons(i) {
    const s = room, p = s.props[i], t = E.TILES[i];
    const b = [];
    if (t.type === 'prop' && E.ownedIn(s, user.uid, t.group) && !p.mortgaged && (p.houses || 0) < 5) b.push(`<button class="btn btn-ok btn-sm" data-pa="build" data-i="${i}">Build (${money(E.GROUPS[t.group].house)})</button>`);
    if (p.houses) b.push(`<button class="btn btn-ghost btn-sm" data-pa="sell" data-i="${i}">Sell building (+${money(E.GROUPS[t.group].house / 2)})</button>`);
    if (!p.mortgaged && !p.houses) b.push(`<button class="btn btn-ghost btn-sm" data-pa="mortgage" data-i="${i}">Mortgage (+${money(E.mortgageValue(i))})</button>`);
    if (p.mortgaged) b.push(`<button class="btn btn-ghost btn-sm" data-pa="unmortgage" data-i="${i}">Unmortgage (${money(E.unmortgageCost(i))})</button>`);
    return b.join('');
}
function wirePropButtons(root, after) {
    root.querySelectorAll('[data-pa]').forEach(btn => btn.onclick = async () => {
        const fn = { build: E.build, sell: E.sell, mortgage: E.mortgage, unmortgage: E.unmortgage }[btn.dataset.pa];
        const ok = await act(fn, user.uid, +btn.dataset.i, now());
        if (ok) { sfx(btn.dataset.pa === 'build' ? 'buy' : 'pay'); after?.(); }
    });
}

function confirmBankrupt(e) {
    const d = popout(`<h2>Declare bankruptcy?</h2><p>You leave the game. ${room.players[user.uid].debt?.to ? 'Everything you own goes to the player you owe.' : 'Your property goes back to the bank.'}</p><div class="dlg-foot"><button class="btn btn-ghost" data-x>Keep trying</button><button class="btn btn-danger" data-y>Go bankrupt</button></div>`, e?.currentTarget, { key: 'bankrupt', cls: 'pop-confirm' });
    if (!d) return;
    d.node.querySelector('[data-x]').onclick = d.close;
    d.node.querySelector('[data-y]').onclick = () => { d.close(); act(E.declareBankrupt, user.uid, now()); };
}

function playerMenu(uid, anchor) {
    const s = room;
    const p = s.players[uid];
    const owned = Object.keys(s.props).filter(i => s.props[i].owner === uid).map(Number).sort((a, b) => a - b);
    const props = owned.map(i => s.props[i]);
    const houses = props.reduce((n, pr) => n + (pr.houses > 0 && pr.houses < 5 ? pr.houses : 0), 0);
    const hotels = props.filter(pr => pr.houses === 5).length;
    const mortgaged = props.filter(pr => pr.mortgaged).length;
    const turnUid = s.status === 'playing' ? s.order[s.turn.idx] : null;
    const status = p.bankrupt ? 'Bankrupt' : p.debt ? `Owes ${money(p.debt.amount)}` : p.inJail ? 'In lockup' : uid === turnUid ? 'Playing their turn' : 'Waiting';
    const where = E.TILES[p.pos]?.name || '';
    // Group the property by country (then airports and utilities), like a hand of cards.
    const groups = [];
    for (const i of owned) {
        const t = E.TILES[i];
        const key = t.group || t.type;
        let g = groups.find(x => x.key === key);
        if (!g) groups.push(g = { key, t, tiles: [] });
        g.tiles.push(i);
    }
    const groupHead = (g) => {
        if (g.t.group) {
            const G = E.GROUPS[g.t.group], all = E.groupTiles(g.t.group).length;
            return `<div class="pm-ghead" style="--gc:${G.color}">${flag(G.flag)}<b>${esc(G.name)}</b><span>${g.tiles.length === all ? 'Full set' : `${g.tiles.length} of ${all}`}</span></div>`;
        }
        const all = E.TILES.filter(t => t.type === g.key).length;
        return `<div class="pm-ghead" style="--gc:#9a93b8">${ic(g.key === 'station' ? 'plane' : 'bolt', 16)}<b>${g.key === 'station' ? 'Airports' : 'Utilities'}</b><span>${g.tiles.length} of ${all}</span></div>`;
    };
    const rowFor = (i) => {
        const t = E.TILES[i], pr = s.props[i];
        const build = pr.mortgaged ? 'Mortgaged' : pr.houses === 5 ? 'Hotel' : pr.houses ? `${pr.houses} house${pr.houses > 1 ? 's' : ''}` : t.type === 'prop' ? 'No buildings' : '';
        const rent = pr.mortgaged ? 'No rent' : t.type === 'utility' ? `Rent ${E.countOwned(s, uid, 'utility') === 2 ? '10' : '4'}x dice` : `Rent ${money(E.rentFor(s, i, 7))}`;
        return `<div class="pm-prop${pr.mortgaged ? ' m' : ''}"><span class="pm-name">${esc(t.name)}</span><span class="pm-build">${build}</span><span class="pm-rent">${rent}</span></div>`;
    };
    const canTrade = uid !== user.uid && !p.bankrupt && s.players[user.uid] && !s.players[user.uid].bankrupt && s.status === 'playing';
    const canKick = s.hostId === user.uid && uid !== user.uid && !p.bankrupt && s.status === 'playing';
    const d = popout(`<div class="pm">
        <header class="pm-head" style="--pc:${p.color}">
            <span class="pm-tok">${tokenHtml(p.token, 26)}</span>
            <div class="pm-id"><h2>${esc(p.name)}${uid === user.uid ? ' <small>(you)</small>' : ''}</h2><p>${esc(status)}${!p.bankrupt && where ? `, on ${esc(where)}` : ''}</p></div>
        </header>
        <div class="pm-stats">
            <div><small>Cash</small><b>${money(p.cash)}</b></div>
            <div><small>Worth</small><b>${money(E.netWorth(s, uid))}</b></div>
            <div><small>Property</small><b>${owned.length}</b></div>
            <div><small>Houses</small><b>${houses}</b></div>
            <div><small>Hotels</small><b>${hotels}</b></div>
            ${mortgaged ? `<div><small>Mortgaged</small><b>${mortgaged}</b></div>` : ''}
            ${p.jailFree ? `<div><small>Lockup passes</small><b>${p.jailFree}</b></div>` : ''}
        </div>
        ${owned.length ? `<div class="pm-props">${groups.map(g => `<section>${groupHead(g)}${g.tiles.map(rowFor).join('')}</section>`).join('')}</div>` : '<p class="pm-empty">No property yet.</p>'}
        <div class="pm-foot">${canKick ? '<button class="btn btn-ghost btn-sm pm-kick" data-kick>Remove from game</button>' : ''}<span class="grow"></span>${canTrade ? '<button class="btn btn-gold" data-tr>Trade with them</button>' : ''}<button class="btn btn-ghost" data-x>Close</button></div>
    </div>`, anchor, { key: `pl:${uid}`, cls: 'dlg-player' });
    if (!d) return;
    d.node.querySelector('[data-x]').onclick = d.close;
    const tr = d.node.querySelector('[data-tr]'); if (tr) tr.onclick = () => { d.close(); tradeDialog(uid); };
    const k = d.node.querySelector('[data-kick]'); if (k) k.onclick = () => { d.close(); act(E.kick, user.uid, uid, now()); };
}

// ── Trades ────────────────────────────────────────────────────────
// opts.counter: an incoming offer to answer with changed terms (target and sides prefilled).
function tradeDialog(withUid, opts = {}) {
    const s = room;
    const counter = opts.counter || null;
    const others = s.order.filter(u => u !== user.uid && !s.players[u].bankrupt);
    if (!others.length) return;
    let target = counter ? counter.from : withUid && others.includes(withUid) ? withUid : others[0];
    // From my side: what I give and what I get. A counter starts from the offer reversed.
    const pre = counter ? { give: counter.get, get: counter.give } : { give: {}, get: {} };
    const d = popout('<div id="trBody"></div>', $('#tradeSec') || $('#players'), { cls: 'pop-trade', side: 'left' });
    const draw = () => {
        const col = (uid, key) => {
            const p = s.players[uid];
            const side = pre[key] || {};
            const props = Object.keys(s.props).filter(i => s.props[i].owner === uid).map(Number).sort((a, b) => a - b);
            return `<div class="trade-col"><h4><span class="token-disc small" style="--pc:${p.color}">${tokenHtml(p.token, 16)}</span>${uid === user.uid ? 'You give' : `${esc(p.name)} gives`}</h4>
                <label class="cash-in">$<input class="input" type="number" min="0" max="${p.cash}" value="${side.cash || 0}" data-cash="${key}" aria-label="Cash"><small>of ${money(p.cash)}</small></label>
                ${props.map(i => { const t = E.TILES[i]; const blocked = t.type === 'prop' && E.groupTiles(t.group).some(j => s.props[j]?.houses); return `<label class="pc${blocked ? ' dis' : ''}"><input type="checkbox" data-prop="${key}" value="${i}" ${(side.props || []).includes(i) ? 'checked' : ''} ${blocked ? 'disabled title="Sell the buildings in this set first"' : ''}><i style="--c:${t.group ? E.GROUPS[t.group].color : '#9a93b8'}"></i>${esc(t.name)}${s.props[i].mortgaged ? ' <small>mortgaged</small>' : ''}</label>`; }).join('') || '<p class="empty">No property</p>'}
                ${p.jailFree ? `<label class="pc"><input type="checkbox" data-jail="${key}" ${side.jailFree ? 'checked' : ''}>${ic('key', 16)} Get-out-free card</label>` : ''}
            </div>`;
        };
        d.node.querySelector('#trBody').innerHTML = `<h2>${counter ? `Counter-offer to ${esc(s.players[target].name)}` : 'Propose a trade'}</h2>
            ${counter ? '<p>Change anything you like. Their offer closes and they get yours instead.</p>' : `<p>Trade with <select class="input" id="trWith">${others.map(u => `<option value="${u}" ${u === target ? 'selected' : ''}>${esc(s.players[u].name)}</option>`).join('')}</select></p>`}
            <div class="trade-cols">${col(user.uid, 'give')}${col(target, 'get')}</div>
            <div class="dlg-foot"><button class="btn btn-ghost" data-x>Cancel</button><button class="btn btn-gold" data-send>${counter ? 'Send counter-offer' : 'Send offer'}</button></div>`;
        const w = d.node.querySelector('#trWith'); if (w) w.onchange = (e) => { target = e.target.value; pre.give = {}; pre.get = {}; draw(); };
        d.node.querySelector('[data-x]').onclick = d.close;
        d.node.querySelector('[data-send]').onclick = () => {
            const side = (key) => ({
                cash: Math.max(0, Math.floor(+d.node.querySelector(`[data-cash="${key}"]`).value || 0)),
                props: [...d.node.querySelectorAll(`[data-prop="${key}"]:checked`)].map(x => +x.value),
                jailFree: d.node.querySelector(`[data-jail="${key}"]`)?.checked ? 1 : 0
            });
            const give = side('give'), get = side('get');
            const run = counter ? act(E.counterTrade, user.uid, counter.id, give, get, now()) : act(E.proposeTrade, user.uid, target, give, get, now());
            run.then(ok => { if (ok) { d.close(); toast(counter ? 'Counter-offer sent.' : 'Offer sent.', 'good'); } });
        };
    };
    draw();
}

function tradeSummary(tr) {
    const s = room;
    const list = (side) => {
        const items = [];
        if (side.cash) items.push(money(side.cash));
        (side.props || []).forEach(i => items.push(`<i style="--c:${E.TILES[i].group ? E.GROUPS[E.TILES[i].group].color : '#9a93b8'}"></i>${esc(E.TILES[i].name)}${s.props[i]?.mortgaged ? ' <small>mortgaged</small>' : ''}`));
        if (side.jailFree) items.push('Get-out-free card');
        return items.length ? `<ul>${items.map(x => `<li>${x}</li>`).join('')}</ul>` : '<p class="nothing">Nothing</p>';
    };
    const name = (u) => u === user.uid ? 'You give' : `${esc(s.players[u]?.name || 'Player')} gives`;
    return `<div class="trade-summary"><div><b>${name(tr.from)}</b>${list(tr.give)}</div><div><b>${name(tr.to)}</b>${list(tr.get)}</div></div>`;
}

// One offer, opened from the sidebar or the incoming notice. Closing it keeps the offer waiting.
function reviewTrade(id) {
    const tr = E.openTrades(room).find(t => t.id === id);
    if (!tr) { toast('That offer was already answered.'); return; }
    const s = room, mineIn = tr.to === user.uid;
    document.querySelectorAll('.trade-notice').forEach(n => n.remove());
    const problem = E.tradeProblem(s, tr);
    const other = s.players[mineIn ? tr.from : tr.to];
    const d = popout(`<h2>${mineIn ? `Offer from ${esc(other.name)}` : `Your offer to ${esc(other.name)}`}</h2>
        ${tradeSummary(tr)}
        ${problem ? `<p class="trade-problem">This can't go through right now: ${esc(problem)}</p>` : mineIn ? '<p class="hint">You can close this and decide later. It stays under Trades.</p>' : '<p class="hint">Waiting for their answer.</p>'}
        <div class="dlg-foot">${mineIn
            ? `<button class="btn btn-ghost" data-x>Decide later</button><span class="grow"></span><button class="btn btn-ghost" data-n>Decline</button><button class="btn btn-ghost" data-c>Counter-offer</button><button class="btn btn-ok" data-y ${problem ? 'disabled' : ''}>Accept</button>`
            : '<button class="btn btn-danger" data-w>Withdraw</button><button class="btn btn-ghost" data-x>Close</button>'}</div>`, $('#tradeSec'), { key: `tr:${tr.id}`, cls: 'pop-trade', side: 'left' });
    if (!d) return;
    const on = (k, fn) => { const b = d.node.querySelector(k); if (b) b.onclick = fn; };
    on('[data-x]', d.close);
    on('[data-n]', () => { d.close(); act(E.answerTrade, user.uid, tr.id, false, now()); });
    on('[data-y]', () => { d.close(); act(E.answerTrade, user.uid, tr.id, true, now()).then(ok => ok && sfx('buy')); });
    on('[data-c]', () => { d.close(); tradeDialog(null, { counter: tr }); });
    on('[data-w]', () => { d.close(); act(E.answerTrade, user.uid, tr.id, false, now()); });
}

// A new offer for me: a small notice, not a blocking dialog.
function noticeIncoming(tr) {
    sfx('card');
    const from = room.players[tr.from];
    const n = document.createElement('div');
    n.className = 'trade-notice';
    n.innerHTML = `<span class="token-disc small" style="--pc:${from.color}">${tokenHtml(from.token, 16)}</span><span><b>${esc(from.name)}</b> ${tr.counterOf ? 'sent a counter-offer' : 'sent you a trade offer'}</span><button class="btn btn-gold btn-sm">Review</button><button class="icon-btn" aria-label="Later">${ic('x', 16)}</button>`;
    n.querySelector('.btn').onclick = () => { n.remove(); reviewTrade(tr.id); };
    n.querySelector('.icon-btn').onclick = () => n.remove();
    $('#toasts').appendChild(n);
    setTimeout(() => n.remove(), 12000);
}

function renderTrades() {
    const host = $('#tradeSec');
    if (!host || !room) return;
    const me = room.players[user.uid];
    const list = E.openTrades(room);
    const mine = list.filter(t => t.to === user.uid || t.from === user.uid);
    const others = list.length - mine.length;
    const row = (t) => {
        const inc = t.to === user.uid;
        const o = room.players[inc ? t.from : t.to];
        const bad = E.tradeProblem(room, t);
        return `<button class="trow${inc ? ' in' : ''}" data-trade="${esc(t.id)}"><span class="token-disc small" style="--pc:${o.color}">${tokenHtml(o.token, 14)}</span><span class="tr-text">${inc ? `From <b>${esc(o.name)}</b>` : `To <b>${esc(o.name)}</b>`}<small>${bad ? 'Can no longer go through' : inc ? (t.counterOf ? 'Counter-offer, your answer' : 'Waiting for your answer') : 'Waiting for them'}</small></span>${inc ? '<span class="tr-dot" aria-hidden="true"></span>' : ''}</button>`;
    };
    host.innerHTML = `<h3>Trades${mine.some(t => t.to === user.uid) ? ` <span class="count">${mine.filter(t => t.to === user.uid).length}</span>` : ''}
        ${me && !me.bankrupt && room.status === 'playing' ? `<button class="link-btn" id="newTrade">${ic('plus', 14)} New</button>` : ''}</h3>
        ${mine.length ? mine.map(row).join('') : '<p class="empty">No offers waiting.</p>'}
        ${others ? `<p class="empty">${others} offer${others > 1 ? 's' : ''} between other players</p>` : ''}`;
    $('#newTrade')?.addEventListener('click', () => tradeDialog());
    host.querySelectorAll('[data-trade]').forEach(b => b.onclick = () => reviewTrade(b.dataset.trade));
}

function renderMine() {
    const host = $('#mineSec');
    if (!host || !room) return;
    const me = room.players[user.uid];
    if (!me || me.bankrupt) { host.innerHTML = ''; host.hidden = true; return; }
    host.hidden = false;
    const owned = Object.keys(room.props).filter(i => room.props[i].owner === user.uid).map(Number).sort((a, b) => a - b);
    const groups = {};
    owned.forEach(i => { const k = E.TILES[i].group || E.TILES[i].type; (groups[k] ||= []).push(i); });
    host.innerHTML = `<h3>Your property <small>${owned.length ? `${owned.length} owned` : ''}</small></h3>${owned.length ? `<div class="mine">${Object.entries(groups).map(([k, list]) => {
        const g = E.GROUPS[k];
        const full = g && E.ownedIn(room, user.uid, k);
        return `<div class="mgrp"><p class="mg-name"><i style="--c:${g?.color || '#9a93b8'}"></i>${g ? esc(g.name) : k === 'station' ? 'Airports' : 'Utilities'}<small>${g ? (full ? 'Full set, you can build' : `${list.length} of ${E.groupTiles(k).length}`) : list.length}</small></p>
            ${list.map(i => { const p = room.props[i]; return `<button class="mrow${p.mortgaged ? ' m' : ''}" data-mine="${i}"><span>${esc(E.TILES[i].name)}</span><small>${p.mortgaged ? 'Mortgaged' : p.houses === 5 ? 'Hotel' : p.houses ? `${p.houses} house${p.houses > 1 ? 's' : ''}` : `Rent ${money(E.rentFor(room, i, 7))}`}</small></button>`; }).join('')}</div>`;
    }).join('')}</div>` : '<p class="empty">Land on a street and buy it. It shows up here.</p>'}`;
    host.querySelectorAll('[data-mine]').forEach(b => b.onclick = () => tileInfo(+b.dataset.mine, b));
}

// Game log and chat as one feed, oldest first.
function renderFeed() {
    if (!room) return;
    const names = Object.values(room.players).map(p => p.name).sort((a, b) => b.length - a.length);
    const items = [
        ...(room.log || []).slice(-40).map(l => ({ t: l.t || 0, kind: 'log', text: l.text })),
        ...chatMsgs.map(m => ({ t: m.ts?.toMillis ? m.ts.toMillis() : Date.now(), kind: 'chat', m }))
    ].sort((a, b) => a.t - b.t).slice(-60);
    const html = items.map(it => {
        if (it.kind === 'chat') { const p = room.players[it.m.senderId]; return `<p class="f-chat"><b style="color:${p?.color || 'var(--muted)'}">${esc(it.m.senderName)}</b> ${esc(it.m.text)}</p>`; }
        let t = esc(it.text);
        names.forEach(n => { t = t.split(esc(n)).join(`<b>${esc(n)}</b>`); });
        return `<p class="f-log">${t}</p>`;
    }).join('') || '<p class="f-log">The game log and chat show up here.</p>';
    for (const id of ['feedCenter', 'feedRail']) {
        const el = $('#' + id);
        if (!el) continue;
        const stick = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        el.innerHTML = html;
        if (stick) el.scrollTop = el.scrollHeight;
    }
}

// ── Sidebar ───────────────────────────────────────────────────────
function renderSide() {
    renderTrades();
    renderMine();
    renderFeed();
}

async function sendChat(e, selector = '#chatIn') {
    e.preventDefault();
    const inp = $(selector);
    const text = inp.value.trim().slice(0, 200);
    if (!text || !code) return;
    inp.value = '';
    try { await addDoc(collection(db, 'rooms', code, 'chat'), { senderId: user.uid, senderName: myProfile().name, text, ts: serverTimestamp() }); }
    catch { toast('Message not sent.', 'err'); }
}

// ── Timers: auction countdown and closing ─────────────────────────
let closing = false;
function tick() {
    if (!room || room.status !== 'playing') return;
    const a = room.auction;
    if (a) {
        const left = a.endsAt - now();
        const bar = $('#aTimer');
        if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / 15000))})`;
        if (left < -400 && !closing) {
            closing = true;
            // Any player may close it; the transaction makes sure it happens once.
            runTransaction(db, async (tx) => {
                const r = doc(db, 'rooms', code);
                const s = await tx.get(r);
                const { updatedAt, ...data } = s.data();
                if (!data.auction || data.auction.id !== a.id) return;
                tx.set(r, { ...E.closeAuction(data, now()), v: (data.v || 0) + 1, updatedAt: serverTimestamp() });
            }).catch(() => {}).finally(() => { closing = false; });
        }
    }
    // show the skip button once someone has been away long enough
    const cu = room.order[room.turn.idx];
    if (cu !== user.uid && absentSince[cu] && now() - absentSince[cu] > 45000 && !$('#skipBtn') && !room.auction && !busy) renderCenter();
}

// ── End of game ───────────────────────────────────────────────────
let statsSaved = false;
// Pays Shards for the finished game and lists what they were for. Once per game, and only if you played.
async function earnShards(s, ranked, box) {
    const sets = Object.keys(E.GROUPS).filter(g => E.TILES.some(t => t.type === 'prop' && t.group === g) && E.ownedIn(s, user.uid, g)).length;
    const pay = diceupPayout({ ranked, uid: user.uid, winner: s.winner, sets, turns: s.turn?.n || 0 });
    if (!pay.total) return;
    const r = await awardShards({ db, doc, getDoc, setDoc, runTransaction, serverTimestamp }, user.uid, `diceup-${code}-${s.finishedAt}`, pay.total, now());
    if (!box.isConnected) return;
    const total = r.status === 'paid' ? r.gain : pay.total;
    const note = r.status === 'cap' ? `You've earned all ${PER_DAY_MAX} Shards for today. More tomorrow.`
        : r.status === 'full' ? 'Your wallet is full. Spend some Shards in the shop.'
        : r.status === 'failed' ? "These Shards couldn't be saved. Check your connection." : '';
    box.innerHTML = note ? `<p>${note}</p>` : `<div class="earned-total"><img src="../../assets/img/cosmetics/shard-icon.svg" alt="" width="26" height="26"><b>+${total}</b> Shards<small>${r.today} of ${PER_DAY_MAX} today</small></div><p>${pay.lines.map(l => `${esc(l.label)} +${l.amount}`).join(', ')}</p>`;
    box.hidden = false;
}

async function showWinner(quiet) {
    const s = room;
    const ranked = [...s.order].sort((a, b) => {
        if (a === s.winner) return -1; if (b === s.winner) return 1;
        return E.netWorth(s, b) - E.netWorth(s, a);
    });
    const w = s.players[s.winner];
    if (!quiet) {
        sfx('win');
        const conf = document.createElement('div');
        conf.className = 'confetti';
        conf.innerHTML = Array.from({ length: 80 }, () => `<i style="left:${Math.random() * 100}%;background:${E.PLAYER_COLORS[Math.floor(Math.random() * 6)]};animation-duration:${2 + Math.random() * 2}s;animation-delay:${Math.random()}s"></i>`).join('');
        document.body.appendChild(conf);
        setTimeout(() => conf.remove(), 5000);
    }
    const d = dialog(`<div class="winner"><div class="crown">${glyph('crown', 54)}</div><h2>${s.winner === user.uid ? 'You win!' : `${esc(w?.name || 'Nobody')} wins!`}</h2>
        <div class="ranks">${ranked.map((u, k) => `<div><span>${k + 1}. <span class="token-disc small" style="--pc:${s.players[u].color}">${tokenHtml(s.players[u].token, 16)}</span> ${esc(s.players[u].name)}</span><b>${s.players[u].bankrupt ? 'Bankrupt' : money(E.netWorth(s, u))}</b></div>`).join('')}</div>
        <div class="earned" hidden></div>
        <div class="dlg-foot" style="justify-content:center">${s.hostId === user.uid ? '<button class="btn btn-gold" data-again>Play again with this group</button>' : ''}<button class="btn btn-ghost" data-home>Leave room</button></div></div>`);
    d.node.querySelector('[data-home]').onclick = () => { d.close(); finishLeave(); };
    const again = d.node.querySelector('[data-again]');
    if (again) again.onclick = () => { d.close(); act(rematch, user.uid); };
    saveStats();
    earnShards(s, ranked, d.node.querySelector('.earned'));
}

function rematch(s, uid) {
    if (s.hostId !== uid) throw new E.RuleError('Only the host can restart.');
    if (s.status !== 'finished') throw new E.RuleError('The game is still running.');
    const n = E.clone(s);
    n.status = 'lobby';
    n.turn = null; n.auction = null; n.trade = null; n.trades = {}; n.props = {}; n.pot = 0; n.winner = null; n.decks = null;
    n.log = [...(n.log || []), { t: Date.now(), text: 'Back to the lobby for another game.' }].slice(-80);
    n.order.forEach(u => Object.assign(n.players[u], { bankrupt: false, debt: null, cash: 0, pos: 0, inJail: false, jailTries: 0, jailFree: 0 }));
    return n;
}

async function saveStats() {
    const s = room;
    const key = `diceup.stats.${code}.${s.finishedAt}`;
    if (statsSaved || localStorage.getItem(key) || !s.players[user.uid]) return;
    statsSaved = true;
    localStorage.setItem(key, '1');
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        const st = snap.data()?.monopolyStats || { gamesPlayed: 0, gamesWon: 0, totalScore: 0, bestScore: null, totalRounds: 0, xp: 0 };
        const won = s.winner === user.uid;
        const worth = E.netWorth(s, user.uid);
        const next = {
            ...st, gamesPlayed: (st.gamesPlayed || 0) + 1, gamesWon: (st.gamesWon || 0) + (won ? 1 : 0),
            totalScore: (st.totalScore || 0) + worth, bestScore: Math.max(st.bestScore || 0, worth),
            totalRounds: (st.totalRounds || 0) + (s.turn?.n || 0), xp: (st.xp || 0) + (won ? 300 : 100)
        };
        await updateDoc(doc(db, 'users', user.uid), { monopolyStats: next });
        await setDoc(doc(db, 'leaderboard_monopoly', user.uid), { displayName: myProfile().name, avatarEmoji: myProfile().avatarEmoji, gamesPlayed: next.gamesPlayed, gamesWon: next.gamesWon, xp: next.xp }, { merge: true });
    } catch (e) { console.warn('stats', e); }
}

addEventListener('pagehide', () => { if (code && user) remove(ref(rtdb, `presence/${code}/${user.uid}`)).catch(() => {}); });
