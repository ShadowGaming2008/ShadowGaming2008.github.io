// Shards earned by playing. The payout rules live here; firestore.rules repeats the two caps
// (PER_GAME_MAX and PER_DAY_MAX), so change them in both places.
export const PER_GAME_MAX = 25;
export const PER_DAY_MAX = 60;
const WALLET_MAX = 5000;
const DAY_MS = 86400000;
const MAX_SNAP_PAY = 3;
const GOOD_HAND = 5;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const sum = lines => Math.min(PER_GAME_MAX, lines.reduce((t, l) => t + l.amount, 0));
export const shardDay = (now = Date.now()) => Math.floor(now / DAY_MS);
// What a wallet has already earned from games today.
export const earnedToday = (wallet, now = Date.now()) => wallet?.gameDay === shardDay(now) ? Number(wallet.gameShards) || 0 : 0;

// One Dutch round. `scores` is { playerId: points }, lowest wins; ties all count as winning.
export function dutchPayout({ scores, pid, caller = null, snaps = 0 }) {
    const mine = scores[pid], all = Object.values(scores);
    const won = mine === Math.min(...all);
    const beaten = all.filter(s => s > mine).length;
    const lines = [{ label: 'Finished the round', amount: 2 }];
    if (beaten) lines.push({ label: `Beat ${plural(beaten, 'player')}`, amount: beaten });
    if (won) lines.push({ label: 'Lowest hand', amount: 3 });
    if (won && caller === pid) lines.push({ label: 'Called Dutch and won', amount: 2 });
    if (snaps) lines.push({ label: plural(snaps, 'snap'), amount: Math.min(snaps, MAX_SNAP_PAY) });
    if (mine <= GOOD_HAND) lines.push({ label: `${GOOD_HAND} points or less`, amount: 1 });
    return { lines, total: sum(lines) };
}

// One DiceUp game. `ranked` is the final order, best first. Very short games pay nothing.
export const DICEUP_MIN_TURNS = 12;
export function diceupPayout({ ranked, uid, winner, sets = 0, turns = 0 }) {
    if (turns < DICEUP_MIN_TURNS || !ranked.includes(uid)) return { lines: [], total: 0 };
    const beaten = ranked.length - 1 - ranked.indexOf(uid);
    const lines = [{ label: 'Finished the game', amount: 5 }];
    if (beaten) lines.push({ label: `Beat ${plural(beaten, 'player')}`, amount: beaten * 2 });
    if (winner === uid) lines.push({ label: 'Won the game', amount: 5 });
    if (sets) lines.push({ label: plural(sets, 'full set'), amount: Math.min(sets, 3) });
    return { lines, total: sum(lines) };
}

// Adds a payout to the player's wallet, once per game. `fb` holds the Firestore functions, since
// Dutch and the hub each load Firebase their own way. Resolves to
// { status: 'paid' | 'already' | 'cap' | 'full' | 'failed', gain, today }.
export async function awardShards(fb, uid, key, amount, now = Date.now()) {
    const { db, doc, getDoc, setDoc, runTransaction, serverTimestamp } = fb;
    const ref = doc(db, 'users', uid, 'cosmetics', 'wallet');
    try {
        if (!(await getDoc(ref)).exists()) {
            await setDoc(ref, { tokens: 0, quest5At: null, quest20At: null, lastPurchase: null, createdAt: serverTimestamp() });
        }
        return await runTransaction(db, async tx => {
            const wallet = (await tx.get(ref)).data() || {};
            const tokens = Number(wallet.tokens) || 0, before = earnedToday(wallet, now);
            if (wallet.gameKey === key) return { status: 'already', gain: 0, today: before };
            const gain = Math.min(amount, PER_GAME_MAX, PER_DAY_MAX - before, WALLET_MAX - tokens);
            if (gain <= 0) return { status: before >= PER_DAY_MAX ? 'cap' : 'full', gain: 0, today: before };
            tx.update(ref, { tokens: tokens + gain, gameAt: serverTimestamp(), gameDay: shardDay(now), gameShards: before + gain, gameKey: key });
            return { status: 'paid', gain, today: before + gain };
        });
    } catch (err) {
        console.warn('Shards were not saved:', err?.code || err);
        return { status: 'failed', gain: 0, today: 0 };
    }
}
