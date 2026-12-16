// Landlord: draws the table and sends moves. All rules live in engine.js.
import * as E from './engine.js';
import { reveal } from '../../assets/js/fx.js';
import { startGame, lobbyHtml, popout, closePop, toast, note, isMuted, random, now, reducedMotion, $, $$, esc, avatar, ic } from '../shared/room.js';

const SUIT = { s: '\u2660\uFE0E', h: '\u2665\uFE0E', c: '\u2663\uFE0E', d: '\u2666\uFE0E' };
const SUIT_NAME = { s: 'spades', h: 'hearts', c: 'clubs', d: 'diamonds' };
const FACE = { J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' };
const TYPE_NAME = {
    single: 'Single', pair: 'Pair', trio: 'Three', 'trio-single': 'Three and one', 'trio-pair': 'Three and a pair', straight: 'Straight',
    'pair-run': 'Run of pairs', plane: 'Plane', 'plane-single': 'Plane with singles', 'plane-pair': 'Plane with pairs',
    'four-two': 'Four and two', 'four-pairs': 'Four and two pairs', bomb: 'Bomb', rocket: 'Rocket'
};
const HAT = {
    lord: '<svg class="hat" viewBox="0 0 32 22" aria-hidden="true"><path fill="#1c1f1d" d="M7 13h18l-2-8q-7-4-14 0z"/><path fill="#e3a52e" d="M3 13q13-5 26 0l2 4q-15 5-30 0z"/><circle cx="16" cy="6" r="2.4" fill="#d9542b"/></svg>',
    farmer: '<svg class="hat" viewBox="0 0 32 22" aria-hidden="true"><path fill="#e5c57c" d="M16 2 31 17q-15 5-30 0z"/><path fill="none" stroke="#a67c35" stroke-width="1.6" d="M16 2 8 19M16 2v18M16 2l8 17"/></svg>'
};

let G = null, table = null, chosen = new Set(), hintAt = -1, hintFor = '', dealt = 0, drag = null;
const room = () => G.room;
const me = () => G.user.uid;
const myTurn = () => room()?.status === 'playing' && room().turn === me();
const deckNow = () => E.shuffle(random);
const firstName = (u) => u === me() ? 'You' : room().players[u].name;

// ── Cards ──
function cardHtml(c, i = 0, cls = '') {
    if (c === 'SJ' || c === 'BJ') {
        const big = c === 'BJ';
        return `<span class="card joker ${big ? 'big' : ''} ${cls}" data-c="${c}" style="--i:${i}" role="img" aria-label="${big ? 'Big' : 'Small'} joker"><b>JOKER</b><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M2 17c0-6-1-9-1-10 3 0 5 2 6 4 0-4 2-7 5-9 3 2 5 5 5 9 1-2 3-4 6-4 0 1-1 4-1 10z"/><path fill="currentColor" d="M2 19h20v3H2z"/></svg></span>`;
    }
    const r = c.slice(0, -1), s = c.slice(-1);
    return `<span class="card ${s === 'h' || s === 'd' ? 'red' : ''} ${cls}" data-c="${c}" style="--i:${i}" role="img" aria-label="${FACE[r] || r} of ${SUIT_NAME[s]}"><b>${r}</b><i>${SUIT[s]}</i><em aria-hidden="true">${SUIT[s]}</em></span>`;
}
const cardsHtml = (cards) => cards.map((c, i) => cardHtml(c, i)).join('');

// ── Lobby ──
const game = {
    id: 'landlord', name: 'Landlord', engine: E, seats: 3,
    tagline: 'One landlord, two peasants, and the first empty hand wins.',
    onRoom, onPresence: () => { if (room().status === 'lobby') drawLobby(); else drawSeats(); }, onTick
};
function drawLobby() {
    table = null;
    const r = room(), host = r.hostId === me(), full = r.order.length === 3;
    const focus = document.activeElement?.id;
    $('#root').innerHTML = lobbyHtml(G, game, {
        canStart: full,
        startText: full ? 'Everyone gets 17 cards.' : 'Invite friends, or fill a seat with a computer player.',
        extraSeat: `<button class="seat-row open" data-bot>${ic('plus', 17)} Add a computer player</button>`,
        rules: `<label>Rounds <select id="rounds"${host ? '' : ' disabled'}>${E.ROUND_CHOICES.map(n => `<option${n === r.settings.rounds ? ' selected' : ''}>${n}</option>`).join('')}</select></label><button class="btn" data-help>${ic('book', 16)}How to play</button>`
    });
    $('#start')?.addEventListener('click', () => G.act(E.start, me(), deckNow(), now()));
    $('#rounds').onchange = (e) => G.act(E.setRounds, me(), +e.target.value);
    $$('[data-bot]').forEach(b => { b.onclick = () => G.act(E.addBot, me()); });
    if (focus) document.getElementById(focus)?.focus();
}

// ── Table ──
function buildTable() {
    $('#root').innerHTML = `<section class="table">
        <header class="top"><button class="tool" data-leave aria-label="Leave the table" title="Leave">${ic('arrow-left', 19)}</button>
            <div class="round" id="round"></div>
            <div class="kitty" id="kitty"></div>
            <div class="stake" id="stake"></div>
            <div class="tools">${G.chatButton()}<button class="tool" data-help aria-label="How to play" title="How to play">${ic('book', 19)}</button><button class="tool" data-sound aria-label="Turn sound ${isMuted() ? 'on' : 'off'}" title="Sound">${ic(isMuted() ? 'sound-off' : 'sound', 19)}</button></div></header>
        <div class="mat" id="mat">
            <div class="seat left" data-side="left"></div><div class="put left" data-put="left"></div>
            <div class="put right" data-put="right"></div><div class="seat right" data-side="right"></div>
            <div class="mid" id="mid"></div>
        </div>
        <div class="mine"><div class="me-seat" data-side="me"></div><div class="put me" data-put="me"></div><div class="acts" id="acts"></div></div>
        <div class="hand" id="hand" role="group" aria-label="Your cards"></div>
    </section>`;
    table = $('.table');
    chosen.clear(); dealt = 0;
    const hand = $('#hand');
    hand.addEventListener('pointerdown', dragStart);
    hand.addEventListener('pointermove', dragMove);
    hand.addEventListener('pointerup', dragEnd);
    hand.addEventListener('pointercancel', () => { drag = null; paintChosen(); });
    hand.addEventListener('keydown', handKeys);
    new ResizeObserver(fitHand).observe(hand);
}
const sides = () => { const o = room().order, i = o.indexOf(me()); return { me: me(), left: o[(i + 1) % 3], right: o[(i + 2) % 3] }; };

function onRoom(g, prev) {
    G = g;
    const r = room();
    if (r.status === 'lobby') { closePop(); drawLobby(); return; }
    if (!table?.isConnected) { closePop(); buildTable(); prev = null; }
    if (prev?.status === 'lobby') prev = null;
    if (!prev || prev.deal !== r.deal || prev.phase !== r.phase) { chosen.clear(); hintAt = -1; }
    const hand = r.hands[me()] || [];
    chosen = new Set([...chosen].filter(c => hand.includes(c)));
    table.classList.toggle('over', r.phase === 'end');
    drawTop(prev); drawSeats(); drawPuts(prev); drawHand(); drawActs(); drawMid();
    if (prev) effects(prev, r);
}

function drawTop(prev) {
    const r = room(), open = r.phase !== 'bid';
    $('#round').textContent = `Round ${r.round} of ${r.settings.rounds}`;
    const flip = open && prev?.phase === 'bid' && prev.deal === r.deal;
    const key = `${r.deal}${open}`;
    if ($('#kitty').dataset.k !== key) {
        $('#kitty').dataset.k = key;
        $('#kitty').innerHTML = `<span class="kitty-cards ${flip ? 'flip' : ''}">${r.kitty.map((c, i) => open ? cardHtml(c, i, 'mini') : `<span class="card back mini" style="--i:${i}"></span>`).join('')}</span>`;
        $('#kitty').title = open ? 'The landlord picked these up' : 'The landlord gets these three cards';
    }
    const stake = r.bid * r.mult;
    $('#stake').innerHTML = r.bid ? `<span>Stake</span><b>${stake}</b>${r.mult > 1 ? `<small>${r.bid} × ${r.mult}</small>` : ''}` : '<span>No bids yet</span>';
}

function drawSeats() {
    if (!table?.isConnected) return;
    const r = room(), s = sides();
    for (const side of ['left', 'right', 'me']) {
        const u = s[side], p = r.players[u], n = r.hands[u]?.length ?? 0, el = $(`[data-side="${side}"]`);
        const turn = r.status === 'playing' && r.turn === u, over = r.phase === 'end';
        const role = r.landlord ? (u === r.landlord ? 'Landlord' : 'Peasant') : '';
        const away = !p.bot && !G.presence[u] && u !== me();
        const html = `<div class="who"><span class="face">${avatar(p, side === 'me' ? 38 : 46)}${role ? HAT[u === r.landlord ? 'lord' : 'farmer'] : ''}${turn ? '<svg class="ring" viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="27" pathLength="100"/></svg>' : ''}</span>
            <span class="who-text"><b>${esc(side === 'me' ? 'You' : p.name)}</b><small>${away ? 'Away' : role || (p.bot ? 'Computer' : `${r.totals[u] || 0} points`)}</small></span></div>
            ${side === 'me' || over ? '' : `<div class="stack${n <= 2 ? ' low' : ''}" aria-label="${n} cards left"><span class="card back"></span><b>${n}</b></div>`}`;
        if (el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; }
        el.classList.toggle('turn', turn);
    }
    clock();
}

// What each player did last, in front of their seat.
function drawPuts(prev) {
    const r = room(), s = sides();
    for (const side of ['left', 'right', 'me']) {
        const u = s[side], el = $(`[data-put="${side}"]`);
        let html = '', key = '';
        if (r.phase === 'end') {
            const left = r.hands[u] || [];
            if (side !== 'me' && left.length) html = `<div class="fan rest">${cardsHtml(left)}</div>`;
            else if (r.last[u]?.cards) html = `<div class="fan top-play">${cardsHtml(r.last[u].cards)}</div>`;
        } else if (r.phase === 'bid') {
            if (u in r.bids) html = `<span class="said">${r.bids[u] ? `Bid ${r.bids[u]}` : 'Pass'}</span>`;
        } else if (r.last[u] && !(r.turn === u && r.status === 'playing')) {
            const l = r.last[u];
            html = l.pass ? '<span class="said">Pass</span>' : `<div class="fan${r.table?.uid === u ? ' top-play' : ''}">${cardsHtml(l.cards)}</div><small class="what">${TYPE_NAME[l.type]}</small>`;
        }
        key = html.replace(' top-play', '') + r.deal;
        if (el.dataset.k === key) { $('.fan', el)?.classList.toggle('top-play', html.includes('top-play')); continue; }
        el.dataset.k = key;
        el.innerHTML = html;
        el.classList.toggle('fresh', !!prev && !!html);
    }
}

function drawHand() {
    const r = room(), hand = r.hands[me()] || [], el = $('#hand');
    const key = `${r.deal}|${hand.join()}`;
    if (el.dataset.k !== key) {
        const fresh = dealt !== r.deal, had = new Set($$('.card', el).map(c => c.dataset.c));
        const focus = document.activeElement?.dataset?.c;
        el.dataset.k = key;
        el.innerHTML = hand.map((c, i) => cardHtml(c, i, !fresh && had.size && !had.has(c) ? 'got' : '')).join('');
        $$('.card', el).forEach((c, i) => { c.tabIndex = i ? -1 : 0; c.setAttribute('role', 'checkbox'); });
        el.classList.toggle('dealing', fresh);
        dealt = r.deal;
        if (fresh) for (let i = 0; i < 6; i++) note(420 + i * 18, { len: .035, gain: .018, type: 'triangle', at: i * .07 });
        if (focus) ($(`.card[data-c="${focus}"]`, el) || $('.card', el))?.focus();
    }
    fitHand(); paintChosen();
}
// Cards keep their size. Only how far they overlap depends on the room there is.
function fitHand() {
    const el = $('#hand'), n = el?.children.length;
    if (!n) return;
    const w = el.firstElementChild.offsetWidth, space = el.clientWidth - 24;
    el.style.setProperty('--step', `${Math.min(w * .62, n > 1 ? (space - w) / (n - 1) : w).toFixed(1)}px`);
}
function paintChosen() {
    const range = drag ? new Set(drag.cards) : null;
    $$('#hand .card').forEach(el => {
        const c = el.dataset.c, on = range?.has(c) ? !drag.was.has(c) : chosen.has(c);
        el.classList.toggle('up', on);
        el.setAttribute('aria-checked', String(on));
    });
    drawActs();
}
// Tap a card, or drag across several to pick them all up.
function dragStart(e) {
    const el = e.target.closest('.card');
    if (!el || e.button > 0) return;
    const all = $$('#hand .card').map(x => x.dataset.c), at = all.indexOf(el.dataset.c);
    drag = { all, from: at, cards: [el.dataset.c], was: new Set(chosen) };
    $('#hand').setPointerCapture(e.pointerId);
    $$('#hand .card').forEach(c => { c.tabIndex = c === el ? 0 : -1; });
    paintChosen();
}
function dragMove(e) {
    if (!drag) return;
    const box = $('#hand').firstElementChild.getBoundingClientRect(), step = parseFloat($('#hand').style.getPropertyValue('--step')) || box.width;
    const at = Math.max(0, Math.min(drag.all.length - 1, Math.floor((e.clientX - box.left) / step)));
    const [a, b] = [Math.min(at, drag.from), Math.max(at, drag.from)], cards = drag.all.slice(a, b + 1);
    if (cards.length !== drag.cards.length) { drag.cards = cards; note(560, { len: .025, gain: .012 }); paintChosen(); }
}
function dragEnd() {
    if (!drag) return;
    for (const c of drag.cards) chosen.has(c) ? chosen.delete(c) : chosen.add(c);
    drag = null;
    note(chosen.size ? 640 : 480, { len: .03, gain: .016 });
    paintChosen();
}
function handKeys(e) {
    const cards = $$('#hand .card'), at = cards.indexOf(document.activeElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const next = cards[at + (e.key === 'ArrowRight' ? 1 : -1)];
        if (next) { cards.forEach(c => { c.tabIndex = c === next ? 0 : -1; }); next.focus(); }
        e.preventDefault();
    } else if (e.key === ' ' && at >= 0) {
        e.preventDefault();
        const c = cards[at].dataset.c;
        chosen.has(c) ? chosen.delete(c) : chosen.add(c);
        paintChosen();
    }
}

function drawActs() {
    const r = room(), el = $('#acts');
    if (!el || !r) return;
    let html = '';
    if (myTurn() && r.phase === 'bid') {
        html = `<button class="btn" data-bid="0">Pass</button>${[1, 2, 3].map(n => `<button class="btn${n === 3 ? ' primary' : ''}" data-bid="${n}"${n <= r.bid ? ' disabled' : ''}>Bid ${n}</button>`).join('')}`;
    } else if (myTurn()) {
        const move = E.classify([...chosen]), ok = move && E.beats(move, r.table);
        html = `${r.table ? '<button class="btn" data-pass>Pass</button>' : ''}<button class="btn" data-hint>Hint</button><button class="btn primary" data-play${ok ? '' : ' disabled'}>${ok && move.type !== 'single' ? `Play ${TYPE_NAME[move.type].toLowerCase()}` : 'Play'}</button>`;
    }
    if (el.dataset.k === html) return;
    el.dataset.k = html;
    el.innerHTML = html;
    table.classList.toggle('my-turn', !!html);
}
document.addEventListener('click', (e) => {
    if (!G) return;
    const t = e.target.closest?.('button');
    if (!t) return;
    if (t.dataset.bid) G.act(E.bid, me(), +t.dataset.bid, deckNow(), now());
    else if ('pass' in t.dataset) { chosen.clear(); G.act(E.pass, me(), now()); }
    else if ('play' in t.dataset) playChosen();
    else if ('hint' in t.dataset) hint();
    else if ('next' in t.dataset) G.act(E.nextRound, deckNow(), now());
    else if ('again' in t.dataset) G.act(E.rematch, me());
    else if ('help' in t.dataset) help(t);
});
document.addEventListener('keydown', (e) => {
    if (!G?.room || !myTurn() || room().phase !== 'play' || e.target.matches('input, select, button') || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter') playChosen();
    else if (e.key === 'h') hint();
    else if (e.key === 'p' && room().table) { chosen.clear(); G.act(E.pass, me(), now()); }
});
function playChosen() { if (chosen.size) G.act(E.play, me(), [...chosen], now()); }
function hint() {
    const r = room(), list = E.hints(r.hands[me()], r.table), key = `${r.deal}|${r.turnAt}`;
    if (hintFor !== key) { hintFor = key; hintAt = -1; }
    if (!list.length) { toast('Nothing in your hand beats that. Pass this one.'); return; }
    hintAt = (hintAt + 1) % list.length;
    chosen = new Set(list[hintAt].cards);
    paintChosen();
}

// ── Middle of the table: whose turn it is, and the result of a round ──
function drawMid() {
    const r = room(), el = $('#mid');
    let html = '';
    if (r.status === 'playing') {
        const who = firstName(r.turn);
        html = r.phase === 'bid' ? `<p class="say">${myTurn() ? (r.bid ? 'Bid higher to be the landlord' : 'Do you want to be the landlord?') : `${esc(who)} is bidding`}</p>`
            : `<p class="say">${myTurn() ? (r.table ? 'Beat it or pass' : 'You lead, play anything') : `${esc(who)} is thinking`}</p>`;
    } else {
        const x = r.results.at(-1), done = r.status === 'finished', iWon = x && (me() === x.landlord) === x.won, host = r.hostId === me();
        const order = done && r.ranked ? r.ranked : r.order;
        html = `<div class="result"><h2>${done ? `${esc(firstName(order[0]))} ${order[0] === me() ? 'win' : 'wins'} the match` : x.won ? `${esc(firstName(x.landlord))} won as landlord` : 'The peasants won'}</h2>
            ${x ? `<p class="why">${iWon ? 'Your side emptied a hand first.' : 'The other side got there first.'}${x.spring ? ' Spring, so the round counts double.' : ''}</p>` : ''}
            <table><thead><tr><td></td><td></td><td class="d">Round</td><td class="t">Total</td></tr></thead>${order.map(u => `<tr class="${u === me() ? 'own' : ''}"><td>${avatar(r.players[u], 26)}</td><th scope="row">${esc(firstName(u))}</th><td class="d ${x && x.delta[u] > 0 ? 'plus' : ''}">${x ? (x.delta[u] > 0 ? '+' : '') + x.delta[u] : ''}</td><td class="t">${r.totals[u] ?? 0}</td></tr>`).join('')}</table>
            ${done ? '<div class="pay" id="pay"></div>' : ''}
            <div class="result-acts">${done ? (host ? '<button class="btn primary" data-again>Play again</button>' : '') + '<button class="btn" data-leave>Leave</button>' : '<button class="btn primary" data-next>Next round</button><span id="nextIn"></span>'}</div></div>`;
    }
    if (el.dataset.k === html) return;
    el.dataset.k = html;
    el.innerHTML = html;
    reveal($('.result h2', el));
    if (r.status === 'finished' && r.results?.length && r.finishedAt) G.payOut($('#pay'), E.payout(r, me()), `landlord-${r.code}-${r.finishedAt}`);
}

// ── Clock: the ring round a face empties, and anyone's browser can call time ──
function clock() {
    const r = room();
    if (r?.status !== 'playing') return;
    const total = r.phase === 'bid' ? E.BID_MS : E.PLAY_MS, left = Math.max(0, total - (now() - r.turnAt));
    const ring = $('.ring circle');
    if (ring) { ring.style.strokeDashoffset = 100 - left / total * 100; ring.classList.toggle('hurry', left < 8000); }
}
let botAt = 0, beeped = 0;
function onTick() {
    const r = room();
    if (!r || !table?.isConnected || G.isBusy()) return;
    clock();
    const t = now() - r.turnAt;
    // The host's browser plays for the computer. If the host is away, the next person's does it.
    const people = r.order.filter(u => !r.players[u].bot && (G.presence[u] || u === me()));
    const inCharge = (people.includes(r.hostId) ? r.hostId : people[0]) === me();
    if (r.status === 'playing') {
        if (r.players[r.turn].bot) { if (inCharge && t > 1100 && Date.now() - botAt > 900) { botAt = Date.now(); G.act(E.botMove, deckNow(), now()); } return; }
        const total = r.phase === 'bid' ? E.BID_MS : E.PLAY_MS;
        if (myTurn() && total - t < 6000 && total - t > 0 && Date.now() - beeped > 1000) { beeped = Date.now(); note(880, { len: .05, gain: .02 }); }
        if (t > total + (myTurn() ? 0 : inCharge ? E.GRACE_MS : E.GRACE_MS * 3)) G.act(E.timeout, r.turn, deckNow(), now());
    } else if (r.status === 'round-end') {
        const s = Math.max(0, Math.ceil((E.NEXT_MS - t) / 1000)), el = $('#nextIn');
        if (el) el.textContent = `Starts in ${s}`;
        if (!s && inCharge) G.act(E.nextRound, deckNow(), now());
    }
}

// ── Sounds and the small moments ──
function effects(prev, r) {
    if (r.status === 'playing' && r.turn === me() && (prev.turn !== me() || prev.deal !== r.deal)) {
        note(660, { len: .08 }); note(880, { len: .1, at: .09 });
        if (document.hidden) document.title = 'Your turn in Landlord';
    }
    if (prev.phase === 'bid' && r.phase === 'play') {
        note(330, { len: .16, gain: .05, type: 'triangle' }); note(495, { len: .22, gain: .05, type: 'triangle', at: .13 });
        splash(`${firstName(r.landlord)} ${r.landlord === me() ? 'are' : 'is'} the landlord`);
    }
    if (prev.phase === 'bid' && prev.deal !== r.deal && prev.round === r.round) splash('Nobody bid. New cards!');
    const played = r.table && (r.table.uid !== prev.table?.uid || r.table.cards.join() !== prev.table?.cards?.join());
    if (played) {
        if (r.table.type === 'bomb' || r.table.type === 'rocket') {
            splash(`${TYPE_NAME[r.table.type]}! The stake doubles`, 'boom');
            note(140, { to: 40, len: .4, gain: .14, type: 'sawtooth' });
            if (!reducedMotion()) $('#mat').animate([{ transform: 'none' }, { transform: 'translate(-7px,4px)' }, { transform: 'translate(6px,-3px)' }, { transform: 'translate(-4px,2px)' }, { transform: 'none' }], { duration: 280, easing: 'ease-out' });
        } else note(300, { to: 180, len: .06, gain: .05, type: 'triangle' });
        const n = r.hands[r.table.uid].length;
        if (n && n <= 2 && r.status === 'playing') splash(`${firstName(r.table.uid)} ${r.table.uid === me() ? 'have' : 'has'} ${n} ${n === 1 ? 'card' : 'cards'} left`);
    }
    if (prev.status === 'playing' && r.status !== 'playing') {
        const x = r.results.at(-1), won = (me() === x?.landlord) === x?.won;
        (won ? [523, 659, 784] : [392, 330, 262]).forEach((f, i) => note(f, { len: .2, gain: .05, type: 'triangle', at: i * .12 }));
        if (won && !reducedMotion()) confetti();
    }
}
let splashT = 0;
function splash(text, cls = '') {
    const old = $('.splash'); old?.remove();
    const el = document.createElement('div');
    el.className = `splash ${cls}`; el.textContent = text;
    $('#mat')?.append(el);
    clearTimeout(splashT); splashT = setTimeout(() => el.remove(), 1700);
}
// Torn red paper, like the scraps left after New Year firecrackers.
function confetti() {
    const mat = $('#mat'), box = mat.getBoundingClientRect();
    for (let i = 0; i < 34; i++) {
        const p = document.createElement('i');
        p.className = 'scrap'; p.style.left = `${50 + (Math.random() - .5) * 16}%`; p.style.background = ['#d9542b', '#e3a52e', '#b53a24'][i % 3];
        mat.append(p);
        const x = (Math.random() - .5) * box.width * .9, up = -60 - Math.random() * 120, turn = Math.random() * 720 - 360;
        p.animate([{ transform: 'translate(0,0)', opacity: 1 }, { transform: `translate(${x * .6}px,${up}px) rotate(${turn / 2}deg)`, opacity: 1, offset: .35, easing: 'ease-in' }, { transform: `translate(${x}px,${box.height * .7}px) rotate(${turn}deg)`, opacity: 0 }], { duration: 1300 + Math.random() * 700, easing: 'cubic-bezier(.23,1,.32,1)' }).onfinish = () => p.remove();
    }
}
addEventListener('focus', () => { document.title = 'Landlord'; });

// ── How to play ──
function help(anchor) {
    const ex = (cards, name, text) => `<li><span class="ex">${cards.split(' ').map((c, i) => cardHtml(c, i, 'mini')).join('')}</span><span><b>${name}</b>${text}</span></li>`;
    popout(anchor, `<h2>How to play</h2>
        <p>Everyone gets 17 cards. Bid up to 3 to be the landlord. The landlord picks up the three spare cards and plays alone against the two peasants. If either peasant empties their hand first, both win.</p>
        <p>Beat the last play with the same kind of set and a higher rank, or pass. When two players pass, the last one to play leads with anything.</p>
        <p>Low to high: 3 4 5 6 7 8 9 10 J Q K A 2, small joker, big joker.</p>
        <ul class="sets">
        ${ex('7s 7h', 'Pair', '')}${ex('9s 9h 9c 4d', 'Three and one', 'Or three and a pair, or three alone.')}${ex('5s 6h 7c 8d 9s', 'Straight', 'Five or more in a row, up to the ace.')}${ex('4s 4h 5c 5d 6s 6h', 'Run of pairs', 'Three or more pairs in a row.')}${ex('3s 3h 3c 4d 4s 4h', 'Plane', 'Threes in a row. Each can carry a card or a pair.')}${ex('8s 8h 8c 8d', 'Bomb', 'Beats everything but a higher bomb or the rocket. Doubles the stake.')}${ex('SJ BJ', 'Rocket', 'Both jokers. Beats everything and doubles the stake.')}
        </ul><p>If one side never gets to play a second time, that is a spring and the round counts double.</p>`, 'help');
}

G = startGame(game);
