// Skyhop rules: the course, the flight and the match. No browser or Firebase code.
// Everyone's flight runs on the same fixed steps, so a list of flaps always replays the same way.
export class RuleError extends Error { name = 'RuleError'; }
const fail = (m, quiet) => { const e = new RuleError(m); e.quiet = !!quiet; throw e; };

export const STEP = 1 / 120, HEIGHT = 600, GROUND = 556, RADIUS = 12, HALF_WIDTH = 30;
const GRAVITY = 1150, FLAP = -350, MAX_FALL = 520, FIRST_GATE = 620;
export const COUNTDOWN_MS = 3600, ROUND_MS = 150000, NEXT_MS = 7000;
export const MAX_TICKS = Math.round((ROUND_MS - 5000) / 1000 / STEP);
export const ROUND_CHOICES = [1, 3, 5];
export const COLORS = ['#f3c765', '#e2705a', '#6fb7c9', '#8fbf7a', '#c79ad0', '#f1efe4'];

export function rng(seed) {
    let a = (seed >>> 0) || 1;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, a | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
// Chimney i: where it stands, the middle and height of its gap, and the seed in some of them.
// Gaps get tighter and the town goes by faster over the first 45 chimneys.
export function makeCourse(seed) {
    const random = rng(seed), gates = [];
    return (i) => {
        while (gates.length <= i) {
            const n = gates.length, prev = gates[n - 1], hard = Math.min(1, n / 45), gap = 188 - 48 * hard;
            const low = 70 + gap / 2, high = GROUND - 60 - gap / 2, swing = 110 + 70 * hard;
            let mid = prev ? prev.mid + (random() * 2 - 1) * swing : 300;
            mid = Math.round(Math.max(low, Math.min(high, mid)));
            gates.push({ x: prev ? prev.x + 262 - 12 * hard : FIRST_GATE, mid, gap, seed: n % 3 === 2 ? Math.round(mid + (random() < .5 ? -1 : 1) * gap * .24) : null });
        }
        return gates[i];
    };
}
export const speedAt = (passed) => 168 + 62 * Math.min(1, passed / 45);
export const newBird = () => ({ tick: 0, x: 0, y: 270, vy: 0, passed: 0, seeds: 0, dead: false });
export const scoreOf = (b) => b.passed + b.seeds;
// Moves a bird one step. `course` is null for a rival, whose own browser decides about crashes.
export function step(b, flap, course) {
    b.tick++;
    b.vy = flap ? FLAP : Math.min(MAX_FALL, b.vy + GRAVITY * STEP);
    b.y = Math.max(RADIUS, b.y + b.vy * STEP);
    b.x += speedAt(b.passed) * STEP;
    let event = null;
    if (course) {
        const g = course(b.passed), dx = g.x - b.x;
        if (Math.abs(dx) < HALF_WIDTH + RADIUS * .7 && Math.abs(b.y - g.mid) > g.gap / 2 - RADIUS) { b.dead = true; return 'crash'; }
        if (g.seed !== null && !b.took && Math.abs(dx) < 16 && Math.abs(b.y - g.seed) < 30) { b.took = true; b.seeds++; event = 'seed'; }
        if (dx < -(HALF_WIDTH + RADIUS * .7)) { b.passed++; b.took = false; event = 'gate'; }
        if (b.y > GROUND - RADIUS) { b.dead = true; return 'crash'; }
    }
    return event;
}
export function replay(seed, flaps, onFlap) {
    const course = makeCourse(seed), b = newBird(), list = new Set(flaps), last = Math.max(0, ...flaps) + 2400;
    while (!b.dead && b.tick < Math.min(MAX_TICKS, last)) { const f = list.has(b.tick); step(b, f, course); if (f) onFlap?.(b); }
    return b;
}

// ── Rooms ─────────────────────────────────────────────────────────
const person = (p, color) => ({ name: String(p?.name || 'Player').slice(0, 24), avatarEmoji: p?.avatarEmoji || null, photoURL: p?.photoURL || null, profileColor: p?.profileColor || null, color, scores: [] });
export const newRoom = ({ code, host, profile, now = Date.now() }) => ({ g: 'skyhop', code, status: 'lobby', hostId: host, order: [host], players: { [host]: person(profile, COLORS[0]) }, settings: { rounds: 3 }, round: 0, v: 1, createdAt: now });
export function join(r, uid, profile) {
    if (r.players[uid]) return r.players[uid].left ? { ...r, players: { ...r.players, [uid]: { ...r.players[uid], left: false } } } : r;
    if (r.status !== 'lobby') fail('This race has already started.');
    if (r.order.length >= 6) fail('This room is full.');
    const used = r.order.map(u => r.players[u].color);
    return { ...r, order: [...r.order, uid], players: { ...r.players, [uid]: person(profile, COLORS.find(c => !used.includes(c)) || COLORS[5]) } };
}
export function setRounds(r, uid, rounds) {
    if (uid !== r.hostId || r.status !== 'lobby') fail('Only the host can change this.');
    return ROUND_CHOICES.includes(rounds) ? { ...r, settings: { rounds } } : r;
}
const remove = (r, uid) => {
    const players = { ...r.players }; delete players[uid];
    const order = r.order.filter(u => u !== uid);
    return { ...r, players, order, hostId: r.hostId === uid ? order[0] || null : r.hostId };
};
export function kick(r, by, uid) {
    if (by !== r.hostId || by === uid) fail('Only the host can remove players.');
    if (r.status !== 'lobby') fail('You can remove players before the race starts.');
    return remove(r, uid);
}
export function leave(r, uid, now = Date.now()) {
    if (!r.players[uid]) return r;
    if (r.status === 'lobby' || r.status === 'finished') return remove(r, uid);
    const players = { ...r.players, [uid]: { ...r.players[uid], left: true } };
    return settle({ ...r, players, hostId: r.hostId === uid ? r.order.find(u => !players[u].left) || uid : r.hostId }, now);
}
const fly = (r, seed, now) => ({ ...r, status: 'playing', seed: seed >>> 0, startAt: now + COUNTDOWN_MS, flown: {} });
export function start(r, uid, seed, now = Date.now()) {
    if (uid !== r.hostId) fail('Only the host can start.');
    if (r.status !== 'lobby') fail('This race has already started.');
    return fly({ ...r, round: 1, players: Object.fromEntries(r.order.map(u => [u, { ...r.players[u], scores: [] }])) }, seed, now);
}
// One finished flight. The round ends when everybody has landed.
export function land(r, uid, round, score, now = Date.now()) {
    if (r.status !== 'playing' || r.round !== round || uid in r.flown) fail('This flight is already counted.', true);
    if (!Number.isInteger(score) || score < 0 || score > 2000) fail('That score does not look right.');
    return settle({ ...r, flown: { ...r.flown, [uid]: score } }, now);
}
export function timeUp(r, now = Date.now()) {
    if (r.status !== 'playing' || now < r.startAt + ROUND_MS) fail('Still flying.', true);
    return settle({ ...r, flown: { ...Object.fromEntries(r.order.map(u => [u, 0])), ...r.flown } }, now);
}
function settle(r, now) {
    if (r.status !== 'playing' || r.order.some(u => !(u in r.flown) && !r.players[u].left)) return r;
    const players = Object.fromEntries(r.order.map(u => [u, { ...r.players[u], scores: [...r.players[u].scores, r.flown[u] || 0] }]));
    const done = r.round >= r.settings.rounds || r.order.every(u => players[u].left);
    return { ...r, players, status: done ? 'finished' : 'round-end', ...(done ? { finishedAt: now } : { nextAt: now + NEXT_MS }) };
}
export function nextRound(r, seed, now = Date.now()) {
    if (r.status !== 'round-end') fail('The next round has already started.', true);
    return fly({ ...r, round: r.round + 1 }, seed, now);
}
export function rematch(r, uid) {
    if (uid !== r.hostId || r.status !== 'finished') fail('Only the host can start again.');
    const here = r.order.filter(u => !r.players[u].left);
    return { g: r.g, code: r.code, status: 'lobby', hostId: r.hostId, order: here, players: Object.fromEntries(here.map(u => [u, { ...r.players[u], scores: [] }])), settings: r.settings, round: 0, v: r.v, createdAt: r.createdAt };
}
export const total = (r, u) => (r.players[u]?.scores || []).reduce((a, b) => a + b, 0);
export const ranking = (r) => [...r.order].sort((a, b) => total(r, b) - total(r, a));

export function payout(r, uid) {
    const best = Math.max(0, ...(r.players[uid]?.scores || [])), mine = total(r, uid), others = r.order.filter(u => u !== uid);
    if (best < 5) return { lines: [], total: 0, why: 'Pass five chimneys in one flight to earn shards.' };
    const lines = [{ label: 'Finished the race', amount: 2 }];
    if (best >= 10) lines.push({ label: `Best flight ${best}`, amount: best >= 40 ? 5 : best >= 20 ? 3 : 1 });
    const beaten = others.filter(u => total(r, u) < mine).length;
    if (beaten) lines.push({ label: `Beat ${beaten} ${beaten === 1 ? 'player' : 'players'}`, amount: beaten * 2 });
    if (others.length && beaten === others.length) lines.push({ label: 'First place', amount: 3 });
    return { lines, total: Math.min(25, lines.reduce((s, l) => s + l.amount, 0)) };
}
