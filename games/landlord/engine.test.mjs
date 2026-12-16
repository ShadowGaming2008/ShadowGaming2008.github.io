// node games/landlord/engine.test.mjs
import assert from 'node:assert/strict';
import * as E from './engine.js';
const kind = (s) => { const c = E.classify(s.split(' ')); return c && `${c.type}/${E.RANKS[c.main]}/${c.len}`; };
const is = (s, k) => assert.equal(kind(s), k, s);
is('3s', 'single/3/1'); is('3s 3h', 'pair/3/1'); is('3s 4h', null); is('9s 9h 9c', 'trio/9/1'); is('SJ BJ', 'rocket/BJ/1');
is('9s 9h 9c 3d', 'trio-single/9/1'); is('9s 9h 9c 3d 3s', 'trio-pair/9/1'); is('9s 9h 9c 3d 4s', null);
is('3s 4s 5h 6s 7s', 'straight/7/5'); is('10s Js Qh Ks As', 'straight/A/5'); is('Js Qh Ks As 2s', null); is('3s 4s 5h 6s', null);
is('3s 3h 4s 4h 5s 5h', 'pair-run/5/3'); is('3s 3h 4s 4h', null); is('Ks Kh As Ah 2s 2h', null);
is('3s 3h 3c 4s 4h 4c', 'plane/4/2'); is('3s 3h 3c 4s 4h 4c 9s Kd', 'plane-single/4/2'); is('3s 3h 3c 4s 4h 4c 9s 9d Kd Kc', 'plane-pair/4/2');
is('3s 3h 3c 4s 4h 4c 9s 9d Kd Qc', null); is('As Ah Ac 2s 2h 2c', null); is('3s 3h 3c 4s 4h 4c 5s 5h 5c 6s 6h 6c', 'plane/6/4');
is('3s 3h 3c 4s 4h 4c 5s 5h 5c 7s 7h 7c', 'plane-single/5/3');
is('8s 8h 8c 8d', 'bomb/8/1'); is('8s 8h 8c 8d 3s 4s', 'four-two/8/1'); is('8s 8h 8c 8d 3s 3h', 'four-two/8/1'); is('8s 8h 8c 8d 3s 3h 4s 4h', 'four-pairs/8/1');
const B = (a, b) => E.beats(E.classify(a.split(' ')), E.classify(b.split(' ')));
assert(B('2s', 'As')); assert(B('BJ', 'SJ')); assert(!B('4s 4h', '3s')); assert(B('3s 3h 3c 3d', '2s 2h')); assert(!B('3s 3h 3c 3d', '4s 4h 4c 4d')); assert(B('SJ BJ', '2s 2h 2c 2d'));
assert(!B('4s 5s 6s 7s 8s 9s', '3s 4s 5s 6s 7s')); assert(!B('8s 8h 8c 8d 3s 4s', '7s 7h 7c 7d'));
// Hints find the answer to every kind of play.
const h = (hand, table) => E.hints(hand.split(' '), table && E.classify(table.split(' '))).map(m => E.sortHand(m.cards).join(' '));
assert.deepEqual(h('5s 9s 9h 9c Kd', '4s 4h 4c 3d'), ['9s 9c 9h 5s'].map(x => E.sortHand(x.split(' ')).join(' ')));
assert(h('5s 5h 9s 9h 9c Kd', '4s 4h 4c 3d 3h').length === 1); assert(h('3s 4s 5s', '6s').length === 0);

// Whole matches played by computer players: 54 cards always, zero-sum scores, always ends.
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
let landlordWins = 0, rounds = 0, longest = 0;
for (let m = 0; m < 400; m++) {
    let r = E.newRoom({ code: 'TEST1', host: 'a', profile: { name: 'A' }, now: 0 });
    r = E.addBot(E.addBot(r, 'a'), 'a'); r.players.a.bot = true;
    r = E.start(r, 'a', E.shuffle(rnd), 0);
    for (let moves = 0; r.status !== 'finished'; moves++) {
        assert(moves < 2000, 'match never ends');
        longest = Math.max(longest, moves);
        if (r.status === 'round-end') { r = E.nextRound(r, E.shuffle(rnd), 0); continue; }
        const before = JSON.stringify(r);
        const n = E.botMove(r, E.shuffle(rnd), 0);
        assert.equal(JSON.stringify(r), before, 'rules must not change their input');
        assert(!JSON.stringify(n).includes('undefined'));
        r = n;
        const held = Object.values(r.hands).flat().length;
        assert(new Set(Object.values(r.hands).flat()).size === held);
        if (r.phase === 'bid') assert.equal(held + r.kitty.length, 54);
    }
    assert.equal(Object.values(r.totals).reduce((a, b) => a + b, 0), 0);
    rounds += r.results.length; landlordWins += r.results.filter(x => x.won).length;
}
// Leaving hands the seat to the computer, and coming back takes it over again.
let r = E.start(E.join(E.join(E.newRoom({ code: 'X', host: 'a', profile: {} }), 'b', {}), 'c', {}), 'a', E.shuffle(rnd), 0);
assert.throws(() => E.join(r, 'd', {}), /already started/);
let q = E.leave(r, 'a'); assert(q.players.a.bot && q.hostId === 'b'); q = E.join(q, 'a', {}); assert(!q.players.a.bot);
assert.throws(() => E.timeout(r, r.turn, E.shuffle(rnd), 10), /thinking/);
assert.equal(E.payout({ ...r, results: [], ranked: ['a'], players: { a: {}, b: { bot: true }, c: { bot: true } } }, 'a').total, 0);
console.log(`Landlord: ${rounds} rounds played, landlord won ${Math.round(landlordWins / rounds * 100)}%, longest match ${longest} moves. All checks passed.`);
