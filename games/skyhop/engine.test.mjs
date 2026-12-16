// node games/skyhop/engine.test.mjs
import assert from 'node:assert/strict';
import * as E from './engine.js';
// A simple pilot: flap when below the next gap's middle. Shows that every course can be flown.
const pilot = (seed, slop = 0) => {
    const course = E.makeCourse(seed), b = E.newBird(), flaps = [], r = E.rng(seed + 1); let wait = 0;
    while (!b.dead && b.tick < E.MAX_TICKS) {
        const g = course(b.passed), aim = g.mid + 24 + (r() - .5) * slop;
        const f = wait-- <= 0 && b.y > aim;
        if (f) { flaps.push(b.tick); wait = 9; }
        E.step(b, f, course);
    }
    return { b, flaps };
};
const far = [];
for (let s = 1; s <= 300; s++) {
    const { b, flaps } = pilot(s);
    far.push(b.passed);
    assert.equal(E.scoreOf(E.replay(s, flaps)), E.scoreOf(b), 'a replay gives the same score');
}
far.sort((a, b) => a - b);
assert(far[30] >= 45, `most courses can be flown (${far[30]})`);
const idle = E.replay(5, []); assert(idle.dead && idle.passed === 0);

const seeds = [3, 4]; let t = 1000, r = E.newRoom({ code: 'ABCDE', host: 'a', profile: { name: 'A' }, now: t });
for (const u of ['b', 'c', 'd', 'e', 'f']) r = E.join(r, u, { name: u });
assert.throws(() => E.join(r, 'g', {}), /full/);
assert.equal(new Set(r.order.map(u => r.players[u].color)).size, 6);
assert.throws(() => E.start(r, 'b', 1, t), /host/);
r = E.setRounds(r, 'a', 3); r = E.start(r, 'a', 9, t);
for (let round = 1; round <= 3; round++) {
    r.order.filter(u => !r.players[u].left).forEach((u, i) => { r = E.land(r, u, round, 10 + i, t); });
    if (round === 1) { r = E.nextRound(r, 2, t); r = E.leave(r, 'f', t); assert.equal(r.status, 'playing'); }
    else if (round === 2) r = E.nextRound(r, 3, t);
}
assert.equal(r.status, 'finished'); assert.equal(E.ranking(r)[0], 'e');
assert.throws(() => E.land(r, 'a', 3, 5, t));
assert(E.payout(r, 'e').total > E.payout(r, 'a').total);
assert(!JSON.stringify(r).includes('undefined'));
r = E.rematch(r, 'a'); assert.equal(r.order.length, 5);
let solo = E.start(E.newRoom({ code: 'X', host: 'a', profile: {} }), 'a', 1, t);
assert.throws(() => E.timeUp(solo, t + 1000)); solo = E.timeUp(solo, t + E.COUNTDOWN_MS + E.ROUND_MS + 1); assert.equal(solo.status, 'round-end');
console.log(`Skyhop: 300 courses flown, half of them past chimney ${far[150]}. All checks passed.`);
