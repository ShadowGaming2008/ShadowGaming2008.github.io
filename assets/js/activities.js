// The games that can run as activities inside the chat app.
// Each game page reads ?embed=1, ?host=1 and ?join=CODE, and posts
// {source:'gamehub-activity', type:'room'|'players'|'left', ...} to its parent.

export const GAMES = {
    dutch: {
        id: 'dutch',
        name: 'Dutch',
        url: 'dutch.html',
        art: 'assets/img/dutch-cover-v2.webp',
        icon: 'assets/img/dutch-icon-v2.svg',
        glyph: 'cards',
        players: '2–6 players',
        length: '10–20 min',
        blurb: 'Remember your hidden cards, swap smart and call Dutch when your hand is the lowest.'
    },
    diceup: {
        id: 'diceup',
        name: 'DiceUp',
        url: 'games/diceup/index.html',
        art: 'assets/img/diceup-cover-v2.webp',
        icon: 'assets/img/diceup-icon-v2.png',
        glyph: 'dice',
        players: '2–6 players',
        length: '30–60 min',
        blurb: 'Roll, buy up the board, build hotels and trade your way to the last fortune standing.'
    }
};

export function gameUrl(gameId, { join, host } = {}) {
    const g = GAMES[gameId];
    if (!g) return null;
    const u = new URL(g.url, location.href);
    u.searchParams.set('embed', '1');
    if (join) u.searchParams.set('join', join);
    if (host) u.searchParams.set('host', '1');
    return u.toString();
}

export function standaloneUrl(gameId, { join } = {}) {
    const g = GAMES[gameId];
    if (!g) return null;
    const u = new URL(g.url, location.href);
    if (join) u.searchParams.set('join', join);
    return u.toString();
}

export const STATUS_LABEL = {
    lobby: 'In the lobby',
    playing: 'Playing',
    'round-end': 'Between rounds',
    finished: 'Game over'
};
