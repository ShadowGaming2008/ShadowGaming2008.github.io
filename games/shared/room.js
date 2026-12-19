// What Landlord and Skyhop have in common: sign-in, rooms, live updates, chat, sounds and shards.
// Each game brings its own engine.js (pure rules) and draws its own table.
import {
    db, auth, rtdb, doc, getDoc, setDoc, onSnapshot, collection, addDoc, query, orderBy, limitToLast,
    serverTimestamp, runTransaction, onAuthStateChanged, ref, set, onValue, onDisconnect, remove
} from '../../assets/js/firebase.js';
import { esc, avatar, genCode } from '../../assets/js/util.js';
import { ic } from '../../assets/js/icons.js';
import { awardShards, PER_DAY_MAX } from '../../assets/js/shards.js';

export { esc, avatar, ic };
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export class RuleError extends Error { name = 'RuleError'; }
const isRule = (e) => e?.name === 'RuleError'; // the engines throw their own class with this name

const params = new URLSearchParams(location.search);
const IN_FRAME = window.parent !== window;
const HUB = '../../index.html';
let clockOffset = 0;
export const now = () => Date.now() + clockOffset;
onValue(ref(rtdb, '.info/serverTimeOffset'), s => { clockOffset = s.val() || 0; });
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const random = () => { const b = new Uint32Array(1); crypto.getRandomValues(b); return b[0] / 4294967296; };

function gameCover(game) {
    return `<div class="home-visual" aria-hidden="true"><img src="cover.webp" alt=""><span class="cover-mark"><img src="icon.png" alt="" width="36" height="36"> Game lounge</span></div>`;
}

export function toast(text) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    $('#toasts').replaceChildren(t);
    setTimeout(() => t.remove(), 3200);
}

// ── Sounds: short notes on one shared audio context ──
let audio = null, muted = false;
try { muted = localStorage.getItem('games.muted') === '1'; } catch {}
export function note(freq, { to = freq, len = .09, gain = .05, type = 'sine', at = 0 } = {}) {
    if (muted) return;
    try {
        audio ||= new AudioContext();
        const t = audio.currentTime + at, o = audio.createOscillator(), g = audio.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t);
        o.frequency.exponentialRampToValueAtTime(to, t + len);
        g.gain.setValueAtTime(gain, t);
        g.gain.exponentialRampToValueAtTime(.0008, t + len);
        o.connect(g).connect(audio.destination);
        o.start(t); o.stop(t + len + .02);
    } catch {}
}
export const isMuted = () => muted;
export function toggleSound() {
    muted = !muted;
    try { localStorage.setItem('games.muted', muted ? '1' : '0'); } catch {}
    return muted;
}

// ── Popouts: a small panel next to the button that opened it. Nothing behind it is dimmed. ──
let openPop = null;
export function closePop() { openPop?.(); }
export function popout(anchor, html, cls = '') {
    const same = openPop?.anchor === anchor;
    closePop();
    if (same) return null;
    const el = document.createElement('div');
    el.className = `pop ${cls}`;
    el.setAttribute('role', 'dialog');
    el.innerHTML = html;
    $('#overlay').append(el);
    const a = anchor.getBoundingClientRect(), gap = 8;
    const x = Math.max(gap, Math.min(a.right - el.offsetWidth, innerWidth - el.offsetWidth - gap));
    const below = a.bottom + gap + el.offsetHeight <= innerHeight - gap || a.top < innerHeight / 2;
    el.style.left = `${Math.round(x)}px`;
    if (below) { el.style.top = `${Math.round(a.bottom + gap)}px`; el.style.maxHeight = `${innerHeight - a.bottom - gap * 2}px`; }
    else { el.style.bottom = `${Math.round(innerHeight - a.top + gap)}px`; el.style.maxHeight = `${a.top - gap * 2}px`; }
    el.style.transformOrigin = `${Math.round(a.left + a.width / 2 - x)}px ${below ? '0' : '100%'}`;
    const onDown = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { close(); anchor.focus(); } };
    const close = () => {
        el.remove();
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey);
        if (openPop === close) openPop = null;
        el.onclosed?.();
    };
    close.anchor = anchor;
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    openPop = close;
    return el;
}

/* game: { id, name, tagline, engine, seats, homeExtra?, onHome?, onRoom(room, prev), onPresence?() } */
export function startGame(game) {
    const E = game.engine;
    const KEY = `${game.id}.room`;
    const G = { user: null, profile: null, room: null, code: null, presence: {}, act, leave, host, join, chatButton, payOut, goHome, myProfile, sendLive };
    let unsub = [], busy = false, hostGone = 0, live = null, msgs = [], unread = 0, chatEl = null, tick = null;

    function post(type, fields = {}) {
        if (!IN_FRAME) return;
        try { parent.postMessage({ source: 'gamehub-activity', game: game.id, type, ...fields }, location.origin); } catch {}
    }
    function myProfile() {
        const p = G.profile || {};
        return { name: String(p.username || G.user?.displayName || 'Player').slice(0, 24), avatarEmoji: p.avatarEmoji || null, photoURL: p.photoURL || null, profileColor: p.profileColor || null };
    }

    onAuthStateChanged(auth, async (user) => {
        G.user = user;
        if (!user) {
            $('#root').innerHTML = `<section class="home"><div class="home-card">${gameCover(game)}<div class="home-content"><span class="home-kicker">Game lounge</span><h1>${game.name}</h1><p>Sign in on the hub first, then come back to play with friends.</p><a class="btn primary" href="${HUB}" target="_top">Open the hub</a></div></div></section>`;
            return;
        }
        try { G.profile = (await getDoc(doc(db, 'users', user.uid))).data() || {}; } catch { G.profile = {}; }
        const saved = sessionStorage.getItem(KEY);
        if (params.get('join')) join(params.get('join'));
        else if (params.get('host') === '1') host();
        else if (saved) join(saved, true);
        else goHome();
    });

    function goHome() {
        closePop();
        $('#root').innerHTML = `<section class="home"><div class="home-card">${gameCover(game)}<div class="home-content">
            <span class="home-kicker">Game lounge</span><h1>${game.name}</h1><p>${game.tagline}</p>
            <div class="home-acts"><button class="btn primary" id="hHost">Create a room</button>${game.homeExtra || ''}</div>
            <form class="home-join" id="hJoin"><input id="hCode" maxlength="5" autocomplete="off" spellcheck="false" placeholder="Room code" aria-label="Room code"><button class="btn">Join</button></form>
        </div></div></section>`;
        $('#hHost').onclick = host;
        $('#hJoin').onsubmit = (e) => { e.preventDefault(); const c = $('#hCode').value.trim(); if (c) join(c); else $('#hCode').focus(); };
        game.onHome?.(G);
    }

    async function host() {
        if (busy) return;
        busy = true;
        try {
            for (let i = 0; i < 5; i++) {
                const c = genCode(5), r = doc(db, 'rooms', c);
                const made = await runTransaction(db, async (tx) => {
                    if ((await tx.get(r)).exists()) return false;
                    tx.set(r, { ...E.newRoom({ code: c, host: G.user.uid, profile: myProfile(), now: now() }), updatedAt: serverTimestamp() });
                    return true;
                });
                if (made) { open(c); return; }
            }
            throw new Error('no free code');
        } catch (e) { console.warn(e); toast('Could not make a room. Check your connection.'); goHome(); }
        finally { busy = false; }
    }

    async function join(raw, quiet = false) {
        const c = String(raw).trim().toUpperCase();
        try {
            await runTransaction(db, async (tx) => {
                const r = doc(db, 'rooms', c), s = await tx.get(r);
                if (!s.exists() || s.data().g !== game.id) throw new RuleError(`No ${game.name} room uses the code ${c}.`);
                const d = s.data(), next = E.join(d, G.user.uid, myProfile());
                if (next !== d) tx.set(r, { ...next, v: (d.v || 0) + 1, updatedAt: serverTimestamp() });
            });
            open(c);
        } catch (e) {
            sessionStorage.removeItem(KEY);
            if (!isRule(e)) console.warn(e);
            if (!quiet) toast(isRule(e) ? e.message : 'Could not join. Check the code and try again.');
            goHome();
        }
    }

    function open(c) {
        close();
        G.code = c;
        sessionStorage.setItem(KEY, c);
        // A refresh comes back to this room instead of hosting another one.
        const here = new URL(location.href); here.searchParams.delete('host'); here.searchParams.set('join', c); history.replaceState(null, '', here);
        const uid = G.user.uid;
        unsub.push(onSnapshot(doc(db, 'rooms', c), (s) => {
            const prev = G.room;
            if (!s.exists()) { if (G.code === c) { toast('This room was closed.'); gone(); } return; }
            const next = s.data();
            if (!next.players?.[uid]) { if (prev) toast('You were removed from the room.'); gone(); return; }
            if (busy && prev && (next.v || 0) <= (prev.v || 0)) return;
            G.room = next;
            changed(prev);
        }, (e) => { console.warn(e); toast('Lost the connection to this room.'); }));
        const mine = ref(rtdb, `presence/${c}/${uid}`);
        // Runs again after every dropped connection, or you would stay "Away" for the others.
        unsub.push(onValue(ref(rtdb, '.info/connected'), (s) => {
            if (s.val()) onDisconnect(mine).remove().then(() => { if (G.code === c) return set(mine, live || { on: 1 }); }).catch(() => {});
        }));
        unsub.push(() => remove(mine).catch(() => {}));
        unsub.push(onValue(ref(rtdb, `presence/${c}`), (s) => { G.presence = s.val() || {}; if (G.room) game.onPresence?.(G); }));
        unsub.push(onSnapshot(query(collection(db, 'rooms', c, 'chat'), orderBy('ts', 'asc'), limitToLast(60)), (s) => {
            const before = msgs.length, first = !msgs.ready;
            msgs = s.docs.map(d => d.data()); msgs.ready = true;
            if (!first && msgs.length > before && !chatEl) unread += msgs.length - before;
            drawChat();
        }, () => {}));
        tick = setInterval(() => { if (G.room) { game.onTick?.(G); replaceHost(); } }, 250);
    }
    // Only the host can start, so a host who has been gone for a while hands over to the next person.
    function replaceHost() {
        const r = G.room, uid = G.user.uid, gone = r.hostId;
        if (gone === uid || G.presence[gone] || !G.presence[uid] || !['lobby', 'finished'].includes(r.status)) { hostGone = 0; return; }
        hostGone ||= Date.now();
        const next = r.order.find(u => G.presence[u] && !r.players[u].bot && !r.players[u].left);
        if (next !== uid || busy || Date.now() - hostGone < 12000) return;
        hostGone = 0;
        act((x) => { if (x.hostId !== gone) { const e = new RuleError('The host already changed.'); e.quiet = true; throw e; } return { ...x, hostId: uid }; })
            .then(ok => { if (ok) toast('The host left, so you are the host now.'); });
    }
    function changed(prev) {
        const r = G.room;
        if (!prev || prev.status !== r.status || prev.order.length !== r.order.length) {
            post('room', { code: G.code, status: r.status === 'round-end' ? 'playing' : r.status }); // the hub only knows lobby, playing and finished
            post('players', { count: r.order.filter(u => !r.players[u].bot).length });
        }
        game.onRoom(G, prev);
    }
    function close() {
        unsub.forEach(f => f()); unsub = [];
        clearInterval(tick);
        msgs = []; unread = 0; hostGone = 0; live = null; G.room = null; G.code = null; G.presence = {};
    }
    function gone() { sessionStorage.removeItem(KEY); const here = new URL(location.href); here.searchParams.delete('join'); history.replaceState(null, '', here); close(); post('left'); goHome(); }

    async function leave() {
        if (G.room) await act(E.leave, G.user.uid, now());
        gone();
    }

    // Runs a rule function on the newest room. The result shows at once and the server write follows.
    async function act(fn, ...args) {
        if (busy || !G.code) return false;
        busy = true;
        const before = G.room, r = doc(db, 'rooms', G.code);
        try {
            G.room = { ...fn(structuredClone(before), ...args), v: before.v || 0 };
            changed(before);
            await runTransaction(db, async (tx) => {
                const s = await tx.get(r);
                if (!s.exists()) throw new RuleError('This room was closed.');
                tx.set(r, { ...fn(s.data(), ...args), v: (s.data().v || 0) + 1, updatedAt: serverTimestamp() });
            });
            return true;
        } catch (e) {
            const shown = G.room;
            try { const s = await getDoc(r); if (s.exists() && G.code) { G.room = s.data(); if (shown !== before) changed(shown); } } catch { G.room = before; }
            if (!isRule(e)) console.warn(e);
            if (!e.quiet) toast(isRule(e) ? e.message : 'That did not go through. Check your connection.');
            return false;
        } finally { busy = false; }
    }
    G.isBusy = () => busy;

    function sendLive(data) {
        live = { on: 1, ...data };
        if (G.code && G.user) set(ref(rtdb, `presence/${G.code}/${G.user.uid}`), live).catch(() => {});
    }

    // ── Chat ──
    function chatButton() {
        return `<button class="tool" data-chat aria-label="Chat" title="Chat">${ic('chat', 19)}<span class="tool-n"${unread ? '' : ' hidden'}>${unread}</span></button>`;
    }
    function drawChat() {
        $$('[data-chat] .tool-n').forEach(n => { n.textContent = unread; n.hidden = !unread; });
        const list = chatEl && $('.chat-list', chatEl);
        if (!list) return;
        let last = null;
        list.innerHTML = msgs.map(m => {
            const head = m.senderId !== last; last = m.senderId;
            return `${head ? `<b>${esc(m.senderName)}</b>` : ''}<p>${esc(m.text)}</p>`;
        }).join('') || '<p class="chat-empty">No messages yet.</p>';
        list.scrollTop = list.scrollHeight;
    }
    document.addEventListener('click', (e) => {
        const b = e.target.closest?.('[data-chat]');
        if (b) {
            chatEl = popout(b, `<div class="chat-list" aria-live="polite"></div><form class="chat-form"><input maxlength="200" autocomplete="off" placeholder="Message the table" aria-label="Message the table"><button class="btn primary" aria-label="Send">${ic('send', 17)}</button></form>`, 'chat');
            if (!chatEl) return;
            unread = 0; drawChat();
            chatEl.onclosed = () => { chatEl = null; };
            $('input', chatEl).focus();
            $('form', chatEl).onsubmit = async (ev) => {
                ev.preventDefault();
                const input = ev.target.querySelector('input'), text = input.value.trim().slice(0, 200);
                if (!text) return;
                input.value = '';
                try { await addDoc(collection(db, 'rooms', G.code, 'chat'), { senderId: G.user.uid, senderName: myProfile().name, text, ts: serverTimestamp() }); }
                catch { toast('Your message was not sent.'); }
            };
        }
        const s = e.target.closest?.('[data-sound]');
        if (s) { const off = toggleSound(); s.innerHTML = ic(off ? 'sound-off' : 'sound', 19); s.setAttribute('aria-label', off ? 'Turn sound on' : 'Turn sound off'); }
        if (e.target.closest?.('[data-leave]')) leave();
        if (e.target.closest?.('[data-copy]')) navigator.clipboard.writeText(G.code).then(() => toast('Room code copied.'), () => toast(`The room code is ${G.code}.`));
        const k = e.target.closest?.('[data-kick]');
        if (k) act(E.kick, G.user.uid, k.dataset.kick, now());
    });

    // ── Shards: shows what you earned, pays once per match ──
    async function payOut(el, pay, key) {
        if (!el) return;
        const lines = pay.lines.map(l => `<li><span>${esc(l.label)}</span><b>+${l.amount}</b></li>`).join('');
        el.innerHTML = pay.total ? `<ul>${lines}</ul><p class="pay-total">Adding your shards…</p>` : `<p class="pay-total">${esc(pay.why || 'No shards this time.')}</p>`;
        if (!pay.total) return;
        const r = await awardShards({ db, doc, getDoc, setDoc, runTransaction, serverTimestamp }, G.user.uid, key, pay.total, now());
        const p = $('.pay-total', el);
        if (p) p.textContent = r.status === 'paid' ? `You earned ${r.gain} shards. ${r.today} of ${PER_DAY_MAX} today.`
            : r.status === 'already' ? `You earned ${pay.total} shards.`
                : r.status === 'cap' ? `You already have today's ${PER_DAY_MAX} shards from games.`
                    : r.status === 'full' ? 'Your shard wallet is full.' : 'Your shards could not be saved.';
    }
    return G;
}

// The waiting room. `rules` is the settings markup, `startText` the line under the button.
export function lobbyHtml(G, game, { rules = '', canStart, startText = '', extraSeat = '' }) {
    const { room, user, presence, code } = G, host = room.hostId === user.uid;
    const seats = room.order.map(u => {
        const p = room.players[u];
        return `<div class="seat-row">${avatar(p, 36)}<div><b>${esc(p.name)}</b><small>${p.bot ? 'Computer player' : u === room.hostId ? 'Host' : presence[u] ? 'Ready' : 'Away'}</small></div>${host && u !== user.uid ? `<button class="tool" data-kick="${esc(u)}" aria-label="Remove ${esc(p.name)}">${ic('x', 17)}</button>` : ''}</div>`;
    }).join('');
    const open = Array.from({ length: Math.max(0, game.seats - room.order.length) }, () => extraSeat && host ? extraSeat : '<div class="seat-row open">Open seat</div>').join('');
    return `<section class="lobby">
        <div class="lobby-art"><img src="cover.webp" alt=""><div class="lobby-code"><span>Room code</span><b>${esc(code)}</b><button class="btn" data-copy>${ic('copy', 16)}Copy code</button></div></div>
        <div class="lobby-main">
            <header><h1>${game.name}</h1><div class="tools">${G.chatButton()}<button class="btn" data-leave>Leave</button></div></header>
            <section class="lobby-section"><h2>Players</h2><div class="lobby-seats">${seats}${open}</div></section>
            <section class="lobby-section"><h2>Game settings</h2><div class="lobby-rules">${rules}</div></section>
            <footer>${host ? `<button class="btn primary big" id="start"${canStart ? '' : ' disabled'}>Start game</button>` : ''}<p>${host ? startText : `Waiting for ${esc(room.players[room.hostId]?.name || 'the host')} to start.`}</p></footer>
        </div></section>`;
}
