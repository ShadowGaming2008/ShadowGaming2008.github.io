// Sample Landlord rooms: ?v=lobby | bid | play | end | done. No v = the home screen.
import * as E from '/games/landlord/engine.js';
import { __seed } from './fb-firestore.js';
import { __seed as seedRt } from './fb-database.js';
let s = 11; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
const v = new URLSearchParams(location.search).get('v'), code = 'MANGO';
const P = { me: { name: 'Alex', avatarEmoji: 'g:fox' }, maya: { name: 'Maya', avatarEmoji: 'g:frog' }, leo: { name: 'Leo', avatarEmoji: 'g:cat' } };
__seed('users/me', { username: 'Alex', avatarEmoji: 'g:fox' });
sessionStorage.removeItem('landlord.room');
seedRt('.info/connected', true);
if (v) {
    let r = E.newRoom({ code, host: 'me', profile: P.me });
    if (v === 'bots') r = E.addBot(E.addBot(r, 'me'), 'me');
    else { r = E.join(r, 'maya', P.maya); if (v !== 'lobby') r = E.join(r, 'leo', P.leo); }
    const t = () => Date.now(), auto = (stop) => {
        for (let i = 0; i < 900 && !stop(r); i++) {
            if (r.status === 'round-end') { r = E.nextRound(r, E.shuffle(rnd), t()); continue; }
            const u = r.turn; r = { ...r, players: { ...r.players, [u]: { ...r.players[u], bot: true } } };
            r = E.botMove(r, E.shuffle(rnd), t());
            const { bot, ...p } = r.players[u]; r = { ...r, players: { ...r.players, [u]: p } };
        }
    };
    if (v === 'bots') r = E.start(r, 'me', E.shuffle(rnd), t());
    else if (v !== 'lobby') {
        r = E.start(r, 'me', E.shuffle(rnd), t());
        if (v === 'bid') auto(x => x.turn === 'me');
        if (v === 'play') auto(x => x.phase === 'play' && x.turn === 'me' && x.table && Object.keys(x.plays).length > 1);
        if (v === 'other') auto(x => x.phase === 'play' && x.turn === 'maya' && x.last.me?.cards);
        if (v === 'lord') auto(x => x.phase === 'play' && x.turn === 'me' && x.landlord === 'me');
        if (v === 'end') auto(x => x.status === 'round-end');
        if (v === 'done') auto(x => x.status === 'finished');
    }
    __seed(`rooms/${code}`, r);
    for (const u of Object.keys(P)) seedRt(`presence/${code}/${u}`, { on: 1 });
    sessionStorage.setItem('landlord.room', code);
}
