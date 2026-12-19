// Original, two-ended illustrations for the Landlord deck.
import { GAME_ART } from './art-config.js?v=2';
const suitPaths = {
    s: 'M0-12C-3-7-11-4-11 3c0 5 6 8 10 3-1 4-2 6-5 8h12c-3-2-4-4-5-8 4 5 10 2 10-3C11-4 3-7 0-12Z',
    h: 'M0 12C-3 8-12 2-12-4c0-7 8-10 12-3 4-7 12-4 12 3C12 2 3 8 0 12Z',
    c: 'M-3 4c-7 5-12-1-9-7 2-4 6-5 9-3-3-5 0-9 3-9s6 4 3 9c3-2 7-1 9 3 3 6-2 12-9 7 0 5 2 7 4 9H-7c2-2 4-4 4-9Z',
    d: 'M0-13C3-7 7-3 11 0 7 3 3 7 0 13-3 7-7 3-11 0c4-3 8-7 11-13Z'
};
const pip = (s, x, y, size, turn = false) =>
    '<g transform="translate(' + x + ' ' + y + ') rotate(' + (turn ? 180 : 0) + ') scale(' + size / 24 + ')"><path d="' + suitPaths[s] + '"/></g>';
const pair = (xs, ys) => ys.flatMap(y => xs.map(x => [x, y]));
const positions = {
    '2': [[50, 41], [50, 99]],
    '3': [[50, 38], [50, 70], [50, 102]],
    '4': pair([32, 68], [39, 101]),
    '5': [...pair([32, 68], [39, 101]), [50, 70]],
    '6': pair([32, 68], [36, 70, 104]),
    '7': [...pair([32, 68], [36, 70, 104]), [50, 53]],
    '8': [...pair([32, 68], [36, 70, 104]), [50, 53], [50, 87]],
    '9': [...pair([32, 68], [32, 57, 83, 108]), [50, 70]],
    '10': [...pair([32, 68], [32, 57, 83, 108]), [50, 44], [50, 96]]
};
const suitNames = { s: 'spades', h: 'hearts', c: 'clubs', d: 'diamonds' };
const cache = new Map();

// A small engraved portrait, reflected at the waist like a printed court card.
function court(r, s, ink, accent) {
    const crown = r === 'K'
        ? '<path d="M34 27l-3-12 8 5 5-9 6 9 7-9 5 9 7-5-3 12Z"/><path d="M35 29h31v4H35z"/>'
        : r === 'Q'
            ? '<path d="M34 28l3-9 7 5 6-11 7 11 7-5 3 9Z"/><circle cx="50" cy="12" r="2"/>'
            : '<path d="M33 28q8-14 25-11l10 10-7 5-27 1Z"/><path d="M54 18q0-9 11-9-2 7-11 9Z"/>';
    const portrait = '<g stroke="' + ink + '" stroke-width="1.15" stroke-linejoin="round">' +
        '<path fill="' + accent + '" d="M24 69q1-13 14-18l7-4 12 1 8 5q10 5 12 16Z"/>' +
        '<path fill="#f3d8a5" d="M42 30q-4 5-3 12l4 5 1 7 8 5 7-8-3-5q5-5 4-15Z"/>' +
        '<path fill="' + ink + '" d="M40 30q-4 2-4 8l5-2 2-5 15 2 1 6 3-4q1-7-4-10Z"/>' +
        '<g fill="' + accent + '">' + crown + '</g>' +
        '<path fill="none" d="M43 38l5-1m5 1 4 1m-7 0-2 5 3 1m-7 2q5 4 9 0M40 55l10 13 10-15M30 62l11-7m18 1 10 8"/>' +
        '<path fill="none" stroke="#f6d492" d="M28 67l9-8m-4 10 9-9m18 8 6-9m-1 10 6-7"/>' +
        '<circle cx="50" cy="62" r="2.6" fill="#f4ce75"/>' +
        '</g>';
    const custom = GAME_ART[({ J: 'jack', Q: 'queen', K: 'king' })[r]];
    const top = custom
        ? '<image href="' + custom + '" x="28" y="22" width="44" height="46" preserveAspectRatio="xMidYMid slice"/>'
        : portrait;
    return '<g stroke="' + ink + '" stroke-width="1.2">' +
        '<path fill="#f1dfb8" d="M24 18h52v104H24z"/>' +
        '<path fill="none" d="M27 21h46v98H27zM29 23h42v94H29z"/>' +
        '<path fill="none" opacity=".45" d="M30 31l7-7m-7 16 16-16m24 7-7-7m7 16L54 24M30 110l7 7m-7-16 16 16m24-7-7 7m7-16-16 16"/>' +
        '</g>' + top + '<g transform="rotate(180 50 70)">' + top + '</g>' +
        '<path fill="' + ink + '" d="M25 68h50v4H25z"/><path stroke="#f4ce75" d="M28 70h44"/>';
}

function joker(big) {
    const ink = big ? '#a73228' : '#29483f';
    const half = '<g stroke="' + ink + '" stroke-width="1.5" stroke-linejoin="round">' +
        '<path fill="#d5a653" d="M29 60q-2-19-10-27 16 0 25 16 0-15 7-26 8 10 8 26 10-14 23-15-8 10-11 26Z"/>' +
        '<path fill="#f1d9a9" d="M35 58q15-9 30 0l-3 10H38Z"/>' +
        '<path fill="none" d="M35 60q15 9 30 0M44 57l2 2m9-2-2 2"/>' +
        '<g fill="#f1d9a9"><circle cx="19" cy="32" r="3"/><circle cx="51" cy="22" r="3"/><circle cx="82" cy="33" r="3"/></g></g>';
    return '<g stroke="' + ink + '" fill="none"><rect x="22" y="17" width="56" height="106" rx="18"/><rect x="25" y="20" width="50" height="100" rx="15"/></g>' +
        half + '<g transform="rotate(180 50 70)">' + half + '</g>' +
        '<path fill="' + ink + '" d="M28 68h44v4H28z"/>';
}

export function cardArt(code) {
    if (cache.has(code)) return cache.get(code);
    const isJoker = code === 'SJ' || code === 'BJ';
    const s = code.slice(-1), rank = code.slice(0, -1);
    const red = s === 'h' || s === 'd' || code === 'BJ';
    const ink = red ? '#a73228' : '#203b37', accent = red ? '#ad4634' : '#356151';
    let art;
    if (isJoker) {
        const label = code === 'BJ' ? 'B' : 'S';
        art = joker(code === 'BJ') + '<g fill="' + ink + '" font-family="Georgia,serif" font-size="18" font-weight="bold"><text x="5" y="19">' + label + '</text><text transform="rotate(180 50 70)" x="5" y="19">' + label + '</text></g>';
    } else {
        const index = '<g fill="' + ink + '"><text x="5" y="19" font-family="Georgia,serif" font-size="' + (rank === '10' ? 16 : 19) + '" font-weight="bold">' + rank + '</text>' +
            pip(s, 12, 28, 12) + '</g>';
        if (['J', 'Q', 'K'].includes(rank)) art = court(rank, s, ink, accent);
        else if (rank === 'A') art = '<g fill="' + ink + '"><circle cx="50" cy="70" r="25" fill="none" stroke="' + accent + '" stroke-width="1.4"/><circle cx="50" cy="70" r="22" fill="none" stroke="' + accent + '" stroke-width=".7"/>' + pip(s, 50, 70, 36) + '</g>';
        else art = '<g fill="' + ink + '">' + (positions[rank] || []).map(([x, y]) => pip(s, x, y, rank === '2' || rank === '3' ? 25 : 19, y > 70)).join('') + '</g>';
        art += index + '<g transform="rotate(180 50 70)">' + index + '</g>';
    }
    const svg = '<svg class="card-art" viewBox="0 0 100 140" aria-hidden="true" focusable="false">' +
        '<rect x="2.5" y="2.5" width="95" height="135" rx="7" fill="none" stroke="#cbb78a" stroke-width="1"/>' +
        '<path d="M20 6h60M20 134h60" stroke="#e1d1aa" stroke-width="1"/>' + art + '</svg>';
    cache.set(code, svg);
    return svg;
}

export function cardLabel(code) {
    if (code === 'SJ' || code === 'BJ') return (code === 'BJ' ? 'Big' : 'Small') + ' joker';
    const r = code.slice(0, -1), s = code.slice(-1);
    return ({ J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' }[r] || r) + ' of ' + suitNames[s];
}
