import { __seed } from './fb-firestore.js?v=2';
import { __seed as seedRt } from './fb-database.js';
const n = Math.min(6, Math.max(2, Number(new URLSearchParams(location.search).get('n')) || 6));
const names = ['Alex', 'Maya', 'Leo', 'Fay', 'Sam', 'Noor'];
const glyphs = ['g:fox', 'g:frog', 'g:bear', 'g:owl', null, 'g:cat'];
const ids = ['me', 'maya', 'leo', 'fay', 'sam', 'noor'].slice(0, n);
const players = {};
ids.forEach((id, i) => { players[id] = { name: names[i], ready: true, cards: [], score: 0, peeked: false, cardSkin: i === 2 ? 'crimson' : 'classic', avatarEmoji: glyphs[i], photoURL: null }; });
__seed('rooms/PREV', { code: 'PREV', gameType: 'dutch', status: 'LOBBY', hostId: 'me', players, turnOrder: ids, currentTurnIdx: 0, deck: [], discard: [], stateVersion: 1, roundNumber: 0, createdAt: Date.now() });
ids.forEach(id => seedRt(`presence/PREV/${id}`, { joinedAt: Date.now() }));
__seed('users/me', { username: 'Alex', avatarEmoji: 'g:fox', stats: { xp: 5200, wins: 4, games: 11 }, tokens: 3 });
if (new URLSearchParams(location.search).get('view') !== 'home' && !new URLSearchParams(location.search).get('join')) { const u = new URL(location.href); u.searchParams.set('join', 'PREV'); history.replaceState(null, '', u); }
