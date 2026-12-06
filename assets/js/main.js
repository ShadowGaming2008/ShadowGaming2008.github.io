// ChatLoop app shell: auth, presence, rail, sidebar, friends, servers,
// profiles and settings. Messages live in chat.js, activities in dock.js.
import {
    db, auth, rtdb, googleProvider, doc, setDoc, getDoc, updateDoc, onSnapshot, collection,
    query, orderBy, serverTimestamp, getDocs, deleteDoc, where, limit, writeBatch, deleteField,
    onAuthStateChanged, signInWithPopup, signOut, createUserWithEmailAndPassword,
    signInWithEmailAndPassword, sendPasswordResetEmail,
    ref, set, update, onDisconnect, onValue, remove, rtdbNow, rtdbQuery, orderByChild, rtdbLimitToLast
} from './firebase.js';
import {
    esc, $, $$, el, avatar, toast, genCode, dmIdFor, colorCss, hashColor, fmtSince, fmtAgo,
    levelFromXP, AVATARS, ACCENTS, blip, debounce, copyText, toMs
} from './util.js';
import { S, on, emit, ctxKey, loadPrefs, savePrefs, markRead, isUnread, who, statusOf } from './state.js';
import { modal, menu, popover, closePopover, togglePopover, confirmBox, promptBox, closeTopModal } from './ui.js';
import { GAMES } from './activities.js';
import { COSMETICS, renderCosmetics } from './cosmetics.js';
import * as Chat from './chat.js';
import * as Dock from './dock.js';
import { ic, glyph, glyphKey, SERVER_GLYPHS } from './icons.js';

const shellIcons = { meSound: 'sound', meSettings: 'gear', openSide: 'menu', compGame: 'gamepad', compEmoji: 'smile', dockShare: 'share', dockExpand: 'expand', dockPop: 'external', dockClose: 'x' };
for (const [id, name] of Object.entries(shellIcons)) {
    const svg = document.getElementById(id)?.querySelector('svg');
    if (svg) svg.outerHTML = ic(name, id === 'openSide' ? 20 : 18);
}
$('#railAddIcon').innerHTML = ic('plus', 24);
$('#railGamesIcon').innerHTML = ic('gamepad', 24);
$('#googleIcon').innerHTML = ic('globe', 18);

// ─────────────────────────────────────────────────────────────────
// Sign in
// ─────────────────────────────────────────────────────────────────
const gate = $('#gate'), boot = $('#boot'), appEl = $('#app');
const connectionNotice = el('<div class="connection-notice" id="connectionNotice" role="status" aria-live="polite" hidden></div>');
appEl.appendChild(connectionNotice);
let reconnectNoticeTimer = null;
function showConnectionState() {
    clearTimeout(reconnectNoticeTimer);
    if (!navigator.onLine) {
        connectionNotice.textContent = 'You are offline. Messages will need a connection to send.';
        connectionNotice.classList.remove('is-online');
        connectionNotice.hidden = false;
    } else if (!connectionNotice.hidden) {
        connectionNotice.textContent = 'Connection restored.';
        connectionNotice.classList.add('is-online');
        reconnectNoticeTimer = setTimeout(() => { connectionNotice.hidden = true; }, 2400);
    }
}
addEventListener('offline', showConnectionState);
addEventListener('online', showConnectionState);
if (!navigator.onLine) showConnectionState();
let gateMode = 'signin';

function setGateMode(mode) {
    gateMode = mode;
    const up = mode === 'signup';
    $('#gateTitle').textContent = up ? 'Create your account' : 'Welcome back!';
    $('#gateSub').textContent = up ? 'Pick a username your friends will recognise.' : 'Sign in to chat with your friends and jump into a game.';
    $('#gateNameField').hidden = !up;
    $('#gateSubmit').textContent = up ? 'Create account' : 'Sign in';
    $('#gateSwitchText').textContent = up ? 'Already have an account?' : 'New here?';
    $('#gateSwitch').textContent = up ? 'Sign in' : 'Create an account';
    $('#gateForgot').hidden = up;
    $('#gatePass').autocomplete = up ? 'new-password' : 'current-password';
    $('#gateError').textContent = '';
}
$('#gateSwitch').addEventListener('click', () => setGateMode(gateMode === 'signin' ? 'signup' : 'signin'));

const AUTH_ERRORS = {
    'auth/invalid-credential': 'That email and password do not match an account.',
    'auth/wrong-password': 'That password is not right for this email.',
    'auth/user-not-found': 'No account uses that email yet. Create one instead.',
    'auth/email-already-in-use': 'An account already uses that email. Sign in instead.',
    'auth/weak-password': 'Use a password with at least 6 characters.',
    'auth/invalid-email': 'Enter a full email address, like name@example.com.',
    'auth/too-many-requests': 'Too many tries. Wait a minute, then try again.',
    'auth/popup-closed-by-user': 'The Google window was closed before signing in.',
    'auth/network-request-failed': 'No connection to the sign-in server. Check your internet.'
};
const authMsg = (e) => AUTH_ERRORS[e?.code] || 'Sign-in failed. Try again.';

$('#googleBtn').addEventListener('click', async () => {
    try { await signInWithPopup(auth, googleProvider); }
    catch (e) { $('#gateError').textContent = authMsg(e); }
});
$('#gateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#gateEmail').value.trim();
    const pass = $('#gatePass').value;
    const err = $('#gateError');
    err.textContent = '';
    if (!email || !pass) { err.textContent = 'Enter your email and password.'; return; }
    const btn = $('#gateSubmit');
    btn.disabled = true;
    try {
        if (gateMode === 'signup') {
            const name = $('#gateName').value.trim();
            if (!name) { err.textContent = 'Choose a username.'; btn.disabled = false; return; }
            sessionStorage.setItem('hub.pendingName', name);
            await createUserWithEmailAndPassword(auth, email, pass);
        } else {
            await signInWithEmailAndPassword(auth, email, pass);
        }
    } catch (ex) {
        err.textContent = authMsg(ex);
    } finally { btn.disabled = false; }
});
$('#gateForgot').addEventListener('click', async () => {
    const email = $('#gateEmail').value.trim();
    if (!email) { $('#gateError').textContent = 'Enter your email first, then press this again.'; return; }
    try { await sendPasswordResetEmail(auth, email); toast('Password reset email sent.', 'success'); }
    catch (e) { $('#gateError').textContent = authMsg(e); }
});

// ─────────────────────────────────────────────────────────────────
// Boot
// ─────────────────────────────────────────────────────────────────
const unsubs = [];
onAuthStateChanged(auth, async (user) => {
    if (!user) {
        unsubs.splice(0).forEach(f => { try { f(); } catch {} });
        S.user = null; S.me = null;
        boot.hidden = true; appEl.hidden = true; gate.hidden = false;
        setGateMode('signin');
        return;
    }
    S.user = user;
    const stopReadSync = loadPrefs(user.uid);
    if (stopReadSync) unsubs.push(stopReadSync);
    gate.hidden = true;
    try { await ensureProfile(); }
    catch (e) {
        console.error('Profile load failed', e);
        toast('Could not load your profile. Check your connection and reload.', 'error');
        return;
    }
    boot.hidden = true;
    appEl.hidden = false;
    applyLook();
    startPresence();
    subscribeServers();
    subscribeDms();
    subscribeFriends();
    subscribeInbox();
    Dock.init();
    Chat.init();
    renderMe();
    route();
});

async function ensureProfile(attempt = 0) {
    const r = doc(db, 'users', S.user.uid);
    let snap;
    try { snap = await getDoc(r); }
    catch (e) {
        if (attempt < 3) { await new Promise(res => setTimeout(res, 700 * (attempt + 1))); return ensureProfile(attempt + 1); }
        throw e;
    }
    if (!snap.exists()) {
        const pending = sessionStorage.getItem('hub.pendingName');
        const username = (pending || S.user.displayName || (S.user.email ? S.user.email.split('@')[0] : 'Player')).slice(0, 24);
        const data = {
            username, usernameLower: username.toLowerCase(),
            displayName: S.user.displayName || '',
            photoURL: S.user.photoURL || '', avatarEmoji: null,
            stats: { gamesPlayed: 0, gamesWon: 0, totalScore: 0, bestScore: null, totalRounds: 0, xp: 0 },
            tokens: 3, bypassTokens: false, lastAdGrant: null,
            avatarDecoration: null, profileEffect: null,
            createdAt: serverTimestamp()
        };
        await setDoc(r, data);
        sessionStorage.removeItem('hub.pendingName');
        S.me = data;
    } else {
        S.me = snap.data();
        const patch = {};
        if (S.me.username && S.me.usernameLower !== S.me.username.toLowerCase()) patch.usernameLower = S.me.username.toLowerCase();
        if (!S.me.createdAt) patch.createdAt = serverTimestamp();
        // Keep the Google photo current: accounts made in Dutch first, or older
        // accounts, can hold an old or empty link.
        if (S.user.photoURL && S.me.photoURL !== S.user.photoURL) patch.photoURL = S.user.photoURL;
        if (Object.keys(patch).length) updateDoc(r, patch).catch(() => {});
    }
    unsubs.push(onSnapshot(r, (s) => {
        if (!s.exists()) return;
        const prev = S.me;
        S.me = s.data();
        renderMe();
        applyLook();
        if (prev && (prev.username !== S.me.username || prev.avatarEmoji !== S.me.avatarEmoji || prev.photoURL !== S.me.photoURL
            || prev.avatarDecoration !== S.me.avatarDecoration || prev.profileEffect !== S.me.profileEffect
            || JSON.stringify(prev.profileColor || null) !== JSON.stringify(S.me.profileColor || null)
            || JSON.stringify(prev.profileBodyColor || null) !== JSON.stringify(S.me.profileBodyColor || null))) {
            propagateMyProfile();
            emit('profiles');
        }
    }));
}

// Copies my current name/avatar into each server's member map and each DM
// pointer so other people see it even before their live subscription loads.
async function propagateMyProfile() {
    const me = S.me, uid = S.user.uid;
    const entry = {
        [`members.${uid}.name`]: me.username || 'Player',
        [`members.${uid}.avatarEmoji`]: me.avatarEmoji || null,
        [`members.${uid}.photoURL`]: me.photoURL || null,
        [`members.${uid}.profileColor`]: me.profileColor || null,
        [`members.${uid}.profileBodyColor`]: me.profileBodyColor || null,
        [`members.${uid}.avatarDecoration`]: me.avatarDecoration || null,
        [`members.${uid}.profileEffect`]: me.profileEffect || null
    };
    await Promise.all(Object.keys(S.servers).map(id => updateDoc(doc(db, 'servers', id), entry).catch(() => {})));
    await Promise.all(Object.values(S.dms).map(d => d.otherUid && setDoc(doc(db, 'users', d.otherUid, 'dms', dmIdFor(uid, d.otherUid)), {
        otherUid: uid, otherName: me.username || 'Player', otherAvatarEmoji: me.avatarEmoji || null,
        otherPhotoURL: me.photoURL || null, otherProfileColor: me.profileColor || null,
        otherProfileBodyColor: me.profileBodyColor || null,
        otherAvatarDecoration: me.avatarDecoration || null, otherProfileEffect: me.profileEffect || null
    }, { merge: true }).catch(() => {})));
}

// ─────────────────────────────────────────────────────────────────
// Live profiles of other people
// ─────────────────────────────────────────────────────────────────
const profileUnsubs = {};
export function watchProfile(uid) {
    if (!uid || uid === S.user?.uid || profileUnsubs[uid]) return;
    profileUnsubs[uid] = onSnapshot(doc(db, 'users', uid), (s) => {
        if (!s.exists()) return;
        const d = s.data();
        const prev = S.profiles[uid];
        S.profiles[uid] = {
            username: d.username, avatarEmoji: d.avatarEmoji, photoURL: d.photoURL,
            profileColor: d.profileColor, bio: d.bio, customStatus: d.customStatus,
            avatarDecoration: d.avatarDecoration || null, profileEffect: d.profileEffect || null,
            createdAt: d.createdAt, stats: d.stats, monopolyStats: d.monopolyStats, bannerColor: d.bannerColor,
            profileBodyColor: d.profileBodyColor || null
        };
        if (!prev || prev.username !== d.username || prev.avatarEmoji !== d.avatarEmoji
            || prev.avatarDecoration !== d.avatarDecoration || prev.profileEffect !== d.profileEffect
            || JSON.stringify(prev.profileColor || null) !== JSON.stringify(d.profileColor || null)
            || JSON.stringify(prev.profileBodyColor || null) !== JSON.stringify(d.profileBodyColor || null)
            || JSON.stringify(prev.bannerColor || null) !== JSON.stringify(d.bannerColor || null)
            || prev.customStatus !== d.customStatus) emitProfilesSoon();
    }, () => {});
}
const emitProfilesSoon = debounce(() => emit('profiles'), 120);

// ─────────────────────────────────────────────────────────────────
// Presence: chatPresence/{uid} = {since, s, act}
// ─────────────────────────────────────────────────────────────────
let myPresence = {};
function presenceStatus() {
    const st = S.me?.status || 'online';
    if (st === 'invisible') return null;
    if (st === 'online' && idle) return 'idle';
    return st;
}
let idle = false;
function writePresence() {
    if (!S.user) return;
    const r = ref(rtdb, `chatPresence/${S.user.uid}`);
    const s = presenceStatus();
    if (!s) { remove(r).catch(() => {}); return; }
    myPresence = { since: myPresence.since || Date.now(), s, ...(S.activity?.code && !S.prefs.hideActivity ? { act: { g: S.activity.game, c: S.activity.code, st: S.activity.status || 'lobby' } } : {}) };
    set(r, { ...myPresence, since: rtdbNow() }).catch(err => console.warn('presence', err));
}
export const refreshPresence = debounce(writePresence, 200);

function startPresence() {
    const r = ref(rtdb, `chatPresence/${S.user.uid}`);
    unsubs.push(onValue(ref(rtdb, '.info/connected'), (snap) => {
        if (snap.val() !== true) return;
        onDisconnect(r).remove().then(writePresence);
    }));
    unsubs.push(onValue(ref(rtdb, 'chatPresence'), (snap) => {
        S.presence = snap.val() || {};
        emitPresenceSoon();
    }));
    // Idle after 10 minutes without input
    let idleT = null;
    const bump = () => {
        if (idle) { idle = false; refreshPresence(); }
        clearTimeout(idleT);
        idleT = setTimeout(() => { idle = true; refreshPresence(); }, 10 * 60 * 1000);
    };
    ['mousemove', 'keydown', 'pointerdown', 'focus'].forEach(e => addEventListener(e, bump, { passive: true }));
    bump();
    addEventListener('pagehide', () => remove(r).catch(() => {}));
}
const emitPresenceSoon = debounce(() => emit('presence'), 150);

// ─────────────────────────────────────────────────────────────────
// Servers
// ─────────────────────────────────────────────────────────────────
const lastMsgUnsubs = {};
function subscribeServers() {
    unsubs.push(onSnapshot(collection(db, 'users', S.user.uid, 'servers'), (snap) => {
        const next = {};
        snap.forEach(d => { next[d.id] = d.data(); });
        S.servers = next;
        // unread listeners per server
        Object.keys(next).forEach(id => {
            if (lastMsgUnsubs[`s_${id}`]) return;
            lastMsgUnsubs[`s_${id}`] = onValue(ref(rtdb, `lastMsg/s/${id}`), (s) => {
                const val = s.val() || {};
                Object.entries(val).forEach(([ch, v]) => noteLastMsg(`s_${id}_${ch}`, v));
                emitUnreadSoon();
            }, () => {});
            Dock.watchServerLounges(id);
        });
        Object.keys(lastMsgUnsubs).filter(k => k.startsWith('s_') && !next[k.slice(2)]).forEach(k => {
            lastMsgUnsubs[k](); delete lastMsgUnsubs[k];
            Dock.unwatchServerLounges(k.slice(2));
        });
        renderRail();
        pruneServers(Object.keys(next));
        if (S.ctx?.type === 'server' && !next[S.ctx.id]) go({ type: 'friends' });
    }));
}

let pruning = false;
async function pruneServers(ids) {
    if (pruning || !ids.length) return;
    pruning = true;
    try {
        for (const id of ids) {
            try {
                const s = await getDoc(doc(db, 'servers', id));
                if (!s.exists() || !(S.user.uid in (s.data().members || {}))) {
                    await deleteDoc(doc(db, 'users', S.user.uid, 'servers', id)).catch(() => {});
                } else {
                    S.serverDocs[id] = { id, ...s.data() };
                }
            } catch {}
        }
        renderRail();
    } finally { pruning = false; }
}

function noteLastMsg(key, v) {
    const t = typeof v === 'object' ? v?.t : v;
    const by = typeof v === 'object' ? v?.by : null;
    if (!t) return;
    const prev = S.lastMsg[key] || 0;
    S.lastMsg[key] = t;
    if (by === S.user.uid) { markRead(key, t); return; }
    const viewing = ctxKey(S.ctx) === key && document.visibilityState === 'visible';
    if (viewing) { markRead(key, t); return; }
    // New DM from someone else: notify
    if (prev && t > prev && key.startsWith('d_') && S.me?.status !== 'dnd') {
        if (S.prefs.sound) blip('msg');
        const dm = S.dms[key.slice(2)];
        desktopNotify(who(dm?.otherUid, { name: dm?.otherName }).username, 'Sent you a message', () => go({ type: 'dm', id: key.slice(2) }));
    }
}
const emitUnreadSoon = debounce(() => emit('unread'), 80);

export function serverUnread(serverId) {
    let unread = false, mentions = 0;
    for (const key of Object.keys(S.lastMsg)) {
        if (!key.startsWith(`s_${serverId}_`)) continue;
        if (isUnread(key)) unread = true;
    }
    for (const [key, n] of Object.entries(S.mentions)) if (key.startsWith(`s_${serverId}_`)) mentions += n;
    if (S.prefs.mutedServers[serverId]) unread = false;
    return { unread, mentions };
}

function renderRail() {
    const host = $('#railServers');
    const ids = orderedServerIds();
    host.innerHTML = ids.map(id => {
        const p = S.servers[id];
        const full = S.serverDocs[id];
        const name = full?.name || p.name || 'Server';
        const icon = full?.icon || p.icon;
        const color = full?.color || p.color || hashColor(name);
        const active = S.ctx?.type === 'server' && S.ctx.id === id;
        const { unread, mentions } = serverUnread(id);
        const live = Object.values(S.loungeActs[id] || {}).some(Boolean) || Object.keys(S.lounges[id] || {}).some(ch => Object.keys(S.lounges[id][ch] || {}).length);
        const initials = name.split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase();
        const iconHtml = glyphKey(icon) ? glyph(icon, 28) : esc(initials);
        return `<button class="rail-btn${active ? ' is-active' : ''}${unread ? ' has-unread' : ''}" data-sid="${id}" data-tip="${esc(name)} · drag to reorder" aria-label="${esc(name)}. Drag to reorder; open the server menu for move controls." draggable="true">
            <span class="rail-pill"></span>
            <span class="rail-face" style="background:${color};color:#fff">${iconHtml}</span>
            ${live ? '<span class="rail-face-live" style="position:absolute;right:10px;top:-1px;width:14px;height:14px;border-radius:50%;background:var(--brass);border:3px solid var(--rail)"></span>' : ''}
            ${mentions ? `<span class="rail-badge" aria-label="${mentions} unread mention${mentions === 1 ? '' : 's'}" title="${mentions} unread mention${mentions === 1 ? '' : 's'}">${mentions > 99 ? '99+' : mentions}</span>` : ''}
        </button>`;
    }).join('');
    const homeActive = ['home', 'friends', 'dm', 'library'].includes(S.ctx?.type) && S.ctx?.type !== 'library';
    $('#railHome').classList.toggle('is-active', homeActive);
    $('#railGames').classList.toggle('is-active', S.ctx?.type === 'library');
    // Home badge: unread DMs + incoming friend requests
    const dmUnread = Object.keys(S.dms).filter(id => isUnread(`d_${id}`)).length;
    const incoming = Object.values(S.friends).filter(f => f.state === 'in').length;
    const total = dmUnread + incoming + Object.entries(S.mentions).filter(([k]) => k.startsWith('d_')).reduce((a, [, n]) => a + n, 0) * 0;
    const badge = $('#railHomeBadge');
    badge.hidden = !total;
    badge.textContent = total > 99 ? '99+' : total;
    $('#railHome').classList.toggle('has-unread', !!total);
    updateTitle();
}

function orderedServerIds() {
    const ids = Object.keys(S.servers).sort((a, b) => toMs(S.servers[a].joinedAt) - toMs(S.servers[b].joinedAt));
    const saved = [...new Set(S.prefs.serverOrder || [])].filter(id => ids.includes(id));
    return [...saved, ...ids.filter(id => !saved.includes(id))];
}

function saveServerOrder(ids) {
    S.prefs.serverOrder = ids;
    savePrefs();
    renderRail();
}

function moveServer(sid, delta) {
    const ids = orderedServerIds();
    const from = ids.indexOf(sid), to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    saveServerOrder(ids);
}

let draggingServerId = null;
$('#railServers').addEventListener('dragstart', e => {
    const b = e.target.closest('[data-sid]');
    if (!b) return;
    draggingServerId = b.dataset.sid;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', draggingServerId);
    requestAnimationFrame(() => b.classList.add('dragging'));
});
$('#railServers').addEventListener('dragover', e => {
    const b = e.target.closest('[data-sid]');
    if (!b || b.dataset.sid === draggingServerId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    $('#railServers').querySelectorAll('.drag-over').forEach(x => x.classList.remove('drag-over'));
    b.classList.add('drag-over');
});
$('#railServers').addEventListener('drop', e => {
    const b = e.target.closest('[data-sid]');
    if (!b || !draggingServerId || b.dataset.sid === draggingServerId) return;
    e.preventDefault();
    const ids = orderedServerIds();
    const from = ids.indexOf(draggingServerId), to = ids.indexOf(b.dataset.sid);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    draggingServerId = null;
    saveServerOrder(ids);
});
$('#railServers').addEventListener('dragend', () => {
    draggingServerId = null;
    $('#railServers').querySelectorAll('.dragging,.drag-over').forEach(x => x.classList.remove('dragging', 'drag-over'));
});

$('#railServers').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sid]');
    if (b) go({ type: 'server', id: b.dataset.sid });
});
$('#railServers').addEventListener('contextmenu', (e) => {
    const b = e.target.closest('[data-sid]');
    if (!b) return;
    e.preventDefault();
    serverMenu(b.dataset.sid, { x: e.clientX, y: e.clientY });
});
$('#railHome').addEventListener('click', () => go({ type: 'friends' }));
$('#railAdd').addEventListener('click', () => addServerModal());
$('#railGames').addEventListener('click', () => go({ type: 'library' }));

function updateTitle() {
    const dmUnread = Object.keys(S.dms).filter(id => isUnread(`d_${id}`)).length;
    const mentions = Object.values(S.mentions).reduce((a, b) => a + b, 0);
    const n = dmUnread + mentions;
    document.title = n ? `(${n}) ChatLoop` : 'ChatLoop';
}

// ─────────────────────────────────────────────────────────────────
// DMs
// ─────────────────────────────────────────────────────────────────
function subscribeDms() {
    unsubs.push(onSnapshot(collection(db, 'users', S.user.uid, 'dms'), (snap) => {
        const next = {};
        snap.forEach(d => { next[d.id] = d.data(); });
        S.dms = next;
        Object.values(next).forEach(d => watchProfile(d.otherUid));
        Object.keys(next).forEach(id => {
            if (lastMsgUnsubs[`d_${id}`]) return;
            lastMsgUnsubs[`d_${id}`] = onValue(ref(rtdb, `lastMsg/d/${id}`), (s) => {
                noteLastMsg(`d_${id}`, s.val());
                emitUnreadSoon();
            }, () => {});
        });
        emit('dms');
    }));
}

export async function openDmWith(otherUid) {
    if (!otherUid || otherUid === S.user.uid) return;
    const dmId = dmIdFor(S.user.uid, otherUid);
    if (S.dms[dmId] && !S.dms[dmId].hidden) { go({ type: 'dm', id: dmId }); return; }
    try {
        let other = S.profiles[otherUid];
        if (!other) {
            const s = await getDoc(doc(db, 'users', otherUid));
            other = s.exists() ? s.data() : {};
        }
        const me = S.me;
        await setDoc(doc(db, 'dms', dmId), { participants: { [S.user.uid]: true, [otherUid]: true }, createdAt: serverTimestamp() }, { merge: true });
        await setDoc(doc(db, 'users', S.user.uid, 'dms', dmId), {
            otherUid, otherName: other.username || 'Player', otherAvatarEmoji: other.avatarEmoji || null,
            otherPhotoURL: other.photoURL || null, otherProfileColor: other.profileColor || null,
            otherProfileBodyColor: other.profileBodyColor || null,
            otherAvatarDecoration: other.avatarDecoration || null, otherProfileEffect: other.profileEffect || null,
            lastActive: serverTimestamp(), hidden: false
        }, { merge: true });
        await setDoc(doc(db, 'users', otherUid, 'dms', dmId), {
            otherUid: S.user.uid, otherName: me.username || 'Player', otherAvatarEmoji: me.avatarEmoji || null,
            otherPhotoURL: me.photoURL || null, otherProfileColor: me.profileColor || null,
            otherProfileBodyColor: me.profileBodyColor || null,
            otherAvatarDecoration: me.avatarDecoration || null, otherProfileEffect: me.profileEffect || null,
            lastActive: serverTimestamp()
        }, { merge: true });
        go({ type: 'dm', id: dmId });
    } catch (e) {
        console.warn(e);
        toast('Could not open that conversation. Try again in a moment.', 'error');
    }
}

async function closeDm(dmId) {
    await setDoc(doc(db, 'users', S.user.uid, 'dms', dmId), { hidden: true }, { merge: true }).catch(() => {});
    if (S.ctx?.type === 'dm' && S.ctx.id === dmId) go({ type: 'friends' });
}

// ─────────────────────────────────────────────────────────────────
// Friends: users/{uid}/friends/{otherUid} = {state:'in'|'out'|'friends'}
// ─────────────────────────────────────────────────────────────────
let friendsOk = true;
function subscribeFriends() {
    unsubs.push(onSnapshot(collection(db, 'users', S.user.uid, 'friends'), (snap) => {
        const next = {};
        snap.forEach(d => { next[d.id] = d.data(); });
        const prevIn = Object.keys(S.friends).filter(k => S.friends[k].state === 'in');
        S.friends = next;
        Object.keys(next).forEach(watchProfile);
        const newIn = Object.keys(next).filter(k => next[k].state === 'in' && !prevIn.includes(k));
        if (newIn.length && prevIn.length + newIn.length > 0 && friendsLoaded) {
            if (S.prefs.sound) blip('mention');
            toast(`${who(newIn[0], { name: next[newIn[0]].name }).username} sent you a friend request.`);
        }
        friendsLoaded = true;
        emit('friends');
    }, (err) => {
        friendsOk = false;
        console.warn('friends listener', err.code);
    }));
}
let friendsLoaded = false;

export async function sendFriendRequest(otherUid, otherName) {
    if (otherUid === S.user.uid) return;
    const existing = S.friends[otherUid];
    if (existing?.state === 'friends') { toast('You are already friends.'); return; }
    if (existing?.state === 'in') return acceptFriend(otherUid);
    try {
        const b = writeBatch(db);
        b.set(doc(db, 'users', S.user.uid, 'friends', otherUid), { state: 'out', name: otherName || 'Player', since: serverTimestamp() });
        b.set(doc(db, 'users', otherUid, 'friends', S.user.uid), { state: 'in', name: S.me.username || 'Player', since: serverTimestamp() });
        await b.commit();
        toast(`Friend request sent to ${otherName || 'them'}.`, 'success');
    } catch (e) { rulesToast(e, 'send friend requests'); }
}
export async function acceptFriend(otherUid) {
    try {
        const b = writeBatch(db);
        b.set(doc(db, 'users', S.user.uid, 'friends', otherUid), { state: 'friends', since: serverTimestamp() }, { merge: true });
        b.set(doc(db, 'users', otherUid, 'friends', S.user.uid), { state: 'friends', name: S.me.username || 'Player', since: serverTimestamp() }, { merge: true });
        await b.commit();
    } catch (e) { rulesToast(e, 'accept friend requests'); }
}
export async function removeFriend(otherUid) {
    try {
        const b = writeBatch(db);
        b.delete(doc(db, 'users', S.user.uid, 'friends', otherUid));
        b.delete(doc(db, 'users', otherUid, 'friends', S.user.uid));
        await b.commit();
    } catch (e) { rulesToast(e, 'change friends'); }
}

export function rulesToast(e, what) {
    console.warn(what, e);
    if (e?.code === 'permission-denied') toast(`Can't ${what} yet: the Firebase rules need the update in firestore.rules.`, 'error');
    else toast(`Could not ${what}. Check your connection and try again.`, 'error');
}

// ─────────────────────────────────────────────────────────────────
// Mentions inbox: inbox/{uid}/{id} = {k, n, from, fromName, text, t}
// ─────────────────────────────────────────────────────────────────
S.inbox = [];
function subscribeInbox() {
    let first = true;
    unsubs.push(onValue(rtdbQuery(ref(rtdb, `inbox/${S.user.uid}`), orderByChild('t'), rtdbLimitToLast(50)), (snap) => {
        const items = [];
        snap.forEach(c => { items.push({ id: c.key, ...c.val() }); });
        items.sort((a, b) => b.t - a.t);
        const newest = items[0];
        if (!first && newest && newest.t > (S.inbox[0]?.t || 0) && newest.from !== S.user.uid && S.me?.status !== 'dnd') {
            if (ctxKey(S.ctx) !== newest.k || document.hidden) {
                if (S.prefs.sound) blip('mention');
                desktopNotify(`${newest.fromName} mentioned you`, newest.text, () => jumpToKey(newest.k));
            }
        }
        first = false;
        S.inbox = items;
        recomputeMentions();
    }, () => {}));
}
function recomputeMentions() {
    const m = {};
    for (const it of S.inbox) {
        if (it.t > (S.read[it.k] || 0)) m[it.k] = (m[it.k] || 0) + 1;
    }
    S.mentions = m;
    emit('unread');
}
on('unread', () => {
    // keep mention counts honest after something is read
    const m = {};
    for (const it of S.inbox || []) if (it.t > (S.read[it.k] || 0)) m[it.k] = (m[it.k] || 0) + 1;
    S.mentions = m;
});

export function jumpToKey(key) {
    if (!key) return;
    if (key.startsWith('d_')) go({ type: 'dm', id: key.slice(2) });
    else {
        const [, sid, ...rest] = key.split('_');
        go({ type: 'server', id: sid, channelId: rest.join('_') });
    }
}

function desktopNotify(title, body, onClick) {
    if (!S.prefs.desktop || !document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
    try {
        const n = new Notification(title, { body: String(body || '').slice(0, 140), icon: 'assets/img/chatloop-icon.png', silent: true });
        n.onclick = () => { focus(); onClick?.(); n.close(); };
    } catch {}
}

// ─────────────────────────────────────────────────────────────────
// Routing: S.ctx + location.hash
// ─────────────────────────────────────────────────────────────────
export function go(ctx, { replace = false } = {}) {
    closePopover();
    S.ctx = ctx;
    const h = ctx.type === 'server' ? `#/s/${ctx.id}${ctx.channelId ? `/${ctx.channelId}` : ''}`
        : ctx.type === 'dm' ? `#/dm/${ctx.id}`
        : ctx.type === 'library' ? '#/games'
        : ctx.type === 'shop' ? '#/shop'
        : ctx.type === 'quests' ? '#/quests'
        : '#/friends';
    if (location.hash !== h) {
        if (replace) history.replaceState(null, '', h); else history.pushState(null, '', h);
    }
    appEl.classList.remove('nav-open');
    $('#scrim').hidden = true;
    render();
}
addEventListener('popstate', () => route());

function route() {
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    const params = new URLSearchParams(location.search);
    if (params.get('join')) {
        // Old invite links: ?join=CODE goes straight to the join dialog
        addServerModal('join', params.get('join'));
        history.replaceState(null, '', location.pathname + location.hash);
    }
    if (parts[0] === 's' && parts[1]) S.ctx = { type: 'server', id: parts[1], channelId: parts[2] || null };
    else if (parts[0] === 'dm' && parts[1]) S.ctx = { type: 'dm', id: parts[1] };
    else if (parts[0] === 'games') S.ctx = { type: 'library' };
    else if (parts[0] === 'shop') S.ctx = { type: 'shop' };
    else if (parts[0] === 'quests') S.ctx = { type: 'quests' };
    else S.ctx = { type: 'friends' };
    if (params.get('play') && GAMES[params.get('play')]) {
        setTimeout(() => Dock.openActivity(params.get('play'), { host: true }), 400);
        history.replaceState(null, '', location.pathname + location.hash);
    }
    render();
}

function showView(name) {
    ['viewChat', 'viewFriends', 'viewLounge', 'viewVoice', 'viewEmpty'].forEach(id => { $(`#${id}`).hidden = id !== name; });
}

let serverUnsub = null, channelsUnsub = null, voiceRosterUnsub = null, openServerId = null;
let pageCosmeticsCleanup = () => {};
function render() {
    pageCosmeticsCleanup();
    pageCosmeticsCleanup = () => {};
    renderRail();
    const c = S.ctx;
    if (c.type !== 'server') teardownServer();
    if (c.type === 'friends') {
        renderHomeSide();
        Chat.close();
        renderFriendsView();
        showMembers(false);
    } else if (c.type === 'library') {
        renderHomeSide();
        Chat.close();
        Dock.renderLibrary($('#viewEmpty'));
        setHead(`<span class="t-ico">${ic('gamepad', 20)}</span><span class="t-name">Game library</span>`);
        $('#mainActions').innerHTML = '';
        showView('viewEmpty');
        showMembers(false);
    } else if (c.type === 'shop' || c.type === 'quests') {
        renderHomeSide();
        Chat.close();
        setHead(`<span class="t-ico">${ic(c.type === 'shop' ? 'chest' : 'trophy', 20)}</span><span class="t-name">${c.type === 'shop' ? 'Shop' : 'Quests'}</span>`);
        $('#mainActions').innerHTML = '';
        const cosmeticsSection = c.type;
        renderCosmetics($('#viewEmpty'), S.user.uid, S.me, () => {
            renderMe();
            propagateMyProfile();
            emit('profiles');
        }, cosmeticsSection).then(cleanup => {
            if (S.ctx?.type !== cosmeticsSection) cleanup();
            else pageCosmeticsCleanup = cleanup;
        });
        showView('viewEmpty');
        showMembers(false);
    } else if (c.type === 'dm') {
        renderHomeSide();
        const d = S.dms[c.id];
        if (!d) {
            // pointer not loaded yet (fresh link) — wait for the dms snapshot
            showView('viewEmpty');
            $('#viewEmpty').innerHTML = '';
            return;
        }
        if (d.hidden) setDoc(doc(db, 'users', S.user.uid, 'dms', c.id), { hidden: false }, { merge: true }).catch(() => {});
        const p = who(d.otherUid, { name: d.otherName, avatarEmoji: d.otherAvatarEmoji, photoURL: d.otherPhotoURL, profileColor: d.otherProfileColor });
        setHead(`<span class="av-wrap" style="position:relative;display:inline-flex">${avatar(p, 24)}</span><span class="t-name">${esc(p.username)}</span>${p.customStatus ? `<span class="t-topic">${esc(p.customStatus)}</span>` : ''}`);
        Chat.renderHeadActions();
        showView('viewChat');
        Chat.open({ type: 'dm', id: c.id, name: p.username, otherUid: d.otherUid });
        showMembers(false);
    } else if (c.type === 'server') {
        openServer(c.id, c.channelId);
    }
}
on('dms', () => {
    if (['friends', 'dm', 'library', 'shop', 'quests'].includes(S.ctx?.type)) renderHomeSide();
    if (S.ctx?.type === 'dm' && !Chat.isOpen('dm', S.ctx.id)) render();
    renderRail();
});
on('friends', () => {
    if (['friends', 'dm', 'library', 'shop', 'quests'].includes(S.ctx?.type)) renderHomeSide();
    if (S.ctx?.type === 'friends') renderFriendsView();
    renderRail();
});
on('presence', () => {
    if (['friends', 'dm', 'library', 'shop', 'quests'].includes(S.ctx?.type)) renderHomeSide();
    if (S.ctx?.type === 'friends') renderFriendsBody(), renderActiveNow();
    if (S.ctx?.type === 'server') renderMembers();
    renderMe();
});
on('profiles', () => {
    if (['friends', 'dm', 'library', 'shop', 'quests'].includes(S.ctx?.type)) renderHomeSide();
    if (S.ctx?.type === 'friends') renderFriendsBody();
    if (S.ctx?.type === 'server') {
        renderMembers();
        if (Object.keys(S.voiceParticipants[S.ctx.id] || {}).length) renderChannels();
    }
});
on('unread', () => {
    renderRail();
    if (['friends', 'dm', 'library', 'shop', 'quests'].includes(S.ctx?.type)) renderHomeSide();
    if (S.ctx?.type === 'server') renderChannels();
});
on('lounges', () => {
    renderRail();
    if (S.ctx?.type === 'server') { renderChannels(); renderMembers(); }
    if (S.ctx?.type === 'friends') renderActiveNow();
});

function setHead(html) { $('#mainTitle').innerHTML = html; }
function showMembers(show) {
    const m = $('#members');
    const mobile = matchMedia('(max-width: 1100px)').matches;
    let mobileOpen = false;
    try { mobileOpen = localStorage.getItem('hub.mobileMembersOpen') === '1'; } catch {}
    const want = show && !(mobile ? !mobileOpen : S.prefs.hideMembers) && !appEl.classList.contains('dock-open');
    m.hidden = !want;
    m.classList.toggle('overlay-open', want && mobile);
    if (mobile) $('#scrim').hidden = !want;
}

// ─────────────────────────────────────────────────────────────────
// Home sidebar (friends, library, DMs)
// ─────────────────────────────────────────────────────────────────
function renderHomeSide() {
    $('#sideHead').innerHTML = `<button class="search-fake" id="openQs">Find or start a conversation</button>`;
    $('#openQs').addEventListener('click', quickSwitcher);
    const incoming = Object.values(S.friends).filter(f => f.state === 'in').length;
    const ids = Object.keys(S.dms).filter(id => !S.dms[id].hidden || isUnread(`d_${id}`))
        .sort((a, b) => (S.lastMsg[`d_${b}`] || toMs(S.dms[b].lastActive)) - (S.lastMsg[`d_${a}`] || toMs(S.dms[a].lastActive)));
    const c = S.ctx;
    $('#sideBody').innerHTML = `
        <button class="nav-row${c.type === 'friends' ? ' is-active' : ''}" data-nav="friends">
            <span class="nav-ico">${ic('users', 22)}</span>
            Friends${incoming ? `<span class="count">${incoming}</span>` : ''}
        </button>
        <button class="nav-row${c.type === 'library' ? ' is-active' : ''}" data-nav="library">
            <span class="nav-ico" style="color:var(--online)">${ic('gamepad', 18)}</span> Game library
        </button>
        <button class="nav-row${c.type === 'shop' ? ' is-active' : ''}" data-nav="shop">
            <span class="nav-ico" style="color:var(--accent)">${ic('chest', 18)}</span> Shop
        </button>
        <button class="nav-row${c.type === 'quests' ? ' is-active' : ''}" data-nav="quests">
            <span class="nav-ico" style="color:var(--online)">${ic('trophy', 18)}</span> Quests
        </button>
        <div class="sec-label"><span>Direct messages</span><button id="newDmBtn" data-tip="New message" aria-label="New message">${ic('plus', 16)}</button></div>
        ${ids.length ? ids.map(id => {
            const d = S.dms[id];
            const p = who(d.otherUid, { name: d.otherName, avatarEmoji: d.otherAvatarEmoji, photoURL: d.otherPhotoURL, profileColor: d.otherProfileColor });
            const st = statusOf(d.otherUid);
            const act = S.presence[d.otherUid]?.act;
            const sub = act ? `Playing ${GAMES[act.g]?.name || 'a game'}` : (p.customStatus || '');
            const unread = isUnread(`d_${id}`);
            return `<button class="nav-row dm-row${c.type === 'dm' && c.id === id ? ' is-active' : ''}${unread ? ' unread' : ''}" data-dm="${id}">
                <span class="av-wrap">${avatar(p, 32)}<span class="status-dot ${act ? 'playing' : st}"></span></span>
                <span class="dm-text"><span class="dm-name">${esc(p.username)}</span>${sub ? `<span class="dm-sub${act ? ' playing' : ''}">${esc(sub)}</span>` : ''}</span>
                ${unread ? '<span class="count" style="background:var(--danger)">•</span>' : ''}
                <span class="row-x" data-close-dm="${id}" role="button" aria-label="Close conversation">${ic('x', 14)}</span>
            </button>`;
        }).join('') : `<p style="color:var(--faint);font-size:13px;padding:8px">No conversations yet. Add a friend or press + to message someone.</p>`}
    `;
}
$('#sideBody').addEventListener('click', (e) => {
    const x = e.target.closest('[data-close-dm]');
    if (x) { e.stopPropagation(); closeDm(x.dataset.closeDm); return; }
    const voiceChannel = e.target.closest('[data-voice-channel]');
    if (voiceChannel) { go({ type: 'server', id: S.ctx.id, channelId: '__voice__' }); return; }
    const nav = e.target.closest('[data-nav]');
    if (nav) { go({ type: nav.dataset.nav }); return; }
    const dm = e.target.closest('[data-dm]');
    if (dm) { go({ type: 'dm', id: dm.dataset.dm }); return; }
    if (e.target.closest('#newDmBtn')) { newDmModal(); return; }
    const ch = e.target.closest('[data-ch]');
    if (ch && !e.target.closest('[data-ch-edit]') && !e.target.closest('[data-ch-invite]')) {
        const chan = S.channels[ch.dataset.ch];
        if (chan?.type === 'lounge') Dock.enterLounge(S.ctx.id, ch.dataset.ch);
        go({ type: 'server', id: S.ctx.id, channelId: ch.dataset.ch });
        return;
    }
    const edit = e.target.closest('[data-ch-edit]');
    if (edit) { channelModal(S.ctx.id, edit.dataset.chEdit); return; }
    const inv = e.target.closest('[data-ch-invite]');
    if (inv) { inviteModal(S.ctx.id); return; }
    const addCh = e.target.closest('[data-add-ch]');
    if (addCh) { channelModal(S.ctx.id, null, addCh.dataset.addCh); return; }
    const sec = e.target.closest('[data-sec]');
    if (sec) {
        const k = `${S.ctx.id}:${sec.dataset.sec}`;
        S.prefs.collapsed[k] = !S.prefs.collapsed[k];
        savePrefs();
        renderChannels();
        return;
    }
    const person = e.target.closest('[data-person]');
    if (person) { profileCard(person.dataset.person, person); }
});
$('#sideBody').addEventListener('contextmenu', (e) => {
    const dm = e.target.closest('[data-dm]');
    if (dm) {
        e.preventDefault();
        const d = S.dms[dm.dataset.dm];
        menu({ x: e.clientX, y: e.clientY }, [
            { label: 'Profile', onClick: () => profileCard(d.otherUid, { x: e.clientX, y: e.clientY }) },
            { label: 'Mark as read', onClick: () => markRead(`d_${dm.dataset.dm}`, S.lastMsg[`d_${dm.dataset.dm}`] || Date.now()) },
            'sep',
            { label: 'Close conversation', onClick: () => closeDm(dm.dataset.dm) }
        ], { side: 'right' });
    }
    const ch = e.target.closest('[data-ch]');
    if (ch) {
        e.preventDefault();
        const sid = S.ctx.id, cid = ch.dataset.ch;
        const owner = S.serverDocs[sid]?.ownerId === S.user.uid;
        menu({ x: e.clientX, y: e.clientY }, [
            { label: 'Mark as read', onClick: () => markRead(`s_${sid}_${cid}`, S.lastMsg[`s_${sid}_${cid}`] || Date.now()) },
            { label: 'Copy link', onClick: () => copyText(`${location.origin}${location.pathname}#/s/${sid}/${cid}`).then(() => toast('Link copied.')) },
            owner && 'sep',
            owner && { label: 'Edit channel', onClick: () => channelModal(sid, cid) },
            owner && { label: 'Delete channel', danger: true, onClick: () => deleteChannel(sid, cid) }
        ], { side: 'right' });
    }
});

// ─────────────────────────────────────────────────────────────────
// Friends view
// ─────────────────────────────────────────────────────────────────
let friendsTab = 'online';
function renderFriendsView() {
    const incoming = Object.values(S.friends).filter(f => f.state === 'in').length;
    setHead(`<span class="t-ico">${ic('user', 20)}</span><span class="t-name">Friends</span>
        <span style="width:1px;height:24px;background:var(--line);margin:0 6px"></span>
        <div class="f-tabs">
            ${['online', 'all', 'pending'].map(t => `<button class="f-tab${friendsTab === t ? ' is-active' : ''}" data-ftab="${t}">${t === 'online' ? 'Online' : t === 'all' ? 'All' : 'Pending'}${t === 'pending' && incoming ? `<span class="count">${incoming}</span>` : ''}</button>`).join('')}
            <button class="f-tab add${friendsTab === 'add' ? ' is-active' : ''}" data-ftab="add">Add friend</button>
        </div>`);
    $('#mainActions').innerHTML = `<button class="icon-btn" id="newDmTop" data-tip="New message" aria-label="New message">${ic('chat-plus', 20)}</button>`;
    $('#newDmTop').addEventListener('click', newDmModal);
    $$('#mainTitle [data-ftab]').forEach(b => b.addEventListener('click', () => { friendsTab = b.dataset.ftab; renderFriendsView(); }));
    $('#viewFriends').innerHTML = `<div class="friends"><div class="friends-main"><div class="f-body" id="fBody"></div></div><aside class="active-now" id="activeNow"></aside></div>`;
    showView('viewFriends');
    renderFriendsBody();
    renderActiveNow();
}

function friendRow(uid, f) {
    const p = who(uid, { name: f.name });
    const st = statusOf(uid);
    const act = S.presence[uid]?.act;
    let sub, acts;
    if (f.state === 'in') {
        sub = 'Sent you a friend request';
        acts = `<button class="round-btn ok" data-f-accept="${uid}" data-tip="Accept" aria-label="Accept">${ic('check', 18)}</button><button class="round-btn no" data-f-remove="${uid}" data-tip="Decline" aria-label="Decline">${ic('x', 18)}</button>`;
    } else if (f.state === 'out') {
        sub = 'Request sent';
        acts = `<button class="round-btn no" data-f-remove="${uid}" data-tip="Cancel request" aria-label="Cancel request">${ic('x', 18)}</button>`;
    } else {
        sub = act ? `Playing ${GAMES[act.g]?.name || 'a game'}` : (p.customStatus || ({ online: 'Online', idle: 'Idle', dnd: 'Do not disturb', offline: 'Offline' })[st]);
        acts = `<button class="round-btn" data-f-msg="${uid}" data-tip="Message" aria-label="Message">${ic('chat', 18)}</button>
                <button class="round-btn" data-f-more="${uid}" data-tip="More" aria-label="More">${ic('dots', 18)}</button>`;
    }
    return `<div class="f-row" data-f-open="${uid}">
        <span class="av-wrap">${avatar(p, 36)}<span class="status-dot ${act ? 'playing' : st}"></span></span>
        <div class="f-text"><div class="f-name">${esc(p.username)}</div><div class="f-sub${act ? ' playing' : ''}">${esc(sub)}</div></div>
        <div class="f-acts">${acts}</div>
    </div>`;
}

function renderFriendsBody() {
    const body = $('#fBody');
    if (!body) return;
    if (friendsTab === 'add') {
        body.innerHTML = `<div class="add-friend">
            <h3>Add a friend</h3>
            <p>Search for someone by their username. They get a request they can accept.</p>
            <div class="af-box"><input id="afInput" placeholder="Type a username" autocomplete="off" maxlength="24" aria-label="Username"><button class="btn btn-primary btn-sm" id="afBtn">Search</button></div>
            <div class="af-results" id="afResults"></div>
            ${friendsOk ? '' : '<p class="hint" style="margin-top:12px">Friends need the updated Firebase rules (firestore.rules) before they work.</p>'}
        </div>`;
        const input = $('#afInput');
        const run = async () => {
            const term = input.value.trim().toLowerCase();
            const out = $('#afResults');
            if (!term) { out.innerHTML = ''; return; }
            out.innerHTML = '<p class="hint">Searching…</p>';
            const res = await searchUsers(term);
            out.innerHTML = res.length ? res.map(r => {
                const f = S.friends[r.uid];
                const label = f?.state === 'friends' ? 'Friends' : f?.state === 'out' ? 'Request sent' : f?.state === 'in' ? 'Accept request' : 'Send request';
                return `<div class="f-row"><span class="av-wrap">${avatar(r, 36)}</span><div class="f-text"><div class="f-name">${esc(r.username || 'Player')}</div></div>
                    <button class="btn btn-sm ${f?.state === 'friends' || f?.state === 'out' ? 'btn-ghost' : 'btn-primary'}" data-af="${r.uid}" data-name="${esc(r.username || 'Player')}" ${f?.state === 'friends' || f?.state === 'out' ? 'disabled' : ''}>${label}</button></div>`;
            }).join('') : `<p class="hint">No one goes by "${esc(term)}". Check the spelling, usernames are matched from the start.</p>`;
        };
        input.addEventListener('input', debounce(run, 300));
        input.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
        $('#afBtn').addEventListener('click', run);
        input.focus();
        return;
    }
    const entries = Object.entries(S.friends);
    let list;
    if (friendsTab === 'pending') list = entries.filter(([, f]) => f.state === 'in' || f.state === 'out');
    else if (friendsTab === 'online') list = entries.filter(([uid, f]) => f.state === 'friends' && statusOf(uid) !== 'offline');
    else list = entries.filter(([, f]) => f.state === 'friends');
    list.sort((a, b) => who(a[0], { name: a[1].name }).username.localeCompare(who(b[0], { name: b[1].name }).username));
    const title = friendsTab === 'pending' ? 'Pending' : friendsTab === 'online' ? 'Online' : 'All friends';
    if (!list.length) {
        const copy = friendsTab === 'pending'
            ? ['No pending requests', 'Friend requests you send and receive show up here.']
            : friendsTab === 'online'
                ? ['None of your friends are online', 'When they come online they appear here. You can still message them.']
                : ['No friends yet', 'Add people by username to see when they are online and what they are playing.'];
        body.innerHTML = `<div class="empty-state"><img src="assets/img/empty-friends.svg" alt=""><h3>${copy[0]}</h3><p>${copy[1]}</p><button class="btn btn-primary" id="goAdd">Add a friend</button></div>`;
        $('#goAdd').addEventListener('click', () => { friendsTab = 'add'; renderFriendsView(); });
        return;
    }
    body.innerHTML = `<input class="input f-search" id="fFilter" placeholder="Search" aria-label="Search friends"><p class="f-heading">${title}: ${list.length}</p><div id="fList">${list.map(([uid, f]) => friendRow(uid, f)).join('')}</div>`;
    $('#fFilter').addEventListener('input', (e) => {
        const t = e.target.value.trim().toLowerCase();
        $('#fList').innerHTML = list.filter(([uid, f]) => who(uid, { name: f.name }).username.toLowerCase().includes(t)).map(([uid, f]) => friendRow(uid, f)).join('');
    });
}
$('#viewFriends').addEventListener('click', (e) => {
    const t = e.target;
    const acc = t.closest('[data-f-accept]'); if (acc) { e.stopPropagation(); acceptFriend(acc.dataset.fAccept); return; }
    const rem = t.closest('[data-f-remove]'); if (rem) { e.stopPropagation(); removeFriend(rem.dataset.fRemove); return; }
    const msg = t.closest('[data-f-msg]'); if (msg) { e.stopPropagation(); openDmWith(msg.dataset.fMsg); return; }
    const more = t.closest('[data-f-more]');
    if (more) {
        e.stopPropagation();
        const uid = more.dataset.fMore;
        const act = S.presence[uid]?.act;
        menu(more, [
            act && { label: `Join their ${GAMES[act.g]?.name || 'game'}`, onClick: () => Dock.openActivity(act.g, { join: act.c }) },
            { label: 'Profile', onClick: () => profileCard(uid, more) },
            'sep',
            { label: 'Remove friend', danger: true, onClick: async () => { if (await confirmBox({ title: 'Remove friend', text: `Remove ${who(uid).username} from your friends?`, confirm: 'Remove friend', danger: true })) removeFriend(uid); } }
        ], { side: 'bottom', align: 'end' });
        return;
    }
    const af = t.closest('[data-af]'); if (af) { sendFriendRequest(af.dataset.af, af.dataset.name).then(() => renderFriendsBody()); return; }
    const join = t.closest('[data-an-join]'); if (join) { Dock.openActivity(join.dataset.g, { join: join.dataset.anJoin }); return; }
    const person = t.closest('.f-row[data-f-open] .av-wrap, .f-row[data-f-open] .f-name');
    if (person) { const r = person.closest('[data-f-open]'); profileCard(r.dataset.fOpen, person); return; }
    const row = t.closest('[data-f-open]'); if (row) { const f = S.friends[row.dataset.fOpen]; if (f?.state === 'friends') openDmWith(row.dataset.fOpen); else profileCard(row.dataset.fOpen, row); }
});

function renderActiveNow() {
    const host = $('#activeNow');
    if (!host) return;
    const playing = Object.entries(S.friends).filter(([uid, f]) => f.state === 'friends' && S.presence[uid]?.act);
    host.innerHTML = `<h3>Active now</h3>` + (playing.length ? playing.map(([uid, f]) => {
        const p = who(uid, { name: f.name });
        const act = S.presence[uid].act;
        const g = GAMES[act.g] || {};
        return `<div class="an-card">
            <div class="an-who"><span class="av-wrap" style="position:relative">${avatar(p, 32)}<span class="status-dot playing"></span></span><div><b>${esc(p.username)}</b><small>${esc(g.name || 'Game')}</small></div></div>
            <div class="an-game"><img src="${g.icon}" alt=""><div><b>${esc(g.name || 'Game')}</b><small>${act.st === 'playing' ? 'Game in progress' : 'Waiting in the lobby'}</small></div>
            ${act.st === 'lobby' ? `<button class="btn btn-brass btn-sm" data-an-join="${esc(act.c)}" data-g="${esc(act.g)}">Join</button>` : ''}</div>
        </div>`;
    }).join('') : `<div class="an-empty"><b>It's quiet for now</b>When a friend starts a game, like Dutch or DiceUp, it shows up here and you can jump in.</div>`);
}

async function searchUsers(term) {
    try {
        const q = query(collection(db, 'users'), where('usernameLower', '>=', term), where('usernameLower', '<=', term + ''), limit(12));
        const snap = await getDocs(q);
        const out = [];
        snap.forEach(d => { if (d.id !== S.user.uid) out.push({ uid: d.id, ...d.data() }); });
        return out;
    } catch (e) { console.warn(e); return []; }
}

function newDmModal() {
    const friends = Object.entries(S.friends).filter(([, f]) => f.state === 'friends');
    const m = modal({
        title: 'Message someone', sub: 'Pick a friend, or search any username.', left: true,
        body: `<input class="input" id="ndSearch" placeholder="Type a username" autocomplete="off" aria-label="Username"><div id="ndList" style="margin-top:12px;max-height:320px;overflow:auto"></div>`
    });
    const list = m.body.querySelector('#ndList');
    const draw = (rows) => {
        list.innerHTML = rows.length ? rows.map(r => `<button class="nav-row dm-row" data-nd="${r.uid}"><span class="av-wrap">${avatar(r, 32)}</span><span class="dm-text"><span class="dm-name">${esc(r.username || 'Player')}</span></span></button>`).join('')
            : '<p class="hint">No matches yet.</p>';
    };
    draw(friends.map(([uid, f]) => who(uid, { name: f.name })));
    m.body.querySelector('#ndSearch').addEventListener('input', debounce(async (e) => {
        const t = e.target.value.trim().toLowerCase();
        if (!t) { draw(friends.map(([uid, f]) => who(uid, { name: f.name }))); return; }
        draw(await searchUsers(t));
    }, 250));
    list.addEventListener('click', (e) => {
        const b = e.target.closest('[data-nd]');
        if (b) { m.close(); openDmWith(b.dataset.nd); }
    });
}

// ─────────────────────────────────────────────────────────────────
// Server view
// ─────────────────────────────────────────────────────────────────
function teardownServer() {
    if (serverUnsub) { serverUnsub(); serverUnsub = null; }
    if (channelsUnsub) { channelsUnsub(); channelsUnsub = null; }
    if (voiceRosterUnsub) { voiceRosterUnsub(); voiceRosterUnsub = null; }
    openServerId = null;
    S.channels = {};
    S.voiceParticipants = {};
    S.voiceRosterError = null;
}

const VOICE_CHANNEL_ID = '__voice__';
const MAX_VOICE_CHANNELS = 8;
function isVoiceChannel(channelId) { return channelId === VOICE_CHANNEL_ID || S.channels[channelId]?.type === 'voice'; }
function watchVoiceRoster(sid) {
    if (voiceRosterUnsub) return;
    voiceRosterUnsub = onSnapshot(query(collection(db, 'servers', sid, 'voiceCalls'), where('active', '==', true), limit(20)), (snap) => {
        const byChannel = {};
        snap.forEach(call => {
            const data = call.data();
            const channelId = data.channelId || VOICE_CHANNEL_ID;
            if (!byChannel[channelId]) byChannel[channelId] = Object.entries(data.participants || {}).filter(([, joined]) => joined).map(([uid]) => uid);
        });
        S.voiceParticipants = { [sid]: byChannel };
        S.voiceRosterError = null;
        if (S.ctx?.type === 'server' && S.ctx.id === sid) renderChannels();
    }, (err) => {
        S.voiceParticipants = { [sid]: {} };
        S.voiceRosterError = err?.code || 'unavailable';
        if (S.ctx?.type === 'server' && S.ctx.id === sid) renderChannels();
    });
}
function updateVoiceRosterWatch(sid, channelId) {
    if (isVoiceChannel(channelId)) {
        voiceRosterUnsub?.();
        voiceRosterUnsub = null;
        S.voiceRosterError = null;
    } else watchVoiceRoster(sid);
}
on('voice-roster', ({ serverId, channels }) => {
    if (S.ctx?.type !== 'server' || S.ctx.id !== serverId) return;
    S.voiceParticipants = { [serverId]: channels };
    S.voiceRosterError = null;
    renderChannels();
});
on('voice-roster-error', ({ serverId, code }) => {
    if (S.ctx?.type !== 'server' || S.ctx.id !== serverId) return;
    S.voiceParticipants = { [serverId]: {} };
    S.voiceRosterError = code || 'unavailable';
    renderChannels();
});

function openServer(sid, channelId) {
    if (openServerId !== sid) {
        teardownServer();
        openServerId = sid;
        updateVoiceRosterWatch(sid, channelId);
        let first = true;
        serverUnsub = onSnapshot(doc(db, 'servers', sid), (s) => {
            if (!s.exists()) { toast('That server no longer exists.'); deleteDoc(doc(db, 'users', S.user.uid, 'servers', sid)).catch(() => {}); go({ type: 'friends' }); return; }
            S.serverDocs[sid] = { id: sid, ...s.data() };
            if (!(S.user.uid in (S.serverDocs[sid].members || {}))) {
                toast('You are no longer a member of that server.');
                deleteDoc(doc(db, 'users', S.user.uid, 'servers', sid)).catch(() => {});
                go({ type: 'friends' });
                return;
            }
            Object.keys(S.serverDocs[sid].members || {}).forEach(watchProfile);
            renderServerHead();
            renderChannels();
            renderMembers();
            renderRail();
            if (first) { first = false; ensureDefaultChannel(sid); }
        }, (err) => { console.warn(err); toast('Could not open that server.', 'error'); go({ type: 'friends' }); });
        channelsUnsub = onSnapshot(query(collection(db, 'servers', sid, 'channels'), orderBy('createdAt', 'asc')), (snap) => {
            const next = {};
            snap.forEach(d => { next[d.id] = d.data(); });
            S.channels = next;
            if (S.ctx?.type !== 'server' || S.ctx.id !== sid) return;
            updateVoiceRosterWatch(sid, S.ctx.channelId);
            const ids = sortedChannelIds();
            if (!S.ctx.channelId || (S.ctx.channelId !== VOICE_CHANNEL_ID && !next[S.ctx.channelId])) {
                const firstText = ids.find(id => (next[id].type || 'text') === 'text') || ids[0] || null;
                if (firstText) { S.ctx.channelId = firstText; history.replaceState(null, '', `#/s/${sid}/${firstText}`); }
            }
            renderChannels();
            showChannel();
        }, (err) => console.warn('channels', err));
    }
    if (channelId !== undefined && channelId !== null) S.ctx.channelId = channelId;
    updateVoiceRosterWatch(sid, S.ctx.channelId);
    renderServerHead();
    renderChannels();
    showMembers(true);
    renderMembers();
    showChannel();
}

async function ensureDefaultChannel(sid) {
    const sd = S.serverDocs[sid];
    if (sd?.ownerId !== S.user.uid) return;
    try {
        const snap = await getDocs(collection(db, 'servers', sid, 'channels'));
        if (!snap.empty) return;
        await setDoc(doc(db, 'servers', sid, 'channels', 'general'), { name: 'general', type: 'text', createdAt: serverTimestamp() });
        await setDoc(doc(db, 'servers', sid, 'channels', 'game-lounge'), { name: 'Game lounge', type: 'lounge', createdAt: serverTimestamp() });
    } catch {}
}

function sortedChannelIds() {
    return Object.keys(S.channels).sort((a, b) => {
        const pa = S.channels[a].position ?? 1e9, pb = S.channels[b].position ?? 1e9;
        if (pa !== pb) return pa - pb;
        return toMs(S.channels[a].createdAt) - toMs(S.channels[b].createdAt);
    });
}

function renderServerHead() {
    const sd = S.serverDocs[S.ctx?.id];
    if (!sd || S.ctx.type !== 'server') return;
    $('#sideHead').innerHTML = `<button class="server-menu-btn" id="serverMenuBtn" aria-haspopup="menu"><h2>${esc(sd.name || 'Server')}</h2>${ic('chevron-down', 18)}</button>`;
    $('#serverMenuBtn').addEventListener('click', (e) => serverMenu(sd.id, e.currentTarget));
}

function renderChannels() {
    if (S.ctx?.type !== 'server') return;
    const sid = S.ctx.id;
    const sd = S.serverDocs[sid];
    const owner = sd?.ownerId === S.user.uid;
    const ids = sortedChannelIds();
    const text = ids.filter(id => (S.channels[id].type || 'text') === 'text');
    const voiceChannels = ids.filter(id => S.channels[id].type === 'voice');
    const lounges = ids.filter(id => S.channels[id].type === 'lounge');
    const col = (k) => S.prefs.collapsed[`${sid}:${k}`];
    const voicePeopleHtml = channelId => {
        const ids = S.voiceParticipants[sid]?.[channelId] || [];
        if (!ids.length) {
            const status = S.voiceRosterError === 'resource-exhausted' ? 'Roster paused · free quota reached'
                : S.voiceRosterError === 'permission-denied' ? 'Roster not available'
                : S.voiceRosterError ? 'Could not load members' : '';
            return status ? `<div class="voice-roster-state">${esc(status)}</div>` : '';
        }
        return `<div class="voice-channel-people">${ids.map(uid => {
            const p = who(uid, sd?.members?.[uid] || {});
            return `<div class="voice-channel-person" data-person="${uid}">${avatar(p, 22)}<span>${esc(p.username)}</span><span class="voice-member-live">LIVE</span></div>`;
        }).join('')}</div>`;
    };
    const voiceRows = col('voice') ? '' : [
        `<button type="button" class="ch-row voice-channel${S.ctx.channelId === VOICE_CHANNEL_ID ? ' is-active' : ''}" data-voice-channel aria-label="Open Voice Lounge"><span class="ch-ico">${ic('sound', 16)}</span><span class="ch-name">Voice Lounge</span><span class="voice-limit">8 max</span></button>${voicePeopleHtml(VOICE_CHANNEL_ID)}`,
        ...voiceChannels.map(id => {
            const ch = S.channels[id];
            const active = S.ctx.channelId === id;
            return `<div role="button" tabindex="0" class="ch-row voice-channel${active ? ' is-active' : ''}" data-ch="${esc(id)}"><span class="ch-ico">${ic('sound', 16)}</span><span class="ch-name">${esc(ch.name)}</span><span class="voice-limit">8 max</span><span class="ch-tools">${owner ? `<button data-ch-edit="${esc(id)}" data-tip="Edit voice channel" aria-label="Edit voice channel">${ic('gear', 16)}</button>` : ''}</span></div>${voicePeopleHtml(id)}`;
        })
    ].join('');
    const voiceFull = voiceChannels.length >= MAX_VOICE_CHANNELS;
    const textRows = text.map(id => {
        const ch = S.channels[id];
        const key = `s_${sid}_${id}`;
        const active = S.ctx.channelId === id;
        if (col('text') && !active && !isUnread(key)) return '';
        const mentions = S.mentions[key] || 0;
        return `<div role="button" tabindex="0" class="ch-row${active ? ' is-active' : ''}${isUnread(key) && !active ? ' unread' : ''}" data-ch="${id}">
            <span class="ch-ico">#</span><span class="ch-name">${esc(ch.name)}</span>
            ${mentions ? `<span class="count" aria-label="${mentions} unread mention${mentions === 1 ? '' : 's'}" title="${mentions} unread mention${mentions === 1 ? '' : 's'}">${mentions}</span>` : ''}
            <span class="ch-tools">${owner ? `<button data-ch-invite="1" data-tip="Invite people" aria-label="Invite people">${ic('user-plus', 16)}</button><button data-ch-edit="${id}" data-tip="Edit channel" aria-label="Edit channel">${ic('gear', 16)}</button>` : ''}</span>
        </div>`;
    }).join('');
    const loungeRows = lounges.map(id => {
        const ch = S.channels[id];
        const people = S.lounges[sid]?.[id] || {};
        const act = S.loungeActs[sid]?.[id];
        const active = S.ctx.channelId === id;
        const pids = Object.keys(people);
        if (col('lounge') && !pids.length && !active) return '';
        return `<div role="button" tabindex="0" class="ch-row lounge${active ? ' is-active' : ''}${pids.length ? ' live' : ''}" data-ch="${id}">
            <span class="ch-ico">${act ? ic('gamepad', 16) : ic('lounge', 16)}</span><span class="ch-name">${esc(ch.name)}</span>
            <span class="ch-tools">${owner ? `<button data-ch-edit="${id}" data-tip="Edit lounge" aria-label="Edit lounge">${ic('gear', 16)}</button>` : ''}</span>
        </div>
        ${act ? `<div class="lounge-live">Playing <b>${esc(GAMES[act.g]?.name || 'a game')}</b>, ${act.st === 'playing' ? 'in progress' : 'lobby open'}</div>` : ''}
        ${pids.length ? `<div class="lounge-people">${pids.map(uid => {
            const p = who(uid, people[uid]);
            return `<div class="lounge-person" data-person="${uid}">${avatar(p, 22)}<span>${esc(p.username)}</span>${people[uid].g ? `<span class="tag">${esc(GAMES[people[uid].g]?.name || '')}</span>` : ''}</div>`;
        }).join('')}</div>` : ''}`;
    }).join('');
    $('#sideBody').innerHTML = `
        <div class="sec-label toggle${col('text') ? ' collapsed' : ''}" data-sec="text"><span><span class="caret">${ic('chevron-down', 12)}</span> Text channels</span>${owner ? `<button data-add-ch="text" data-tip="Create channel" aria-label="Create channel">${ic('plus', 16)}</button>` : ''}</div>
        ${textRows || (owner ? '' : '<p class="hint" style="margin:6px 8px">No text channels yet.</p>')}
        <div class="sec-label toggle${col('voice') ? ' collapsed' : ''}" data-sec="voice"><span><span class="caret">${ic('chevron-down', 12)}</span> Voice channels</span>${owner ? `<button data-add-ch="voice" data-tip="${voiceFull ? 'Maximum of 8 voice channels' : 'Create voice channel'}" aria-label="Create voice channel" ${voiceFull ? 'disabled aria-disabled="true"' : ''}>${ic('plus', 16)}</button>` : ''}</div>
        ${voiceRows}${voiceFull && owner ? '<p class="hint" style="margin:4px 8px">Maximum of 8 custom voice channels.</p>' : ''}
        <div class="sec-label toggle${col('lounge') ? ' collapsed' : ''}" data-sec="lounge"><span><span class="caret">${ic('chevron-down', 12)}</span> Game lounges</span>${owner ? `<button data-add-ch="lounge" data-tip="Create lounge" aria-label="Create lounge">${ic('plus', 16)}</button>` : ''}</div>
        ${loungeRows || '<p class="hint" style="margin:6px 8px">Lounges are where you hang out and play together. ' + (owner ? 'Press + to make one.' : 'The owner can add one.') + '</p>'}
    `;
    // stop child buttons from being swallowed by the ch-row handler
    $$('#sideBody [data-add-ch]').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); channelModal(sid, null, b.dataset.addCh); }));
}

function showChannel() {
    if (S.ctx?.type !== 'server') return;
    const sid = S.ctx.id, cid = S.ctx.channelId;
    const ch = S.channels[cid];
    if (cid === VOICE_CHANNEL_ID || ch?.type === 'voice') {
        const channelName = cid === VOICE_CHANNEL_ID ? 'Voice Lounge' : ch.name;
        setHead(`<span class="t-ico">${ic('sound', 20)}</span><span class="t-name">${esc(channelName)}</span><span class="t-topic">Audio channel · up to 8 members</span>`);
        $('#mainActions').innerHTML = '';
        Chat.close();
        Chat.renderVoiceChannel($('#viewVoice'), sid, cid, channelName);
        showView('viewVoice');
        return;
    }
    if (!cid || !ch) {
        Chat.close();
        setHead(`<span class="t-name">${esc(S.serverDocs[sid]?.name || '')}</span>`);
        $('#mainActions').innerHTML = '';
        $('#viewEmpty').innerHTML = `<div class="empty-state" style="margin:auto"><h3>No channels yet</h3><p>${S.serverDocs[sid]?.ownerId === S.user.uid ? 'Create a text channel to start chatting.' : 'The server owner has not made any channels yet.'}</p></div>`;
        showView('viewEmpty');
        return;
    }
    if (ch.type === 'lounge') {
        setHead(`<span class="t-ico" style="color:var(--brass)">${ic('lounge', 20)}</span><span class="t-name">${esc(ch.name)}</span>${ch.topic ? `<span class="t-topic">${esc(ch.topic)}</span>` : ''}`);
        $('#mainActions').innerHTML = '';
        Dock.renderLoungeView($('#viewLounge'), sid, cid);
        showView('viewLounge');
        Chat.close();
        return;
    }
    setHead(`<span class="t-ico">#</span><span class="t-name">${esc(ch.name)}</span>${ch.topic ? `<span class="t-topic" id="topicLink">${esc(ch.topic)}</span>` : ''}`);
    $('#topicLink')?.addEventListener('click', () => modal({ title: `#${ch.name}`, body: `<p style="white-space:pre-wrap;margin:0">${esc(ch.topic)}</p>`, left: true }));
    Chat.renderHeadActions({ members: true });
    const call = $('#haCall'); if (call) call.onclick = () => go({ type: 'server', id: sid, channelId: VOICE_CHANNEL_ID });
    showView('viewChat');
    Chat.open({ type: 'server', id: sid, channelId: cid, name: ch.name });
}
on('lounges', () => { if (S.ctx?.type === 'server' && S.channels[S.ctx.channelId]?.type === 'lounge') Dock.renderLoungeView($('#viewLounge'), S.ctx.id, S.ctx.channelId); });

function renderMembers() {
    if (S.ctx?.type !== 'server') return;
    const sd = S.serverDocs[S.ctx.id];
    if (!sd) return;
    const members = sd.members || {};
    const rows = Object.entries(members).map(([uid, m]) => ({ uid, p: who(uid, { name: m.name, avatarEmoji: m.avatarEmoji, photoURL: m.photoURL, profileColor: m.profileColor, avatarDecoration: m.avatarDecoration, profileEffect: m.profileEffect }), st: statusOf(uid), act: S.presence[uid]?.act }));
    const online = rows.filter(r => r.st !== 'offline').sort((a, b) => a.p.username.localeCompare(b.p.username));
    const offline = rows.filter(r => r.st === 'offline').sort((a, b) => a.p.username.localeCompare(b.p.username));
    const row = (r) => `<button class="mem-row${r.st === 'offline' ? ' offline' : ''}" data-mem="${r.uid}">
        <span class="av-wrap">${avatar(r.p, 32)}${r.st !== 'offline' ? `<span class="status-dot ${r.act ? 'playing' : r.st}"></span>` : ''}</span>
        <span class="mem-text"><span class="mem-name">${esc(r.p.username)}${r.uid === sd.ownerId ? ` <span class="owner-crown" title="Server owner">${ic('crown', 14)}</span>` : ''}</span>
        ${r.act ? `<span class="mem-sub playing">Playing ${esc(GAMES[r.act.g]?.name || 'a game')}</span>` : r.p.customStatus && r.st !== 'offline' ? `<span class="mem-sub">${esc(r.p.customStatus)}</span>` : ''}</span>
    </button>`;
    $('#members').innerHTML = `
        <div class="sec-label">Online: ${online.length}</div>${online.map(row).join('')}
        ${offline.length ? `<div class="sec-label">Offline: ${offline.length}</div>${offline.map(row).join('')}` : ''}`;
}
$('#members').addEventListener('click', (e) => {
    const r = e.target.closest('[data-mem]');
    if (r) profileCard(r.dataset.mem, r, 'left');
});
$('#members').addEventListener('contextmenu', (e) => {
    const r = e.target.closest('[data-mem]');
    if (!r) return;
    e.preventDefault();
    memberMenu(r.dataset.mem, { x: e.clientX, y: e.clientY });
});

export function toggleMembers() {
    const mobile = matchMedia('(max-width: 1100px)').matches;
    if (mobile) {
        const m = $('#members');
        const open = m.hidden || !m.classList.contains('overlay-open');
        m.hidden = !open;
        m.classList.toggle('overlay-open', open);
        try { localStorage.setItem('hub.mobileMembersOpen', open ? '1' : '0'); } catch {}
        $('#scrim').hidden = !open;
        return;
    }
    S.prefs.hideMembers = !S.prefs.hideMembers;
    savePrefs();
    showMembers(S.ctx?.type === 'server');
}
export function membersVisible() { return !$('#members').hidden; }

function memberMenu(uid, at) {
    const sid = S.ctx?.id;
    const sd = S.serverDocs[sid];
    const owner = sd?.ownerId === S.user.uid;
    const f = S.friends[uid];
    const me = uid === S.user.uid;
    menu(at, [
        { label: 'Profile', onClick: () => profileCard(uid, at) },
        !me && { label: 'Message', onClick: () => openDmWith(uid) },
        !me && !f && { label: 'Add friend', onClick: () => sendFriendRequest(uid, who(uid).username) },
        { label: 'Mention', onClick: () => Chat.insertMention(uid) },
        owner && !me && 'sep',
        owner && !me && { label: `Remove ${who(uid).username} from server`, danger: true, onClick: () => kickMember(sid, uid) }
    ], { side: 'left' });
}

// ─────────────────────────────────────────────────────────────────
// Server create / join / settings
// ─────────────────────────────────────────────────────────────────
function addServerModal(tab = 'choose', code = '') {
    const m = modal({ title: 'Add a server', sub: 'Make a place for your friends, or join one with an invite code.' });
    const drawChoose = () => {
        m.body.innerHTML = `
            <button class="choice" data-c="create"><span class="c-ico">${ic('house', 24)}</span><span><b>Create my own</b><small>For you and your friends</small></span><span class="c-go">${ic('chevron-right', 18)}</span></button>
            <button class="choice" data-c="join"><span class="c-ico">${ic('key', 24)}</span><span><b>Join with an invite</b><small>Paste a code a friend sent you</small></span><span class="c-go">${ic('chevron-right', 18)}</span></button>`;
        m.body.querySelectorAll('[data-c]').forEach(b => b.addEventListener('click', () => b.dataset.c === 'create' ? drawCreate() : drawJoin()));
    };
    let icon = 'g:controller', color = '#5865f2';
    const drawCreate = () => {
        m.node.querySelector('.modal-head h2').textContent = 'Create your server';
        m.node.querySelector('.modal-head p').textContent = 'Give it a name and an icon. You can change both later.';
        m.body.innerHTML = `
            <div style="display:flex;justify-content:center;margin-bottom:16px"><span class="rail-face" id="csPrev" style="width:80px;height:80px;font-size:40px;border-radius:24px;background:${color}">${glyph(glyphKey(icon) || 'controller', 48)}</span></div>
            <label class="field"><span>Server name</span><input id="csName" maxlength="40" value="${esc((S.me.username || 'My') + "'s server")}"></label>
            <div class="field"><span>Icon</span><div class="emoji-grid" id="csIcons">${SERVER_GLYPHS.map(k => `<button data-i="g:${k}" aria-label="${k}" class="${glyphKey(icon) === k ? 'on' : ''}">${glyph(k, 24)}</button>`).join('')}</div></div>
            <div class="field"><span>Colour</span><div class="swatches" id="csColors">${ACCENTS.map(c => `<button class="swatch${c === color ? ' on' : ''}" data-col="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</div></div>`;
        m.foot && (m.foot.innerHTML = '');
        const foot = m.node.querySelector('.modal-foot') || m.node.querySelector('.modal').appendChild(el('<div class="modal-foot"></div>'));
        foot.innerHTML = `<button class="btn btn-ghost left" data-a="back">Back</button><button class="btn btn-primary" data-a="go">Create server</button>`;
        m.body.querySelector('#csIcons').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; icon = b.dataset.i; m.body.querySelectorAll('#csIcons button').forEach(x => x.classList.toggle('on', x === b)); m.body.querySelector('#csPrev').innerHTML = glyph(icon, 48); });
        m.body.querySelector('#csColors').addEventListener('click', e => { const b = e.target.closest('[data-col]'); if (!b) return; color = b.dataset.col; m.body.querySelectorAll('#csColors button').forEach(x => x.classList.toggle('on', x === b)); m.body.querySelector('#csPrev').style.background = color; });
        foot.querySelector('[data-a="back"]').addEventListener('click', () => { foot.remove(); drawChoose(); });
        foot.querySelector('[data-a="go"]').addEventListener('click', async (e) => {
            e.target.disabled = true;
            const ok = await createServer(m.body.querySelector('#csName').value.trim(), icon, color);
            if (ok) m.close(); else e.target.disabled = false;
        });
    };
    const drawJoin = () => {
        m.node.querySelector('.modal-head h2').textContent = 'Join a server';
        m.node.querySelector('.modal-head p').textContent = 'Enter the invite code a friend sent you.';
        m.body.innerHTML = `<label class="field"><span>Invite code</span><input id="jsCode" maxlength="64" placeholder="AB12CD" value="${esc(code)}" style="text-transform:uppercase;letter-spacing:.1em"></label><p class="hint">Codes look like K7MQ2X. You can paste a full invite link too.</p>`;
        const foot = m.node.querySelector('.modal-foot') || m.node.querySelector('.modal').appendChild(el('<div class="modal-foot"></div>'));
        foot.innerHTML = `<button class="btn btn-ghost left" data-a="back">Back</button><button class="btn btn-primary" data-a="go">Join server</button>`;
        foot.querySelector('[data-a="back"]').addEventListener('click', () => { foot.remove(); drawChoose(); });
        const go2 = async () => {
            let v = m.body.querySelector('#jsCode').value.trim();
            const mm = v.match(/join=([A-Z0-9]+)/i); if (mm) v = mm[1];
            const ok = await joinServer(v.toUpperCase());
            if (ok) m.close();
        };
        foot.querySelector('[data-a="go"]').addEventListener('click', go2);
        m.body.querySelector('#jsCode').addEventListener('keydown', e => { if (e.key === 'Enter') go2(); });
        setTimeout(() => m.body.querySelector('#jsCode').focus(), 30);
    };
    if (tab === 'join') drawJoin(); else drawChoose();
}

async function createServer(name, icon, color) {
    if (!name) { toast('Give your server a name first.'); return false; }
    const code = genCode(6);
    const sref = doc(collection(db, 'servers'));
    const me = S.me;
    try {
        await setDoc(sref, {
            name, icon, color, inviteCode: code, ownerId: S.user.uid,
            members: { [S.user.uid]: { name: me.username || 'Player', avatarEmoji: me.avatarEmoji || null, photoURL: me.photoURL || null, profileColor: me.profileColor || null, avatarDecoration: me.avatarDecoration || null, profileEffect: me.profileEffect || null, joinedAt: serverTimestamp() } },
            createdAt: serverTimestamp()
        });
        await setDoc(doc(db, 'serverInvites', code), { serverId: sref.id });
        await setDoc(doc(db, 'users', S.user.uid, 'servers', sref.id), { name, icon, color, joinedAt: serverTimestamp() });
        await setDoc(doc(db, 'servers', sref.id, 'channels', 'general'), { name: 'general', type: 'text', createdAt: serverTimestamp() });
        setDoc(doc(db, 'servers', sref.id, 'channels', 'game-lounge'), { name: 'Game lounge', type: 'lounge', createdAt: serverTimestamp() }).catch(() => {});
        go({ type: 'server', id: sref.id, channelId: 'general' });
        toast(`${name} is ready. Invite friends with code ${code}.`, 'success');
        return true;
    } catch (e) { rulesToast(e, 'create the server'); return false; }
}

async function joinServer(code) {
    if (!code) { toast('Enter an invite code first.'); return false; }
    try {
        const inv = await getDoc(doc(db, 'serverInvites', code));
        if (!inv.exists()) { toast(`No server uses the code ${code}. Check it with whoever sent it.`, 'error'); return false; }
        const sid = inv.data().serverId;
        const s = await getDoc(doc(db, 'servers', sid));
        if (!s.exists()) { toast('That server was deleted.', 'error'); return false; }
        const sd = s.data();
        if (S.user.uid in (sd.members || {})) {
            await setDoc(doc(db, 'users', S.user.uid, 'servers', sid), { name: sd.name, icon: sd.icon || null, color: sd.color || null, joinedAt: serverTimestamp() }, { merge: true });
            go({ type: 'server', id: sid });
            return true;
        }
        const me = S.me;
        await updateDoc(doc(db, 'servers', sid), {
            [`members.${S.user.uid}`]: { name: me.username || 'Player', avatarEmoji: me.avatarEmoji || null, photoURL: me.photoURL || null, profileColor: me.profileColor || null, avatarDecoration: me.avatarDecoration || null, profileEffect: me.profileEffect || null, joinedAt: serverTimestamp() }
        });
        await setDoc(doc(db, 'users', S.user.uid, 'servers', sid), { name: sd.name, icon: sd.icon || null, color: sd.color || null, joinedAt: serverTimestamp() });
        go({ type: 'server', id: sid });
        toast(`You joined ${sd.name}.`, 'success');
        if (S.prefs.sound) blip('join');
        return true;
    } catch (e) { rulesToast(e, 'join that server'); return false; }
}

function serverMenu(sid, anchor) {
    const sd = S.serverDocs[sid] || {};
    const owner = sd.ownerId === S.user.uid;
    const muted = !!S.prefs.mutedServers[sid];
    const order = orderedServerIds(), position = order.indexOf(sid);
    menu(anchor, [
        position > 0 && { label: 'Move server up', sub: 'Reorder your server list', onClick: () => moveServer(sid, -1) },
        position >= 0 && position < order.length - 1 && { label: 'Move server down', sub: 'Reorder your server list', onClick: () => moveServer(sid, 1) },
        order.length > 1 && 'sep',
        { label: 'Invite people', onClick: () => inviteModal(sid) },
        { label: 'Mark as read', onClick: () => Object.keys(S.lastMsg).filter(k => k.startsWith(`s_${sid}_`)).forEach(k => markRead(k, S.lastMsg[k])) },
        { label: muted ? 'Unmute server' : 'Mute server', sub: muted ? 'Show unread dots again' : 'Hide unread dots, keep mentions', onClick: () => { S.prefs.mutedServers[sid] = !muted; if (muted) delete S.prefs.mutedServers[sid]; savePrefs(); renderRail(); } },
        owner && 'sep',
        owner && { label: 'Server settings', onClick: () => serverSettings(sid) },
        owner && { label: 'Create channel', onClick: () => channelModal(sid, null, 'text') },
        owner && { label: 'Create voice channel', sub: Object.values(S.channels).filter(ch => ch.type === 'voice').length >= MAX_VOICE_CHANNELS ? 'Maximum of 8 custom voice channels' : 'Add another group voice room', disabled: Object.values(S.channels).filter(ch => ch.type === 'voice').length >= MAX_VOICE_CHANNELS, onClick: () => channelModal(sid, null, 'voice') },
        owner && { label: 'Create lounge', onClick: () => channelModal(sid, null, 'lounge') },
        'sep',
        !owner && { label: 'Leave server', danger: true, onClick: () => leaveServer(sid) },
        owner && { label: 'Delete server', danger: true, onClick: () => deleteServer(sid) }
    ], { side: anchor instanceof Element && anchor.id === 'serverMenuBtn' ? 'bottom' : 'right' });
}

function inviteModal(sid) {
    const sd = S.serverDocs[sid];
    if (!sd) return;
    const link = `${location.origin}${location.pathname}?join=${sd.inviteCode}`;
    const friends = Object.entries(S.friends).filter(([uid, f]) => f.state === 'friends' && !(uid in (sd.members || {})));
    const m = modal({
        title: `Invite friends to ${sd.name}`, left: true,
        body: `${friends.length ? `<div style="max-height:220px;overflow:auto;margin-bottom:14px">${friends.map(([uid, f]) => {
            const p = who(uid, { name: f.name });
            return `<div class="f-row" style="cursor:default"><span class="av-wrap">${avatar(p, 32)}</span><div class="f-text"><div class="f-name">${esc(p.username)}</div></div><button class="btn btn-sm btn-ghost" data-inv="${uid}">Send invite</button></div>`;
        }).join('')}</div>` : ''}
        <div class="field"><span>Or send this invite link</span>
            <div class="af-box" style="display:flex;gap:8px;background:var(--rail);border-radius:8px;padding:6px 6px 6px 12px;align-items:center"><input readonly value="${esc(link)}" style="flex:1;background:transparent;border:0;outline:none;font-size:14px" aria-label="Invite link"><button class="btn btn-primary btn-sm" id="cpInv">Copy</button></div>
        </div>
        <p class="hint">Invite code: <b style="color:var(--text);letter-spacing:.08em">${esc(sd.inviteCode)}</b></p>`
    });
    m.body.querySelector('#cpInv').addEventListener('click', async (e) => { if (await copyText(link)) { e.target.textContent = 'Copied'; e.target.classList.add('btn-ok'); } });
    m.body.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-inv]');
        if (!b) return;
        b.disabled = true;
        await Chat.sendDirect(b.dataset.inv, `Join me in **${sd.name}**: ${link}`);
        b.textContent = 'Sent';
    });
}

function serverSettings(sid) {
    const sd = S.serverDocs[sid];
    if (!sd) return;
    let icon = sd.icon || 'g:controller', color = sd.color || '#5865f2';
    const m = modal({
        title: 'Server settings', left: true, wide: true,
        body: `
            <div style="display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap">
                <span class="rail-face" id="ssPrev" style="width:80px;height:80px;font-size:40px;border-radius:24px;background:${color}">${glyph(glyphKey(icon) || 'controller', 48)}</span>
                <div style="flex:1;min-width:240px">
                    <label class="field"><span>Server name</span><input id="ssName" maxlength="40" value="${esc(sd.name)}"></label>
                    <div class="field"><span>Icon</span><div class="emoji-grid" id="ssIcons">${SERVER_GLYPHS.map(k => `<button data-i="g:${k}" aria-label="${k}" class="${glyphKey(icon) === k ? 'on' : ''}">${glyph(k, 24)}</button>`).join('')}</div></div>
                    <div class="field"><span>Colour</span><div class="swatches" id="ssColors">${ACCENTS.map(c => `<button class="swatch${c === color ? ' on' : ''}" data-col="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</div></div>
                </div>
            </div>
            <h3 style="font-size:13px;color:var(--muted);margin:18px 0 8px">Invite code</h3>
            <div style="display:flex;gap:8px;align-items:center"><code class="md-code" style="font-size:16px;letter-spacing:.1em" id="ssCode">${esc(sd.inviteCode)}</code><button class="btn btn-ghost btn-sm" id="ssRegen">Make a new code</button></div>
            <p class="hint" style="margin-top:6px">A new code stops the old one from working.</p>
            <h3 style="font-size:13px;color:var(--muted);margin:18px 0 8px">Members: ${Object.keys(sd.members || {}).length}</h3>
            <div style="max-height:220px;overflow:auto">${Object.entries(sd.members || {}).map(([uid, mm]) => {
                const p = who(uid, { name: mm.name, avatarEmoji: mm.avatarEmoji, profileColor: mm.profileColor });
        return `<div class="f-row" style="cursor:default"><span class="av-wrap">${avatar(p, 32)}</span><div class="f-text"><div class="f-name">${esc(p.username)}${uid === sd.ownerId ? ` <span class="owner-crown">${ic('crown', 14)}</span>` : ''}</div></div>${uid !== sd.ownerId ? `<button class="btn btn-sm btn-ghost" data-kick="${uid}">Remove</button>` : ''}</div>`;
            }).join('')}</div>`,
        foot: `<button class="btn btn-danger left" data-a="del">Delete server</button><button class="btn btn-ghost" data-a="no">Cancel</button><button class="btn btn-primary" data-a="save">Save changes</button>`
    });
    m.body.querySelector('#ssIcons').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; icon = b.dataset.i; m.body.querySelectorAll('#ssIcons button').forEach(x => x.classList.toggle('on', x === b)); m.body.querySelector('#ssPrev').innerHTML = glyph(icon, 48); });
    m.body.querySelector('#ssColors').addEventListener('click', e => { const b = e.target.closest('[data-col]'); if (!b) return; color = b.dataset.col; m.body.querySelectorAll('#ssColors button').forEach(x => x.classList.toggle('on', x === b)); m.body.querySelector('#ssPrev').style.background = color; });
    m.body.querySelector('#ssRegen').addEventListener('click', async () => {
        try {
            const code = genCode(6);
            await setDoc(doc(db, 'serverInvites', code), { serverId: sid });
            await updateDoc(doc(db, 'servers', sid), { inviteCode: code });
            deleteDoc(doc(db, 'serverInvites', sd.inviteCode)).catch(() => {});
            m.body.querySelector('#ssCode').textContent = code;
            toast('New invite code made. The old one no longer works.', 'success');
        } catch (e) { rulesToast(e, 'change the invite code'); }
    });
    m.body.addEventListener('click', async (e) => {
        const k = e.target.closest('[data-kick]');
        if (k && await kickMember(sid, k.dataset.kick)) k.closest('.f-row').remove();
    });
    m.foot.querySelector('[data-a="no"]').addEventListener('click', () => m.close());
    m.foot.querySelector('[data-a="del"]').addEventListener('click', () => { m.close(); deleteServer(sid); });
    m.foot.querySelector('[data-a="save"]').addEventListener('click', async () => {
        const name = m.body.querySelector('#ssName').value.trim();
        if (!name) { toast('The server needs a name.'); return; }
        try {
            await updateDoc(doc(db, 'servers', sid), { name, icon, color });
            await setDoc(doc(db, 'users', S.user.uid, 'servers', sid), { name, icon, color }, { merge: true });
            m.close();
            toast('Server saved.', 'success');
        } catch (e) { rulesToast(e, 'save the server'); }
    });
}

async function kickMember(sid, uid) {
    const name = who(uid).username;
    if (!await confirmBox({ title: `Remove ${name}`, text: `${name} will leave the server. They can rejoin with an invite code.`, confirm: 'Remove', danger: true })) return false;
    try {
        await updateDoc(doc(db, 'servers', sid), { [`members.${uid}`]: deleteField() });
        deleteDoc(doc(db, 'users', uid, 'servers', sid)).catch(() => {});
        toast(`${name} was removed.`);
        return true;
    } catch (e) { rulesToast(e, 'remove members'); return false; }
}

async function leaveServer(sid) {
    const sd = S.serverDocs[sid] || S.servers[sid];
    if (!await confirmBox({ title: `Leave ${sd?.name || 'server'}`, text: 'You can rejoin later with an invite code.', confirm: 'Leave server', danger: true })) return;
    try {
        await updateDoc(doc(db, 'servers', sid), { [`members.${S.user.uid}`]: deleteField() });
        await deleteDoc(doc(db, 'users', S.user.uid, 'servers', sid));
        if (S.lounge?.serverId === sid) Dock.leaveLounge();
        go({ type: 'friends' });
        toast(`You left ${sd?.name || 'the server'}.`);
    } catch (e) { rulesToast(e, 'leave the server'); }
}

async function deleteServer(sid) {
    const sd = S.serverDocs[sid];
    if (!sd || sd.ownerId !== S.user.uid) return;
    if (!await confirmBox({ title: `Delete ${sd.name}`, text: 'This deletes the server, its channels and their messages for everyone. It cannot be undone.', confirm: 'Delete server', danger: true })) return;
    try {
        const chans = await getDocs(collection(db, 'servers', sid, 'channels'));
        for (const c of chans.docs) {
            const msgs = await getDocs(collection(db, 'servers', sid, 'channels', c.id, 'messages'));
            for (let i = 0; i < msgs.docs.length; i += 400) {
                const b = writeBatch(db);
                msgs.docs.slice(i, i + 400).forEach(d => b.delete(d.ref));
                await b.commit();
            }
            await deleteDoc(c.ref);
        }
        await Promise.all(Object.keys(sd.members || {}).map(uid => deleteDoc(doc(db, 'users', uid, 'servers', sid)).catch(() => {})));
        await deleteDoc(doc(db, 'serverInvites', sd.inviteCode)).catch(() => {});
        await deleteDoc(doc(db, 'servers', sid));
        remove(ref(rtdb, `lastMsg/s/${sid}`)).catch(() => {});
        go({ type: 'friends' });
        toast(`${sd.name} was deleted.`);
    } catch (e) { rulesToast(e, 'delete the server'); }
}

function channelModal(sid, cid, type = 'text') {
    const ch = cid ? S.channels[cid] : null;
    const t = ch?.type || type;
    const voice = t === 'voice';
    const lounge = t === 'lounge';
    const label = voice ? 'voice channel' : lounge ? 'game lounge' : 'text channel';
    const m = modal({
        title: ch ? `Edit ${label}` : `Create a ${label}`,
        sub: voice ? 'Voice channels are separate audio rooms for server members.' : lounge ? 'Lounges are rooms to hang out and start games together.' : 'Text channels are for chatting, sharing links and posting game invites.',
        left: true,
        body: `<label class="field"><span>Name</span><input id="cmName" maxlength="40" value="${esc(ch?.name || '')}" placeholder="${voice ? 'Voice Lounge' : lounge ? 'Game lounge' : 'new-channel'}"></label>
            <label class="field"><span>Topic (optional)</span><input id="cmTopic" maxlength="200" value="${esc(ch?.topic || '')}" placeholder="What is this ${voice ? 'voice channel' : lounge ? 'lounge' : 'channel'} for?"></label>`,
        foot: `${ch ? '<button class="btn btn-danger left" data-a="del">Delete</button>' : ''}<button class="btn btn-ghost" data-a="no">Cancel</button><button class="btn btn-primary" data-a="save">${ch ? 'Save changes' : 'Create'}</button>`
    });
    const save = async () => {
        let name = m.body.querySelector('#cmName').value.trim();
        if (t === 'text') name = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '');
        const topic = m.body.querySelector('#cmTopic').value.trim();
        if (!name) { toast('Give it a name first.'); return; }
        if (!ch && voice && Object.values(S.channels).filter(row => row.type === 'voice').length >= MAX_VOICE_CHANNELS) {
            toast('This server already has 8 custom voice channels.');
            return;
        }
        try {
            if (ch) await updateDoc(doc(db, 'servers', sid, 'channels', cid), { name, topic });
            else {
                const r = doc(collection(db, 'servers', sid, 'channels'));
                await setDoc(r, { name, topic, type: t, createdAt: serverTimestamp() });
                go({ type: 'server', id: sid, channelId: r.id });
            }
            m.close();
        } catch (e) { rulesToast(e, ch ? 'save the channel' : 'create the channel'); }
    };
    m.foot.querySelector('[data-a="save"]').addEventListener('click', save);
    m.body.querySelector('#cmName').addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    m.foot.querySelector('[data-a="no"]').addEventListener('click', () => m.close());
    m.foot.querySelector('[data-a="del"]')?.addEventListener('click', () => { m.close(); deleteChannel(sid, cid); });
}

async function deleteChannel(sid, cid) {
    const ch = S.channels[cid];
    const title = `${ch?.type === 'text' ? '#' : ''}${ch?.name || 'channel'}`;
    const isVoice = ch?.type === 'voice';
    const text = isVoice ? 'End the active call in this voice channel before deleting it.' : 'Its messages are deleted too. This cannot be undone.';
    if (!await confirmBox({ title: `Delete ${title}`, text, confirm: 'Delete', danger: true })) return;
    try {
        if (isVoice) {
            const calls = await getDocs(query(collection(db, 'servers', sid, 'voiceCalls'), where('active', '==', true), limit(20)));
            if (calls.docs.some(item => (item.data().channelId || VOICE_CHANNEL_ID) === cid)) {
                toast('End the active call in this voice channel before deleting it.');
                return;
            }
        }
        if (!isVoice) {
            const msgs = await getDocs(collection(db, 'servers', sid, 'channels', cid, 'messages'));
            for (let i = 0; i < msgs.docs.length; i += 400) {
                const b = writeBatch(db);
                msgs.docs.slice(i, i + 400).forEach(d => b.delete(d.ref));
                await b.commit();
            }
        }
        await deleteDoc(doc(db, 'servers', sid, 'channels', cid));
        remove(ref(rtdb, `lastMsg/s/${sid}/${cid}`)).catch(() => {});
        if (S.ctx?.channelId === cid) go({ type: 'server', id: sid });
    } catch (e) { rulesToast(e, 'delete the channel'); }
}

// ─────────────────────────────────────────────────────────────────
// Me bar, status, profile card
// ─────────────────────────────────────────────────────────────────
const STATUS = {
    online: { label: 'Online', color: 'var(--ok)' },
    idle: { label: 'Idle', color: 'var(--idle)' },
    dnd: { label: 'Do not disturb', color: 'var(--dnd)', sub: 'Mutes sounds and pop-ups' },
    invisible: { label: 'Invisible', color: 'var(--off)', sub: 'Show as offline, still use everything' }
};
function renderMe() {
    if (!S.me) return;
    const st = S.me.status || 'online';
    const shown = st === 'invisible' ? 'offline' : st === 'online' && idle ? 'idle' : st;
    $('#meAv').innerHTML = `${avatar(S.me, 32)}<span class="status-dot ${S.activity?.code ? 'playing' : shown}"></span>`;
    $('#meName').textContent = S.me.username || 'Player';
    $('#meStatus').textContent = S.activity?.code ? `Playing ${GAMES[S.activity.game]?.name}` : (S.me.customStatus || STATUS[st].label);
    const snd = $('#meSound');
    snd.classList.toggle('is-muted', !S.prefs.sound);
    snd.dataset.tip = S.prefs.sound ? 'Mute sounds' : 'Unmute sounds';
}
on('activity', () => { renderMe(); refreshPresence(); });
$('#meSound').addEventListener('click', () => { S.prefs.sound = !S.prefs.sound; savePrefs(); renderMe(); if (S.prefs.sound) blip('msg'); });
$('#meSettings').addEventListener('click', () => openSettings());
// Your own name in the bottom panel opens your profile, with the status controls under it.
$('#meWho').addEventListener('click', (e) => { if (S.user) profileCard(S.user.uid, e.currentTarget, 'top'); });

function myStatusMenu() {
    const st = S.me.status || 'online';
    return `<div class="pc-sec pc-menu">
        <details class="pc-status"><summary><span class="m-dot" style="background:${STATUS[st].color}"></span><span>${STATUS[st].label}</span>${ic('chevron-right', 16)}</summary>
        ${Object.entries(STATUS).map(([k, v]) => `<button data-st="${k}"${k === st ? ' aria-current="true"' : ''}><span class="m-dot" style="background:${v.color}"></span><span>${v.label}${v.sub ? `<small>${v.sub}</small>` : ''}</span></button>`).join('')}
        </details><button data-cs="1">${ic('edit', 16)} <span>${S.me.customStatus ? 'Edit custom status' : 'Set a custom status'}</span></button>
        <button data-copy="1">${ic('copy', 16)} <span>Copy user ID</span></button>
    </div>`;
}

async function onMyStatusClick(b) {
    closePopover();
    if (b.dataset.st) {
        await updateDoc(doc(db, 'users', S.user.uid), { status: b.dataset.st }).catch(err => rulesToast(err, 'change status'));
        S.me.status = b.dataset.st; renderMe(); writePresence();
    } else if (b.dataset.cs) {
        const v = await promptBox({ title: 'Set a custom status', label: 'Status', value: S.me.customStatus || '', placeholder: 'Looking for a Dutch game', max: 80, confirm: 'Save status' });
        if (v !== null) updateDoc(doc(db, 'users', S.user.uid), { customStatus: v }).catch(err => rulesToast(err, 'save your status'));
    } else if (b.dataset.copy) copyText(S.user.uid).then(() => toast('User ID copied.'));
}

export function profileCard(uid, anchor, side = 'right') {
    if (togglePopover(anchor)) return;
    watchProfile(uid);
    const st = statusOf(uid);
    const act = S.presence[uid]?.act;
    const me = uid === S.user.uid;
    const f = S.friends[uid];
    const member = Object.values(S.serverDocs).map(server => server.members?.[uid]).find(Boolean) || {};
    const p = who(uid, {
        name: member.name, avatarEmoji: member.avatarEmoji, photoURL: member.photoURL,
        profileColor: member.profileColor, profileBodyColor: member.profileBodyColor,
        avatarDecoration: member.avatarDecoration,
        profileEffect: member.profileEffect
    });
    const banner = colorCss(p.bannerColor) || colorCss(p.profileColor) || hashColor(p.username);
    const stats = p.stats;
    const xp = stats?.xp || 0;
    const dice = p.monopolyStats;
    const profileEffect = COSMETICS.some(item => item.type === 'effect' && item.id === p.profileEffect) ? p.profileEffect : '';
    const node = el(`<div class="pcard${profileEffect ? ' pc-profile-fx profile-fx-intro profile-fx-loop' : ''}"${profileEffect ? ` data-profile-effect="${esc(profileEffect)}"` : ''}>
        ${profileEffect ? '<div class="pc-effect-loop-layer" aria-hidden="true"><span></span><span></span></div>' : ''}
        <div class="pc-banner" style="background:${banner}"></div>
        <div class="pc-av">${avatar(p, 80)}<span class="status-dot ${act ? 'playing' : st}"></span></div>
            <div class="pc-body" style="--profile-panel-fill:${colorCss(p.profileBodyColor) || 'var(--rail)'}">
            <div class="pc-name">${esc(p.username)}</div>
            ${p.customStatus ? `<div class="pc-custom">${esc(p.customStatus)}</div>` : ''}
            ${act ? `<div class="pc-sec"><h5>Playing now</h5><div class="pc-playing"><img src="${GAMES[act.g]?.icon}" alt=""><div><b>${esc(GAMES[act.g]?.name || 'Game')}</b><small style="display:block;color:var(--muted)">${act.st === 'playing' ? 'Game in progress' : 'Lobby open'}</small></div>${act.st === 'lobby' && !me ? `<button class="btn btn-brass btn-sm" data-join-act style="margin-left:auto">Join</button>` : ''}</div></div>` : ''}
            ${p.bio ? `<div class="pc-sec"><h5>About me</h5><p>${esc(p.bio)}</p></div>` : ''}
            ${stats?.gamesPlayed ? `<div class="pc-sec"><h5>Dutch: level ${levelFromXP(xp)}</h5><div class="pc-stats"><div><b>${stats.gamesPlayed}</b><small>Games</small></div><div><b>${Math.round((stats.gamesWon || 0) / stats.gamesPlayed * 100)}%</b><small>Win rate</small></div><div><b>${stats.bestScore ?? '–'}</b><small>Best score</small></div></div></div>` : ''}
            ${dice?.gamesPlayed ? `<div class="pc-sec"><h5>DiceUp</h5><div class="pc-stats"><div><b>${dice.gamesPlayed}</b><small>Games</small></div><div><b>${dice.gamesWon || 0}</b><small>Wins</small></div><div><b>${Math.round((dice.gamesWon || 0) / dice.gamesPlayed * 100)}%</b><small>Win rate</small></div></div></div>` : ''}
            ${fmtSince(p.createdAt) ? `<div class="pc-sec"><h5>Member since</h5><p>${fmtSince(p.createdAt)}</p></div>` : ''}
            <div class="pc-acts">
                ${me ? `<button class="btn btn-ghost btn-sm" data-edit>Edit profile</button>`
                    : `<button class="btn btn-primary btn-sm" data-msg>Message</button>${!f ? `<button class="btn btn-ghost btn-sm" data-add>Add friend</button>` : f.state === 'in' ? `<button class="btn btn-ok btn-sm" data-acc>Accept request</button>` : ''}`}
            </div>
            ${me ? myStatusMenu() : ''}
        </div>
    </div>`);
    node.addEventListener('click', (e) => {
        const mine = me && e.target.closest('.pc-menu button');
        if (mine) { onMyStatusClick(mine); return; }
        if (e.target.closest('[data-msg]')) { closePopover(); openDmWith(uid); }
        if (e.target.closest('[data-add]')) { closePopover(); sendFriendRequest(uid, p.username); }
        if (e.target.closest('[data-acc]')) { closePopover(); acceptFriend(uid); }
        if (e.target.closest('[data-edit]')) { closePopover(); openSettings('profile'); }
        if (e.target.closest('[data-join-act]')) { closePopover(); Dock.openActivity(act.g, { join: act.c }); }
    });
    // Opening the status list makes the card taller: move it up so it stays on screen.
    node.querySelector('.pc-status')?.addEventListener('toggle', () => {
        const r = node.getBoundingClientRect();
        if (r.bottom > innerHeight - 8) node.style.top = `${Math.max(8, innerHeight - r.height - 8)}px`;
    });
    popover(node, anchor, { side });
    if (profileEffect) window.setTimeout(() => node.classList.remove('profile-fx-intro'), 4600);
}

// ─────────────────────────────────────────────────────────────────
// Settings
// ─────────────────────────────────────────────────────────────────
function applyLook() {
    const me = S.me || {};
    const theme = me.theme === 'light' ? 'light' : me.theme === 'midnight' ? 'midnight' : 'dark';
    document.documentElement.dataset.theme = theme;
    if (me.accentColor) document.documentElement.style.setProperty('--accent', me.accentColor);
    else document.documentElement.style.removeProperty('--accent');
    const appColors = me.appColors || {};
    for (const [key, variable] of [['chat', '--chat'], ['side', '--side'], ['rail', '--rail']]) {
        if (/^#[0-9a-f]{6}$/i.test(appColors[key] || '')) document.documentElement.style.setProperty(variable, appColors[key]);
        else document.documentElement.style.removeProperty(variable);
    }
    try {
        localStorage.setItem('hub.theme', theme);
        if (me.accentColor) localStorage.setItem('hub.accent', me.accentColor); else localStorage.removeItem('hub.accent');
        if (Object.keys(appColors).length) localStorage.setItem('hub.appColors', JSON.stringify(appColors)); else localStorage.removeItem('hub.appColors');
    } catch {}
    document.documentElement.classList.toggle('compact', !!S.prefs.compact);
    document.documentElement.style.setProperty('--font-scale', S.prefs.fontScale || 1);
    try { localStorage.setItem('hub.compact', S.prefs.compact ? '1' : '0'); localStorage.setItem('hub.fontScale', S.prefs.fontScale || 1); } catch {}
}

function openSettings(tab = 'profile') {
    closePopover();
    const draft = {
        username: S.me.username || '', bio: S.me.bio || '', avatarEmoji: S.me.avatarEmoji || null,
        profileColor: S.me.profileColor || { type: 'solid', c1: '#7c6af5' },
        bannerColor: S.me.bannerColor || null, profileBodyColor: S.me.profileBodyColor || null,
        theme: S.me.theme || 'dark', accentColor: S.me.accentColor || null,
        appColors: { ...(S.me.appColors || {}) }
    };
    const node = el(`<div class="settings" role="dialog" aria-modal="true" aria-label="Settings">
        <nav class="settings-nav"><div>
            <h4>Your account</h4>
            <button data-t="profile">Profile</button>
            <button data-t="account">Account</button>
            <button data-t="cosmetics">Cosmetics shop</button>
            <h4>App</h4>
            <button data-t="appearance">Appearance</button>
            <button data-t="notifications">Notifications</button>
            <button data-t="games">Games and activity</button>
            <button data-t="keys">Keyboard shortcuts</button>
            <h4></h4>
            <button data-t="logout" class="danger">Sign out</button>
        </div></nav>
        <div class="settings-main"><div id="setPane"></div></div>
        <button class="settings-close" aria-label="Close settings">${ic('x', 16)} Esc</button>
    </div>`);
    document.getElementById('layer').appendChild(node);
    const pane = node.querySelector('#setPane');
    let saveBar = null;
    let cosmeticsCleanup = () => {};
    const dirty = () => {
        const changed = draft.username !== (S.me.username || '') || draft.bio !== (S.me.bio || '') || draft.avatarEmoji !== (S.me.avatarEmoji || null)
            || JSON.stringify(draft.profileColor) !== JSON.stringify(S.me.profileColor || { type: 'solid', c1: '#7c6af5' })
            || JSON.stringify(draft.bannerColor) !== JSON.stringify(S.me.bannerColor || null)
            || JSON.stringify(draft.profileBodyColor) !== JSON.stringify(S.me.profileBodyColor || null)
            || draft.theme !== (S.me.theme || 'dark') || draft.accentColor !== (S.me.accentColor || null)
            || JSON.stringify(draft.appColors) !== JSON.stringify(S.me.appColors || {});
        if (changed && !saveBar) {
            saveBar = el(`<div class="save-bar"><span>You have unsaved changes.</span><button class="btn btn-ghost btn-sm" data-r>Reset</button><button class="btn btn-ok btn-sm" data-s>Save changes</button></div>`);
            node.appendChild(saveBar);
            saveBar.querySelector('[data-r]').addEventListener('click', () => {
                Object.assign(draft, { username: S.me.username || '', bio: S.me.bio || '', avatarEmoji: S.me.avatarEmoji || null, profileColor: S.me.profileColor || { type: 'solid', c1: '#7c6af5' }, bannerColor: S.me.bannerColor || null, profileBodyColor: S.me.profileBodyColor || null, theme: S.me.theme || 'dark', accentColor: S.me.accentColor || null, appColors: { ...(S.me.appColors || {}) } });
                applyDraftLook(); show(cur); dirty();
            });
            saveBar.querySelector('[data-s]').addEventListener('click', save);
        } else if (!changed && saveBar) { saveBar.remove(); saveBar = null; }
    };
    const applyDraftLook = () => {
        document.documentElement.dataset.theme = draft.theme;
        if (draft.accentColor) document.documentElement.style.setProperty('--accent', draft.accentColor);
        else document.documentElement.style.removeProperty('--accent');
        for (const [key, variable] of [['chat', '--chat'], ['side', '--side'], ['rail', '--rail']]) {
            if (/^#[0-9a-f]{6}$/i.test(draft.appColors[key] || '')) document.documentElement.style.setProperty(variable, draft.appColors[key]);
            else document.documentElement.style.removeProperty(variable);
        }
    };
    const save = async () => {
        const name = draft.username.trim();
        if (!name) { toast('Your username cannot be empty.'); return; }
        try {
            await updateDoc(doc(db, 'users', S.user.uid), {
                username: name, usernameLower: name.toLowerCase(), bio: draft.bio.trim().slice(0, 190),
                avatarEmoji: draft.avatarEmoji, profileColor: draft.profileColor, bannerColor: draft.bannerColor, profileBodyColor: draft.profileBodyColor,
                theme: draft.theme, accentColor: draft.accentColor, appColors: draft.appColors
            });
            setDoc(doc(db, 'leaderboard', S.user.uid), { displayName: name, avatarEmoji: draft.avatarEmoji, photoURL: S.me.photoURL || null }, { merge: true }).catch(() => {});
            setDoc(doc(db, 'leaderboard_monopoly', S.user.uid), { displayName: name, avatarEmoji: draft.avatarEmoji, photoURL: S.me.photoURL || null }, { merge: true }).catch(() => {});
            Object.assign(S.me, { username: name, bio: draft.bio, avatarEmoji: draft.avatarEmoji, profileColor: draft.profileColor, bannerColor: draft.bannerColor, profileBodyColor: draft.profileBodyColor, theme: draft.theme, accentColor: draft.accentColor, appColors: draft.appColors });
            saveBar?.remove(); saveBar = null;
            toast('Settings saved.', 'success');
            show(cur);
        } catch (e) { rulesToast(e, 'save your settings'); }
    };
    const close = () => {
        if (saveBar) { saveBar.animate([{ transform: 'translateX(-50%)' }, { transform: 'translateX(calc(-50% - 8px))' }, { transform: 'translateX(calc(-50% + 8px))' }, { transform: 'translateX(-50%)' }], { duration: 300 }); return; }
        applyLook();
        cosmeticsCleanup();
        node.remove();
        removeEventListener('keydown', esc2, true);
    };
    const esc2 = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    addEventListener('keydown', esc2, true);
    node.querySelector('.settings-close').addEventListener('click', close);
    let cur = tab;
    const colorInputs = (key, val) => `
        <div class="seg" style="margin-bottom:10px"><button data-${key}-mode="solid" class="${(key === 'ban' ? val && val.type !== 'gradient' : val?.type !== 'gradient') ? 'on' : ''}">Solid</button><button data-${key}-mode="gradient" class="${val?.type === 'gradient' ? 'on' : ''}">Gradient</button>${key === 'ban' ? `<button data-ban-mode="none" class="${!val ? 'on' : ''}">Match profile colour</button>` : ''}</div>
        <div style="display:flex;gap:12px;align-items:center">
            <input type="color" data-${key}="c1" value="${val?.c1 || '#7c6af5'}" aria-label="First colour" style="width:48px;height:36px;border:0;background:none;padding:0">
            ${val?.type === 'gradient' ? `<input type="color" data-${key}="c2" value="${val?.c2 || '#e8b04b'}" aria-label="Second colour" style="width:48px;height:36px;border:0;background:none;padding:0">
            <input type="range" min="0" max="360" data-${key}="angle" value="${val?.angle ?? 135}" aria-label="Gradient angle">` : ''}
        </div>`;
    const show = (t) => {
        cur = t;
        node.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === t));
        cosmeticsCleanup(); cosmeticsCleanup = () => {};
        if (t === 'logout') {
            confirmBox({ title: 'Sign out', text: 'You can sign back in any time.', confirm: 'Sign out', danger: true }).then(ok => {
                if (!ok) { show('profile'); return; }
                Dock.closeActivity(true);
                Dock.leaveLounge();
                remove(ref(rtdb, `chatPresence/${S.user.uid}`)).catch(() => {});
                node.remove();
                signOut(auth);
            });
            return;
        }
        if (t === 'profile') {
            const prev = { ...S.me, ...draft };
            pane.innerHTML = `<h2>Profile</h2><div class="profile-preview"><div>
                <label class="field"><span>Username</span><input id="spName" maxlength="24" value="${esc(draft.username)}"></label>
                <label class="field"><span>About me</span><textarea id="spBio" maxlength="190" placeholder="A line or two about you">${esc(draft.bio)}</textarea></label>
                <div class="field"><span>Avatar</span><div class="emoji-grid" id="spAv">${AVATARS.map(a => `<button data-a="${a}" aria-label="${a.slice(2)}" class="${draft.avatarEmoji === a || glyphKey(draft.avatarEmoji) === a.slice(2) ? 'on' : ''}">${glyph(a, 24)}</button>`).join('')}</div>
                <p class="hint" style="margin-top:8px">${S.me.photoURL ? 'With no emoji picked, your Google photo is used. ' : ''}<button class="link-btn" id="spNoAv">Use ${S.me.photoURL ? 'my photo' : 'my initial'} instead</button></p></div>
                <div class="field"><span>Avatar colour</span>${colorInputs('pc', draft.profileColor)}</div>
                <div class="field"><span>Banner</span>${colorInputs('ban', draft.bannerColor)}</div>
                <div class="field"><span>Profile panel colour</span>${colorInputs('body', draft.profileBodyColor)}</div>
            </div><div><h3 style="margin-top:0">Preview</h3><div class="popover pcard" style="position:static;animation:none" id="spPrev"></div></div></div>`;
            const drawPrev = () => {
                const p = { ...S.me, ...draft };
                pane.querySelector('#spPrev').innerHTML = `<div class="pc-banner" style="background:${colorCss(draft.bannerColor) || colorCss(draft.profileColor) || hashColor(p.username)}"></div><div class="pc-av">${avatar(p, 80)}</div><div class="pc-body" style="--profile-panel-fill:${colorCss(draft.profileBodyColor) || 'var(--rail)'}"><div class="pc-name">${esc(draft.username || 'Player')}</div>${S.me.customStatus ? `<div class="pc-custom">${esc(S.me.customStatus)}</div>` : ''}${draft.bio ? `<div class="pc-sec"><h5>About me</h5><p>${esc(draft.bio)}</p></div>` : ''}</div>`;
            };
            drawPrev();
            pane.querySelector('#spName').addEventListener('input', e => { draft.username = e.target.value; drawPrev(); dirty(); });
            pane.querySelector('#spBio').addEventListener('input', e => { draft.bio = e.target.value; drawPrev(); dirty(); });
            pane.querySelector('#spAv').addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b) return; draft.avatarEmoji = b.dataset.a; show('profile'); dirty(); });
            pane.querySelector('#spNoAv').addEventListener('click', () => { draft.avatarEmoji = null; show('profile'); dirty(); });
            const wire = (key, prop, allowNone) => {
                pane.querySelectorAll(`[data-${key}-mode]`).forEach(b => b.addEventListener('click', () => {
                    const mode = b.dataset[`${key}Mode`];
                    if (mode === 'none') draft[prop] = null;
                    else draft[prop] = { ...(draft[prop] || { c1: '#7c6af5' }), type: mode, ...(mode === 'gradient' ? { c2: draft[prop]?.c2 || '#e8b04b', angle: draft[prop]?.angle ?? 135 } : {}) };
                    show('profile'); dirty();
                }));
                pane.querySelectorAll(`[data-${key}]`).forEach(inp => inp.addEventListener('input', () => {
                    draft[prop] = { ...(draft[prop] || { type: 'solid' }), [inp.dataset[key]]: inp.dataset[key] === 'angle' ? Number(inp.value) : inp.value };
                    drawPrev(); dirty();
                }));
            };
            wire('pc', 'profileColor');
            wire('ban', 'bannerColor', true);
            wire('body', 'profileBodyColor');
        } else if (t === 'cosmetics') {
            close();
            go({ type: 'shop' });
            return;
        } else if (t === 'account') {
            const prov = S.user.providerData.map(p => p.providerId === 'google.com' ? 'Google' : 'Email and password').join(', ');
            pane.innerHTML = `<h2>Account</h2>
                <div class="an-card" style="display:flex;gap:14px;align-items:center">${avatar(S.me, 64)}<div><b style="font-size:18px">${esc(S.me.username)}</b><div style="color:var(--muted);font-size:14px">${esc(S.user.email || '')}</div><div style="color:var(--faint);font-size:13px">Signs in with ${esc(prov)}</div></div></div>
                <h3>Host tokens</h3><p style="color:var(--muted);margin:0 0 6px">You have <b style="color:var(--text)">${S.me.bypassTokens ? 'unlimited' : S.me.tokens ?? 0}</b> tokens. Hosting a game room uses one.</p>
                <h3>Password</h3>
                ${S.user.providerData.some(p => p.providerId === 'password') ? `<button class="btn btn-ghost" id="spReset">Email me a password reset link</button>` : `<p style="color:var(--muted)">You sign in with Google, so there is no password to change here.</p>`}
                <h3>User ID</h3><code class="md-code">${esc(S.user.uid)}</code>`;
            pane.querySelector('#spReset')?.addEventListener('click', async () => {
                try { await sendPasswordResetEmail(auth, S.user.email); toast(`Reset link sent to ${S.user.email}.`, 'success'); }
                catch { toast('Could not send the email. Try again later.', 'error'); }
            });
        } else if (t === 'appearance') {
            const currentSurface = key => {
                const value = getComputedStyle(document.documentElement).getPropertyValue(`--${key}`).trim();
                if (/^#[0-9a-f]{6}$/i.test(value)) return value;
                const rgb = value.match(/\d+/g);
                return rgb?.length >= 3 ? '#' + rgb.slice(0, 3).map(n => Number(n).toString(16).padStart(2, '0')).join('') : '#313338';
            };
            pane.innerHTML = `<h2>Appearance</h2>
                <h3>Theme</h3><div class="seg" id="spTheme">${[['dark', 'Dusk'], ['midnight', 'Midnight'], ['light', 'Daylight']].map(([k, n]) => `<button data-th="${k}" class="${draft.theme === k ? 'on' : ''}">${n}</button>`).join('')}</div>
                <h3>Accent colour</h3><div class="swatches" id="spAcc">${ACCENTS.map(c => `<button class="swatch${(draft.accentColor || '#5865f2') === c ? ' on' : ''}" data-acc="${c}" style="background:${c}" aria-label="Accent ${c}"></button>`).join('')}<input type="color" id="spAccC" value="${draft.accentColor || '#5865f2'}" aria-label="Custom accent" style="width:32px;height:32px;border:0;background:none;padding:0"></div>
                <h3>App colours</h3><p class="hint">Choose the chat area, channel sidebar and server rail colours. Leave a colour as-is to use the selected theme.</p>
                <div class="surface-colors">${[['chat', 'Chat area'], ['side', 'Channel sidebar'], ['rail', 'Server rail']].map(([key, label]) => `<label class="surface-color"><span>${label}</span><input type="color" data-surface="${key}" value="${draft.appColors[key] || currentSurface(key)}" aria-label="${label} colour"></label>`).join('')}</div>
                <button class="btn btn-ghost btn-sm" id="spResetColors" style="margin-top:8px">Use theme colours</button>
                <h3>Message display</h3>
                <div class="toggle-row"><div><b>Compact mode</b><small>Fit more messages on screen, no avatars.</small></div><label class="switch"><input type="checkbox" id="spCompact" ${S.prefs.compact ? 'checked' : ''}><span></span></label></div>
                <h3>Text size</h3><div class="seg" id="spFont">${[[0.9, 'Small'], [1, 'Default'], [1.1, 'Large'], [1.2, 'Larger']].map(([v, n]) => `<button data-fs="${v}" class="${(S.prefs.fontScale || 1) == v ? 'on' : ''}">${n}</button>`).join('')}</div>`;
            pane.querySelector('#spTheme').addEventListener('click', e => { const b = e.target.closest('[data-th]'); if (!b) return; draft.theme = b.dataset.th; applyDraftLook(); show('appearance'); dirty(); });
            pane.querySelector('#spAcc').addEventListener('click', e => { const b = e.target.closest('[data-acc]'); if (!b) return; draft.accentColor = b.dataset.acc === '#5865f2' ? null : b.dataset.acc; applyDraftLook(); show('appearance'); dirty(); });
            pane.querySelector('#spAccC').addEventListener('input', e => { draft.accentColor = e.target.value; applyDraftLook(); dirty(); });
            pane.querySelectorAll('[data-surface]').forEach(input => input.addEventListener('input', () => {
                draft.appColors[input.dataset.surface] = input.value;
                applyDraftLook(); dirty();
            }));
            pane.querySelector('#spResetColors').addEventListener('click', () => {
                draft.appColors = {};
                applyDraftLook(); show('appearance'); dirty();
            });
            pane.querySelector('#spCompact').addEventListener('change', e => { S.prefs.compact = e.target.checked; savePrefs(); applyLook(); applyDraftLook(); });
            pane.querySelector('#spFont').addEventListener('click', e => { const b = e.target.closest('[data-fs]'); if (!b) return; S.prefs.fontScale = Number(b.dataset.fs); savePrefs(); applyLook(); applyDraftLook(); show('appearance'); });
        } else if (t === 'notifications') {
            const perm = 'Notification' in window ? Notification.permission : 'unsupported';
            pane.innerHTML = `<h2>Notifications</h2>
                <div class="toggle-row"><div><b>Sounds</b><small>A short sound for new direct messages and mentions.</small></div><label class="switch"><input type="checkbox" id="spSnd" ${S.prefs.sound ? 'checked' : ''}><span></span></label></div>
                <div class="toggle-row"><div><b>Desktop notifications</b><small>${perm === 'denied' ? 'Blocked by your browser. Allow notifications for this site in the browser settings.' : perm === 'unsupported' ? 'This browser does not support them.' : 'Show a pop-up for mentions and direct messages while this tab is in the background.'}</small></div><label class="switch"><input type="checkbox" id="spDesk" ${S.prefs.desktop && perm === 'granted' ? 'checked' : ''} ${perm === 'denied' || perm === 'unsupported' ? 'disabled' : ''}><span></span></label></div>
                <p class="hint" style="margin-top:16px">Do not disturb (in your status menu) silences everything without changing these.</p>`;
            pane.querySelector('#spSnd').addEventListener('change', e => { S.prefs.sound = e.target.checked; savePrefs(); renderMe(); });
            pane.querySelector('#spDesk').addEventListener('change', async e => {
                if (e.target.checked && Notification.permission !== 'granted') {
                    const r = await Notification.requestPermission();
                    if (r !== 'granted') { e.target.checked = false; show('notifications'); return; }
                }
                S.prefs.desktop = e.target.checked; savePrefs();
            });
        } else if (t === 'games') {
            pane.innerHTML = `<h2>Games and activity</h2>
                <div class="toggle-row"><div><b>Share what I'm playing</b><small>Friends and server members see "Playing Dutch" and can join your lobby.</small></div><label class="switch"><input type="checkbox" id="spShare" ${S.prefs.hideActivity ? '' : 'checked'}><span></span></label></div>
                <div class="toggle-row"><div><b>Post invites when I host</b><small>When you start a game from a channel or DM, an invite card with a Join button is posted there.</small></div><label class="switch"><input type="checkbox" id="spAuto" ${S.prefs.noAutoInvite ? '' : 'checked'}><span></span></label></div>
                <h3>Your games</h3><div class="lib-grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${Object.values(GAMES).map(g => `<div class="game-mini"><img src="${g.icon}" alt=""><div><b>${g.name}</b><small>${g.players}</small></div></div>`).join('')}</div>`;
            pane.querySelector('#spShare').addEventListener('change', e => { S.prefs.hideActivity = !e.target.checked; savePrefs(); refreshPresence(); });
            pane.querySelector('#spAuto').addEventListener('change', e => { S.prefs.noAutoInvite = !e.target.checked; savePrefs(); });
        } else if (t === 'keys') {
            const k = (a, b) => `<div class="toggle-row"><div><b>${a}</b></div><code class="md-code">${b}</code></div>`;
            pane.innerHTML = `<h2>Keyboard shortcuts</h2>${k('Find a conversation or channel', 'Ctrl + K')}${k('Previous / next channel', 'Alt + ↑ / ↓')}${k('Mark channel as read', 'Esc')}${k('Edit your last message', '↑ in an empty message box')}${k('New line', 'Shift + Enter')}${k('Close a window', 'Esc')}`;
        }
    };
    node.querySelector('.settings-nav').addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) show(b.dataset.t); });
    show(tab);
}

// ─────────────────────────────────────────────────────────────────
// Quick switcher and shortcuts
// ─────────────────────────────────────────────────────────────────
function quickSwitcher() {
    const items = [];
    Object.entries(S.dms).forEach(([id, d]) => items.push({ label: who(d.otherUid, { name: d.otherName }).username, sub: 'Direct message', go: () => go({ type: 'dm', id }), av: who(d.otherUid, { name: d.otherName }) }));
    Object.entries(S.friends).filter(([, f]) => f.state === 'friends').forEach(([uid, f]) => {
        if (!Object.values(S.dms).some(d => d.otherUid === uid)) items.push({ label: who(uid, { name: f.name }).username, sub: 'Friend', go: () => openDmWith(uid), av: who(uid, { name: f.name }) });
    });
    Object.entries(S.servers).forEach(([id, s]) => items.push({ label: S.serverDocs[id]?.name || s.name, sub: 'Server', go: () => go({ type: 'server', id }), icon: S.serverDocs[id]?.icon || s.icon || 'g:controller' }));
    if (S.ctx?.type === 'server') Object.entries(S.channels).forEach(([cid, c]) => items.push({ label: (c.type === 'lounge' ? '' : '#') + c.name, sub: S.serverDocs[S.ctx.id]?.name, go: () => go({ type: 'server', id: S.ctx.id, channelId: cid }), icon: c.type === 'lounge' ? 'lounge' : '#' }));
    Object.values(GAMES).forEach(g => items.push({ label: `Play ${g.name}`, sub: 'Activity', go: () => Dock.openActivity(g.id, { host: true }), icon: `g:${g.glyph}` }));
    const node = el(`<div class="modal-back"><div class="modal qs"><input class="input" placeholder="Where would you like to go?" aria-label="Search"><div class="qs-list"></div><p class="qs-hint">Use ↑ ↓ to choose and Enter to open.</p></div></div>`);
    document.getElementById('layer').appendChild(node);
    const input = node.querySelector('input'), list = node.querySelector('.qs-list');
    let sel = 0, shown = [];
    const draw = () => {
        const t = input.value.trim().toLowerCase();
        shown = items.filter(i => i.label.toLowerCase().includes(t)).slice(0, 12);
        sel = Math.min(sel, Math.max(0, shown.length - 1));
        list.innerHTML = shown.map((i, n) => `<button class="qs-row${n === sel ? ' sel' : ''}" data-n="${n}">${i.av ? avatar(i.av, 24) : `<span class="qs-icon">${glyphKey(i.icon) ? glyph(i.icon, 22) : ic(i.icon === '#' ? 'hash' : 'lounge', 18)}</span>`}<span>${esc(i.label)}</span><small>${esc(i.sub || '')}</small></button>`).join('') || '<p class="sp-empty">Nothing matches that.</p>';
    };
    const close = () => node.remove();
    const pick = (n) => { const i = shown[n]; if (i) { close(); i.go(); } };
    input.addEventListener('input', () => { sel = 0; draw(); });
    input.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown') { sel = Math.min(shown.length - 1, sel + 1); draw(); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
        else if (e.key === 'Enter') pick(sel);
        else if (e.key === 'Escape') close();
    });
    list.addEventListener('click', e => { const b = e.target.closest('[data-n]'); if (b) pick(+b.dataset.n); });
    node.addEventListener('mousedown', e => { if (e.target === node) close(); });
    draw();
    input.focus();
}

addEventListener('keydown', (e) => {
    if (!S.user) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); quickSwitcher(); return; }
    if (e.key === 'Escape') {
        if (closeTopModal()) return;
        closePopover();
        const k = ctxKey(S.ctx); if (k) markRead(k, S.lastMsg[k] || Date.now());
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && S.ctx?.type === 'server') {
        e.preventDefault();
        const ids = sortedChannelIds();
        const i = ids.indexOf(S.ctx.channelId);
        const n = ids[(i + (e.key === 'ArrowDown' ? 1 : -1) + ids.length) % ids.length];
        if (n) go({ type: 'server', id: S.ctx.id, channelId: n });
    }
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { const k = ctxKey(S.ctx); if (k) markRead(k, S.lastMsg[k] || Date.now()); }
});

// Mobile nav drawer
$('#openSide').addEventListener('click', () => {
    const open = appEl.classList.toggle('side-open');
    if (open) { $('#members').hidden = true; $('#members').classList.remove('overlay-open'); try { localStorage.setItem('hub.mobileMembersOpen', '0'); } catch {} }
    $('#scrim').hidden = !open;
});
$('#scrim').addEventListener('click', () => { appEl.classList.remove('side-open', 'nav-open'); $('#scrim').hidden = true; $('#members').classList.remove('overlay-open'); $('#members').hidden = true; try { localStorage.setItem('hub.mobileMembersOpen', '0'); } catch {} });
const closeMobileNav = () => {
    if (!matchMedia('(max-width: 760px), (max-height: 520px) and (orientation: landscape)').matches) return;
    appEl.classList.remove('side-open');
    $('#members').classList.remove('overlay-open');
    $('#members').hidden = true;
    try { localStorage.setItem('hub.mobileMembersOpen', '0'); } catch {}
    $('#scrim').hidden = true;
};
$('#side').addEventListener('click', e => { if (e.target.closest('[data-ch], [data-dm], [data-nav]')) closeMobileNav(); });
$('.rail').addEventListener('click', e => { if (e.target.closest('.rail-btn')) closeMobileNav(); });

export { quickSwitcher, openSettings };

// Channel rows are divs (they hold their own tool buttons), so give them button keys.
document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.ch-row[role="button"]')) { e.preventDefault(); e.target.click(); }
});
