// DiceUp client: Firebase sync, screens and animation. All rules live in
// engine.js and every move runs inside a Firestore transaction.
import {
    db, auth, rtdb, doc, getDoc, setDoc, updateDoc, onSnapshot, collection, addDoc, query,
    orderBy, limitToLast, serverTimestamp, runTransaction, onAuthStateChanged,
    ref, set, onValue, onDisconnect, remove
} from '../../assets/js/firebase.js';
import * as E from './engine.js';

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
let sideTab = 'log';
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
function dialog(html, { onClose, dismiss = true } = {}) {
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
const pips = { 1: [[50, 50]], 2: [[25, 25], [75, 75]], 3: [[25, 25], [50, 50], [75, 75]], 4: [[25, 25], [75, 25], [25, 75], [75, 75]], 5: [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]], 6: [[25, 22], [75, 22], [25, 50], [75, 50], [25, 78], [75, 78]] };
const dieHtml = (n, rolling) => `<div class="die${rolling ? ' rolling' : ''}">${(pips[n] || pips[1]).map(([x, y]) => `<i style="left:calc(${x}% - .42em);top:calc(${y}% - .42em)"></i>`).join('')}</div>`;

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
        <p>Sign in on Game Hub to play. Your account, friends and stats are shared across every game.</p>
        <a class="btn btn-gold btn-lg" href="${HUB}" target="${IN_FRAME ? '_top' : '_self'}">Sign in on Game Hub</a>
    </div></div>`;
}

function myProfile() {
    return { name: profile?.username || user.displayName || 'Player', avatarEmoji: profile?.avatarEmoji || null };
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
        <a class="back-link" href="${HUB}">← Back to Game Hub</a>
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
        if (sideTab !== 'chat' && chatMsgs.length > before && before) unreadChat += chatMsgs.length - before;
        if (room?.status !== 'lobby') renderSide();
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
        else renderAll();
    }
    if (prev && prev.turn && room.turn && prev.order[prev.turn.idx] !== room.order[room.turn.idx] && room.order[room.turn.idx] === user.uid && st === 'playing') {
        sfx('turn');
        if (document.hidden) document.title = 'Your turn in DiceUp';
    }
    if (st === 'finished' && prev?.status === 'playing') showWinner();
    else if (st === 'finished' && !prev) showWinner(true);
    if (room.trade?.status === 'open' && room.trade.to === user.uid && (!prev?.trade || prev.trade.id !== room.trade.id)) showIncomingTrade();
}
addEventListener('focus', () => { document.title = 'DiceUp'; });

// Moves needing the latest state run in a transaction with the engine.
async function act(fn, ...args) {
    if (busy || !code) return false;
    busy = true;
    document.body.classList.add('busy');
    $$('.act-btn').forEach(b => b.disabled = true);
    try {
        const r = doc(db, 'rooms', code);
        await runTransaction(db, async (tx) => {
            const s = await tx.get(r);
            if (!s.exists()) throw new E.RuleError('This room no longer exists.');
            const { updatedAt, ...data } = s.data();
            const next = fn(data, ...args);
            tx.set(r, { ...next, v: (data.v || 0) + 1, updatedAt: serverTimestamp() });
        });
        return true;
    } catch (e) {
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
const randDie = () => 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % 6);

// ── Lobby ─────────────────────────────────────────────────────────
function renderLobby() {
    const s = room;
    const host = s.hostId === user.uid;
    const me = s.players[user.uid];
    const seats = s.order.map(u => {
        const p = s.players[u];
        return `<div class="seat${u === user.uid ? ' me' : ''}" style="--seat:${p.color}">
            <div class="tok">${esc(p.token)}</div>
            <div><b>${esc(p.name)}</b><small>${u === s.hostId ? 'Host' : 'Ready'}${presence[u] ? '' : ', away'}</small></div>
            ${host && u !== user.uid ? `<button class="kick" data-kick="${u}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}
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
        <div>
            <div class="seats">${seats}</div>
            ${me ? `<div class="pickers">
                <h3>Your piece</h3>
                <div class="pick-row">${E.TOKENS.map(t => { const taken = Object.entries(s.players).some(([u, p]) => u !== user.uid && p.token === t); return `<button data-tok="${t}" class="${me.token === t ? 'on' : ''}${taken ? ' taken' : ''}" ${taken ? 'disabled' : ''} aria-label="Piece ${t}">${t}</button>`; }).join('')}</div>
                <h3>Your colour</h3>
                <div class="pick-row">${E.PLAYER_COLORS.map(c => { const taken = Object.entries(s.players).some(([u, p]) => u !== user.uid && p.color === c); return `<button data-col="${c}" class="${me.color === c ? 'on' : ''}${taken ? ' taken' : ''}" ${taken ? 'disabled' : ''} style="background:${c}" aria-label="Colour ${c}"></button>`; }).join('')}</div>
            </div>` : ''}
        </div>
        <div class="rules">
            <h3>House rules${host ? '' : ' (set by the host)'}</h3>
            <div class="rule"><div>Starting cash<small>Money each player begins with</small></div><select data-set="startCash" ${host ? '' : 'disabled'}>${[1000, 1500, 2000, 2500].map(v => `<option value="${v}" ${set.startCash == v ? 'selected' : ''}>${money(v)}</option>`).join('')}</select></div>
            <div class="rule"><div>Max players<small>Seats in this room</small></div><select data-set="maxPlayers" ${host ? '' : 'disabled'}>${[2, 3, 4, 5, 6].map(v => `<option value="${v}" ${set.maxPlayers == v ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
            ${sw('auctions', 'Auctions', 'Unbought streets go to auction')}
            ${sw('doubleSetRent', 'Double rent on full sets', 'Owning a whole colour doubles base rent')}
            ${sw('vacationPot', 'Vacation jackpot', 'Taxes and fines collect on Vacation')}
            ${sw('evenBuild', 'Build evenly', 'Houses spread across a set')}
            ${sw('rentInJail', 'Collect rent in lockup', 'Owners in lockup still get rent')}
            ${sw('randomOrder', 'Random turn order', 'Shuffle who goes first')}
            <div class="rule"><div>Game length<small>End early and rank by net worth</small></div><select data-set="turnLimit" ${host ? '' : 'disabled'}>${[[0, 'Until one is left'], [20, '20 rounds'], [30, '30 rounds'], [45, '45 rounds']].map(([v, l]) => `<option value="${v}" ${set.turnLimit == v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
            <div class="start-row">
                ${host ? `<button class="btn btn-gold btn-block btn-lg act-btn" id="startBtn" ${s.order.length < 2 ? 'disabled' : ''}>Start game</button><p>${s.order.length < 2 ? 'Waiting for at least one more player.' : `${s.order.length} players ready.`}</p>` : `<p>Waiting for ${esc(s.players[s.hostId]?.name || 'the host')} to start.</p>`}
            </div>
        </div>
    </div>`;
    $('#copyCode').onclick = async () => { try { await navigator.clipboard.writeText(code); toast('Room code copied.', 'good'); } catch { toast(code); } };
    $('#leaveBtn').onclick = leaveGame;
    $$('[data-kick]').forEach(b => b.onclick = () => act(E.kick, user.uid, b.dataset.kick, now()));
    $$('[data-tok]').forEach(b => b.onclick = () => act(E.setLook, user.uid, { token: b.dataset.tok }));
    $$('[data-col]').forEach(b => b.onclick = () => act(E.setLook, user.uid, { color: b.dataset.col }));
    $$('[data-set]').forEach(inp => inp.onchange = () => {
        const k = inp.dataset.set;
        const v = inp.type === 'checkbox' ? inp.checked : Number(inp.value);
        act(E.setSettings, user.uid, { [k]: v });
    });
    $('#startBtn')?.addEventListener('click', () => act(E.start, user.uid, Math.random, now()));
}

async function leaveGame() {
    if (room?.status === 'playing' && room.players[user.uid] && !room.players[user.uid].bankrupt) {
        const d = dialog(`<h2>Leave the game?</h2><p>Leaving counts as going bankrupt. Your property goes back to the bank.</p><div class="dlg-foot"><button class="btn btn-ghost" data-x>Stay</button><button class="btn btn-danger" data-y>Leave game</button></div>`);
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
function rc(i) {
    if (i <= 10) return [11, 11 - i];
    if (i <= 20) return [11 - (i - 10), 1];
    if (i <= 30) return [1, 1 + (i - 20)];
    return [1 + (i - 30), 11];
}
const side = (i) => (i > 0 && i < 10) ? 's-bottom' : (i > 10 && i < 20) ? 's-left' : (i > 20 && i < 30) ? 's-top' : (i > 30) ? 's-right' : 'corner';
const ICON = { start: '💰', jail: '🔒', vacation: '🏖️', gotojail: '👮', station: '🚉', utility: null, lucky: '❓', treasury: '🏦', tax: '🧾' };

function buildGame() {
    $('#root').innerHTML = `<div class="game">
        <div class="col col-left">
            <div class="panel" style="display:flex;flex-direction:column;min-height:0;flex:1">
                <div class="panel-head"><h3>Players</h3><span style="font-size:12px;color:var(--faint)">Room ${esc(code)}</span></div>
                <div class="players" id="players"></div>
            </div>
        </div>
        <div class="board-wrap"><div class="board" id="board">
            ${E.TILES.map((t, i) => {
                const [r, c] = rc(i);
                const corner = i % 10 === 0;
                const g = t.group ? E.GROUPS[t.group].color : null;
                const icon = t.type === 'utility' ? (t.name.startsWith('Power') ? '⚡' : '💧') : ICON[t.type];
                return `<button class="tile ${side(i)}${corner ? ' corner' : ''}${!t.group && !corner ? ' special' : ''}" data-t="${i}" style="grid-row:${r};grid-column:${c};${g ? `--g:${g}` : ''}" aria-label="${esc(t.name)}">
                    ${g ? '<span class="bar"></span>' : ''}
                    ${icon && !t.group ? `<span class="ic">${icon}</span>` : ''}
                    <span class="nm">${esc(t.name)}</span>
                    ${t.price ? `<span class="pr">${money(t.price)}</span>` : t.amount ? `<span class="pr">${money(t.amount)}</span>` : t.type === 'vacation' ? '<span class="pot" data-pot></span>' : '<span></span>'}
                    <span class="houses"></span>
                </button>`;
            }).join('')}
            <div class="center" id="center"></div>
            <div class="tokens-layer" id="tokens"></div>
        </div></div>
        <div class="col col-right">
            <div class="panel" style="flex:1;display:flex;flex-direction:column;min-height:0">
                <div class="side-tabs" id="sideTabs"></div>
                <div class="side-body" id="sideBody"></div>
                <form class="chat-form" id="chatForm" hidden><input class="input" id="chatIn" maxlength="200" placeholder="Say something" aria-label="Chat message" autocomplete="off"><button class="btn btn-ghost btn-sm" style="height:42px">Send</button></form>
            </div>
            <div style="display:flex;gap:8px">
                <button class="btn btn-ghost btn-sm" id="muteBtn" style="flex:1">${localStorage.getItem('diceup.mute') === '1' ? 'Sound off' : 'Sound on'}</button>
                <button class="btn btn-ghost btn-sm" id="leaveGameBtn" style="flex:1">Leave game</button>
            </div>
        </div>
    </div>`;
    $('#board').addEventListener('click', e => { const t = e.target.closest('[data-t]'); if (t) tileInfo(+t.dataset.t); });
    $('#players').addEventListener('click', e => { const p = e.target.closest('[data-pl]'); if (p) playerMenu(p.dataset.pl); });
    $('#leaveGameBtn').onclick = leaveGame;
    $('#muteBtn').onclick = (e) => { const m = localStorage.getItem('diceup.mute') === '1'; localStorage.setItem('diceup.mute', m ? '0' : '1'); e.target.textContent = m ? 'Sound on' : 'Sound off'; };
    $('#chatForm').addEventListener('submit', sendChat);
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
        const chips = Object.entries(s.props).filter(([, pr]) => pr.owner === u).sort((a, b) => a[0] - b[0])
            .map(([i, pr]) => `<i class="${pr.mortgaged ? 'm' : ''}" style="--c:${E.TILES[i].group ? E.GROUPS[E.TILES[i].group].color : '#9a93b8'}" title="${esc(E.TILES[i].name)}"></i>`).join('');
        const delta = prevCash[u] !== undefined ? p.cash - prevCash[u] : 0;
        const away = !presence[u] && !p.bankrupt;
        return `<button class="pl${u === turnUid ? ' turn' : ''}${p.bankrupt ? ' out' : ''}" data-pl="${u}" style="--pc:${p.color}">
            <span class="tok">${esc(p.token)}</span>
            <span class="nm"><span>${esc(p.name)}${u === user.uid ? ' (you)' : ''}</span><small>${p.bankrupt ? 'Bankrupt' : `Worth ${money(E.netWorth(s, u))}`}${p.inJail ? '<span class="badge jail">Lockup</span>' : ''}${p.debt ? `<span class="badge away">Owes ${money(p.debt.amount)}</span>` : ''}${away ? '<span class="badge away">Away</span>' : ''}${p.jailFree ? `<span class="badge">🎟️${p.jailFree > 1 ? '×' + p.jailFree : ''}</span>` : ''}</small></span>
            <span class="cash${delta > 0 ? ' up' : delta < 0 ? ' down' : ''}">${money(p.cash)}</span>
            ${chips ? `<span class="chips">${chips}</span>` : ''}
        </button>`;
    }).join('');
    prevCash = Object.fromEntries(s.order.map(u => [u, s.players[u].cash]));
}

function renderTiles() {
    const s = room;
    $$('#board .tile').forEach(el => {
        const i = +el.dataset.t;
        const p = s.props[i];
        el.querySelector('.own')?.remove();
        el.classList.toggle('mort', !!p?.mortgaged);
        if (p) el.insertAdjacentHTML('beforeend', `<span class="own" style="--oc:${s.players[p.owner]?.color || '#999'}"></span>`);
        const h = el.querySelector('.houses');
        const n = p?.houses || 0;
        h.innerHTML = n === 5 ? '<i class="hotel"></i>' : '<i></i>'.repeat(n);
        el.classList.toggle('hl', s.status === 'playing' && (s.turn?.phase === 'buy' && s.turn.offer === i || s.auction?.tile === i));
    });
    const pot = $('[data-pot]');
    if (pot) pot.textContent = s.settings.vacationPot && s.pot ? money(s.pot) : '';
}

function tileCenter(i) {
    const el = $(`#board .tile[data-t="${i}"]`);
    const b = $('#board');
    if (!el || !b) return [0, 0];
    return [el.offsetLeft + el.offsetWidth / 2, el.offsetTop + el.offsetHeight / 2];
}

function placeTokens(instant) {
    const layer = $('#tokens');
    if (!layer || !room) return;
    const s = room;
    const live = s.order.filter(u => !s.players[u].bankrupt);
    layer.querySelectorAll('.token').forEach(t => { if (!live.includes(t.dataset.u)) t.remove(); });
    const byTile = {};
    live.forEach(u => { const pos = shownPos[u] ?? s.players[u].pos; (byTile[pos] ||= []).push(u); });
    for (const [pos, us] of Object.entries(byTile)) {
        const [cx, cy] = tileCenter(+pos);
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
            t.innerHTML = `<span>${esc(p.token)}</span>`;
            const spread = us.length > 1 ? (k - (us.length - 1) / 2) * 14 : 0;
            if (instant) t.style.transition = 'none';
            t.style.left = `${cx + spread}px`;
            t.style.top = `${cy + (us.length > 2 ? (k % 2 ? 8 : -8) : 0)}px`;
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
        await new Promise(r => setTimeout(r, 150));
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
        await new Promise(r => setTimeout(r, 750));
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
                if (mid !== to && !s.players[u].inJail) { await walk(u, from, mid, 1); await new Promise(r => setTimeout(r, 250)); await walk(u, mid, to, path.dir, path.jump); }
                else if (s.players[u].inJail && to === E.JAIL && prev && !prev.players[u].inJail) { await walk(u, from, mid, 1); await new Promise(r => setTimeout(r, 300)); await walk(u, mid, to, 1, true); }
                else await walk(u, from, to, path.dir || 1, false);
            } else await walk(u, from, to, 1, true);
        }
        animating = false;
        renderAll();
        if (s.turn?.card) showCard(s.turn.card);
        if (ev.kind === 'pay') sfx('pay'); else if (ev.kind === 'buy') sfx('buy');
        return;
    }
    if (ev.kind === 'buy') sfx('buy');
    if (ev.kind === 'pay') sfx('pay');
    if (ev.kind === 'bankrupt') sfx('bad');
    for (const u of s.order) if (shownPos[u] !== s.players[u].pos) shownPos[u] = s.players[u].pos;
    renderAll();
}

function showCard(card) {
    sfx('card');
    const c = $('#center');
    if (!c) return;
    const pop = document.createElement('div');
    pop.className = 'card-pop';
    pop.innerHTML = `<div class="cp ${card.deck}"><h4>${card.deck === 'lucky' ? '❓ Lucky draw' : '🏦 Treasury'}</h4><p>${esc(card.text)}</p><button class="btn btn-ghost btn-sm">OK</button></div>`;
    pop.querySelector('button').onclick = () => pop.remove();
    c.appendChild(pop);
    setTimeout(() => pop.remove(), 4500);
}

function renderCenter(rolling) {
    const c = $('#center');
    if (!c || !room) return;
    const keepCard = c.querySelector('.card-pop');
    const s = room;
    if (s.status === 'finished') { c.innerHTML = `<div class="center-mark">Dice<span>Up</span></div><div class="turn-line">Game over. <b>${esc(s.players[s.winner]?.name || 'Nobody')}</b> wins.</div><div class="actions"><button class="btn btn-gold act-btn" id="showWin">See results</button></div>`; $('#showWin').onclick = () => showWinner(true); return; }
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
            ${pl.cash < E.TILES[i].price ? `<p class="hint">You need ${money(E.TILES[i].price - pl.cash)} more. Mortgage something in My property, or auction it.</p>` : ''}
        </div>`;
    } else if (mine && (ph === 'debt' || pl.debt)) {
        const need = pl.debt.amount - pl.cash;
        body = `<div class="actions">
            <p class="hint" style="font-size:15px;color:var(--text)">You owe <b>${money(pl.debt.amount)}</b>${pl.debt.reason ? ` (${esc(pl.debt.reason)})` : ''}.</p>
            <p class="hint">${need > 0 ? `Raise ${money(need)} more by selling buildings or mortgaging in My property. You could raise up to ${money(E.liquidValue(s, uid) - pl.cash)}.` : 'You have enough cash now.'}</p>
            <button class="btn btn-gold act-btn" id="payDebt" ${need > 0 ? 'disabled' : ''}>Pay ${money(pl.debt.amount)}</button>
            <button class="btn btn-ghost act-btn" id="openMine">My property</button>
            <button class="btn btn-danger act-btn" id="bankrupt">Declare bankruptcy</button>
        </div>`;
    } else if (mine && ph === 'end') {
        body = `<div class="actions"><button class="btn btn-gold btn-lg act-btn" id="endBtn">End turn</button><button class="btn btn-ghost act-btn" id="openMine">My property</button><button class="btn btn-ghost act-btn" id="openTrade">Trade</button></div>`;
    } else {
        const away = absentSince[uid] && now() - absentSince[uid] > 45000;
        body = `<div class="actions"><p class="hint">Waiting for ${esc(pl.name)}${ph === 'buy' ? ' to decide on ' + esc(E.TILES[s.turn.offer].name) : ph === 'debt' ? ' to pay their debt' : ''}…</p>
            ${away && me && !me.bankrupt ? `<button class="btn btn-ghost btn-sm act-btn" id="skipBtn">${esc(pl.name)} is away. Skip their turn</button>` : ''}
            ${me && !me.bankrupt ? '<button class="btn btn-ghost btn-sm act-btn" id="openTrade">Trade</button><button class="btn btn-ghost btn-sm act-btn" id="openMine">My property</button>' : ''}
            ${me?.debt && !mine ? `<p class="hint" style="color:var(--danger)">You owe ${money(me.debt.amount)}. <button class="link" id="payDebt2">Pay now</button></p>` : ''}</div>`;
    }
    c.innerHTML = `<div class="center-mark">Dice<span>Up</span></div>
        <div class="turn-line">${mine ? '<b>Your turn</b>' : `<b style="color:${pl.color}">${esc(pl.name)}</b>'s turn`}${s.settings.turnLimit ? `, Round ${Math.ceil(s.turn.n / s.order.filter(u => !s.players[u].bankrupt).length)} of ${s.settings.turnLimit}` : ''}</div>
        <div class="dice">${dieHtml(dice[0], rolling)}${dieHtml(dice[1], rolling)}</div>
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
    on('openMine', () => { sideTab = 'mine'; renderSide(); if (innerWidth < 760) $('#sideBody')?.scrollIntoView({ behavior: 'smooth' }); });
    on('openTrade', () => tradeDialog());
    on('skipBtn', () => act(E.skipAbsent, user.uid, now()));
    on('dropOut', () => act(E.dropOut, user.uid, now()));
    on('bidCustom', async () => {
        const d = dialog(`<h2>Place a bid</h2><p>Current bid ${money(s.auction.bid)}. You have ${money(me.cash)}.</p><input class="input" type="number" id="bidIn" min="${s.auction.bid + 1}" max="${me.cash}" value="${s.auction.bid + 1}"><div class="dlg-foot"><button class="btn btn-ghost" data-x>Cancel</button><button class="btn btn-gold" data-y>Bid</button></div>`);
        d.node.querySelector('[data-x]').onclick = d.close;
        const go = () => { const v = +d.node.querySelector('#bidIn').value; d.close(); act(E.bid, user.uid, v, now()); };
        d.node.querySelector('[data-y]').onclick = go;
        d.node.querySelector('#bidIn').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    });
    $$('[data-bid]').forEach(b => b.onclick = () => act(E.bid, user.uid, +b.dataset.bid, now()));
    if (busy) $$('.act-btn').forEach(b => b.disabled = true);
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

function tileInfo(i) {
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
    const d = dialog(`${html}<div class="dlg-foot">${mineP ? propButtons(i) : ''}<button class="btn btn-ghost" data-x>Close</button></div>`);
    d.node.querySelector('[data-x]').onclick = d.close;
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

function confirmBankrupt() {
    const d = dialog(`<h2>Declare bankruptcy?</h2><p>You leave the game. ${room.players[user.uid].debt?.to ? 'Everything you own goes to the player you owe.' : 'Your property goes back to the bank.'}</p><div class="dlg-foot"><button class="btn btn-ghost" data-x>Keep trying</button><button class="btn btn-danger" data-y>Go bankrupt</button></div>`);
    d.node.querySelector('[data-x]').onclick = d.close;
    d.node.querySelector('[data-y]').onclick = () => { d.close(); act(E.declareBankrupt, user.uid, now()); };
}

function playerMenu(uid) {
    const s = room;
    const p = s.players[uid];
    const owned = Object.keys(s.props).filter(i => s.props[i].owner === uid).map(Number).sort((a, b) => a - b);
    const d = dialog(`<h2 style="display:flex;align-items:center;gap:10px"><span style="width:36px;height:36px;border-radius:50%;background:${p.color};display:grid;place-items:center">${esc(p.token)}</span>${esc(p.name)}</h2>
        <p>${money(p.cash)} cash, worth ${money(E.netWorth(s, uid))}${p.inJail ? ', in lockup' : ''}</p>
        ${owned.length ? `<div class="mine-list">${owned.map(i => `<div class="prow"><i style="width:10px;height:14px;border-radius:2px;background:${E.TILES[i].group ? E.GROUPS[E.TILES[i].group].color : '#9a93b8'}"></i><span class="pn">${esc(E.TILES[i].name)}<small>${s.props[i].mortgaged ? 'Mortgaged' : s.props[i].houses === 5 ? 'Hotel' : s.props[i].houses ? `${s.props[i].houses} house${s.props[i].houses > 1 ? 's' : ''}` : ''}</small></span></div>`).join('')}</div>` : '<p class="empty">No property yet.</p>'}
        <div class="dlg-foot">${uid !== user.uid && !p.bankrupt && s.players[user.uid] && !s.players[user.uid].bankrupt && s.status === 'playing' ? '<button class="btn btn-gold" data-tr>Trade with them</button>' : ''}${s.hostId === user.uid && uid !== user.uid && !p.bankrupt && s.status === 'playing' ? '<button class="btn btn-danger btn-sm" data-kick>Remove from game</button>' : ''}<button class="btn btn-ghost" data-x>Close</button></div>`);
    d.node.querySelector('[data-x]').onclick = d.close;
    const tr = d.node.querySelector('[data-tr]'); if (tr) tr.onclick = () => { d.close(); tradeDialog(uid); };
    const k = d.node.querySelector('[data-kick]'); if (k) k.onclick = () => { d.close(); act(E.kick, user.uid, uid, now()); };
}

// ── Trades ────────────────────────────────────────────────────────
function tradeDialog(withUid) {
    const s = room;
    if (s.trade?.status === 'open') {
        if (s.trade.from === user.uid) {
            const d = dialog(`<h2>Trade waiting</h2><p>Your offer to ${esc(s.players[s.trade.to].name)} is waiting for an answer.</p>${tradeSummary(s.trade)}<div class="dlg-foot"><button class="btn btn-danger" data-w>Withdraw offer</button><button class="btn btn-ghost" data-x>Close</button></div>`);
            d.node.querySelector('[data-x]').onclick = d.close;
            d.node.querySelector('[data-w]').onclick = () => { d.close(); act(E.answerTrade, user.uid, s.trade.id, false, now()); };
        } else toast('Another trade is waiting for an answer. Try again in a moment.');
        return;
    }
    const others = s.order.filter(u => u !== user.uid && !s.players[u].bankrupt);
    if (!others.length) return;
    let target = withUid && others.includes(withUid) ? withUid : others[0];
    const d = dialog('<div id="trBody"></div>');
    const draw = () => {
        const col = (uid, key) => {
            const p = s.players[uid];
            const props = Object.keys(s.props).filter(i => s.props[i].owner === uid).map(Number).sort((a, b) => a - b);
            return `<div class="trade-col"><h4><span style="width:20px;height:20px;border-radius:50%;background:${p.color};display:inline-grid;place-items:center;font-size:12px">${esc(p.token)}</span>${uid === user.uid ? 'You give' : `${esc(p.name)} gives`}</h4>
                <label class="cash-in">$<input class="input" type="number" min="0" max="${p.cash}" value="0" data-cash="${key}" aria-label="Cash"><small style="color:var(--faint)">of ${money(p.cash)}</small></label>
                ${props.map(i => { const t = E.TILES[i]; const blocked = t.type === 'prop' && E.groupTiles(t.group).some(j => s.props[j]?.houses); return `<label class="pc${blocked ? ' dis' : ''}"><input type="checkbox" data-prop="${key}" value="${i}" ${blocked ? 'disabled title="Sell the buildings in this set first"' : ''}><i style="--c:${t.group ? E.GROUPS[t.group].color : '#9a93b8'}"></i>${esc(t.name)}${s.props[i].mortgaged ? ' <small style="color:var(--faint)">(mortgaged)</small>' : ''}</label>`; }).join('') || '<p class="empty" style="padding:6px">No property</p>'}
                ${p.jailFree ? `<label class="pc"><input type="checkbox" data-jail="${key}">🎟️ Get-out-free card</label>` : ''}
            </div>`;
        };
        d.node.querySelector('#trBody').innerHTML = `<h2>Propose a trade</h2>
            <p>Trade with <select class="input" id="trWith" style="width:auto;display:inline-block;height:34px">${others.map(u => `<option value="${u}" ${u === target ? 'selected' : ''}>${esc(s.players[u].name)}</option>`).join('')}</select></p>
            <div class="trade-cols">${col(user.uid, 'give')}${col(target, 'get')}</div>
            <div class="dlg-foot"><button class="btn btn-ghost" data-x>Cancel</button><button class="btn btn-gold" data-send>Send offer</button></div>`;
        d.node.querySelector('#trWith').onchange = (e) => { target = e.target.value; draw(); };
        d.node.querySelector('[data-x]').onclick = d.close;
        d.node.querySelector('[data-send]').onclick = () => {
            const side = (key) => ({
                cash: Math.max(0, Math.floor(+d.node.querySelector(`[data-cash="${key}"]`).value || 0)),
                props: [...d.node.querySelectorAll(`[data-prop="${key}"]:checked`)].map(x => +x.value),
                jailFree: d.node.querySelector(`[data-jail="${key}"]`)?.checked ? 1 : 0
            });
            const give = side('give'), get = side('get');
            act(E.proposeTrade, user.uid, target, give, get, now()).then(ok => { if (ok) { d.close(); toast('Offer sent.', 'good'); } });
        };
    };
    draw();
}

function tradeSummary(tr) {
    const s = room;
    const list = (side) => {
        const items = [];
        if (side.cash) items.push(money(side.cash));
        (side.props || []).forEach(i => items.push(esc(E.TILES[i].name) + (s.props[i]?.mortgaged ? ' (mortgaged)' : '')));
        if (side.jailFree) items.push('Get-out-free card');
        return items.length ? `<ul>${items.map(x => `<li>${x}</li>`).join('')}</ul>` : '<p style="color:var(--faint);margin:4px 0 10px">Nothing</p>';
    };
    return `<div class="trade-summary"><b>${esc(s.players[tr.from].name)} gives</b>${list(tr.give)}<b>${esc(s.players[tr.to].name)} gives</b>${list(tr.get)}</div>`;
}

let tradeDlg = null;
function showIncomingTrade() {
    const tr = room.trade;
    tradeDlg?.close();
    sfx('card');
    const d = dialog(`<h2>Trade offer</h2><p>${esc(room.players[tr.from].name)} wants to trade with you.</p>${tradeSummary(tr)}<div class="dlg-foot"><button class="btn btn-ghost" data-n>Decline</button><button class="btn btn-ok" data-y>Accept trade</button></div>`, { dismiss: false });
    tradeDlg = d;
    d.node.querySelector('[data-n]').onclick = () => { d.close(); act(E.answerTrade, user.uid, tr.id, false, now()); };
    d.node.querySelector('[data-y]').onclick = () => { d.close(); act(E.answerTrade, user.uid, tr.id, true, now()); };
}

// ── Side panel: log, my property, chat ────────────────────────────
function renderSide() {
    const tabs = $('#sideTabs'), body = $('#sideBody');
    if (!tabs || !room) return;
    const me = room.players[user.uid];
    tabs.innerHTML = [['log', 'Activity'], ...(me && !me.bankrupt ? [['mine', 'My property']] : []), ['chat', 'Chat']]
        .map(([k, l]) => `<button class="${sideTab === k ? 'on' : ''}" data-tab="${k}">${l}${k === 'chat' && unreadChat ? '<span class="dot"></span>' : ''}</button>`).join('');
    tabs.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { sideTab = b.dataset.tab; if (sideTab === 'chat') unreadChat = 0; renderSide(); });
    $('#chatForm').hidden = sideTab !== 'chat';
    if (sideTab === 'log') {
        const names = Object.values(room.players).map(p => p.name).sort((a, b) => b.length - a.length);
        body.innerHTML = `<div class="log">${(room.log || []).slice(-50).map(l => {
            let t = esc(l.text);
            names.forEach(n => { t = t.split(esc(n)).join(`<b>${esc(n)}</b>`); });
            return `<p>${t}</p>`;
        }).join('')}</div>`;
        body.scrollTop = body.scrollHeight;
    } else if (sideTab === 'mine') {
        const owned = Object.keys(room.props).filter(i => room.props[i].owner === user.uid).map(Number).sort((a, b) => a - b);
        if (!owned.length) { body.innerHTML = '<p class="empty">You don\'t own anything yet. Land on a street and buy it.</p>'; return; }
        const groups = {};
        owned.forEach(i => { const k = E.TILES[i].group || E.TILES[i].type; (groups[k] ||= []).push(i); });
        body.innerHTML = `<div class="mine-list">${Object.entries(groups).map(([k, list]) => {
            const g = E.GROUPS[k];
            const full = g && E.ownedIn(room, user.uid, k);
            return `<div class="grp"><h4><i style="--c:${g?.color || '#9a93b8'}"></i>${g ? `${g.name}${full ? ', full set' : `, ${list.length} of ${E.groupTiles(k).length}`}` : k === 'station' ? 'Stations' : 'Utilities'}</h4>
                ${list.map(i => {
                    const p = room.props[i];
                    return `<div class="prow"><span class="pn">${esc(E.TILES[i].name)}<small>${p.mortgaged ? 'Mortgaged' : p.houses === 5 ? 'Hotel' : p.houses ? `${p.houses} house${p.houses > 1 ? 's' : ''}` : `Rent ${money(E.rentFor(room, i, 7))}`}</small></span>${propButtons(i).replace(/btn btn-\w+ btn-sm/g, '').replace(/ \([^)]*\)/g, '')}</div>`;
                }).join('')}</div>`;
        }).join('')}</div>`;
        wirePropButtons(body, () => {});
    } else {
        body.innerHTML = `<div class="chat-list">${chatMsgs.length ? chatMsgs.map(m => {
            const p = room.players[m.senderId];
            return `<p><b style="color:${p?.color || 'var(--muted)'}">${esc(m.senderName)}</b>${esc(m.text)}</p>`;
        }).join('') : '<p class="empty">No messages yet.</p>'}</div>`;
        body.scrollTop = body.scrollHeight;
    }
}

async function sendChat(e) {
    e.preventDefault();
    const inp = $('#chatIn');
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
    const d = dialog(`<div class="winner"><div class="crown">👑</div><h2>${s.winner === user.uid ? 'You win!' : `${esc(w?.name || 'Nobody')} wins!`}</h2>
        <div class="ranks">${ranked.map((u, k) => `<div><span>${k + 1}. ${esc(s.players[u].token)} ${esc(s.players[u].name)}</span><b>${s.players[u].bankrupt ? 'Bankrupt' : money(E.netWorth(s, u))}</b></div>`).join('')}</div>
        <div class="dlg-foot" style="justify-content:center">${s.hostId === user.uid ? '<button class="btn btn-gold" data-again>Play again with this group</button>' : ''}<button class="btn btn-ghost" data-home>Leave room</button></div></div>`);
    d.node.querySelector('[data-home]').onclick = () => { d.close(); finishLeave(); };
    const again = d.node.querySelector('[data-again]');
    if (again) again.onclick = () => { d.close(); act(rematch, user.uid); };
    saveStats();
}

function rematch(s, uid) {
    if (s.hostId !== uid) throw new E.RuleError('Only the host can restart.');
    if (s.status !== 'finished') throw new E.RuleError('The game is still running.');
    const n = E.clone(s);
    n.status = 'lobby';
    n.turn = null; n.auction = null; n.trade = null; n.props = {}; n.pot = 0; n.winner = null; n.decks = null;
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
