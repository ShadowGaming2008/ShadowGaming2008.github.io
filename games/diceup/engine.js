// DiceUp rules engine. Pure functions: every action takes the current room
// state, checks it is legal, and returns the next state (or throws a
// RuleError with a message for the player). The UI runs these inside a
// Firestore transaction so two players can never overwrite each other.

export class RuleError extends Error {}
const no = (msg) => { throw new RuleError(msg); };

// ── Board ────────────────────────────────────────────────────────
export const GROUPS = {
    brown: { color: '#8a5a3c', house: 50, name: 'Portugal', flag: 'pt' },
    sky: { color: '#4fb6e8', house: 50, name: 'Mexico', flag: 'mx' },
    pink: { color: '#d94e9a', house: 100, name: 'Spain', flag: 'es' },
    orange: { color: '#f07a3c', house: 100, name: 'India', flag: 'in' },
    red: { color: '#e5484d', house: 150, name: 'Australia', flag: 'au' },
    yellow: { color: '#e8c13b', house: 150, name: 'Canada', flag: 'ca' },
    green: { color: '#2fb17a', house: 200, name: 'South Korea', flag: 'kr' },
    navy: { color: '#4f63e0', house: 200, name: 'Japan', flag: 'jp' }
};

const P = (name, group, price, rent) => ({ type: 'prop', name, group, price, rent });
export const TILES = [
    { type: 'start', name: 'Start' },
    P('Porto', 'brown', 60, [2, 10, 30, 90, 160, 250]),
    { type: 'treasury', name: 'Treasury' },
    P('Lisbon', 'brown', 60, [4, 20, 60, 180, 320, 450]),
    { type: 'tax', name: 'Income tax', amount: 200 },
    { type: 'station', name: 'Atlas Airport', price: 200 },
    P('Guadalajara', 'sky', 100, [6, 30, 90, 270, 400, 550]),
    { type: 'lucky', name: 'Lucky draw' },
    P('Monterrey', 'sky', 100, [6, 30, 90, 270, 400, 550]),
    P('Mexico City', 'sky', 120, [8, 40, 100, 300, 450, 600]),
    { type: 'jail', name: 'Lockup' },
    P('Valencia', 'pink', 140, [10, 50, 150, 450, 625, 750]),
    { type: 'utility', name: 'Power Grid', price: 150 },
    P('Seville', 'pink', 140, [10, 50, 150, 450, 625, 750]),
    P('Madrid', 'pink', 160, [12, 60, 180, 500, 700, 900]),
    { type: 'station', name: 'Meridian Airport', price: 200 },
    P('Jaipur', 'orange', 180, [14, 70, 200, 550, 750, 950]),
    { type: 'treasury', name: 'Treasury' },
    P('Mumbai', 'orange', 180, [14, 70, 200, 550, 750, 950]),
    P('Delhi', 'orange', 200, [16, 80, 220, 600, 800, 1000]),
    { type: 'vacation', name: 'Vacation' },
    P('Perth', 'red', 220, [18, 90, 250, 700, 875, 1050]),
    { type: 'lucky', name: 'Lucky draw' },
    P('Melbourne', 'red', 220, [18, 90, 250, 700, 875, 1050]),
    P('Sydney', 'red', 240, [20, 100, 300, 750, 925, 1100]),
    { type: 'station', name: 'Compass Airport', price: 200 },
    P('Montreal', 'yellow', 260, [22, 110, 330, 800, 975, 1150]),
    P('Vancouver', 'yellow', 260, [22, 110, 330, 800, 975, 1150]),
    { type: 'utility', name: 'Water Works', price: 150 },
    P('Toronto', 'yellow', 280, [24, 120, 360, 850, 1025, 1200]),
    { type: 'gotojail', name: 'Go to lockup' },
    P('Busan', 'green', 300, [26, 130, 390, 900, 1100, 1275]),
    P('Incheon', 'green', 300, [26, 130, 390, 900, 1100, 1275]),
    { type: 'treasury', name: 'Treasury' },
    P('Seoul', 'green', 320, [28, 150, 450, 1000, 1200, 1400]),
    { type: 'station', name: 'Horizon Airport', price: 200 },
    { type: 'lucky', name: 'Lucky draw' },
    P('Osaka', 'navy', 350, [35, 175, 500, 1100, 1300, 1500]),
    { type: 'tax', name: 'Luxury tax', amount: 100 },
    P('Tokyo', 'navy', 400, [50, 200, 600, 1400, 1700, 2000])
];
export const JAIL = 10, GO_TO_JAIL = 30, VACATION = 20;
export const STATION_RENT = [25, 50, 100, 200];
export const JAIL_FINE = 50;
export const PASS_START = 200;
export const MAX_HOUSES = 32, MAX_HOTELS = 12;
export const buyable = (i) => ['prop', 'station', 'utility'].includes(TILES[i]?.type);
export const groupTiles = (g) => TILES.map((t, i) => t.group === g ? i : -1).filter(i => i >= 0);
export const mortgageValue = (i) => Math.floor(TILES[i].price / 2);
export const unmortgageCost = (i) => Math.ceil(mortgageValue(i) * 1.1);

export const PLAYER_COLORS = ['#e5484d', '#4f7df0', '#2fb17a', '#e8b04b', '#d94e9a', '#8f7dff'];
export const TOKENS = ['car', 'hat', 'rocket', 'boat', 'duck', 'cat', 'balloon', 'donut', 'shoe', 'crown', 'plane', 'anchor'];

// ── Cards ────────────────────────────────────────────────────────
export const CARDS = {
    lucky: [
        { id: 'l1', text: 'Advance to Start. Collect $200.', act: { goto: 0 } },
        { id: 'l2', text: 'Take a trip to Sydney. Collect $200 if you pass Start.', act: { goto: 24 } },
        { id: 'l3', text: 'Advance to Tokyo.', act: { goto: 39 } },
        { id: 'l4', text: 'Advance to the nearest station. Pay the owner twice the rent.', act: { nearest: 'station', mult: 2 } },
        { id: 'l5', text: 'Advance to the nearest utility. Pay the owner 10 times your dice.', act: { nearest: 'utility', util10: true } },
        { id: 'l6', text: 'Your app went viral. Collect $150.', act: { money: 150 } },
        { id: 'l7', text: 'Bank pays you a dividend of $50.', act: { money: 50 } },
        { id: 'l8', text: 'Get out of lockup free. Keep this card until you need it.', act: { jailFree: true } },
        { id: 'l9', text: 'Go back 3 spaces.', act: { back: 3 } },
        { id: 'l10', text: 'Go straight to lockup. Do not pass Start.', act: { jail: true } },
        { id: 'l11', text: 'Building repairs: pay $25 per house and $100 per hotel.', act: { repairs: [25, 100] } },
        { id: 'l12', text: 'Parking ticket. Pay $15.', act: { money: -15 } },
        { id: 'l13', text: 'You were voted best host. Pay each player $50.', act: { each: -50 } },
        { id: 'l14', text: 'Your startup loan matures. Collect $150.', act: { money: 150 } },
        { id: 'l15', text: 'Fly to Atlas Airport. Collect $200 if you pass Start.', act: { goto: 5 } },
        { id: 'l16', text: 'Advance to Valencia. Collect $200 if you pass Start.', act: { goto: 11 } }
    ],
    treasury: [
        { id: 't1', text: 'Advance to Start. Collect $200.', act: { goto: 0 } },
        { id: 't2', text: 'Bank error in your favour. Collect $200.', act: { money: 200 } },
        { id: 't3', text: 'Dentist bill. Pay $50.', act: { money: -50 } },
        { id: 't4', text: 'You sold some old games. Collect $50.', act: { money: 50 } },
        { id: 't5', text: 'Get out of lockup free. Keep this card until you need it.', act: { jailFree: true } },
        { id: 't6', text: 'Go straight to lockup. Do not pass Start.', act: { jail: true } },
        { id: 't7', text: 'Holiday savings pay out. Collect $100.', act: { money: 100 } },
        { id: 't8', text: 'Tax refund. Collect $20.', act: { money: 20 } },
        { id: 't9', text: 'It is your birthday. Collect $10 from every player.', act: { each: 10 } },
        { id: 't10', text: 'Life insurance matures. Collect $100.', act: { money: 100 } },
        { id: 't11', text: 'Hospital fees. Pay $100.', act: { money: -100 } },
        { id: 't12', text: 'Course fees. Pay $50.', act: { money: -50 } },
        { id: 't13', text: 'Freelance gig. Collect $25.', act: { money: 25 } },
        { id: 't14', text: 'Street repairs: pay $40 per house and $115 per hotel.', act: { repairs: [40, 115] } },
        { id: 't15', text: 'You won second prize in a talent show. Collect $10.', act: { money: 10 } },
        { id: 't16', text: 'You inherit $100.', act: { money: 100 } }
    ]
};
const cardById = (deck, id) => CARDS[deck].find(c => c.id === id);

// ── Helpers ──────────────────────────────────────────────────────
export function clone(o) { return JSON.parse(JSON.stringify(o)); }

export function shuffle(arr, rnd = Math.random) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

export const DEFAULT_SETTINGS = {
    startCash: 1500, auctions: true, vacationPot: true, doubleSetRent: true,
    evenBuild: true, rentInJail: true, randomOrder: true, maxPlayers: 6, turnLimit: 0
};

export function newRoom({ code, host, profile, settings = {}, now }) {
    return {
        gameType: 'diceup', code, status: 'lobby', hostId: host,
        createdAt: now, v: 1,
        settings: { ...DEFAULT_SETTINGS, ...settings },
        order: [host],
        players: { [host]: newPlayer(profile, 0) },
        props: {}, pot: 0, auction: null, trades: {}, turn: null,
        decks: null, log: [], winner: null, lastEvent: null
    };
}

// Dice look from the hub shop. Unknown values fall back to the plain dice.
const cleanSkin = (v) => (typeof v === 'string' && /^[a-z-]{1,24}$/.test(v) ? v : null);
function newPlayer(profile, n) {
    return {
        name: String(profile.name || 'Player').slice(0, 24),
        avatarEmoji: profile.avatarEmoji || null,
        diceSkin: cleanSkin(profile.diceSkin),
        color: profile.color || PLAYER_COLORS[n % PLAYER_COLORS.length],
        token: TOKENS.includes(profile.token) ? profile.token : TOKENS[n % TOKENS.length],
        cash: 0, pos: 0, inJail: false, jailTries: 0, jailFree: 0,
        bankrupt: false, debt: null, joinedAt: Date.now()
    };
}

const cur = (s) => s.order[s.turn.idx];
const active = (s) => s.order.filter(u => !s.players[u].bankrupt);
function log(s, text, now = Date.now()) {
    s.log = [...(s.log || []), { t: now, text }].slice(-80);
}
function event(s, ev) { s.lastEvent = { ...ev, id: (s.lastEvent?.id || 0) + 1 }; }

function mustBeTurn(s, uid) {
    if (s.status !== 'playing') no('The game is not running.');
    if (cur(s) !== uid) no("It's not your turn.");
    if (s.auction) no('Wait for the auction to finish.');
}

export function ownedIn(s, uid, group) {
    return groupTiles(group).every(i => s.props[i]?.owner === uid);
}
export function countOwned(s, uid, type) {
    return TILES.reduce((n, t, i) => n + (t.type === type && s.props[i]?.owner === uid ? 1 : 0), 0);
}
export function buildingsInBank(s) {
    let houses = 0, hotels = 0;
    for (const p of Object.values(s.props)) { if (p.houses === 5) hotels++; else houses += p.houses || 0; }
    return { houses: MAX_HOUSES - houses, hotels: MAX_HOTELS - hotels };
}

export function rentFor(s, i, diceTotal, { mult = 1, util10 = false } = {}) {
    const t = TILES[i], p = s.props[i];
    if (!p || p.mortgaged) return 0;
    if (t.type === 'station') return STATION_RENT[countOwned(s, p.owner, 'station') - 1] * mult;
    if (t.type === 'utility') {
        const n = countOwned(s, p.owner, 'utility');
        return diceTotal * (util10 ? 10 : n === 2 ? 10 : 4);
    }
    const h = p.houses || 0;
    if (h > 0) return t.rent[h];
    const full = ownedIn(s, p.owner, t.group);
    return t.rent[0] * (full && s.settings.doubleSetRent ? 2 : 1);
}

export function netWorth(s, uid) {
    const pl = s.players[uid];
    let w = pl.cash;
    for (const [i, p] of Object.entries(s.props)) {
        if (p.owner !== uid) continue;
        const t = TILES[i];
        w += p.mortgaged ? 0 : mortgageValue(i);
        if (p.houses) w += (p.houses * GROUPS[t.group].house) / 2;
    }
    return w;
}

// Cash a player could raise right now by selling buildings and mortgaging.
export function liquidValue(s, uid) {
    let v = s.players[uid].cash;
    for (const [i, p] of Object.entries(s.props)) {
        if (p.owner !== uid) continue;
        if (p.houses) v += (p.houses * GROUPS[TILES[i].group].house) / 2;
        if (!p.mortgaged) v += mortgageValue(i);
    }
    return v;
}

// ── Money movement with debt handling ────────────────────────────
// Takes `amount` from `uid`. If they can't pay, records a debt the player
// must settle (by selling/mortgaging) or go bankrupt.
function charge(s, uid, amount, to, reason) {
    if (amount <= 0) return true;
    const pl = s.players[uid];
    if (pl.cash >= amount) {
        pl.cash -= amount;
        credit(s, to, amount);
        return true;
    }
    pl.debt = { amount: (pl.debt?.amount || 0) + amount, to: to ?? null, reason };
    log(s, `${pl.name} owes $${amount} and must raise money.`);
    return false;
}
function credit(s, to, amount) {
    if (to === 'pot') { s.pot = (s.pot || 0) + amount; return; }
    if (to && s.players[to]) s.players[to].cash += amount;
}
const bankOrPot = (s) => (s.settings.vacationPot ? 'pot' : null);

// ── Lobby actions ────────────────────────────────────────────────
export function join(s, uid, profile) {
    s = clone(s);
    if (s.players[uid]) {
        const pl = s.players[uid];
        pl.name = String(profile.name || pl.name).slice(0, 24);
        pl.avatarEmoji = profile.avatarEmoji ?? pl.avatarEmoji;
        pl.diceSkin = cleanSkin(profile.diceSkin);
        return s;
    }
    if (s.status !== 'lobby') no('That game has already started.');
    if (s.order.length >= s.settings.maxPlayers) no('That room is full.');
    const used = new Set(Object.values(s.players).map(p => p.color));
    const usedT = new Set(Object.values(s.players).map(p => p.token));
    const pl = newPlayer(profile, s.order.length);
    pl.color = PLAYER_COLORS.find(c => !used.has(c)) || pl.color;
    pl.token = TOKENS.find(t => !usedT.has(t)) || TOKENS[s.order.length % TOKENS.length];
    s.players[uid] = pl;
    s.order.push(uid);
    log(s, `${pl.name} joined.`);
    return s;
}

export function setLook(s, uid, { color, token }) {
    s = clone(s);
    if (s.status !== 'lobby') no('You can only change this in the lobby.');
    const pl = s.players[uid];
    if (!pl) no('You are not in this room.');
    if (color) {
        if (Object.entries(s.players).some(([u, p]) => u !== uid && p.color === color)) no('Someone already picked that colour.');
        pl.color = color;
    }
    if (token) {
        if (Object.entries(s.players).some(([u, p]) => u !== uid && p.token === token)) no('Someone already picked that piece.');
        pl.token = token;
    }
    return s;
}

export function setSettings(s, uid, patch) {
    s = clone(s);
    if (s.hostId !== uid) no('Only the host can change the rules.');
    if (s.status !== 'lobby') no('Rules are locked once the game starts.');
    const allowed = Object.keys(DEFAULT_SETTINGS);
    for (const [k, v] of Object.entries(patch)) if (allowed.includes(k)) s.settings[k] = v;
    s.settings.startCash = Math.max(500, Math.min(5000, Number(s.settings.startCash) || 1500));
    s.settings.maxPlayers = Math.max(2, Math.min(6, Number(s.settings.maxPlayers) || 6));
    return s;
}

export function leave(s, uid, now = Date.now()) {
    s = clone(s);
    const pl = s.players[uid];
    if (!pl) return s;
    if (s.status === 'lobby') {
        delete s.players[uid];
        s.order = s.order.filter(u => u !== uid);
        if (s.hostId === uid) s.hostId = s.order[0] || null;
        log(s, `${pl.name} left.`, now);
        return s;
    }
    if (s.status === 'playing' && !pl.bankrupt) return goBankrupt(s, uid, null, now, `${pl.name} left the game.`);
    return s;
}

export function kick(s, by, uid, now = Date.now()) {
    if (s.hostId !== by) no('Only the host can remove players.');
    if (by === uid) no('Use Leave to leave your own room.');
    return leave(s, uid, now);
}

export function start(s, uid, rnd = Math.random, now = Date.now()) {
    s = clone(s);
    if (s.hostId !== uid) no('Only the host can start the game.');
    if (s.status !== 'lobby') no('The game already started.');
    if (s.order.length < 2) no('You need at least 2 players.');
    s.order = shuffle(s.order, rnd); // seat order and first player are always random
    for (const u of s.order) {
        Object.assign(s.players[u], { cash: s.settings.startCash, pos: 0, inJail: false, jailTries: 0, jailFree: 0, bankrupt: false, debt: null });
    }
    s.status = 'playing';
    s.startedAt = now;
    s.props = {};
    s.pot = 0;
    s.decks = { lucky: shuffle(CARDS.lucky.map(c => c.id), rnd), treasury: shuffle(CARDS.treasury.map(c => c.id), rnd) };
    s.turn = { idx: 0, phase: 'roll', doubles: 0, dice: null, n: 1 };
    log(s, `The game started. ${s.players[s.order[0]].name} goes first.`, now);
    event(s, { kind: 'start' });
    return s;
}

// ── Turn actions ─────────────────────────────────────────────────
export function roll(s, uid, dice, now = Date.now()) {
    s = clone(s);
    mustBeTurn(s, uid);
    const pl = s.players[uid];
    if (s.turn.phase !== 'roll') no('You already rolled.');
    if (pl.debt) no('Pay off your debt first.');
    const [a, b] = dice;
    const total = a + b, dbl = a === b;
    s.turn.dice = [a, b];
    s.turn.rollN = (s.turn.rollN || 0) + 1;
    s.turn.rolled = true;
    s.turn.card = null;
    s.turn.path = null;
    event(s, { kind: 'roll', uid, dice: [a, b] });

    if (pl.inJail) {
        if (dbl) {
            pl.inJail = false; pl.jailTries = 0;
            log(s, `${pl.name} rolled doubles (${a}+${b}) and walked out of lockup.`, now);
            moveBy(s, uid, total, now);
            resolveLanding(s, uid, total, now);
            if (s.turn.phase === 'land') s.turn.phase = 'end'; // escaping doubles never gives another roll
            return s;
        }
        pl.jailTries += 1;
        if (pl.jailTries < 3) {
            log(s, `${pl.name} rolled ${a}+${b} and stays in lockup.`, now);
            s.turn.phase = 'end';
            return s;
        }
        log(s, `${pl.name} failed a third time and pays $${JAIL_FINE} to leave lockup.`, now);
        charge(s, uid, JAIL_FINE, bankOrPot(s), 'Lockup fine');
        pl.inJail = false; pl.jailTries = 0;
        moveBy(s, uid, total, now);
        resolveLanding(s, uid, total, now);
        if (s.turn.phase === 'land') s.turn.phase = 'end';
        return s;
    }

    if (dbl) s.turn.doubles = (s.turn.doubles || 0) + 1;
    if (dbl && s.turn.doubles >= 3) {
        log(s, `${pl.name} rolled doubles three times in a row and goes to lockup.`, now);
        sendToJail(s, uid);
        s.turn.phase = 'end';
        return s;
    }
    log(s, `${pl.name} rolled ${a}+${b}${dbl ? ' (doubles)' : ''}.`, now);
    moveBy(s, uid, total, now);
    resolveLanding(s, uid, total, now);
    if (s.turn.phase === 'land') s.turn.phase = dbl && !pl.inJail ? 'roll' : 'end';
    return s;
}

function moveBy(s, uid, steps, now) {
    const pl = s.players[uid];
    const from = pl.pos;
    const to = (from + steps + 40) % 40;
    if (steps > 0 && to < from) {
        pl.cash += PASS_START;
        log(s, `${pl.name} passed Start and collected $${PASS_START}.`, now);
    }
    pl.pos = to;
    s.turn.path = { uid, from, to, dir: steps >= 0 ? 1 : -1 };
}
function moveTo(s, uid, to, now, { collect = true } = {}) {
    const pl = s.players[uid];
    const steps = (to - pl.pos + 40) % 40;
    if (!collect) { s.turn.path = { uid, from: pl.pos, to, dir: 1, jump: true }; pl.pos = to; return; }
    moveBy(s, uid, steps, now);
}
function sendToJail(s, uid) {
    const pl = s.players[uid];
    s.turn.path = { uid, from: pl.pos, to: JAIL, jump: true };
    pl.pos = JAIL;
    pl.inJail = true;
    pl.jailTries = 0;
    s.turn.doubles = 0;
}

function resolveLanding(s, uid, total, now, opts = {}) {
    const pl = s.players[uid];
    const i = pl.pos;
    const t = TILES[i];
    s.turn.phase = 'land';
    if (buyable(i)) {
        const p = s.props[i];
        if (!p) { s.turn.phase = 'buy'; s.turn.offer = i; return; }
        if (p.owner === uid || p.mortgaged) return;
        const owner = s.players[p.owner];
        if (owner.inJail && !s.settings.rentInJail) { log(s, `${owner.name} is in lockup, so no rent is due.`, now); return; }
        if (owner.bankrupt) return;
        const rent = rentFor(s, i, total, opts);
        log(s, `${pl.name} pays $${rent} rent to ${owner.name} for ${t.name}.`, now);
        event(s, { kind: 'pay', from: uid, to: p.owner, amount: rent });
        if (!charge(s, uid, rent, p.owner, `Rent for ${t.name}`)) s.turn.phase = 'debt';
        return;
    }
    if (t.type === 'tax') {
        log(s, `${pl.name} pays $${t.amount} ${t.name.toLowerCase()}.`, now);
        if (!charge(s, uid, t.amount, bankOrPot(s), t.name)) s.turn.phase = 'debt';
        return;
    }
    if (t.type === 'gotojail') {
        log(s, `${pl.name} goes to lockup.`, now);
        sendToJail(s, uid);
        s.turn.phase = 'end';
        return;
    }
    if (t.type === 'vacation' && s.settings.vacationPot && s.pot > 0) {
        log(s, `${pl.name} takes a vacation and collects the $${s.pot} pot.`, now);
        event(s, { kind: 'pot', uid, amount: s.pot });
        pl.cash += s.pot;
        s.pot = 0;
        return;
    }
    if (t.type === 'lucky' || t.type === 'treasury') {
        drawCard(s, uid, t.type, total, now);
    }
}

function drawCard(s, uid, deck, total, now) {
    const pl = s.players[uid];
    let ids = s.decks[deck];
    // A held "get out free" card is not in the deck; skip it if it comes up again.
    const id = ids[0];
    ids = ids.slice(1);
    const card = cardById(deck, id);
    if (!card.act.jailFree) ids.push(id);
    s.decks[deck] = ids;
    s.turn.card = { deck, id, text: card.text };
    event(s, { kind: 'card', uid, deck, id });
    log(s, `${pl.name} drew: ${card.text}`, now);
    const a = card.act;
    if (a.money > 0) pl.cash += a.money;
    else if (a.money < 0 && !charge(s, uid, -a.money, bankOrPot(s), 'Card')) { s.turn.phase = 'debt'; return; }
    if (a.jailFree) { pl.jailFree += 1; pl.jailFreeFrom = [...(pl.jailFreeFrom || []), deck]; }
    if (a.jail) { sendToJail(s, uid); s.turn.phase = 'end'; return; }
    if (a.repairs) {
        let cost = 0;
        for (const p of Object.values(s.props)) if (p.owner === uid && p.houses) cost += p.houses === 5 ? a.repairs[1] : p.houses * a.repairs[0];
        if (cost && !charge(s, uid, cost, bankOrPot(s), 'Repairs')) { s.turn.phase = 'debt'; return; }
    }
    if (a.each) {
        const others = active(s).filter(u => u !== uid);
        if (a.each < 0) {
            const owe = -a.each * others.length;
            if (pl.cash >= owe) others.forEach(u => { pl.cash += a.each; s.players[u].cash -= a.each; });
            else { others.forEach(u => { s.players[u].cash += -a.each; }); pl.cash -= owe; pl.debt = { amount: -pl.cash, to: null, reason: 'Card' }; pl.cash = 0; s.turn.phase = 'debt'; return; }
        } else {
            others.forEach(u => {
                const o = s.players[u];
                const paid = Math.min(o.cash, a.each);
                o.cash -= paid; pl.cash += paid;
                if (paid < a.each) o.debt = { amount: (o.debt?.amount || 0) + a.each - paid, to: uid, reason: 'Birthday card' };
            });
        }
    }
    if (a.goto !== undefined) {
        moveTo(s, uid, a.goto, now);
        resolveLanding(s, uid, total, now);
        return;
    }
    if (a.back) {
        moveBy(s, uid, -a.back, now);
        resolveLanding(s, uid, total, now);
        return;
    }
    if (a.nearest) {
        let i = pl.pos;
        do { i = (i + 1) % 40; } while (TILES[i].type !== a.nearest);
        moveTo(s, uid, i, now);
        resolveLanding(s, uid, total, now, { mult: a.mult || 1, util10: a.util10 });
    }
}

export function payJail(s, uid, now = Date.now()) {
    s = clone(s);
    mustBeTurn(s, uid);
    const pl = s.players[uid];
    if (!pl.inJail) no('You are not in lockup.');
    if (s.turn.phase !== 'roll') no('Pay before you roll.');
    if (pl.cash < JAIL_FINE) no(`You need $${JAIL_FINE} to pay the fine.`);
    pl.cash -= JAIL_FINE;
    credit(s, bankOrPot(s), JAIL_FINE);
    pl.inJail = false; pl.jailTries = 0;
    log(s, `${pl.name} paid $${JAIL_FINE} to leave lockup.`, now);
    return s;
}

export function useJailCard(s, uid, now = Date.now()) {
    s = clone(s);
    mustBeTurn(s, uid);
    const pl = s.players[uid];
    if (!pl.inJail) no('You are not in lockup.');
    if (s.turn.phase !== 'roll') no('Use it before you roll.');
    if (!pl.jailFree) no('You have no get-out-free card.');
    pl.jailFree -= 1;
    const deck = (pl.jailFreeFrom || []).pop() || 'lucky';
    s.decks[deck] = [...s.decks[deck], deck === 'lucky' ? 'l8' : 't5'];
    pl.inJail = false; pl.jailTries = 0;
    log(s, `${pl.name} used a get-out-free card.`, now);
    return s;
}

export function buy(s, uid, now = Date.now()) {
    s = clone(s);
    mustBeTurn(s, uid);
    if (s.turn.phase !== 'buy') no('There is nothing to buy right now.');
    const i = s.turn.offer;
    const pl = s.players[uid];
    if (pl.pos !== i || s.props[i]) no('That space is no longer for sale.');
    const price = TILES[i].price;
    if (pl.cash < price) no(`You need $${price} to buy ${TILES[i].name}.`);
    pl.cash -= price;
    s.props[i] = { owner: uid, houses: 0, mortgaged: false };
    log(s, `${pl.name} bought ${TILES[i].name} for $${price}.`, now);
    event(s, { kind: 'buy', uid, tile: i });
    afterResolve(s);
    return s;
}

export function decline(s, uid, now = Date.now()) {
    s = clone(s);
    mustBeTurn(s, uid);
    if (s.turn.phase !== 'buy') no('There is nothing to decline.');
    const i = s.turn.offer;
    if (s.settings.auctions && active(s).length > 1) {
        s.auction = { id: `${now}-${i}`, tile: i, bid: 0, bidder: null, endsAt: now + 15000, out: {} };
        s.turn.phase = 'auction';
        log(s, `${TILES[i].name} goes up for auction.`, now);
        event(s, { kind: 'auction', tile: i });
    } else {
        log(s, `${s.players[uid].name} passed on ${TILES[i].name}.`, now);
        afterResolve(s);
    }
    return s;
}

function afterResolve(s) {
    const uid = cur(s);
    const pl = s.players[uid];
    s.turn.offer = null;
    if (pl.debt) { s.turn.phase = 'debt'; return; }
    if (!s.turn.rolled) { s.turn.phase = 'roll'; return; }
    s.turn.phase = (s.turn.doubles > 0 && s.turn.dice && s.turn.dice[0] === s.turn.dice[1] && !pl.inJail) ? 'roll' : 'end';
}

export function bid(s, uid, amount, now = Date.now()) {
    s = clone(s);
    const a = s.auction;
    if (!a) no('No auction is running.');
    if (now > a.endsAt) no('The auction has ended.');
    const pl = s.players[uid];
    if (!pl || pl.bankrupt) no('You are not in this game.');
    if (a.out[uid]) no('You dropped out of this auction.');
    amount = Math.floor(amount);
    if (amount <= a.bid) no(`Bid more than $${a.bid}.`);
    if (amount > pl.cash) no(`You only have $${pl.cash}.`);
    a.bid = amount; a.bidder = uid;
    a.endsAt = Math.max(a.endsAt, now + 6000);
    return s;
}

export function dropOut(s, uid, now = Date.now()) {
    s = clone(s);
    const a = s.auction;
    if (!a) no('No auction is running.');
    a.out[uid] = true;
    const left = active(s).filter(u => !a.out[u]);
    if (left.length === 0 || (left.length === 1 && a.bidder === left[0])) a.endsAt = Math.min(a.endsAt, now);
    return s;
}

export function closeAuction(s, now = Date.now()) {
    s = clone(s);
    const a = s.auction;
    if (!a) no('No auction is running.');
    if (now < a.endsAt) no('The auction is still running.');
    if (a.bidder && s.players[a.bidder].cash >= a.bid) {
        s.players[a.bidder].cash -= a.bid;
        s.props[a.tile] = { owner: a.bidder, houses: 0, mortgaged: false };
        log(s, `${s.players[a.bidder].name} won ${TILES[a.tile].name} for $${a.bid}.`, now);
        event(s, { kind: 'buy', uid: a.bidder, tile: a.tile, auction: true });
    } else {
        log(s, `Nobody bought ${TILES[a.tile].name}.`, now);
    }
    s.auction = null;
    afterResolve(s);
    return s;
}

export function endTurn(s, uid, now = Date.now()) {
    s = clone(s);
    mustBeTurn(s, uid);
    if (s.turn.phase === 'roll') no('Roll first.');
    if (s.turn.phase === 'buy') no('Buy or auction the property first.');
    if (s.turn.phase === 'debt' || s.players[uid].debt) no('Pay off your debt or declare bankruptcy first.');
    nextTurn(s, now);
    return s;
}

function nextTurn(s, now) {
    const n = s.order.length;
    let idx = s.turn.idx;
    for (let k = 0; k < n; k++) {
        idx = (idx + 1) % n;
        if (!s.players[s.order[idx]].bankrupt) break;
    }
    s.turn = { idx, phase: 'roll', doubles: 0, dice: s.turn.dice, n: (s.turn.n || 1) + 1 };
    const pl = s.players[s.order[idx]];
    if (pl.debt) s.turn.phase = 'debt';
    if (s.settings.turnLimit && s.turn.n > s.settings.turnLimit * active(s).length) finishByWorth(s, now);
}

function finishByWorth(s, now) {
    const ranked = active(s).sort((a, b) => netWorth(s, b) - netWorth(s, a));
    s.status = 'finished';
    s.winner = ranked[0];
    s.finishedAt = now;
    log(s, `Turn limit reached. ${s.players[ranked[0]].name} wins with the highest net worth.`, now);
    event(s, { kind: 'win', uid: ranked[0] });
}

// Anyone may skip a player who has been gone too long.
export function skipAbsent(s, by, now = Date.now()) {
    s = clone(s);
    if (s.status !== 'playing') no('The game is not running.');
    if (!s.players[by] || s.players[by].bankrupt) no('You are not playing.');
    const uid = cur(s);
    if (uid === by) no('It is your turn.');
    if (s.auction) no('Wait for the auction to end.');
    const pl = s.players[uid];
    log(s, `${pl.name} is away, so their turn was skipped.`, now);
    if (s.turn.phase === 'buy') s.turn.offer = null;
    if (pl.debt) return goBankrupt(s, uid, pl.debt.to, now, `${pl.name} was away with unpaid debt.`);
    nextTurn(s, now);
    return s;
}

// ── Buildings and mortgages (allowed on or off your turn) ───────
function ownProp(s, uid, i) {
    if (s.status !== 'playing') no('The game is not running.');
    const p = s.props[i];
    if (!p || p.owner !== uid) no('You do not own that.');
    if (s.auction) no('Wait for the auction to finish.');
    return p;
}

export function build(s, uid, i, now = Date.now()) {
    s = clone(s);
    const p = ownProp(s, uid, i);
    const t = TILES[i];
    if (t.type !== 'prop') no('You can only build on coloured streets.');
    if (!ownedIn(s, uid, t.group)) no(`Own every ${GROUPS[t.group].name} street to build.`);
    const tiles = groupTiles(t.group);
    if (tiles.some(j => s.props[j].mortgaged)) no('Pay off the mortgages in this set first.');
    if ((p.houses || 0) >= 5) no('This street already has a hotel.');
    if (s.settings.evenBuild && tiles.some(j => (s.props[j].houses || 0) < (p.houses || 0))) no('Build evenly: add to the other streets in this set first.');
    const bank = buildingsInBank(s);
    if (p.houses === 4 && bank.hotels < 1) no('The bank has no hotels left.');
    if (p.houses < 4 && bank.houses < 1) no('The bank has run out of houses.');
    const cost = GROUPS[t.group].house;
    const pl = s.players[uid];
    if (pl.cash < cost) no(`You need $${cost}.`);
    pl.cash -= cost;
    p.houses = (p.houses || 0) + 1;
    log(s, `${pl.name} built a ${p.houses === 5 ? 'hotel' : 'house'} on ${t.name}.`, now);
    event(s, { kind: 'build', uid, tile: i });
    return s;
}

export function sell(s, uid, i, now = Date.now()) {
    s = clone(s);
    const p = ownProp(s, uid, i);
    const t = TILES[i];
    if (!p.houses) no('There is nothing built here.');
    const tiles = groupTiles(t.group);
    if (s.settings.evenBuild && tiles.some(j => (s.props[j].houses || 0) > p.houses)) no('Sell evenly: sell from the other streets in this set first.');
    if (p.houses === 5 && buildingsInBank(s).houses < 4) no('The bank has no houses to swap for your hotel.');
    const refund = GROUPS[t.group].house / 2;
    p.houses -= 1;
    gain(s, uid, refund);
    log(s, `${s.players[uid].name} sold a building on ${t.name} for $${refund}.`, now);
    return s;
}

export function mortgage(s, uid, i, now = Date.now()) {
    s = clone(s);
    const p = ownProp(s, uid, i);
    const t = TILES[i];
    if (p.mortgaged) no('It is already mortgaged.');
    if (t.type === 'prop' && groupTiles(t.group).some(j => s.props[j]?.houses)) no('Sell the buildings in this set first.');
    p.mortgaged = true;
    gain(s, uid, mortgageValue(i));
    log(s, `${s.players[uid].name} mortgaged ${t.name} for $${mortgageValue(i)}.`, now);
    return s;
}

export function unmortgage(s, uid, i, now = Date.now()) {
    s = clone(s);
    const p = ownProp(s, uid, i);
    if (!p.mortgaged) no('It is not mortgaged.');
    const cost = unmortgageCost(i);
    const pl = s.players[uid];
    if (pl.debt) no('Pay off your debt first.');
    if (pl.cash < cost) no(`You need $${cost}.`);
    pl.cash -= cost;
    p.mortgaged = false;
    log(s, `${pl.name} paid off the mortgage on ${TILES[i].name}.`, now);
    return s;
}

// Money gained goes to paying debt first.
function gain(s, uid, amount) {
    const pl = s.players[uid];
    pl.cash += amount;
}

export function payDebt(s, uid, now = Date.now()) {
    s = clone(s);
    const pl = s.players[uid];
    if (!pl?.debt) no('You have no debt.');
    if (pl.cash < pl.debt.amount) no(`You need $${pl.debt.amount - pl.cash} more. Sell buildings or mortgage property.`);
    pl.cash -= pl.debt.amount;
    credit(s, pl.debt.to === null && s.settings.vacationPot && pl.debt.reason !== 'Card' ? 'pot' : pl.debt.to, pl.debt.amount);
    log(s, `${pl.name} paid off $${pl.debt.amount}.`, now);
    pl.debt = null;
    if (s.status === 'playing' && cur(s) === uid && s.turn.phase === 'debt') afterResolve(s);
    return s;
}

export function declareBankrupt(s, uid, now = Date.now()) {
    const pl = s.players[uid];
    if (!pl) no('You are not in this game.');
    if (s.status !== 'playing') no('The game is not running.');
    return goBankrupt(clone(s), uid, pl.debt?.to ?? null, now, `${pl.name} went bankrupt.`);
}

function goBankrupt(s, uid, creditor, now, msg) {
    const pl = s.players[uid];
    const wasTurn = s.turn && cur(s) === uid;
    pl.bankrupt = true;
    pl.debt = null;
    const toPlayer = creditor && s.players[creditor] && !s.players[creditor].bankrupt;
    if (toPlayer) s.players[creditor].cash += Math.max(0, pl.cash);
    pl.cash = 0;
    for (const [i, p] of Object.entries(s.props)) {
        if (p.owner !== uid) continue;
        if (toPlayer) {
            if (p.houses) s.players[creditor].cash += (p.houses * GROUPS[TILES[i].group].house) / 2;
            s.props[i] = { owner: creditor, houses: 0, mortgaged: p.mortgaged };
        } else delete s.props[i];
    }
    if (pl.jailFree && toPlayer) s.players[creditor].jailFree += pl.jailFree;
    pl.jailFree = 0;
    dropTradesOf(s, uid);
    if (s.auction) { s.auction.out[uid] = true; if (s.auction.bidder === uid) { s.auction.bidder = null; s.auction.bid = 0; } }
    log(s, msg + (toPlayer ? ` Everything goes to ${s.players[creditor].name}.` : ''), now);
    event(s, { kind: 'bankrupt', uid });
    const left = active(s);
    if (left.length <= 1) {
        s.status = 'finished';
        s.winner = left[0] || null;
        s.finishedAt = now;
        s.auction = null;
        if (left[0]) log(s, `${s.players[left[0]].name} wins!`, now);
        event(s, { kind: 'win', uid: left[0] });
        return s;
    }
    if (wasTurn && !s.auction) nextTurn(s, now);
    return s;
}

// ── Trades ───────────────────────────────────────────────────────
// offer = {cash, props:[tile], jailFree}
function checkSide(s, uid, side) {
    const pl = s.players[uid];
    if ((side.cash || 0) < 0 || (side.cash || 0) > pl.cash) no(`${pl.name} does not have $${side.cash}.`);
    if ((side.jailFree || 0) > pl.jailFree) no(`${pl.name} does not have that card.`);
    for (const i of side.props || []) {
        const p = s.props[i];
        if (!p || p.owner !== uid) no(`${pl.name} no longer owns ${TILES[i].name}.`);
        const t = TILES[i];
        if (t.type === 'prop' && groupTiles(t.group).some(j => s.props[j]?.houses)) no(`Sell the buildings on the ${GROUPS[t.group].name} set before trading it.`);
    }
}

// Open offers live in s.trades by id, so several can wait at once and the person
// receiving one can answer whenever they like. A counter-offer closes the old one
// and sends a new one back the other way.
export const MAX_OPEN_OFFERS = 3;

export function openTrades(s) {
    const list = Object.values(s.trades || {});
    if (s.trade?.status === 'open' && !list.some(t => t.id === s.trade.id)) list.push(s.trade); // rooms from before
    return list.filter(t => t && t.status === 'open').sort((a, b) => a.at - b.at);
}

// Why an open offer can't go through right now (someone sold a street, spent the cash), or null.
export function tradeProblem(s, tr) {
    try { checkSide(s, tr.from, tr.give); checkSide(s, tr.to, tr.get); return null; }
    catch (e) { if (e instanceof RuleError) return e.message; throw e; }
}

function takeTrade(s, id) {
    if (s.trade?.id === id) { const t = s.trade; s.trade = null; s.trades = { ...(s.trades || {}), [id]: t }; }
    return s.trades?.[id] || null;
}

function dropTradesOf(s, uid) {
    if (s.trade && (s.trade.from === uid || s.trade.to === uid)) s.trade = null;
    for (const [id, t] of Object.entries(s.trades || {})) if (t.from === uid || t.to === uid) delete s.trades[id];
}

function addTrade(s, from, to, give, get, now, counterOf = null) {
    if (s.status !== 'playing') no('The game is not running.');
    if (from === to) no('Pick another player.');
    if (!s.players[from] || s.players[from].bankrupt) no('You are out of the game.');
    if (!s.players[to] || s.players[to].bankrupt) no('That player is out of the game.');
    const mine = openTrades(s).filter(t => t.from === from);
    if (mine.length >= MAX_OPEN_OFFERS) no(`You already have ${MAX_OPEN_OFFERS} offers waiting. Withdraw one first.`);
    if (mine.some(t => t.to === to)) no(`You already have an offer waiting with ${s.players[to].name}. Withdraw it or wait for an answer.`);
    const empty = (x) => !(x.cash > 0) && !(x.props || []).length && !(x.jailFree > 0);
    if (empty(give) && empty(get)) no('Add something to the trade.');
    checkSide(s, from, give);
    checkSide(s, to, get);
    const id = `${now}-${from.slice(0, 6)}`;
    s.trades = { ...(s.trades || {}), [id]: { id, from, to, give, get, status: 'open', at: now, ...(counterOf ? { counterOf } : {}) } };
    return id;
}

export function proposeTrade(s, from, to, give, get, now = Date.now()) {
    s = clone(s);
    addTrade(s, from, to, give, get, now);
    log(s, `${s.players[from].name} offered ${s.players[to].name} a trade.`, now);
    event(s, { kind: 'trade', from, to });
    return s;
}

// The receiver changes the deal: the old offer closes and a new one goes back to the sender.
// give and get are from the counter-offerer's side.
export function counterTrade(s, uid, tradeId, give, get, now = Date.now()) {
    s = clone(s);
    const tr = takeTrade(s, tradeId);
    if (!tr || tr.status !== 'open') no('That trade is no longer available.');
    if (uid !== tr.to) no('Only the player who got the offer can change it.');
    delete s.trades[tradeId];
    addTrade(s, uid, tr.from, give, get, now, tradeId);
    log(s, `${s.players[uid].name} sent ${s.players[tr.from].name} a counter-offer.`, now);
    event(s, { kind: 'trade', from: uid, to: tr.from });
    return s;
}

export function answerTrade(s, uid, tradeId, accept, now = Date.now()) {
    s = clone(s);
    const tr = takeTrade(s, tradeId);
    if (!tr || tr.status !== 'open') no('That trade is no longer available.');
    if (accept && uid !== tr.to) no('Only the other player can accept.');
    if (!accept && uid !== tr.to && uid !== tr.from) no('This trade is not yours.');
    delete s.trades[tradeId];
    if (!accept) {
        log(s, uid === tr.from ? `${s.players[uid].name} withdrew their trade.` : `${s.players[uid].name} declined ${s.players[tr.from].name}'s trade.`, now);
        return s;
    }
    checkSide(s, tr.from, tr.give);
    checkSide(s, tr.to, tr.get);
    const move = (a, b, side) => {
        s.players[a].cash -= side.cash || 0;
        s.players[b].cash += side.cash || 0;
        for (const i of side.props || []) s.props[i].owner = b;
        if (side.jailFree) { s.players[a].jailFree -= side.jailFree; s.players[b].jailFree += side.jailFree; }
    };
    move(tr.from, tr.to, tr.give);
    move(tr.to, tr.from, tr.get);
    log(s, `${s.players[tr.to].name} accepted ${s.players[tr.from].name}'s trade.`, now);
    event(s, { kind: 'traded', from: tr.from, to: tr.to });
    return s;
}
