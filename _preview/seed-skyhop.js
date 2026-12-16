// Sample Skyhop rooms: ?v=lobby | fly | end | done, n=players (1-6). No v = the home screen.
import * as E from '/games/skyhop/engine.js';
import { __seed } from './fb-firestore.js';
import { __seed as seedRt } from './fb-database.js';
const q = new URLSearchParams(location.search), v = q.get('v'), n = +(q.get('n') || 4), code = 'SWIFT', t = Date.now();
const P = [['me', 'Alex', 'g:fox'], ['maya', 'Maya', 'g:frog'], ['leo', 'Leo', 'g:cat'], ['noor', 'Noor', 'g:owl'], ['sam', 'Sam', 'g:bear'], ['ivy', 'Christophernicus', 'g:fox']].slice(0, n);
__seed('users/me', { username: 'Alex', avatarEmoji: 'g:fox' });
sessionStorage.removeItem('skyhop.room');
seedRt('.info/connected', true);
if (v) {
    let r = E.newRoom({ code, host: 'me', profile: { name: 'Alex', avatarEmoji: 'g:fox' }, now: t });
    for (const [u, name, avatarEmoji] of P.slice(1)) r = E.join(r, u, { name, avatarEmoji });
    const round = () => r.order.forEach((u, i) => { r = E.land(r, u, r.round, [14, 22, 9, 31, 3, 12][(i + r.round) % 6], t); });
    if (v !== 'lobby') { r = E.start(r, 'me', 77, t); if (v === 'end' || v === 'done') round(); if (v === 'done') { r = E.nextRound(r, 78, t); round(); r = E.nextRound(r, 79, t); round(); } }
    __seed(`rooms/${code}`, r);
    for (const [u] of P) seedRt(`presence/${code}/${u}`, { on: 1 });
    // Rivals that fly by themselves, so a race can be looked at alone.
    if (v === 'fly') P.slice(1).forEach(([u], i) => {
        const course = E.makeCourse(77), b = E.newBird(); let wait = 0;
        const go = setInterval(() => {
            const due = Math.floor((Date.now() - r.startAt) / 1000 / E.STEP);
            while (b.tick < due && !b.dead) {
                const g = course(b.passed), f = wait-- <= 0 && b.y > g.mid + 22 - i * 5; if (f) wait = 9;
                E.step(b, f, course);
                if (b.passed >= 4 + i * 5) b.dead = true;
                if (f || b.dead) seedRt(`presence/${code}/${u}`, { on: 1, r: 1, m: [b.tick, b.y, b.vy, b.dead ? 1 : 0], s: E.scoreOf(b) });
            }
            if (b.dead) clearInterval(go);
        }, 50);
    });
    sessionStorage.setItem('skyhop.room', code);
}
window.__E = E;
