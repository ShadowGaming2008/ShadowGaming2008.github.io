// Entries that must vanish when this tab goes away: who is in a lounge, who is
// in a voice channel, which game a lounge is playing.
//
// The database removes them when the connection drops, but that order is used
// up the first time it fires. So after every reconnect it is placed again, and
// each entry carries a heartbeat: anything that stops beating is treated as gone.
import { rtdb, ref, set, remove, onValue, onDisconnect } from './firebase.js';

const BEAT_MS = 60_000;
const STALE_MS = 210_000;
const kept = new Map();   // path -> () => payload
let skew = 0;
let started = false;
let lastBeat = 0;

export const serverNow = () => Date.now() + skew;
export const isFresh = (entry) => !!entry && typeof entry === 'object' && serverNow() - (Number(entry.t) || 0) < STALE_MS;

async function put(path) {
    const make = kept.get(path);
    if (!make) return;
    const r = ref(rtdb, path);
    await onDisconnect(r).remove();
    if (!kept.has(path)) return;
    await set(r, { ...make(), t: serverNow() });
    if (!kept.has(path)) await remove(r);
}
function beat() {
    lastBeat = Date.now();
    kept.forEach((_, path) => put(path).catch(() => {}));
}
function start() {
    if (started) return;
    started = true;
    onValue(ref(rtdb, '.info/serverTimeOffset'), s => { skew = Number(s.val()) || 0; }, () => {});
    onValue(ref(rtdb, '.info/connected'), s => { if (s.val() === true && kept.size) beat(); }, () => {});
    setInterval(() => { if (kept.size) beat(); }, BEAT_MS);
    // A sleeping Chromebook misses beats, so catch up as soon as it wakes.
    document.addEventListener('visibilitychange', () => { if (!document.hidden && kept.size && Date.now() - lastBeat > BEAT_MS) beat(); });
    addEventListener('pagehide', () => kept.forEach((_, path) => remove(ref(rtdb, path)).catch(() => {})));
    addEventListener('pageshow', e => { if (e.persisted && kept.size) beat(); });
}

// Writes the entry and keeps it alive. Call again to change what it says.
export function keepLive(path, make) {
    start();
    kept.set(path, make);
    return put(path);
}
export function refreshLive(path) { return kept.has(path) ? put(path) : Promise.resolve(); }
export function dropLive(path) {
    if (!kept.delete(path)) return;
    const r = ref(rtdb, path);
    remove(r).catch(() => {});
    onDisconnect(r).cancel?.().catch?.(() => {});
}
export function dropAllLive() { [...kept.keys()].forEach(dropLive); }
export const watchLive = start;
