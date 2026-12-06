// Shared app state. Modules read and write S directly and call
// emit('name') so other parts can redraw.
import { db, collection, doc, onSnapshot, setDoc } from './firebase.js';

export const S = {
    user: null,            // Firebase auth user
    me: null,              // users/{uid} doc data
    servers: {},           // serverId -> pointer {name, icon, color}
    serverDocs: {},        // serverId -> full server doc (members etc.) for open/loaded servers
    dms: {},               // dmId -> pointer {otherUid, otherName, ...}
    friends: {},           // otherUid -> {state, name, since}
    profiles: {},          // uid -> live users/{uid} subset
    presence: {},          // uid -> {s, act, since}
    channels: {},          // channelId -> data (active server only)
    voiceParticipants: {}, // serverId -> channelId -> active participant uid list
    voiceRosterError: null,
    ctx: null,             // {type:'home'|'friends'|'dm'|'server'|'library', id, channelId}
    lastMsg: {},           // ctxKey -> ms of newest message
    read: {},              // ctxKey -> ms read up to (local)
    mentions: {},          // ctxKey -> count of unread mentions
    lounge: null,          // {serverId, channelId} the lounge I am in
    lounges: {},           // serverId -> {channelId -> {uid -> person}}
    loungeActs: {},        // serverId -> {channelId -> activity}
    activity: null,        // {game, code, status, ctx, launchedFrom}
    inbox: [],             // mention notifications received for this user
    prefs: {
        sound: true,
        desktop: false,
        collapsed: {},
        mutedServers: {},
        serverOrder: []
    }
};

const listeners = {};
export function on(evt, fn) { (listeners[evt] ||= []).push(fn); }
export function emit(evt, data) { (listeners[evt] || []).forEach(fn => { try { fn(data); } catch (e) { console.error(evt, e); } }); }

export const ctxKey = (c) => {
    if (!c) return null;
    if (c.type === 'dm') return `d_${c.id}`;
    if (c.type === 'server' && c.channelId) return `s_${c.id}_${c.channelId}`;
    return null;
};

export function loadPrefs(uid) {
    readSyncUnsub?.();
    S.read = {};
    try {
        const raw = localStorage.getItem(`hub.prefs.${uid}`);
        if (raw) Object.assign(S.prefs, JSON.parse(raw));
        const rd = localStorage.getItem(`hub.read.${uid}`);
        if (rd) S.read = { ...S.read, ...(JSON.parse(rd) || {}) };
    } catch {}
    readSyncUnsub = onSnapshot(collection(db, 'users', uid, 'readStates'), snap => {
        let changed = false;
        snap.forEach(d => {
            const t = Number(d.data().t) || 0;
            if (t > (S.read[d.id] || 0)) { S.read[d.id] = t; changed = true; }
        });
        if (changed) {
            try { localStorage.setItem(`hub.read.${uid}`, JSON.stringify(S.read)); } catch {}
            emit('unread');
        }
    }, () => {});
    return readSyncUnsub;
}
export function savePrefs() {
    if (!S.user) return;
    try { localStorage.setItem(`hub.prefs.${S.user.uid}`, JSON.stringify(S.prefs)); } catch {}
}
let readSaveT = null;
let readSyncUnsub = null;
let cloudReadT = null;
const cloudReadQueue = new Map();
export function markRead(key, ms = Date.now()) {
    if (!key) return;
    // Inbox entries are timestamped immediately after their chat message is
    // written, so their timestamp can be a few milliseconds newer than the
    // channel's last-message marker. Include those entries when marking the
    // conversation read, otherwise its mention badge comes straight back.
    const latestMention = (S.inbox || []).reduce((latest, item) => item.k === key ? Math.max(latest, Number(item.t) || 0) : latest, 0);
    ms = Math.max(Number(ms) || 0, latestMention);
    if ((S.read[key] || 0) >= ms && !S.mentions[key]) return;
    S.read[key] = Math.max(S.read[key] || 0, ms);
    delete S.mentions[key];
    const uid = S.user?.uid;
    if (uid) cloudReadQueue.set(key, { uid, t: S.read[key] });
    clearTimeout(readSaveT);
    readSaveT = setTimeout(() => {
        if (uid) try { localStorage.setItem(`hub.read.${uid}`, JSON.stringify(S.read)); } catch {}
    }, 300);
    clearTimeout(cloudReadT);
    cloudReadT = setTimeout(() => {
        const pending = [...cloudReadQueue]; cloudReadQueue.clear();
        pending.forEach(([contextId, entry]) => setDoc(doc(db, 'users', entry.uid, 'readStates', contextId), { t: entry.t }, { merge: true }).catch(() => {}));
    }, 700);
    emit('unread');
}
export function isUnread(key) {
    if (!key) return false;
    const last = S.lastMsg[key] || 0;
    return last > (S.read[key] || 0);
}

// Display info for any uid: live profile first, then whatever copies we have.
export function who(uid, fallback = {}) {
    if (uid === S.user?.uid && S.me) return { uid, ...S.me, username: S.me.username || 'Player' };
    const p = S.profiles[uid];
    if (p) return { uid, ...fallback, ...p, username: p.username || fallback.username || fallback.name || 'Player' };
    return { uid, username: fallback.username || fallback.name || 'Player', ...fallback };
}

export function statusOf(uid) {
    const p = S.presence[uid];
    if (!p) return 'offline';
    if (p.s === 'idle' || p.s === 'dnd') return p.s;
    return 'online';
}
