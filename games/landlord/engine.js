// Landlord (Dou Dizhu) rules. Pure functions with no browser or Firebase code: each one takes a
// room and gives back the next room, or throws a RuleError with a message for the player.
export class RuleError extends Error { name = 'RuleError'; }
const fail = (m) => { throw new RuleError(m); };

// Cards are rank + suit letter ('10h'), plus the two jokers. 2 beats an ace, the jokers beat a 2.
export const RANKS = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2', 'SJ', 'BJ'];
const ACE = 11, SMALL = 13, BIG = 14;
export const rankOf = (c) => RANKS.indexOf(c === 'SJ' || c === 'BJ' ? c : c.slice(0, -1));
export const sortHand = (cards) => [...cards].sort((a, b) => rankOf(b) - rankOf(a) || (a < b ? -1 : 1));
export const deck = () => [...RANKS.slice(0, 13).flatMap(r => ['s', 'h', 'c', 'd'].map(s => r + s)), 'SJ', 'BJ'];
export function shuffle(random = Math.random) {
    const a = deck();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

export const BID_MS = 20000, PLAY_MS = 35000, GRACE_MS = 1500, NEXT_MS = 15000;
export const ROUND_CHOICES = [1, 3, 5, 8];
const BOT_NAMES = ['Wei', 'Lan'];
const BOT_COLORS = ['#5b7a8c', '#8a6a4c'];

// ── Reading a set of cards ────────────────────────────────────────
const groupsOf = (cards) => {
    const m = new Map();
    for (const c of cards) { const r = rankOf(c); m.set(r, [...(m.get(r) || []), c]); }
    return new Map([...m].sort((a, b) => a[0] - b[0]));
};
const isRun = (ranks) => ranks.at(-1) <= ACE && ranks.every((r, i) => !i || r === ranks[i - 1] + 1);

// { type, main, len } for a legal set, or null. `main` is the rank that gets compared.
export function classify(cards) {
    const n = cards?.length;
    if (!n) return null;
    const g = groupsOf(cards), ranks = [...g.keys()], size = (k) => ranks.filter(r => g.get(r).length === k);
    const got = (type, main, len = 1) => ({ type, main, len });
    if (ranks.length === 1 && n <= 4) return got(['single', 'pair', 'trio', 'bomb'][n - 1], ranks[0]);
    if (n === 2 && g.has(SMALL) && g.has(BIG)) return got('rocket', BIG);
    const four = size(4), trio = size(3), pairs = size(2);
    if (n === 4 && trio.length) return got('trio-single', trio[0]);
    if (n === 5 && trio.length && pairs.length) return got('trio-pair', trio[0]);
    if (n >= 5 && ranks.length === n && isRun(ranks)) return got('straight', ranks.at(-1), n);
    if (n >= 6 && pairs.length * 2 === n && isRun(ranks)) return got('pair-run', ranks.at(-1), pairs.length);
    if (n === 6 && four.length) return got('four-two', four[0]);
    if (n === 8 && four.length && pairs.length === 2) return got('four-pairs', four[0]);
    // Planes: two or more threes in a row, bare or each carrying one card or one pair.
    const threes = ranks.filter(r => r <= ACE && g.get(r).length >= 3);
    for (let len = Math.floor(n / 3); len >= 2; len--) {
        const wings = n - len * 3;
        if (wings !== 0 && wings !== len && wings !== len * 2) continue;
        for (let i = threes.length - len; i >= 0; i--) {
            const run = threes.slice(i, i + len);
            if (!isRun(run)) continue;
            if (!wings) return got('plane', run.at(-1), len);
            if (wings === len) return got('plane-single', run.at(-1), len);
            const rest = ranks.filter(r => !run.includes(r));
            if (run.every(r => g.get(r).length === 3) && rest.every(r => g.get(r).length % 2 === 0)) return got('plane-pair', run.at(-1), len);
        }
    }
    return null;
}
export function beats(a, b) {
    if (!a) return false;
    if (!b) return true;
    if (a.type === 'rocket') return true;
    if (b.type === 'rocket') return false;
    if (a.type === 'bomb' && b.type !== 'bomb') return true;
    return a.type === b.type && a.len === b.len && a.main > b.main;
}

// ── Hints: legal plays, the cheapest first, bombs and the rocket last ──
export function hints(hand, table = null) {
    const g = groupsOf(hand), ranks = [...g.keys()], out = [], seen = new Set();
    const take = (r, k) => g.get(r).slice(0, k);
    const add = (cards) => {
        const c = classify(cards), key = sortHand(cards).join();
        if (c && !seen.has(key) && beats(c, table)) { seen.add(key); out.push({ ...c, cards }); }
    };
    // Ranks with at least k cards. Whole groups come first so a pair or a bomb is not broken up for less.
    const having = (k, skip = []) => ranks.filter(r => g.get(r).length >= k && !skip.includes(r))
        .sort((a, b) => (g.get(a).length === 4) - (g.get(b).length === 4) || g.get(a).length - g.get(b).length || a - b);
    const wings = (k, count, skip) => {
        const r = having(k, skip).slice(0, k === 2 ? count : undefined);
        if (k === 2) return r.length === count ? r.flatMap(x => take(x, 2)) : null;
        const loose = r.flatMap(x => g.get(x)).slice(0, count);
        return loose.length === count ? loose : null;
    };
    const runs = (k, min, len) => {
        const list = [], ok = ranks.filter(r => r <= ACE && g.get(r).length >= k);
        for (let i = 0; i < ok.length; i++) for (let j = i + min; j <= ok.length; j++) {
            const run = ok.slice(i, j);
            if (!isRun(run)) break;
            if (!len || run.length === len) list.push(run);
        }
        return list;
    };
    const t = table?.type;
    const build = {
        single: () => having(1).forEach(r => add(take(r, 1))),
        pair: () => having(2).forEach(r => add(take(r, 2))),
        trio: () => having(3).forEach(r => add(take(r, 3))),
        'trio-single': () => having(3).forEach(r => { const w = wings(1, 1, [r]); if (w) add([...take(r, 3), ...w]); }),
        'trio-pair': () => having(3).forEach(r => { const w = wings(2, 1, [r]); if (w) add([...take(r, 3), ...w]); }),
        straight: () => runs(1, 5, table?.len).forEach(run => add(run.flatMap(r => take(r, 1)))),
        'pair-run': () => runs(2, 3, table?.len).forEach(run => add(run.flatMap(r => take(r, 2)))),
        plane: () => runs(3, 2, table?.len).forEach(run => add(run.flatMap(r => take(r, 3)))),
        'plane-single': () => runs(3, 2, table?.len).forEach(run => { const w = wings(1, run.length, run); if (w) add([...run.flatMap(r => take(r, 3)), ...w]); }),
        'plane-pair': () => runs(3, 2, table?.len).forEach(run => { const w = wings(2, run.length, run); if (w) add([...run.flatMap(r => take(r, 3)), ...w]); }),
        'four-two': () => having(4).forEach(r => { const w = wings(1, 2, [r]); if (w) add([...g.get(r), ...w]); }),
        'four-pairs': () => having(4).forEach(r => { const w = wings(2, 2, [r]); if (w) add([...g.get(r), ...w]); })
    };
    if (t && build[t]) build[t]();
    else if (!t) {
        // Leading: get rid of the lowest card in the biggest set it belongs to.
        const low = ranks[0], before = out.length;
        for (const k of ['plane-single', 'plane', 'pair-run', 'straight']) build[k]();
        const big = out.splice(before).filter(m => m.cards.some(c => rankOf(c) === low) && m.cards.every(c => g.get(rankOf(c)).length < 4)).sort((a, b) => b.cards.length - a.cards.length);
        seen.clear();
        out.push(...big.slice(0, 1));
        big.slice(0, 1).forEach(m => seen.add(sortHand(m.cards).join()));
        for (const k of ['trio-single', 'trio-pair', 'trio', 'pair', 'single']) if (low !== undefined && g.get(low).length >= { trio: 3, pair: 2, single: 1 }[k.split('-')[0]]) {
            const cards = take(low, { trio: 3, pair: 2, single: 1 }[k.split('-')[0]]);
            const w = k === 'trio-single' ? wings(1, 1, [low]) : k === 'trio-pair' ? wings(2, 1, [low]) : [];
            if (w && g.get(low).length < 4) add([...cards, ...w]);
        }
        build.pair(); build.single();
    }
    having(4).forEach(r => add(g.get(r)));
    if (g.has(SMALL) && g.has(BIG)) add(['SJ', 'BJ']);
    return out;
}

// ── Rooms ─────────────────────────────────────────────────────────
const person = (p) => ({ name: String(p?.name || 'Player').slice(0, 24), avatarEmoji: p?.avatarEmoji || null, photoURL: p?.photoURL || null, profileColor: p?.profileColor || null });
export const newRoom = ({ code, host, profile, now = Date.now() }) => ({
    g: 'landlord', code, status: 'lobby', hostId: host, order: [host], players: { [host]: person(profile) },
    settings: { rounds: 3 }, round: 0, totals: { [host]: 0 }, v: 1, createdAt: now
});
export function join(r, uid, profile) {
    const me = r.players[uid];
    if (me && !me.bot) return r;
    if (me) { // took a break: your seat was played by the computer, take it back
        const { bot, ...rest } = me;
        return { ...r, players: { ...r.players, [uid]: rest } };
    }
    if (r.status !== 'lobby') fail('This game has already started.');
    if (r.order.length >= 3) {
        // A friend is worth more than a computer player.
        const seat = r.order.find(u => r.players[u].bot);
        if (!seat) fail('This room already has three players.');
        return join(remove(r, seat), uid, profile);
    }
    return { ...r, order: [...r.order, uid], players: { ...r.players, [uid]: person(profile) }, totals: { ...r.totals, [uid]: 0 } };
}
function remove(r, uid) {
    const players = { ...r.players }, totals = { ...r.totals };
    delete players[uid]; delete totals[uid];
    const order = r.order.filter(u => u !== uid);
    return { ...r, order, players, totals, hostId: r.hostId === uid ? order.find(u => !players[u].bot) || null : r.hostId };
}
export function addBot(r, uid) {
    if (uid !== r.hostId || r.status !== 'lobby') fail('Only the host can add computer players.');
    if (r.order.length >= 3) fail('All three seats are taken.');
    const i = r.players['bot-1'] ? 1 : 0, id = `bot-${i + 1}`;
    return { ...r, order: [...r.order, id], players: { ...r.players, [id]: { name: BOT_NAMES[i], avatarEmoji: 'g:robot', profileColor: { type: 'solid', c1: BOT_COLORS[i] }, bot: true } }, totals: { ...r.totals, [id]: 0 } };
}
export function kick(r, by, uid) {
    if (by !== r.hostId || by === uid) fail('Only the host can remove players.');
    if (r.status !== 'lobby') fail('You can remove players before the game starts.');
    return remove(r, uid);
}
export function leave(r, uid) {
    if (!r.players[uid]) return r;
    if (r.status === 'lobby' || r.status === 'finished') return remove(r, uid);
    const players = { ...r.players, [uid]: { ...r.players[uid], bot: true } };
    const next = r.order.find(u => !players[u].bot) || null;
    return { ...r, players, hostId: r.hostId === uid ? next : r.hostId, ...(next ? {} : { status: 'finished', finishedAt: 0, ranked: ranking(r) }) };
}
export function setRounds(r, uid, rounds) {
    if (uid !== r.hostId || r.status !== 'lobby') fail('Only the host can change this.');
    return ROUND_CHOICES.includes(rounds) ? { ...r, settings: { ...r.settings, rounds } } : r;
}

// ── Playing ───────────────────────────────────────────────────────
// `cards` is a shuffled deck made by the caller, so showing a move early gives the same deal.
function deal(r, cards, now, first) {
    const hands = Object.fromEntries(r.order.map((u, i) => [u, sortHand(cards.slice(i * 17, i * 17 + 17))]));
    return { ...r, status: 'playing', phase: 'bid', hands, kitty: sortHand(cards.slice(51)), bid: 0, bidder: null, bids: {}, turn: first, landlord: null, table: null, passes: 0, mult: 1, last: {}, plays: {}, turnAt: now, deal: (r.deal || 0) + 1 };
}
export function start(r, uid, cards, now = Date.now()) {
    if (uid !== r.hostId) fail('Only the host can start.');
    if (r.status !== 'lobby') fail('This game has already started.');
    if (r.order.length !== 3) fail('Landlord needs exactly three players.');
    return deal({ ...r, round: 1, results: [], totals: Object.fromEntries(r.order.map(u => [u, 0])) }, cards, now, r.order[rankOf(cards[0]) % 3]);
}
const after = (r, uid) => r.order[(r.order.indexOf(uid) + 1) % 3];
export function bid(r, uid, value, cards, now = Date.now()) {
    if (r.phase !== 'bid' || r.status !== 'playing' || r.turn !== uid) fail('It is not your turn to bid.');
    if (value !== 0 && !(value > r.bid && value <= 3 && Number.isInteger(value))) fail('Bid higher than the last bid, or pass.');
    const bids = { ...r.bids, [uid]: value }, best = value || r.bid, bidder = value ? uid : r.bidder;
    if (value !== 3 && Object.keys(bids).length < 3) return { ...r, bids, bid: best, bidder, turn: after(r, uid), turnAt: now };
    if (!bidder) return deal(r, cards, now, after(r, uid)); // nobody wanted it: new cards
    return { ...r, phase: 'play', bids, bid: best, bidder, landlord: bidder, turn: bidder, turnAt: now, last: {}, hands: { ...r.hands, [bidder]: sortHand([...r.hands[bidder], ...r.kitty]) } };
}
export function play(r, uid, cards, now = Date.now()) {
    if (r.phase !== 'play' || r.status !== 'playing' || r.turn !== uid) fail('It is not your turn.');
    const hand = r.hands[uid];
    if (!cards.length || new Set(cards).size !== cards.length || cards.some(c => !hand.includes(c))) fail('Choose cards from your hand first.');
    const move = classify(cards);
    if (!move) fail('Those cards do not go together.');
    if (!beats(move, r.table)) fail('That does not beat the cards on the table.');
    const left = hand.filter(c => !cards.includes(c)), big = move.type === 'bomb' || move.type === 'rocket';
    const next = {
        ...r, hands: { ...r.hands, [uid]: left }, mult: r.mult * (big ? 2 : 1), plays: { ...r.plays, [uid]: (r.plays[uid] || 0) + 1 },
        table: { ...move, uid, cards: sortHand(cards) }, passes: 0, turn: after(r, uid), turnAt: now,
        last: { ...(r.table ? r.last : {}), [uid]: { cards: sortHand(cards), type: move.type } }
    };
    return left.length ? next : finishRound(next, uid, now);
}
export function pass(r, uid, now = Date.now()) {
    if (r.phase !== 'play' || r.status !== 'playing' || r.turn !== uid) fail('It is not your turn.');
    if (!r.table) fail('You lead this trick, so you have to play something.');
    const last = { ...r.last, [uid]: { pass: true } };
    if (r.passes + 1 >= 2) return { ...r, last, passes: 0, table: null, turn: r.table.uid, turnAt: now };
    return { ...r, last, passes: r.passes + 1, turn: after(r, uid), turnAt: now };
}
function finishRound(r, uid, now) {
    const won = uid === r.landlord, farmers = r.order.filter(u => u !== r.landlord);
    // Spring: one side never got a real chance to play. It doubles the round.
    const spring = won ? farmers.every(u => !r.plays[u]) : r.plays[r.landlord] === 1;
    const mult = r.mult * (spring ? 2 : 1), stake = r.bid * mult;
    const delta = Object.fromEntries(r.order.map(u => [u, u === r.landlord ? (won ? 2 : -2) * stake : (won ? -1 : 1) * stake]));
    const totals = Object.fromEntries(r.order.map(u => [u, (r.totals[u] || 0) + delta[u]]));
    const results = [...(r.results || []), { landlord: r.landlord, won, spring, bid: r.bid, mult, delta }];
    const done = r.round >= r.settings.rounds, next = { ...r, mult, totals, results, phase: 'end', turn: null, turnAt: now, status: done ? 'finished' : 'round-end' };
    return done ? { ...next, finishedAt: now, ranked: ranking(next) } : next;
}
export const ranking = (r) => [...r.order].sort((a, b) => (r.totals[b] || 0) - (r.totals[a] || 0));
export function nextRound(r, cards, now = Date.now()) {
    if (r.status !== 'round-end') fail('The next round has already started.');
    return deal({ ...r, round: r.round + 1 }, cards, now, after(r, r.landlord));
}
export function rematch(r, uid) {
    if (uid !== r.hostId || r.status !== 'finished') fail('Only the host can start again.');
    const keep = ['g', 'code', 'hostId', 'order', 'players', 'settings', 'v', 'createdAt', 'deal'];
    return { ...Object.fromEntries(keep.filter(k => r[k] !== undefined).map(k => [k, r[k]])), status: 'lobby', round: 0, totals: Object.fromEntries(r.order.map(u => [u, 0])) };
}
// The clock ran out. Anyone's browser may call this, so it checks the time itself.
export function timeout(r, uid, cards, now = Date.now()) {
    if (r.status !== 'playing' || r.turn !== uid || now - r.turnAt < (r.phase === 'bid' ? BID_MS : PLAY_MS)) { const e = new RuleError('Still thinking.'); e.quiet = true; throw e; }
    if (r.phase === 'bid') return bid(r, uid, 0, cards, now);
    return r.table ? pass(r, uid, now) : play(r, uid, [r.hands[uid].at(-1)], now);
}

// ── Computer players ──────────────────────────────────────────────
export function botMove(r, cards, now = Date.now()) {
    const uid = r.turn, hand = r.hands?.[uid];
    if (r.status !== 'playing' || !r.players[uid]?.bot) { const e = new RuleError('Not a computer turn.'); e.quiet = true; throw e; }
    const g = groupsOf(hand);
    if (r.phase === 'bid') {
        let power = (g.get(12)?.length || 0) * 2 + (g.get(ACE)?.length || 0) + (g.has(BIG) ? 4 : 0) + (g.has(SMALL) ? 3 : 0);
        for (const cardsOf of g.values()) if (cardsOf.length === 4) power += 5;
        const want = power >= 12 ? 3 : power >= 9 ? 2 : power >= 7 ? 1 : 0;
        return bid(r, uid, want > r.bid ? want : 0, cards, now);
    }
    const all = hints(hand, r.table), small = all.filter(m => m.type !== 'bomb' && m.type !== 'rocket');
    const winner = all.find(m => m.cards.length === hand.length);
    if (winner) return play(r, uid, winner.cards, now);
    if (!r.table) return play(r, uid, (small[0] || all[0]).cards, now);
    const friend = uid !== r.landlord && r.table.uid !== r.landlord;
    const danger = Math.min(...r.order.filter(u => (u === r.landlord) !== (uid === r.landlord)).map(u => r.hands[u].length)) <= 4;
    const pick = friend ? small.find(m => m.main <= 7 && m.cards.length <= 2) : small[0] || (danger ? all[0] : null);
    // Do not waste a joker or a 2 on a small card early on.
    if (!pick || (!friend && !danger && pick.main >= 12 && r.table.main <= 7 && hand.length > 8)) return pass(r, uid, now);
    return play(r, uid, pick.cards, now);
}

// ── Shards for a finished match ───────────────────────────────────
export function payout(r, uid) {
    const people = r.order.filter(u => !r.players[u].bot).length;
    if (people < 2) return { lines: [], total: 0, why: 'Play with at least one friend to earn shards.' };
    const won = r.results.filter(x => (uid === x.landlord) === x.won), lines = [{ label: 'Finished the match', amount: Math.min(6, 2 + r.results.length) }];
    if (won.length) lines.push({ label: `Won ${won.length} ${won.length === 1 ? 'round' : 'rounds'}`, amount: Math.min(8, won.length * 2) });
    const lord = won.filter(x => x.landlord === uid).length;
    if (lord) lines.push({ label: 'Won as landlord', amount: Math.min(4, lord) });
    if (r.ranked[0] === uid && r.results.length >= 3) lines.push({ label: 'First place', amount: 4 });
    return { lines, total: Math.min(25, lines.reduce((s, l) => s + l.amount, 0)) };
}
