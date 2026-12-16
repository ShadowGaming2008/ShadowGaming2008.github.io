import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import {
    getFirestore, doc, setDoc, getDoc, onSnapshot, updateDoc, arrayUnion,
    collection, addDoc, query, orderBy, limit, limitToLast, getDocs, deleteField, serverTimestamp,
    runTransaction, Timestamp
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import {
    getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged,
    createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail,
    linkWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
    getDatabase, ref, set, onDisconnect, onValue, remove, get as rtdbGet, serverTimestamp as rtdbServerTimestamp
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js";
import { glyph, glyphKey, AVATAR_GLYPHS } from './assets/js/icons.js';
import { dutchPayout, awardShards, PER_DAY_MAX } from './assets/js/shards.js';

// ==========================================
// FIREBASE CONFIGURATION
// ==========================================
const firebaseConfig = {
  apiKey: "AIzaSyDTIz9LcVxLwJ4l5keMeSSAoCh2oTSWg9E",
  authDomain: "dutch-card-game-60d1c.firebaseapp.com",
  projectId: "dutch-card-game-60d1c",
  storageBucket: "dutch-card-game-60d1c.firebasestorage.app",
  messagingSenderId: "91699670709",
  appId: "1:91699670709:web:230f57e39f8f55128398fc",
  measurementId: "G-40FS16HJCN",
  // Realtime Database URL — used for presence/disconnect detection.
  databaseURL: "https://dutch-card-game-60d1c-default-rtdb.europe-west1.firebasedatabase.app"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
const rtdb = getDatabase(app);
// This client's offset from server time, so countdowns line up on every screen.
onValue(ref(rtdb, '.info/serverTimeOffset'), snap => { serverClockOffsetMs = Number(snap.val()) || 0; });

// Holds a Google credential that couldn't sign in directly because the
// email is already tied to a password account (see handleSignIn below).
// Once the person signs in with their password, this gets linked onto
// that same uid so Google and email/password both resolve to one account.
let pendingLinkCredential = null;

// ==========================================
// Toast System
// ==========================================
// Strips a leading emoji (and the space after it) from a message: the UI
// marks message types with its own colour dots and badges instead.
function stripLeadingEmoji(text) {
    return String(text ?? '').replace(/^[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}\s]+/u, '');
}

function showToast(message, type = 'info', duration = NOTIFY_MS) {
    const tone0 = ['info', 'success', 'error', 'warning', 'ability'].includes(type) ? type : 'info';
    const feed = document.getElementById('log-entries');
    const gameOn = !document.getElementById('screen-game')?.classList.contains('hidden');
    if (feed && gameOn && typeof appendToActivityLog === 'function') {
        appendToActivityLog(message, `note note-${tone0}`);
        return;
    }
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    const tone = ['info', 'success', 'error', 'warning', 'ability'].includes(type) ? type : 'info';
    toast.className = `toast toast-${tone}`;
    toast.innerHTML = `<span class="toast-dot"></span><span>${escapeHtml(stripLeadingEmoji(message))}</span>`;
    container.appendChild(toast);
    while (container.children.length > 3) container.firstElementChild.remove();
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-8px)';
        setTimeout(() => toast.remove(), 320);
    }, duration);
}

// ==========================================
// Dialogs
// ==========================================
// One builder for every pop-up question, so they all look the same.
function openDialog({ title, text = '', bodyHtml = '', wide = false, id = '' }) {
    const overlay = document.createElement('div');
    overlay.className = 'dlg-backdrop';
    if (id) overlay.id = id;
    overlay.innerHTML = `
        <div class="dlg ${wide ? 'dlg-wide' : ''}" role="dialog" aria-modal="true">
            <div class="dlg-head"><h3 class="dlg-title">${escapeHtml(stripLeadingEmoji(title))}</h3></div>
            <div class="dlg-body">
                ${text ? `<p class="dlg-text">${escapeHtml(text)}</p>` : ''}
                ${bodyHtml}
            </div>
        </div>`;
    document.body.appendChild(overlay);
    return overlay;
}

function showConfirm(message, subtext = '') {
    return showChoiceModal(message, subtext, 'Confirm', 'danger', 'Cancel');
}

// confirmTone: 'danger' | 'brass' | 'violet' | 'quiet'
function showChoiceModal(message, subtext, confirmLabel, confirmTone = 'danger', cancelLabel = 'Not now') {
    return new Promise((resolve) => {
        const overlay = openDialog({
            title: message, text: subtext,
            bodyHtml: `<div class="dlg-actions">
                <button class="cancel-btn btn btn-quiet">${escapeHtml(cancelLabel)}</button>
                <button class="confirm-btn btn btn-${escapeHtml(confirmTone)}">${escapeHtml(stripLeadingEmoji(confirmLabel))}</button>
            </div>`
        });
        const done = value => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
        const onKey = e => { if (e.key === 'Escape') done(false); };
        document.addEventListener('keydown', onKey);
        overlay.querySelector('.confirm-btn').onclick = () => done(true);
        overlay.querySelector('.cancel-btn').onclick = () => done(false);
        overlay.onclick = (e) => { if (e.target === overlay) done(false); };
        overlay.querySelector('.confirm-btn').focus();
    });
}

// ==========================================
// State
// ==========================================
// A guest keeps the same id when they refresh the tab, so they can get back
// into a game they were already playing.
let localPlayerId = (() => {
    try {
        const saved = sessionStorage.getItem('dutch_guestId');
        if (saved) return saved;
    } catch (e) { }
    const id = Math.random().toString(36).substring(2, 9);
    try { sessionStorage.setItem('dutch_guestId', id); } catch (e) { }
    return id;
})();
let guestPlayerId = localPlayerId; // preserved so we can fall back if the user signs out mid-session
let roomCode = "";
let gameState = {};
let roomUnsub = null;
let roomActionBusy = false;
let pushFails = 0;             // how many saves have failed, so a queued move can tell its predecessor failed
let pushQueued = false;        // one move may wait for the save before it
let inlineAsk = null;          // question shown in the middle of the table: { message, options, valid, resolve }
let snapPendingKey = null;     // card being snapped right now, lifted until the server answers
let roomStatusSent = null;
let roomPlayerCountSent = null;
let revealed = {};
let highlightMap = {};      // key `${pid}-${idx}` -> timestamp until which a glow highlight shows (no card value, just "something happened here")
let initialPeekIdxsRemaining = []; // fixed set of card indices (bottom two) the player must peek at before play
let roundSeenKey = null;
let lastAbilityType = null; // track to avoid re-flashing
let lastHighlightEventId = null;
let lastMoveAnimEventId = null; // dedup guard for card-move animation playback, same pattern as lastShownEventId/lastHighlightEventId
let serverClockOffsetMs = 0;
let lastChanceTicker = null;
let lastActionAnimId = null;
let heldPeekKey = null;
let heldPeekTimer = null;
let heldPeekVisible = false;
let suppressClickKey = null;
let lastFinalizeTry = 0;

// Account / auth state
let currentUser = null;        // Firebase Auth user object, or null if signed out / guest
let currentProfile = null;     // users/{uid} Firestore doc data, or null
let profileUnsub = null;       // live listener on users/{uid}, so a nickname/avatar
                                // change made on the Game Hub home page (or any other
                                // game sharing this doc) reflects here instantly too.
let statsWrittenForRound = null; // roundSeenKey already written to stats, to avoid double-counting on re-render
let roundRevealKey = null;
let roundRewards = null; // what this player earned for the round on screen (Shards and XP)
let revealTimers = [];
let publicLiftUntil = 0;
let publicLiftActionId = null;
// True once the first onAuthStateChanged callback has fired, i.e. once we
// actually know whether the visitor is signed in or not. Firebase's session
// restore is asynchronous, so there's a brief window right after page load
// where currentUser/localPlayerId haven't been reconciled with the real
// signed-in account yet. Creating or joining a room during that window would
// permanently lock the game to a throwaway guest ID (rooms never re-link an
// identity mid-game), silently breaking stats tracking and presence writes
// for the rest of that session. Gating room creation/joining on this flag
// closes that race.
let authReady = false;
const urlParams = new URLSearchParams(location.search);
const isEmbedded = urlParams.get('embed') === '1' || window.parent !== window;
let requestedRoomActionStarted = false;
const parentOrigin = location.origin;
function postGameMessage(type, fields = {}) {
    if (window.parent !== window) window.parent.postMessage({ source: 'gamehub-activity', game: 'dutch', type, ...fields }, parentOrigin);
}
const roomTimeouts = new Set();
function setRoomTimeout(callback, delay) {
    let id;
    id = setTimeout(() => { roomTimeouts.delete(id); callback(); }, delay);
    roomTimeouts.add(id);
    return id;
}
function clearRoomTimeout(id) { clearTimeout(id); roomTimeouts.delete(id); }


// ==========================================
// Vote-to-kick configuration
// ==========================================
const VOTE_KICK_DURATION_MS = 30000;   // how long a vote stays open before it auto-fails
const VOTE_KICK_THRESHOLD_RATIO = 0.5; // > 50% of eligible voters must vote yes (strict majority)
const MIN_PLAYERS_TO_REMAIN = 2;       // can't kick if it would drop the room below this
let voteKickTimerInterval = null;      // client-side ticking interval for the live countdown display
let voteKickModalShownForId = null;    // which gameState.voteKick "session" (by startedAt) we've already rendered a modal for, so we don't recreate it every snapshot tick
let lastResolvedVoteKickAt = null;     // dedupes the public toast/log line for a just-finished vote

// ==========================================

// ==========================================
// Accounts — Google Sign-In, profile doc, stats, history
// ==========================================
// Guest play keeps working exactly as before: if nobody signs in, localPlayerId
// stays a random per-session string and none of this code path executes.
// Signing in swaps localPlayerId to the Google uid (only while NOT already
// seated in a room, so we never pull the rug out from under an active game)
// and loads/creates a matching profile doc that the rest of the app can read.

function defaultStats() {
    return { gamesPlayed: 0, gamesWon: 0, totalScore: 0, bestScore: null, totalRounds: 0, xp: 0 };
}

// ==========================================
// XP / Level system
// ==========================================
const LEVEL_NAMES = [
    '', // 0 unused
    'Fresh Dealer', 'Card Shuffler', 'Apprentice', 'Novice Player', 'Keen Eye',
    'Street Gambler', 'Sharp Mind', 'Table Regular', 'Calculated Risk', 'Steady Hand',
    'Dutch Initiate', 'Bluff Artist', 'Memory Keeper', 'Clever Counter', 'Hand Reader',
    'Dutch Veteran', 'Odds Maker', 'Card Hawk', 'Sharp Shooter', 'Mind Bender',
    'Dutch Expert', 'Ghost Hand', 'Cold Blood', 'Stack Watcher', 'Ace Hunter',
    'Dutch Master', 'Phantom Player', 'The Calculator', 'Iron Memory', 'Table Ghost',
    'Elite Dealer', 'Shadow Trader', 'Dutch Sage', 'The Deceiver', 'Card Whisperer',
    'Dutch Legend', 'Grand Tactician', 'The Manipulator', 'Void Walker', 'Time Lord',
    'Dutch Grandmaster', 'The Omniscient', 'Dutch God', 'The Untouchable', 'Card Sovereign',
];

// ==========================================
// Card Skins — unlocked by level, equipped per-player
// ==========================================
// id must match the `.skin-<id>` CSS class added to .card-back in dutch.html.
// 'classic' is always unlocked (level 1) and needs no CSS override.
const CARD_SKINS = [
    { id: 'classic',  name: 'Tulip', level: 1,  glyph: '✦', swatch: 'linear-gradient(135deg,#1e1b4b,#312e81,#0f0f23)' },
    { id: 'emerald',  name: 'Emerald Felt',   level: 4,  glyph: '♣', swatch: 'linear-gradient(135deg,#022c22,#065f46,#021712)' },
    { id: 'azure',    name: 'Azure Frost',    level: 7,  glyph: '❄', swatch: 'linear-gradient(135deg,#0c1d3d,#1d4ed8,#0a1530)' },
    { id: 'crimson',  name: 'Crimson Edge',   level: 10, glyph: '♦', swatch: 'linear-gradient(135deg,#450a0a,#7f1d1d,#1c0a0a)' },
    { id: 'jade',     name: 'Jade Table',     level: 14, glyph: '♠', swatch: 'linear-gradient(135deg,#042f2e,#115e59,#021716)' },
    { id: 'violet',   name: 'Violet Dusk',    level: 18, glyph: '✪', swatch: 'linear-gradient(135deg,#2e1065,#6d28d9,#1a0a38)' },
    { id: 'rosegold', name: 'Rose Gold',      level: 22, glyph: '✦', swatch: 'linear-gradient(135deg,#4c1d2e,#9f4a63,#2a0f18)' },
    { id: 'onyx',     name: 'Onyx Black',     level: 27, glyph: '◆', swatch: 'linear-gradient(135deg,#18181b,#09090b,#000000)' },
    { id: 'inferno',  name: 'Inferno',        level: 32, glyph: '', swatch: 'linear-gradient(135deg,#431407,#c2410c,#1f0a02)' },
    { id: 'gold',     name: 'Royal Gold',     level: 38, glyph: '♛', swatch: 'linear-gradient(135deg,#451a03,#92400e,#1c0a02)' },
    { id: 'cosmic',   name: 'Cosmic Drift',   level: 45, glyph: '', swatch: 'linear-gradient(135deg,#1e0a3c,#581c87,#0c4a6e,#06141f)' },
];

function getSkinById(id) {
    return CARD_SKINS.find(s => s.id === id) || CARD_SKINS[0];
}

// Card backs also unlock when bought in the hub shop (users/{uid}/cosmetics/cardback-<id>)
// or for the site owner (admins/{uid}). Loaded when the picker opens.
let shopSkins = new Set();
let skinOwner = false;
async function loadShopSkins() {
    if (!currentUser) return;
    try {
        const snap = await getDocs(collection(db, 'users', currentUser.uid, 'cosmetics'));
        shopSkins = new Set(snap.docs.map(d => d.id).filter(id => id.startsWith('cardback-')).map(id => id.slice(9)));
    } catch { /* keep level unlocks only */ }
    try { skinOwner = (await getDoc(doc(db, 'admins', currentUser.uid))).exists(); } catch { skinOwner = false; }
}

function isSkinUnlocked(skin, xp) {
    return getLevelFromXP(xp || 0) >= skin.level || shopSkins.has(skin.id) || skinOwner;
}

// The skin a given player has equipped, falling back to classic. Used wherever
// a face-down card is rendered so opponents see your chosen card back too.
function skinClassFor(player) {
    const id = player?.cardSkin || 'classic';
    return id === 'classic' ? '' : `skin-${id}`;
}

function renderSkinsModal() {
    const grid = document.getElementById('skinsGrid');
    const xp = currentProfile?.stats?.xp || 0;
    const equipped = currentProfile?.equippedSkin || 'classic';
    if (!currentUser) {
        grid.innerHTML = `<p class="empty-state" style="grid-column:1/-1">Sign in to unlock card backs as you level up.</p>`;
        return;
    }
    grid.innerHTML = CARD_SKINS.map(skin => {
        const unlocked = isSkinUnlocked(skin, xp);
        const isEquipped = equipped === skin.id;
        const swatch = skin.id === 'classic'
            ? `<div class="skin-swatch is-classic">`
            : `<div class="skin-swatch skin-${skin.id}">`;
        return `
        <button data-skin="${skin.id}" class="skin-option-btn ${isEquipped ? 'is-equipped' : ''}" ${unlocked ? '' : 'disabled'}>
            ${swatch}${unlocked ? '' : '<span class="skin-lock"><svg><use href="#i-lock"/></svg></span>'}</div>
            <div class="skin-name">${skin.name}</div>
            <div class="skin-state ${unlocked ? 'is-on' : ''}">${unlocked ? (isEquipped ? 'In use' : 'Unlocked') : `Level ${skin.level} or shop`}</div>
        </button>`;
    }).join('');

    grid.querySelectorAll('.skin-option-btn').forEach(btn => {
        if (btn.disabled) return;
        btn.addEventListener('click', () => equipSkin(btn.dataset.skin));
    });
}

async function equipSkin(skinId) {
    if (!currentUser || !currentProfile) return;
    const xp = currentProfile.stats?.xp || 0;
    const skin = getSkinById(skinId);
    if (!isSkinUnlocked(skin, xp)) return;

    currentProfile.equippedSkin = skinId;
    await updateDoc(doc(db, "users", currentUser.uid), { equippedSkin: skinId });
    showToast(`Equipped "${skin.name}"!`, 'success', 2500);
    renderSkinsModal();

    // If currently seated in an active room, update the live game doc too so
    // other players see the new card back immediately (not just next game).
    if (roomCode && gameState.players && gameState.players[localPlayerId]) {
        try {
            await pushState({ [`players.${localPlayerId}.cardSkin`]: skinId }, { system: true, anyVersion: true });
        } catch (err) { /* room may no longer exist — non-fatal */ }
    }
}

document.getElementById('openSkinsBtn').addEventListener('click', () => {
    document.getElementById('accountDropdown').classList.add('hidden');
    renderSkinsModal();
    document.getElementById('skinsModal').classList.remove('hidden');
    loadShopSkins().then(renderSkinsModal);
});
document.getElementById('closeSkinsBtn').addEventListener('click', () => {
    document.getElementById('skinsModal').classList.add('hidden');
});
document.getElementById('skinsModal').addEventListener('click', (e) => {
    if (e.target === document.getElementById('skinsModal')) document.getElementById('skinsModal').classList.add('hidden');
});

function xpForLevel(level) {
    // XP needed to reach this level from level 1
    if (level <= 1) return 0;
    // Grows: 200 * level^1.5 per level, cumulative
    let total = 0;
    for (let i = 2; i <= level; i++) {
        total += Math.floor(200 * Math.pow(i, 1.5));
    }
    return total;
}

function getLevelFromXP(xp) {
    let level = 1;
    while (level < 50 && xp >= xpForLevel(level + 1)) level++;
    return level;
}

function xpForCurrentLevel(xp) {
    const level = getLevelFromXP(xp);
    return xp - xpForLevel(level);
}

function xpToNextLevel(xp) {
    const level = getLevelFromXP(xp);
    if (level >= 50) return 0;
    return xpForLevel(level + 1) - xpForLevel(level);
}

function calcXPGained(won, myScore, playerCount) {
    let xp = 50; // base for completing a round
    if (won) xp += 100;
    // Score bonus: lower score = more XP (up to 80 bonus for score 0)
    const scoreBonus = Math.max(0, 80 - myScore * 2);
    xp += scoreBonus;
    // More players = bigger game, slight bonus
    xp += (playerCount - 2) * 10;
    return Math.round(xp);
}

// Preset emoji avatars a signed-in user can pick instead of their Google
// photo. Deliberately a mixed, casual set rather than any single theme.
const AVATAR_PRESETS = AVATAR_GLYPHS.map(g => `g:${g}`);

// Renders either a custom emoji avatar or a Google photo into a container
// element (a plain div, not an <img> — emoji can't be an img src). Falls
// back cleanly to a "?" if neither is available yet.
function renderAvatarInto(elId, photoURL, avatarEmoji) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (avatarEmoji && glyphKey(avatarEmoji)) {
        el.innerHTML = glyph(avatarEmoji, 20);
        el.style.backgroundImage = '';
    } else if (safeImageUrl(photoURL)) {
        // An <img> with no referrer: Google profile photos refuse requests that carry another site's address.
        el.style.backgroundImage = '';
        el.innerHTML = avatarImg(safeImageUrl(photoURL), '?');
    } else {
        el.textContent = '?';
        el.style.backgroundImage = '';
    }
}

function safeImageUrl(value) {
    try {
        const url = new URL(value, location.origin);
        return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
    } catch (_) { return ''; }
}

async function loadOrCreateProfile(user, retryCount = 0) {
    const ref = doc(db, "users", user.uid);
    try {
        const snap = await getDoc(ref);
        if (snap.exists()) {
            currentProfile = snap.data();
            // Keep Google-sourced fields fresh in case they changed (new photo, etc).
            const freshFields = { displayName: user.displayName || "", email: user.email || "", photoURL: user.photoURL || "" };
            const needsUpdate = Object.entries(freshFields).some(([k, v]) => currentProfile[k] !== v);
            if (needsUpdate) {
                await updateDoc(ref, freshFields);
                currentProfile = { ...currentProfile, ...freshFields };
            }
        } else {
            const newProfile = {
                displayName: user.displayName || "",
                email: user.email || "",
                photoURL: user.photoURL || "",
                username: user.displayName || (user.email ? user.email.split('@')[0] : "Player"),
                avatarEmoji: null, // null = use Google photo; set to an emoji string to override
                equippedSkin: 'classic',
                stats: defaultStats(),
                // Token economy — see TOKEN GATE section below. New accounts
                // start with 3 free hosts. bypassTokens is Console-only (never
                // settable from the client — see Firestore rules).
                tokens: 3,
                bypassTokens: false,
                lastAdGrant: null
            };
            await setDoc(ref, newProfile);
            currentProfile = newProfile;
        }
    } catch (err) {
        // Right after createUserWithEmailAndPassword, the ID token's claims
        // can take a moment to propagate, so this getDoc/setDoc can
        // occasionally hit a transient permission-denied even though the
        // user IS signed in. Retry with backoff rather than leaving the
        // account without a users/{uid} doc (and without its starting
        // tokens) — this was silently failing for some email/password
        // signups before this fix.
        console.warn("loadOrCreateProfile failed (attempt", retryCount + 1, "):", err);
        if (retryCount < 3) {
            await new Promise(r => setTimeout(r, 800 * (retryCount + 1)));
            return loadOrCreateProfile(user, retryCount + 1);
        }
        showToast("Couldn't set up your account profile. Please refresh and try again.", 'error');
        currentProfile = null;
        return;
    }
    if (!currentProfile.stats) currentProfile.stats = defaultStats();
    if (currentProfile.stats.xp === undefined) currentProfile.stats.xp = 0;
    if (currentProfile.avatarEmoji === undefined) currentProfile.avatarEmoji = null;
    if (!currentProfile.equippedSkin) currentProfile.equippedSkin = 'classic';
    // Backfill for pre-existing accounts created before the token gate
    // shipped. This is a LOCAL default only (does not write to Firestore) —
    // profiles missing `tokens` entirely are legacy docs; the rules treat
    // a missing tokens field as blocking (get('bypassTokens', false) and
    // direct `tokens` reads both fail closed), so surface 0 here rather
    // than silently granting free hosts. An admin should backfill these
    // docs via Console if this matters for existing users.
    if (currentProfile.tokens === undefined) currentProfile.tokens = 0;
    if (currentProfile.bypassTokens === undefined) currentProfile.bypassTokens = false;
    if (currentProfile.lastAdGrant === undefined) currentProfile.lastAdGrant = null;

    // Live-sync from here on: if the nickname/avatar changes on the Game Hub
    // home page (or any other game sharing this users/{uid} doc) while this
    // tab is open, pick it up immediately rather than waiting for next sign-in.
    if (profileUnsub) { profileUnsub(); profileUnsub = null; }
    profileUnsub = onSnapshot(ref, (s) => {
        if (!s.exists()) return;
        const data = s.data();
        const prevSkin = currentProfile?.equippedSkin || 'classic';
        currentProfile = data;
        // A card back put on from the hub shop shows at the table straight away.
        const nextSkin = data.equippedSkin || 'classic';
        if (nextSkin !== prevSkin && roomCode && gameState.players?.[localPlayerId] && gameState.players[localPlayerId].cardSkin !== nextSkin) {
            pushState({ [`players.${localPlayerId}.cardSkin`]: nextSkin }, { system: true, anyVersion: true }).catch(() => {});
        }
        if (!currentProfile.stats) currentProfile.stats = defaultStats();
        if (currentProfile.stats.xp === undefined) currentProfile.stats.xp = 0;
        if (currentProfile.avatarEmoji === undefined) currentProfile.avatarEmoji = null;
        if (!currentProfile.equippedSkin) currentProfile.equippedSkin = 'classic';
        if (currentProfile.tokens === undefined) currentProfile.tokens = 0;
        if (currentProfile.bypassTokens === undefined) currentProfile.bypassTokens = false;
        if (currentProfile.lastAdGrant === undefined) currentProfile.lastAdGrant = null;
        // Only repaint chrome that reflects identity — avoid touching anything
        // mid-game-render (cards, board) since this can fire during a round.
        if (currentUser) { applySignedInUI(); renderTokenBalanceUI(); }
    });
}

function applySignedInUI() {
    if (!roomCode) landingScreen?.classList.remove('hidden');
    const name = currentProfile?.username || currentUser.displayName || "Player";
    const photo = currentUser.photoURL || "";
    const avatarEmoji = currentProfile?.avatarEmoji || null;

    document.getElementById("headerSignInBtn").classList.add("hidden");
    const accountBtn = document.getElementById("headerAccountBtn");
    accountBtn.classList.remove("hidden");
    renderAvatarInto("headerAvatar", photo, avatarEmoji);
    document.getElementById("headerAccountName").textContent = name;

    renderAvatarInto("dropdownAvatar", photo, avatarEmoji);
    document.getElementById("dropdownName").textContent = name;
    document.getElementById("dropdownEmail").textContent = currentUser.email || "";

    // Only offer "Add password" to accounts that signed in via Google and
    // don't already have a password credential linked — an email/password
    // account obviously already has one, and a Google account that already
    // linked a password doesn't need to see this again.
    const hasPasswordProvider = currentUser.providerData?.some(p => p.providerId === 'password');
    document.getElementById("addPasswordBtn")?.classList.toggle("hidden", hasPasswordProvider);

    document.getElementById("landingSignInBtn").classList.add("hidden");
    document.getElementById("landingEmailSignInBtn").classList.add("hidden");
    const chip = document.getElementById("landingSignedInChip");
    chip.classList.remove("hidden");
    renderAvatarInto("landingAvatar", photo, avatarEmoji);
    document.getElementById("landingSignedInName").textContent = name;

    // Pre-fill the username field with the saved custom username, so it's
    // used as-is for room create/join, same as a guest's typed name.
    const usernameInput = document.getElementById("usernameInput");
    if (!usernameInput.dataset.userEdited) {
        usernameInput.value = currentProfile?.username || currentUser.displayName || "";
    }

    renderTokenBalanceUI();
}

function applySignedOutUI() {
    document.getElementById("headerSignInBtn").classList.remove("hidden");
    document.getElementById("headerAccountBtn").classList.add("hidden");
    document.getElementById("accountDropdown").classList.add("hidden");
    document.getElementById("landingSignInBtn").classList.remove("hidden");
    document.getElementById("landingEmailSignInBtn").classList.remove("hidden");
    document.getElementById("landingSignedInChip").classList.add("hidden");
    delete document.getElementById("usernameInput").dataset.userEdited;
    document.getElementById("tokenBalanceDisplay")?.classList.add("hidden");
    document.getElementById("watchAdBtn")?.classList.add("hidden");
    const askSignIn = isEmbedded && !roomCode; // never cover a game in progress
    document.getElementById('embeddedSignInPrompt')?.classList.toggle('hidden', !askSignIn);
    if (askSignIn) {
        landingScreen?.classList.add('hidden');
        lobbyScreen?.classList.add('hidden'); gameScreen?.classList.add('hidden'); roundEndScreen?.classList.add('hidden');
    }
}

onAuthStateChanged(auth, async (user) => {
    if (user) {
        // Don't swap identity out from under an active room — only take effect
        // if we're still on the landing screen (i.e. haven't created/joined yet).
        const inActiveRoom = !!roomCode;
        currentUser = user;
        await loadOrCreateProfile(user);
        if (!inActiveRoom) {
            localPlayerId = user.uid;
        }
        applySignedInUI();
        document.getElementById('embeddedSignInPrompt')?.classList.add('hidden');
    } else {
        if (profileUnsub) { profileUnsub(); profileUnsub = null; }
        currentUser = null;
        currentProfile = null;
        if (!roomCode) localPlayerId = guestPlayerId;
        applySignedOutUI();
    }

    if (!authReady) {
        authReady = true;
        const createBtn = document.getElementById("createRoomBtn");
        const joinBtn = document.getElementById("joinRoomBtn");
        if (createBtn) createBtn.disabled = false;
        if (joinBtn) joinBtn.disabled = false;
    }
    // A refresh goes straight back to the table this tab was sitting at.
    let lastRoom = null;
    try { lastRoom = JSON.parse(sessionStorage.getItem('dutch_room') || 'null'); } catch (e) { }
    const rejoinCode = !roomCode && lastRoom?.pid === localPlayerId ? lastRoom.code : null;
    if ((user || rejoinCode) && !requestedRoomActionStarted) {
        const action = rejoinCode ? 'join' : urlParams.get('host') === '1' ? 'host' : (urlParams.get('join') ? 'join' : null);
        if (action) {
            requestedRoomActionStarted = true;
            if (action === 'host') document.getElementById('createRoomBtn').click();
            else {
                document.getElementById('roomCodeInput').value = (rejoinCode || urlParams.get('join')).trim().toUpperCase();
                document.getElementById('joinRoomBtn').click();
            }
        }
    }
});

async function handleSignIn() {
    try {
        await signInWithPopup(auth, googleProvider);
    } catch (err) {
        if (err && err.code === 'auth/account-exists-with-different-credential') {
            // This email already has a password-based account under a
            // DIFFERENT uid. Signing in via Google here would otherwise
            // create/use a second, separate account with a blank profile —
            // which is exactly the "reload resets my name/avatar" bug.
            // Instead, hold the Google credential and have them sign in
            // with their existing password so we can link the two.
            pendingLinkCredential = GoogleAuthProvider.credentialFromError(err);
            const email = err.customData?.email || '';
            openEmailAuthModal();
            emailAuthMode = 'signin';
            updateEmailAuthModeUI();
            document.getElementById("emailAuthEmailInput").value = email;
            showEmailAuthError("This email already has a password on this account. Sign in below to link Google sign-in to it. Afterward either method works.");
        } else if (err && err.code !== 'auth/popup-closed-by-user' && err.code !== 'auth/cancelled-popup-request') {
            showToast("Sign-in failed. Please try again.", 'error');
        }
    }
}

document.getElementById("headerSignInBtn").addEventListener("click", openEmailAuthModal);
document.getElementById("landingSignInBtn").addEventListener("click", handleSignIn);

// ==========================================
// Email / Password Auth (alternative to Google,
// for accounts that can't use Google sign-in)
// ==========================================
let emailAuthMode = 'signin'; // 'signin' | 'signup'

function openEmailAuthModal() {
    emailAuthMode = 'signin';
    updateEmailAuthModeUI();
    document.getElementById("emailAuthEmailInput").value = "";
    document.getElementById("emailAuthPasswordInput").value = "";
    hideEmailAuthError();
    document.getElementById("emailAuthModal").classList.remove("hidden");
}

function closeEmailAuthModal() {
    document.getElementById("emailAuthModal").classList.add("hidden");
    pendingLinkCredential = null;
}

function updateEmailAuthModeUI() {
    const isSignUp = emailAuthMode === 'signup';
    document.getElementById("emailAuthTitle").textContent = isSignUp ? "Create Account" : "Sign In";
    document.getElementById("emailAuthSubmitBtn").textContent = isSignUp ? "Sign Up" : "Sign In";
    document.getElementById("emailAuthPasswordInput").autocomplete = isSignUp ? "new-password" : "current-password";
    document.getElementById("emailAuthToggleModeBtn").innerHTML = isSignUp
        ? 'Already have an account? <span class="underline">Sign in</span>'
        : 'Need an account? <span class="underline">Sign up</span>';
    document.getElementById("emailAuthForgotBtn").classList.toggle("hidden", isSignUp);
}

function showEmailAuthError(message) {
    const el = document.getElementById("emailAuthError");
    el.textContent = message;
    el.classList.remove("hidden");
}

function hideEmailAuthError() {
    document.getElementById("emailAuthError").classList.add("hidden");
}

// Maps Firebase Auth error codes to short, friendly messages — the raw
// "Firebase: Error (auth/xxx)" strings aren't something to show a player.
function friendlyAuthErrorMessage(err, mode) {
    const code = err && err.code;
    switch (code) {
        case 'auth/invalid-email': return "That email address doesn't look right.";
        case 'auth/missing-password': return "Please enter a password.";
        case 'auth/weak-password': return "Password should be at least 6 characters.";
        case 'auth/email-already-in-use': return "An account already exists with that email. Try signing in instead.";
        case 'auth/invalid-credential':
        case 'auth/wrong-password': return "Incorrect email or password.";
        case 'auth/user-not-found': return "No account found with that email. Try signing up instead.";
        case 'auth/too-many-requests': return "Too many attempts. Please wait a bit and try again.";
        case 'auth/network-request-failed': return "Network error. Check your connection and try again.";
        default: return mode === 'signup' ? "Couldn't create account. Please try again." : "Couldn't sign in. Please try again.";
    }
}

document.getElementById("landingEmailSignInBtn").addEventListener("click", openEmailAuthModal);
document.getElementById("closeEmailAuthBtn").addEventListener("click", closeEmailAuthModal);
document.getElementById("emailAuthModal").addEventListener("click", (e) => {
    if (e.target === document.getElementById("emailAuthModal")) closeEmailAuthModal();
});

// Google option lives inside the same unified modal now (header trigger
// opens this modal directly), so a successful Google sign-in here should
// also close the modal, same as a successful email sign-in does.
document.getElementById("modalGoogleSignInBtn").addEventListener("click", async () => {
    await handleSignIn();
    if (auth.currentUser) closeEmailAuthModal();
});

document.getElementById("emailAuthToggleModeBtn").addEventListener("click", () => {
    emailAuthMode = emailAuthMode === 'signin' ? 'signup' : 'signin';
    hideEmailAuthError();
    updateEmailAuthModeUI();
});

document.getElementById("emailAuthSubmitBtn").addEventListener("click", async () => {
    const email = document.getElementById("emailAuthEmailInput").value.trim();
    const password = document.getElementById("emailAuthPasswordInput").value;
    hideEmailAuthError();

    if (!email || !password) {
        showEmailAuthError("Please enter both an email and a password.");
        return;
    }

    const submitBtn = document.getElementById("emailAuthSubmitBtn");
    submitBtn.disabled = true;
    const originalLabel = submitBtn.textContent;
    submitBtn.textContent = emailAuthMode === 'signup' ? "Signing up..." : "Signing in...";

    try {
        if (emailAuthMode === 'signup') {
            await createUserWithEmailAndPassword(auth, email, password);
        } else {
            const cred = await signInWithEmailAndPassword(auth, email, password);
            if (pendingLinkCredential) {
                try {
                    await linkWithCredential(cred.user, pendingLinkCredential);
                    showToast("Google sign-in linked. Either method works now.", 'success');
                } catch (linkErr) {
                    // auth/credential-already-in-use etc: the account is
                    // still fully signed in either way, just not linked.
                    console.warn('Google link after password sign-in failed:', linkErr.code || linkErr);
                } finally {
                    pendingLinkCredential = null;
                }
            }
        }
        closeEmailAuthModal();
    } catch (err) {
        showEmailAuthError(friendlyAuthErrorMessage(err, emailAuthMode));
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalLabel;
    }
});

document.getElementById("emailAuthPasswordInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.getElementById("emailAuthSubmitBtn").click();
});

document.getElementById("emailAuthForgotBtn").addEventListener("click", async () => {
    const email = document.getElementById("emailAuthEmailInput").value.trim();
    hideEmailAuthError();
    if (!email) {
        showEmailAuthError("Enter your email above first, then click \"Forgot password?\".");
        return;
    }
    try {
        await sendPasswordResetEmail(auth, email);
        showToast("Password reset email sent. Check your inbox.", 'success');
    } catch (err) {
        showEmailAuthError(friendlyAuthErrorMessage(err, 'signin'));
    }
});

// ==========================================
// Add Password (link email/password credential to an existing
// Google-signed-in account, so the SAME uid — and therefore the same
// tokens/stats/profile — can be reached via either sign-in method).
// ==========================================
function openAddPasswordModal() {
    document.getElementById("accountDropdown").classList.add("hidden");
    document.getElementById("addPasswordEmailInput").value = currentUser?.email || "";
    document.getElementById("addPasswordInput").value = "";
    document.getElementById("addPasswordConfirmInput").value = "";
    hideAddPasswordError();
    document.getElementById("addPasswordSuccess").classList.add("hidden");
    document.getElementById("addPasswordModal").classList.remove("hidden");
}

function closeAddPasswordModal() {
    document.getElementById("addPasswordModal").classList.add("hidden");
}

function showAddPasswordError(message) {
    const el = document.getElementById("addPasswordError");
    el.textContent = message;
    el.classList.remove("hidden");
}

function hideAddPasswordError() {
    document.getElementById("addPasswordError").classList.add("hidden");
}

document.getElementById("addPasswordBtn")?.addEventListener("click", openAddPasswordModal);
document.getElementById("closeAddPasswordBtn").addEventListener("click", closeAddPasswordModal);
document.getElementById("addPasswordModal").addEventListener("click", (e) => {
    if (e.target === document.getElementById("addPasswordModal")) closeAddPasswordModal();
});

document.getElementById("addPasswordSubmitBtn").addEventListener("click", async () => {
    hideAddPasswordError();
    document.getElementById("addPasswordSuccess").classList.add("hidden");

    if (!currentUser) { closeAddPasswordModal(); return; }

    const email = currentUser.email;
    const password = document.getElementById("addPasswordInput").value;
    const confirm = document.getElementById("addPasswordConfirmInput").value;

    if (!email) {
        showAddPasswordError("Your account doesn't have an email address on file, so a password can't be linked to it.");
        return;
    }
    if (!password || password.length < 6) {
        showAddPasswordError("Password should be at least 6 characters.");
        return;
    }
    if (password !== confirm) {
        showAddPasswordError("Passwords don't match.");
        return;
    }

    const submitBtn = document.getElementById("addPasswordSubmitBtn");
    submitBtn.disabled = true;
    const originalLabel = submitBtn.textContent;
    submitBtn.textContent = "Adding...";

    try {
        const credential = EmailAuthProvider.credential(email, password);
        await linkWithCredential(currentUser, credential);
        document.getElementById("addPasswordBtn")?.classList.add("hidden");
        const successEl = document.getElementById("addPasswordSuccess");
        successEl.textContent = "Password added! You can now sign in with either Google or your email and this password.";
        successEl.classList.remove("hidden");
        showToast("Password added to your account.", 'success');
        setTimeout(closeAddPasswordModal, 2000);
    } catch (err) {
        // auth/provider-already-linked / auth/credential-already-in-use:
        // this exact email/password pair is already tied to an account
        // (possibly a different one) — surface a clear message rather than
        // the raw Firebase error string.
        const code = err && err.code;
        if (code === 'auth/provider-already-linked') {
            showAddPasswordError("This account already has a password set.");
        } else if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
            showAddPasswordError("Another account is already using this email/password combination.");
        } else if (code === 'auth/weak-password') {
            showAddPasswordError("Password should be at least 6 characters.");
        } else if (code === 'auth/requires-recent-login') {
            showAddPasswordError("For security, please sign out and back in with Google, then try adding a password again.");
        } else {
            showAddPasswordError("Couldn't add password. Please try again.");
        }
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalLabel;
    }
});

document.getElementById("addPasswordInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.getElementById("addPasswordConfirmInput").focus();
});
document.getElementById("addPasswordConfirmInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.getElementById("addPasswordSubmitBtn").click();
});

document.getElementById("headerSignOutBtn").addEventListener("click", async () => {
    document.getElementById("accountDropdown").classList.add("hidden");
    await signOut(auth);
    showToast("Signed out. Your stats are saved for next time.", 'info');
});

document.getElementById("headerAccountBtn").addEventListener("click", () => {
    document.getElementById("optionsMenu")?.classList.add("hidden");
    document.getElementById("optionsBtn")?.setAttribute("aria-expanded", "false");
    document.getElementById("accountDropdown").classList.toggle("hidden");
});

// First-time tips: a small card in the table corner says what to do next.
// On for new players (fewer than 3 rounds played) until they hide it; the
// options menu turns it back on.
function tipsOn() {
    let p = null;
    try { p = localStorage.getItem('dutch.tips'); } catch (e) { }
    if (p) return p === 'on';
    return (Number(currentProfile?.stats?.gamesPlayed) || 0) < 3;
}
function applyTips() {
    const on = tipsOn();
    document.getElementById('table-root')?.classList.toggle('tips-off', !on);
    const l = document.getElementById('optTipsLabel');
    if (l) l.textContent = on ? 'Hide tips' : 'Show tips';
}
function setTips(on) {
    try { localStorage.setItem('dutch.tips', on ? 'on' : 'off'); } catch (e) { }
    applyTips();
}
document.getElementById('hideTipsBtn')?.addEventListener('click', () => { setTips(false); showToast('Tips hidden. You can turn them back on in the table options.'); });
document.getElementById('optTipsBtn')?.addEventListener('click', () => setTips(!tipsOn()));
applyTips();

// Table options (the "..." button): share, full screen, vote kick, leave.
(() => {
    const btn = document.getElementById('optionsBtn');
    const menu = document.getElementById('optionsMenu');
    if (!btn || !menu) return;
    const close = () => { menu.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', () => {
        const open = menu.classList.contains('hidden');
        document.getElementById('accountDropdown')?.classList.add('hidden');
        menu.classList.toggle('hidden', !open);
        btn.setAttribute('aria-expanded', String(open));
        const fs = document.getElementById('optFullscreenLabel');
        if (fs) fs.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
        document.getElementById('optFullscreenBtn')?.classList.toggle('hidden', !document.documentElement.requestFullscreen);
        if (open) menu.querySelector('.menu-item:not(:disabled)')?.focus();
    });
    document.addEventListener('click', e => {
        if (menu.classList.contains('hidden')) return;
        if (!menu.contains(e.target) && !e.target.closest('#optionsBtn')) close();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.classList.contains('hidden')) { close(); btn.focus(); } });
    menu.addEventListener('click', e => { if (e.target.closest('.menu-item')) close(); });
    document.getElementById('optShareBtn')?.addEventListener('click', async () => {
        const code = gameState.code || roomCode;
        if (!code) return;
        const url = new URL('dutch.html', location.href);
        url.search = '';
        url.searchParams.set('join', code);
        const text = `Join my Dutch table: code ${code}`;
        try {
            if (navigator.share && matchMedia('(pointer: coarse)').matches) { await navigator.share({ title: 'Dutch', text, url: url.href }); return; }
            await navigator.clipboard.writeText(`${text} ${url.href}`);
            showToast(`Invite link copied. Table code ${code}.`, 'success', 2600);
        } catch (_) { showToast(`Table code: ${code}`, 'info', 3000); }
    });
    document.getElementById('optFullscreenBtn')?.addEventListener('click', async () => {
        try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        } catch (_) { showToast('Full screen is not available here.', 'info', 2400); }
    });
    document.getElementById('optLeaveBtn')?.addEventListener('click', async () => {
        if (!roomCode) return;
        const playing = gameState.status === 'PLAYING';
        const ok = await showConfirm('Leave this table?', playing ? 'Your cards leave the round and the others play on without you.' : 'You can join again with the table code.');
        if (!ok) return;
        await leaveCurrentRoom();
        [lobbyScreen, gameScreen, roundEndScreen].forEach(el => el.classList.add('hidden'));
        if (isEmbedded && !currentUser) document.getElementById('embeddedSignInPrompt')?.classList.remove('hidden');
        else landingScreen.classList.remove('hidden');
        const tbRoom = document.getElementById('tbRoomCode');
        if (tbRoom) tbRoom.textContent = '';
    });
})();
document.addEventListener("click", (e) => {
    const dropdown = document.getElementById("accountDropdown");
    if (dropdown.classList.contains("hidden")) return;
    const clickedAccountBtn = e.target.closest("#headerAccountBtn");
    if (!dropdown.contains(e.target) && !clickedAccountBtn) {
        dropdown.classList.add("hidden");
    }
});

// Save a custom username back to the profile whenever it's changed (blurred),
// separate from the Google display name. Marked dataset.userEdited so we don't
// clobber what they typed on a later profile re-render.
const usernameInputEl = document.getElementById("usernameInput");
usernameInputEl.addEventListener("input", () => { usernameInputEl.dataset.userEdited = "true"; });
usernameInputEl.addEventListener("blur", async () => {
    if (!currentUser) return;
    const newUsername = usernameInputEl.value.trim();
    if (!newUsername || newUsername === currentProfile?.username) return;
    currentProfile.username = newUsername;
    await updateDoc(doc(db, "users", currentUser.uid), { username: newUsername });
    const hint = document.getElementById("usernameSaveHint");
    hint.classList.remove("hidden");
    setTimeout(() => hint.classList.add("hidden"), 2000);
});

// ==========================================
// My Stats modal
// ==========================================
document.getElementById("openMyStatsBtn").addEventListener("click", async () => {
    document.getElementById("accountDropdown").classList.add("hidden");
    await renderStatsModal();
    document.getElementById("statsModal").classList.remove("hidden");
});
document.getElementById("closeStatsBtn").addEventListener("click", () => {
    document.getElementById("statsModal").classList.add("hidden");
});

async function renderStatsModal() {
    const stats = currentProfile?.stats || defaultStats();
    const gamesPlayed = Number(stats.gamesPlayed) || 0;
    const gamesWon = Number(stats.gamesWon) || 0;
    const totalScore = Number(stats.totalScore) || 0;
    const bestScore = stats.bestScore == null ? null : (Number.isFinite(Number(stats.bestScore)) ? Number(stats.bestScore) : null);
    const avgScore = stats.gamesPlayed > 0 ? (stats.totalScore / stats.gamesPlayed).toFixed(1) : "—";
    const summaryGrid = document.getElementById("statsSummaryGrid");
    summaryGrid.innerHTML = `
        <div class="stat"><div class="stat-num">${gamesPlayed}</div><div class="stat-label">Rounds played</div></div>
        <div class="stat"><div class="stat-num is-brass">${gamesWon}</div><div class="stat-label">Rounds won</div></div>
        <div class="stat"><div class="stat-num">${avgScore}</div><div class="stat-label">Average score</div></div>
        <div class="stat"><div class="stat-num is-ok">${bestScore ?? "—"}</div><div class="stat-label">Best score</div></div>
    `;

    const historyList = document.getElementById("statsHistoryList");
    if (historyList) {
        historyList.innerHTML = '';
    }
    // Render level & XP card
    const levelCard = document.getElementById("statsLevelCard");
    if (levelCard) {
        const xp = Math.max(0, Number(stats.xp) || 0);
        const level = getLevelFromXP(xp);
        const levelName = LEVEL_NAMES[level] || 'Legend';
        const curLevelXP = xpForCurrentLevel(xp);
        const nextXP = xpToNextLevel(xp);
        const progressPct = level >= 50 ? 100 : Math.round((curLevelXP / nextXP) * 100);
        const tierColor = level >= 41 ? '#f5cd78' : level >= 31 ? '#a99cff' : level >= 21 ? '#6cc7f5' : level >= 11 ? '#3ecf8e' : '#a49db6';
        levelCard.innerHTML = `
            <div class="level-top" style="--tier:${tierColor}">
                <div class="level-badge"><b>${level}</b><span>Level</span></div>
                <div style="flex:1;min-width:0">
                    <div class="level-name">${escapeHtml(levelName)}</div>
                    <div class="level-xp">${xp.toLocaleString()} XP in total</div>
                    <div class="bar"><i style="width:${progressPct}%"></i></div>
                    <div class="bar-meta">
                        <span>${level >= 50 ? 'Top level reached' : `${curLevelXP.toLocaleString()} / ${nextXP.toLocaleString()} XP`}</span>
                        ${level < 50 ? `<span>Next: ${escapeHtml(LEVEL_NAMES[level+1] || '')}</span>` : ''}
                    </div>
                </div>
            </div>
            <div class="xp-rules">
                <div><b>+50</b><span>each round</span></div>
                <div><b>+100</b><span>for a win</span></div>
                <div><b>up to +80</b><span>for a low hand</span></div>
            </div>
        `;
    }
}

// ==========================================
// Edit Profile modal — username + emoji avatar picker
// ==========================================
let pendingAvatarChoice = undefined; // undefined = unchanged this session, null = cleared to Google photo, string = chosen emoji

document.getElementById("openEditProfileBtn").addEventListener("click", () => {
    document.getElementById("accountDropdown").classList.add("hidden");
    openEditProfileModal();
});
document.getElementById("closeEditProfileBtn").addEventListener("click", () => {
    document.getElementById("editProfileModal").classList.add("hidden");
});

function openEditProfileModal() {
    pendingAvatarChoice = undefined;
    document.getElementById("editProfileUsernameInput").value = currentProfile?.username || currentUser.displayName || "";
    renderAvatarPickerGrid();
    document.getElementById("editProfileModal").classList.remove("hidden");
}

function renderAvatarPickerGrid() {
    const grid = document.getElementById("avatarPickerGrid");
    const currentChoice = pendingAvatarChoice !== undefined ? pendingAvatarChoice : (currentProfile?.avatarEmoji || null);
    grid.innerHTML = AVATAR_PRESETS.map(emoji => {
        const selected = emoji === currentChoice;
        return `<button type="button" data-emoji="${emoji}" class="avatar-pick-btn ${selected ? 'is-picked' : ''}" aria-pressed="${selected}" aria-label="${emoji.slice(2)}">${glyph(emoji, 26)}</button>`;
    }).join('');
    grid.querySelectorAll(".avatar-pick-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            pendingAvatarChoice = btn.dataset.emoji;
            renderAvatarPickerGrid();
        });
    });
}

document.getElementById("clearAvatarBtn").addEventListener("click", () => {
    pendingAvatarChoice = null;
    renderAvatarPickerGrid();
});

document.getElementById("saveEditProfileBtn").addEventListener("click", async () => {
    if (!currentUser) return;
    const newUsername = document.getElementById("editProfileUsernameInput").value.trim() || currentProfile?.username || "Player";
    const newAvatarEmoji = pendingAvatarChoice !== undefined ? pendingAvatarChoice : (currentProfile?.avatarEmoji || null);

    currentProfile.username = newUsername;
    currentProfile.avatarEmoji = newAvatarEmoji;
    await updateDoc(doc(db, "users", currentUser.uid), { username: newUsername, avatarEmoji: newAvatarEmoji });

    // Keep the public leaderboard entry in sync too — otherwise a name/avatar
    // change here wouldn't show up on the leaderboard until the next time
    // this user finishes a round (see recordRoundResultForCurrentUser).
    // Uses merge so it's safe even if this user has no leaderboard doc yet
    // (e.g. they've never finished a round) — stats/updatedAt then just stay
    // whatever they already were, or are simply absent until a round completes.
    try {
        const lbRef = doc(db, "leaderboard", currentUser.uid);
        await setDoc(lbRef, {
            displayName: newUsername,
            avatarEmoji: newAvatarEmoji,
            photoURL: currentProfile.photoURL || null
        }, { merge: true });
    } catch (lbErr) {
        console.warn("Could not sync leaderboard entry:", lbErr);
    }

    // Keep the landing-page username field in sync with this edit, same as
    // the existing inline-edit flow does, so create/join room still uses it.
    const usernameInput = document.getElementById("usernameInput");
    usernameInput.value = newUsername;
    usernameInput.dataset.userEdited = "true";

    applySignedInUI();

    const hint = document.getElementById("editProfileSavedHint");
    hint.classList.remove("hidden");
    setTimeout(() => {
        hint.classList.add("hidden");
        document.getElementById("editProfileModal").classList.add("hidden");
    }, 900);
});

// Called once per finished round (see the ROUND_END hook in advanceTurn).
// Each signed-in client only ever writes ITS OWN profile/history — never
// another player's — so there's no cross-player write contention and no
// need for permissive security rules beyond "users can write their own doc".
async function recordRoundResultForCurrentUser(roundKey) {
    if (!currentUser || !gameState.players) return;
    // If this user signed in AFTER already joining the room as a guest, their
    // seated localPlayerId is still the old guest string (we never swap it
    // mid-room — see onAuthStateChanged). In that case there's no reliable
    // link between this Google account and a specific seat, so skip writing
    // stats rather than guessing.
    if (currentUser.uid !== localPlayerId) return;
    if (statsWrittenForRound === roundKey) return; // already recorded this round
    statsWrittenForRound = roundKey;
    const savedKey = `${roundKey}-${gameState.roundEndedAt || ''}`;
    if (localStorage.getItem('dutch_lastRecorded') === savedKey) return; // reloaded on the end screen
    localStorage.setItem('dutch_lastRecorded', savedKey);
    postGameMessage('quest-complete', { game: 'dutch', completionKey: savedKey });

    const me = gameState.players[localPlayerId];
    if (!me) return;
    const myScore = me.lastHandScore ?? 0;
    const allScores = Object.values(gameState.players).map(p => p.lastHandScore ?? 0);
    const lowestScore = Math.min(...allScores);
    const won = myScore === lowestScore; // ties: everyone at the lowest score counts as a win, nobody is shortchanged
    const placement = [...allScores].sort((a, b) => a - b).indexOf(myScore) + 1;

    const ref = doc(db, "users", currentUser.uid);
    const stats = currentProfile.stats || defaultStats();
    const playerCount = Object.keys(gameState.players).length;
    const xpGained = calcXPGained(won, myScore, playerCount);
    const oldXP = stats.xp || 0;
    const newXP = oldXP + xpGained;
    const oldLevel = getLevelFromXP(oldXP);
    const newLevel = getLevelFromXP(newXP);
    const updatedStats = {
        gamesPlayed: stats.gamesPlayed + 1,
        gamesWon: stats.gamesWon + (won ? 1 : 0),
        totalScore: stats.totalScore + myScore,
        bestScore: stats.bestScore === null ? myScore : Math.min(stats.bestScore, myScore),
        totalRounds: stats.totalRounds + 1,
        xp: newXP
    };
    currentProfile.stats = updatedStats;
    // The end screen shows the XP next to the Shards.
    if (roundRewards?.key === roundKey) { roundRewards.xp = { gained: xpGained, total: newXP, level: newLevel, up: newLevel > oldLevel }; renderRoundRewards(); }
    await updateDoc(ref, { stats: updatedStats });

    // Also write a public leaderboard entry at /leaderboard/{uid}
    // This collection is readable by all, unlike /users which is private.
    try {
        const lbRef = doc(db, "leaderboard", currentUser.uid);
        await setDoc(lbRef, {
            displayName: currentProfile.username || currentProfile.displayName || "Player",
            avatarEmoji: currentProfile.avatarEmoji || null,
            photoURL: currentProfile.photoURL || null,
            stats: updatedStats,
            updatedAt: new Date()
        });
    } catch (lbErr) {
        console.warn("Could not write leaderboard entry:", lbErr);
    }

    await addDoc(collection(db, "users", currentUser.uid, "gameHistory"), {
        roomCode,
        date: new Date(),
        placement,
        score: myScore,
        playerCount: Object.keys(gameState.players).length,
        players: Object.values(gameState.players).map(p => p.name)
    });
}

// Asks a question in the middle of the table, next to the piles, so every
// card stays visible. Resolves to the picked value, or null when `valid`
// stops being true (the turn moved on). `slots` get an orange outline.
function askOnTable(message, options, valid, slots = []) {
    if (inlineAsk) inlineAsk.resolve(null);
    return new Promise(resolve => {
        inlineAsk = { message, options, valid, slots, resolve: v => { inlineAsk = null; resolve(v); } };
        renderGameBoard();
    });
}

function renderInlineAsk() {
    let bar = document.getElementById('choiceBar');
    if (inlineAsk && (gameState.status !== 'PLAYING' || !inlineAsk.valid())) inlineAsk.resolve(null);
    const zone = document.getElementById('zone-center');
    zone?.classList.toggle('is-asking', !!inlineAsk);
    if (!inlineAsk) { if (bar) { bar.remove(); } return; }
    if (bar?._ask === inlineAsk) return;
    if (bar) bar.remove();
    bar = document.createElement('div');
    bar.id = 'choiceBar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', inlineAsk.message);
    bar._ask = inlineAsk;
    inlineAsk.options.forEach(o => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `btn btn-sm btn-${o.tone || 'quiet'}`;
        b.textContent = o.label;
        b.addEventListener('click', () => { const ask = bar._ask; if (inlineAsk === ask) { ask.resolve(o.value); renderGameBoard(); } });
        bar.appendChild(b);
    });
    zone?.appendChild(bar);
}

// The slim line along the top edge of the table: whose power is in play and
// what to do next. It sits above the hands, so it never covers a card.
function renderPowerBar() {
    let bar = document.getElementById('powerBar');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'powerBar';
        bar.setAttribute('role', 'status');
        document.getElementById('screen-game')?.appendChild(bar);
    }
    const a = gameState.turnPhase === 'AWAIT_ABILITY' ? gameState.ability : null;
    const cfg = a && ABILITY_CONFIG[a.type];
    const mine = activePid() === localPlayerId;
    const give = gameState.pendingGive;
    let icon = '', text = '', tone = '';
    if (inlineAsk) { icon = cfg?.icon || ''; text = inlineAsk.message; tone = 'is-mine'; }
    else if (give && give.fromPid === localPlayerId) { text = `Pick one of your cards to give to ${gameState.players[give.toPid]?.name || 'them'}`; tone = 'is-mine'; }
    else if (cfg && mine) { icon = cfg.icon; text = cfg.steps[(a.step || 1) - 1] || cfg.steps[0]; tone = 'is-mine'; }
    else if (cfg) { icon = cfg.icon; text = `${gameState.players[activePid()]?.name || 'A player'} is using ${cfg.title.toLowerCase()}`; }
    const key = `${icon}|${text}|${tone}`;
    document.getElementById('table-root')?.classList.toggle('has-power', !!text);
    if (bar._key === key) return;
    bar._key = key;
    bar.className = text ? `is-on ${tone}` : '';
    bar.innerHTML = text ? `${icon ? `<b>${escapeHtml(icon)}</b>` : ''}<span>${escapeHtml(text)}</span>` : '';
}

// ==========================================
// Global Leaderboard
// ==========================================
async function openLeaderboard() {
    const modal = document.getElementById('leaderboardModal');
    const content = document.getElementById('leaderboardContent');
    modal.classList.remove('hidden');
    content.innerHTML = '<p class="empty-state">Loading...</p>';

    try {
        const q = query(
            collection(db, 'leaderboard'),
            orderBy('stats.gamesWon', 'desc'),
            limit(50)
        );
        const snap = await getDocs(q);

        if (snap.empty) {
            content.innerHTML = '<p class="empty-state">Nobody here yet. Sign in and finish a round to be first.</p>';
            return;
        }

        const rows = snap.docs.map((d, i) => {
            const data = d.data();
            const stats = data.stats || { gamesPlayed: 0, gamesWon: 0, bestScore: null };
            const winRate = stats.gamesPlayed > 0
                ? Math.round((stats.gamesWon / stats.gamesPlayed) * 100)
                : 0;
            const name = data.displayName || data.username || 'Player';
            const emoji = data.avatarEmoji || null;
            const photo = data.photoURL || '';
            const rank = i + 1;
            const avatar = buildAvatarStyle(name, emoji, photo);
            const isMe = currentUser && d.id === currentUser.uid;
            const playerLevel = getLevelFromXP(stats.xp || 0);

            return `
                <div class="lb-row ${isMe ? 'is-me' : ''}">
                    <div class="lb-rank">${rank}</div>
                    <div class="avatar avatar-lg" style="${avatar.bg}">${avatar.html}</div>
                    <div class="lb-who">
                        <div class="lb-name">${escapeHtml(name)}${isMe ? '<em>you</em>' : ''}</div>
                        <div class="lb-meta">${Number(stats.gamesPlayed) || 0} rounds, ${winRate}% won</div>
                    </div>
                    <div class="lb-wins"><b>${Number(stats.gamesWon) || 0} wins</b><span>Level ${playerLevel}</span></div>
                </div>`;
        });

        content.innerHTML = rows.join('');
    } catch (err) {
        console.error('Leaderboard fetch error:', err);
        const isPermErr = err?.code === 'permission-denied' || String(err?.message).includes('Missing or insufficient permissions');
        const errMsg = isPermErr
            ? "No leaderboard data yet. Play a complete round and your score will appear here automatically."
            : "Could not load leaderboard. Check your internet connection and try again.";
        content.innerHTML = '<p class="empty-state">' + escapeHtml(errMsg) + '</p>';
    }
}

// Standard duration (ms) for toasts and the matching on-card highlight/reveal,
// so a notification and the card it's talking about stay visible together
// long enough to actually read. King ability gets extra time since it's two steps.
// Adjustable from Settings — persisted so it carries across sessions. Both
// `let` (not `const`) so every call site that reads them at call-time (all
// the `duration = NOTIFY_MS` default params and direct references) picks up
// a change immediately without needing a page reload.
const NOTIFY_MS_MIN = 1500;
const NOTIFY_MS_MAX = 10000;
const NOTIFY_MS_DEFAULT = 4500;
const KING_NOTIFY_RATIO = 6000 / 4500; // keep King's "extra time" proportional to the base duration
let NOTIFY_MS = clampNotifyMs(parseInt(localStorage.getItem('dutch_notifyMs') ?? String(NOTIFY_MS_DEFAULT), 10));
let KING_NOTIFY_MS = Math.round(NOTIFY_MS * KING_NOTIFY_RATIO);

function clampNotifyMs(ms) {
    if (!Number.isFinite(ms)) return NOTIFY_MS_DEFAULT;
    return Math.min(NOTIFY_MS_MAX, Math.max(NOTIFY_MS_MIN, ms));
}

function setNotifyDuration(ms) {
    NOTIFY_MS = clampNotifyMs(ms);
    KING_NOTIFY_MS = Math.round(NOTIFY_MS * KING_NOTIFY_RATIO);
    localStorage.setItem('dutch_notifyMs', String(NOTIFY_MS));
}

// ============================================================
// AUDIO ENGINE — Web Audio API, no external files needed
// ============================================================
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let _audioCtx = null;
function getAudioCtx() {
    if (!_audioCtx) _audioCtx = new AudioCtx();
    if (_audioCtx.state === 'suspended') _audioCtx.resume();
    return _audioCtx;
}

// Persisted settings — music ON by default
const _audioPrefs = {
    musicVol: parseFloat(localStorage.getItem('dutch_musicVol') ?? '0.5'),
    sfxVol:   parseFloat(localStorage.getItem('dutch_sfxVol')   ?? '0.8'),
    musicOn:  localStorage.getItem('dutch_musicOn') !== 'false',
    sfxOn:    localStorage.getItem('dutch_sfxOn')   !== 'false',
};
function _savePrefs() {
    localStorage.setItem('dutch_musicVol', _audioPrefs.musicVol);
    localStorage.setItem('dutch_sfxVol',   _audioPrefs.sfxVol);
    localStorage.setItem('dutch_musicOn',  _audioPrefs.musicOn);
    localStorage.setItem('dutch_sfxOn',    _audioPrefs.sfxOn);
}

// ── Music (MP3) ───────────────────────────────────────────────
// The file is only fetched the first time music starts, so it never competes
// with the game's own traffic while the page loads.
const _bgAudio = new Audio();
_bgAudio.preload = 'none';
_bgAudio.loop   = true;
_bgAudio.volume = _audioPrefs.musicVol * 0.5;

let _musicRunning = false;

function startMusic() {
    if (_musicRunning) return;
    _musicRunning = true;
    if (!_bgAudio.src) _bgAudio.src = 'dutch-background-music.mp3';
    _bgAudio.volume = _audioPrefs.musicOn ? _audioPrefs.musicVol * 0.5 : 0;
    _bgAudio.play().catch(() => { _musicRunning = false; });
}

function stopMusic() {
    _musicRunning = false;
    _bgAudio.pause();
    _bgAudio.currentTime = 0;
}

function setMusicVolume(v) {
    _audioPrefs.musicVol = v;
    _savePrefs();
    _bgAudio.volume = _audioPrefs.musicOn ? v * 0.5 : 0;
}

function setMusicEnabled(on) {
    _audioPrefs.musicOn = on;
    _savePrefs();
    if (on) {
        _bgAudio.volume = _audioPrefs.musicVol * 0.5;
        startMusic();
    } else {
        _bgAudio.pause();
        _musicRunning = false;
    }
}

// ── Start music on first user gesture ────────────────────────
// Browsers block audio until the user interacts with the page.
// We wait for the very first click, key press, or touch and start then.
let _musicStarted = false;
function _tryStartMusic() {
    if (_musicStarted) return;
    _musicStarted = true;
    if (_audioPrefs.musicOn) startMusic();
}
['click', 'keydown', 'touchstart'].forEach(evt =>
    document.addEventListener(evt, _tryStartMusic, { once: false, passive: true })
);

// ── Global button-click SFX ───────────────────────────────────
// Covers every button on the page via delegation — home screen and in-game.
// Handlers that play their own specific sound set e._sfxHandled = true.
document.addEventListener('click', (e) => {
    const target = e.target.closest('button, [role="button"], .btn, .action-btn, .card-tile');
    if (!target) return;
    if (e._sfxHandled) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    playSfx('buttonClick');
}, true);

// ── Sound Effects ─────────────────────────────────────────────
function playSfx(type) {
    if (!_audioPrefs.sfxOn) return;
    const ctx = getAudioCtx();
    const vol = _audioPrefs.sfxVol;
    const t = ctx.currentTime;

    const mk = (freq, type_, dur, vol_) => {
        const osc = ctx.createOscillator();
        const g   = ctx.createGain();
        osc.type = type_;
        osc.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(vol_ * vol, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(g); g.connect(ctx.destination);
        osc.start(t); osc.stop(t + dur);
    };

    const noise = (dur, vol_) => {
        const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        const src = ctx.createBufferSource();
        const g   = ctx.createGain();
        const filt = ctx.createBiquadFilter();
        src.buffer = buf;
        filt.type = 'bandpass'; filt.frequency.value = 1200; filt.Q.value = 0.5;
        g.gain.setValueAtTime(vol_ * vol, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(filt); filt.connect(g); g.connect(ctx.destination);
        src.start(t); src.stop(t + dur);
    };

    switch (type) {
        case 'cardDraw':
            noise(0.12, 0.4);
            mk(800, 'sine', 0.08, 0.15);
            break;
        case 'cardPlace':
            noise(0.08, 0.5);
            mk(220, 'sine', 0.12, 0.2);
            break;
        case 'cardSnap':
            noise(0.05, 0.8);
            mk(600, 'square', 0.05, 0.3);
            break;
        case 'ability':
            [523, 659, 784, 1047].forEach((f, i) => {
                const o = ctx.createOscillator();
                const g = ctx.createGain();
                o.type = 'sine'; o.frequency.value = f;
                g.gain.setValueAtTime(0, t + i * 0.07);
                g.gain.linearRampToValueAtTime(0.25 * vol, t + i * 0.07 + 0.04);
                g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.07 + 0.25);
                o.connect(g); g.connect(ctx.destination);
                o.start(t + i * 0.07); o.stop(t + i * 0.07 + 0.3);
            });
            break;
        case 'dutch':
            [392, 523, 659, 784].forEach((f, i) => {
                const o = ctx.createOscillator();
                const g = ctx.createGain();
                o.type = 'triangle'; o.frequency.value = f;
                g.gain.setValueAtTime(0, t + i * 0.1);
                g.gain.linearRampToValueAtTime(0.35 * vol, t + i * 0.1 + 0.05);
                g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.1 + 0.4);
                o.connect(g); g.connect(ctx.destination);
                o.start(t + i * 0.1); o.stop(t + i * 0.1 + 0.5);
            });
            break;
        case 'buttonClick':
            mk(1200, 'sine', 0.06, 0.25);
            break;
        case 'kick':
            mk(120, 'sine', 0.2, 0.4);
            noise(0.1, 0.3);
            break;
        case 'peek':
            mk(880, 'sine', 0.3, 0.3);
            mk(1320, 'sine', 0.2, 0.15);
            break;
        case 'roundStart':
            [523, 659].forEach((f, i) => {
                const o = ctx.createOscillator();
                const g = ctx.createGain();
                o.type = 'sine'; o.frequency.value = f;
                g.gain.setValueAtTime(0.3 * vol, t + i * 0.15);
                g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.15 + 0.6);
                o.connect(g); g.connect(ctx.destination);
                o.start(t + i * 0.15); o.stop(t + i * 0.15 + 0.7);
            });
            break;
        case 'error':
            mk(150, 'sawtooth', 0.2, 0.3);
            break;
        case 'knock':
            noise(0.07, 0.75); mk(95, 'triangle', 0.18, 0.55); mk(72, 'sine', 0.24, 0.3);
            break;
        case 'shuffle':
            noise(0.28, 0.28); mk(420, 'triangle', 0.18, 0.08); break;
    }
}

// ── Settings UI wiring ────────────────────────────────────────
document.getElementById('settingsBtn').addEventListener('click', (e) => {
    e._sfxHandled = true;
    playSfx('buttonClick');
    document.getElementById('musicVolSlider').value = Math.round(_audioPrefs.musicVol * 100);
    document.getElementById('sfxVolSlider').value   = Math.round(_audioPrefs.sfxVol   * 100);
    document.getElementById('musicVolLabel').textContent = Math.round(_audioPrefs.musicVol * 100) + '%';
    document.getElementById('sfxVolLabel').textContent   = Math.round(_audioPrefs.sfxVol   * 100) + '%';
    document.getElementById('musicToggleBtn').textContent = _audioPrefs.musicOn ? 'On' : 'Off';
    document.getElementById('sfxToggleBtn').textContent   = _audioPrefs.sfxOn   ? 'On' : 'Off';
    document.getElementById('notifyDurationSlider').value = NOTIFY_MS;
    document.getElementById('notifyDurationLabel').textContent = (NOTIFY_MS / 1000).toFixed(1) + 's';
    document.getElementById('settingsModal').classList.remove('hidden');
});
document.getElementById('settingsCloseBtn').addEventListener('click', (e) => {
    e._sfxHandled = true;
    playSfx('buttonClick');
    document.getElementById('settingsModal').classList.add('hidden');
});
document.getElementById('settingsModal').addEventListener('click', e => {
    if (e.target === e.currentTarget) document.getElementById('settingsModal').classList.add('hidden');
});
document.getElementById('musicVolSlider').addEventListener('input', e => {
    const v = e.target.value / 100;
    document.getElementById('musicVolLabel').textContent = e.target.value + '%';
    setMusicVolume(v);
});
document.getElementById('sfxVolSlider').addEventListener('input', e => {
    const v = e.target.value / 100;
    document.getElementById('sfxVolLabel').textContent = e.target.value + '%';
    _audioPrefs.sfxVol = v; _savePrefs();
});
document.getElementById('notifyDurationSlider').addEventListener('input', e => {
    setNotifyDuration(parseInt(e.target.value, 10));
    document.getElementById('notifyDurationLabel').textContent = (NOTIFY_MS / 1000).toFixed(1) + 's';
});
document.getElementById('musicToggleBtn').addEventListener('click', (e) => {
    e._sfxHandled = true;
    const nowOn = !_audioPrefs.musicOn;
    setMusicEnabled(nowOn);
    document.getElementById('musicToggleBtn').textContent = nowOn ? 'On' : 'Off';
    playSfx('buttonClick');
});
document.getElementById('sfxToggleBtn').addEventListener('click', (e) => {
    e._sfxHandled = true;
    _audioPrefs.sfxOn = !_audioPrefs.sfxOn;
    _savePrefs();
    document.getElementById('sfxToggleBtn').textContent = _audioPrefs.sfxOn ? 'On' : 'Off';
    if (_audioPrefs.sfxOn) playSfx('buttonClick');
});

// ── End of Audio Engine ───────────────────────────────────────

function highlightSlots(slots, ms = NOTIFY_MS) {
    const until = Date.now() + ms;
    (slots || []).forEach(({ pid, idx }) => { highlightMap[`${pid}-${idx}`] = until; });
    renderGameBoard();
    setRoomTimeout(() => renderGameBoard(), ms + 50);
}

function isHighlighted(pid, idx) {
    const until = highlightMap[`${pid}-${idx}`];
    return !!until && Date.now() < until;
}

const isBlack = (suit) => suit === '♠' || suit === '♣';
const isRed = (suit) => suit === '♥' || suit === '♦';

const isSpecial = (card) => {
    if (!card) return null;
    if (card.name === '7' || card.name === '8') return '78';
    if (card.name === '9' || card.name === '10') return '910';
    if ((card.name === 'J' || card.name === 'Q') && isBlack(card.suit)) return 'jq';
    if (card.name === 'K' && isBlack(card.suit)) return 'k';
    return null;
};

// "their own card #2" / "Bob's card #3" — used for King-ability messaging,
// where either slot involved could belong to the local player or to any
// number of different opponents.
function describeSlot(pid, idx) {
    const who = pid === localPlayerId ? 'their own' : `${gameState.players[pid]?.name || 'a player'}'s`;
    return `${who} card ${idx + 1}`;
}

// Before ever entering AWAIT_ABILITY, verify the ability actually has at
// least one legal way to be resolved given the CURRENT state of every
// player's hand. This matters because a board slot with no card in it is
// never clickable — handleCardInteraction() returns early on an empty slot
// before any ability-resolution code ever runs. That means the various
// "gracefully skip, no legal target" checks that live inside
// resolveAbilityClick() only ever get a chance to run AFTER at least one
// valid (non-empty) click already happened; they can never fire as the
// very first move if EVERY legal target is already empty (e.g. every one
// of your opponents already got all their cards snapped away, or your own
// hand is completely empty when a 7/8 is drawn). Without this pre-check,
// that situation left the turn stuck in AWAIT_ABILITY forever with no
// clickable card anywhere able to resolve or skip it — the only way out
// was the host's force-unstick button. Checking here, before we ever
// commit to AWAIT_ABILITY, catches every one of those cases up front.
function abilityHasLegalTarget(abilityType) {
    const myCards = gameState.players[localPlayerId]?.cards || [];
    const iHaveCard = myCards.some(Boolean);
    const opponentIds = Object.keys(gameState.players).filter(pid => pid !== localPlayerId);
    const anyOpponentHasCard = opponentIds.some(pid => (gameState.players[pid]?.cards || []).some(Boolean));
    switch (abilityType) {
        case '78':
            // Needs one of YOUR OWN cards to peek at.
            return iHaveCard;
        case '910':
            // Needs an OPPONENT's card to spy on.
            return anyOpponentHasCard;
        case 'jq':
            // Needs one of your own cards AND an opponent's card to swap with.
            return iHaveCard && anyOpponentHasCard;
        case 'k': {
            // Needs at least two cards total, somewhere, in the whole game
            // (the "both peeked cards belong to the same lone player" case
            // is already handled gracefully mid-ability, ending after one peek).
            const totalCards = Object.values(gameState.players)
                .reduce((sum, p) => sum + (p.cards || []).filter(Boolean).length, 0);
            return totalCards >= 2;
        }
        default:
            return true;
    }
}

// Fisher-Yates — unbiased shuffle, used for randomizing seating/turn order.
function shuffleArray(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const max = i + 1, range = 0x100000000, limit = Math.floor(range / max) * max, buf = new Uint32Array(1);
        let value;
        do { crypto.getRandomValues(buf); value = buf[0]; } while (value >= limit);
        const j = value % max;
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

const createDeck = () => {
    const suits = ['♠', '♥', '♦', '♣'];
    const values = [
        { n: 'A', v: 1 }, { n: '2', v: 2 }, { n: '3', v: 3 }, { n: '4', v: 4 },
        { n: '5', v: 5 }, { n: '6', v: 6 }, { n: '7', v: 7 }, { n: '8', v: 8 },
        { n: '9', v: 9 }, { n: '10', v: 10 }, { n: 'J', v: 10 }, { n: 'Q', v: 10 }, { n: 'K', v: 10 }
    ];
    let deck = [];
    suits.forEach(suit => {
        values.forEach(val => {
            let actualValue = val.v;
            if (val.n === 'K' && isRed(suit)) actualValue = -2;
            deck.push({ id: Math.random().toString(36).substring(2, 7), suit, name: val.n, score: actualValue, isRed: isRed(suit) });
        });
    });
    deck.push({ id: Math.random().toString(36).substring(2, 7), suit: '🃏', name: 'Joker', score: 0, isRed: false, isJoker: true });
    deck.push({ id: Math.random().toString(36).substring(2, 7), suit: '🃏', name: 'Joker', score: 0, isRed: false, isJoker: true });
    return shuffleArray(deck);
};

// ==========================================
// Card rendering helpers
// ==========================================
function cardColorClass(card) {
    if (card.isJoker) return 'card-joker';
    return card.isRed ? 'card-red' : 'card-black';
}

// The printed face of a card: corner indices, a big centre pip (or the
// letter for court cards), and a value stamp on the two special cards.
function faceCardInner(card) {
    const cc = cardColorClass(card);
    if (card.isJoker) {
        return `<div class="corner-tl ${cc}"><div class="rank">&#9733;</div></div>
            <div class="center-suit ${cc}">&#9733;</div>
            <div class="joker-word">JOKER</div>
            <div class="corner-br ${cc}"><div class="rank">&#9733;</div></div>
            <span class="card-tip-data" hidden>${escapeHtml(cardTip(card))}</span>`;
    }
    const rank = escapeHtml(card.name);
    const suit = escapeHtml(card.suit);
    const isCourt = ['J', 'Q', 'K'].includes(card.name);
    const centre = isCourt
        ? `<div class="center-suit is-court ${cc}" data-suit="${suit}">${rank}</div>`
        : `<div class="center-suit ${cc}">${suit}</div>`;
    return `<div class="corner-tl ${cc}"><div class="rank">${rank}</div><div class="suit-sm">${suit}</div></div>
        ${centre}
        <div class="corner-br ${cc}"><div class="rank">${rank}</div><div class="suit-sm">${suit}</div></div>
        ${card.isRed && card.name === 'K' ? '<span class="card-value-badge">&minus;2</span>' : ''}
        <span class="card-tip-data" hidden>${escapeHtml(cardTip(card))}</span>`;
}

// Short hover/tap tip for a face-up card: what it is worth and what its power does.
const CARD_TIPS = {
    '78': 'Peek: discard it after drawing to look at one of your own cards.',
    '910': 'Spy: discard it after drawing to look at one opponent card.',
    'jq': "Blind swap: discard it after drawing to trade one of your cards for an opponent's, unseen.",
    'k': 'Spy and swap: discard it after drawing to look at two cards, then choose whether to swap them.'
};
function cardTip(card) {
    if (!card) return '';
    if (card.isJoker) return 'Joker. Worth 0 points.';
    const worth = `Worth ${card.score} point${Math.abs(card.score) === 1 ? '' : 's'}.`;
    const power = CARD_TIPS[isSpecial(card)];
    if (card.name === 'K' && card.isRed) return `Red king. ${worth} The best card to keep.`;
    return power ? `${power} ${worth}` : `${cardLabel(card)}. ${worth} No power.`;
}

function cardLabel(card) {
    if (!card) return 'empty';
    return card.isJoker ? 'Joker' : `${card.name}${card.suit}`;
}

function renderFaceCard(card, extraClass = '') {
    return `<div class="playing-card ${card.isJoker ? 'is-joker' : ''} ${extraClass}" aria-label="${escapeHtml(cardLabel(card))}">${faceCardInner(card)}</div>`;
}

function renderCardBack(extraClass = '') {
    return `<div class="card-back ${extraClass}"></div>`;
}

// ==========================================
// Ability panel management
// ==========================================
const ABILITY_CONFIG = {
    '78': {
        icon: '7 8',
        title: 'Peek at your card',
        verb: 'peek',
        steps: ['Pick one of your own cards to peek at.'],
    },
    '910': {
        icon: '9 10',
        title: "Spy on an opponent",
        verb: 'spy',
        steps: ["Pick an opponent's card to peek at."],
    },
    'jq': {
        icon: 'J Q',
        title: 'Blind swap',
        verb: 'swap',
        steps: ['Pick one of your cards to give away.', "Now pick the opponent's card you want in return."],
    },
    'k': {
        icon: 'K',
        title: 'Spy and swap',
        verb: 'look at two',
        steps: [
            "Pick any card to peek at, yours or an opponent's.",
            "Pick a second card to peek at (not two of your own), then decide.",
            "Pick any card as the first card to swap.",
            "Pick any card as the second card to swap with.",
        ],
    },
};

function showAbilityPanel(abilityType, step = 1) {
    const cfg = ABILITY_CONFIG[abilityType];
    if (!cfg) return;
    const panel = document.getElementById('abilityPanel');
    panel.classList.remove('hidden');
    panel.className = `tone-${abilityType}`;
    document.getElementById('abilityIcon').textContent = cfg.icon;
    document.getElementById('abilityTitle').textContent = cfg.title;
    document.getElementById('abilityDesc').textContent = cfg.steps[step - 1] || cfg.steps[0];

    // Step dots. Only two dot elements exist in the DOM, but the King
    // ability has 4 steps (peek two cards, then optionally swap two cards).
    // Map step -> dot by PHASE rather than by literal step number, so the
    // indicator always shows progress instead of going dark on steps 3/4
    // (which would otherwise look like the ability had frozen/stalled).
    const dot1 = document.getElementById('abilityStepDot1');
    const dot2 = document.getElementById('abilityStepDot2');
    if (cfg.steps.length > 1) {
        dot2.classList.remove('hidden');
        const onFirstPhase = step <= Math.ceil(cfg.steps.length / 2);
        dot1.className = `step-dot ${onFirstPhase ? 'is-on' : ''}`;
        dot2.className = `step-dot ${!onFirstPhase ? 'is-on' : ''}`;
    } else {
        dot2.classList.add('hidden');
        dot1.className = 'step-dot is-on';
    }
}

function hideAbilityPanel() {
    document.getElementById('abilityPanel').classList.add('hidden');
}

// ==========================================
// Screens
// ==========================================
const landingScreen = document.getElementById("screen-landing");
const lobbyScreen = document.getElementById("screen-lobby");
const gameScreen = document.getElementById("screen-game");
const roundEndScreen = document.getElementById("screen-roundend");

// Phones play sideways. Browsers only let a page lock the orientation while
// it is fullscreen (Android Chrome); elsewhere the prompt just asks to rotate.
(function setupRotatePrompt() {
    const btn = document.getElementById('rotateFullscreenBtn');
    if (!btn) return;
    const canLock = !!(document.documentElement.requestFullscreen && screen.orientation && typeof screen.orientation.lock === 'function');
    if (!canLock) { btn.classList.add('hidden'); return; }
    btn.addEventListener('click', async () => {
        try {
            if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
            await screen.orientation.lock('landscape');
        } catch (err) {
            showToast("Rotate your phone to keep playing.", 'info');
        }
    });
})();

// ==========================================
// Token Gate — hosting a room costs 1 token
// ==========================================
// Scope: this module ONLY gates room-HOSTING in Dutch (createRoomBtn below)
// and Monopoly (hostNewTable, see monopoly.html — duplicated there since
// app.js is Dutch-only, not a shared module; see the comment at the top of
// monopoly.html's script block). Joining a room stays free, and nothing
// here is ever invoked from chat.html or the in-room party chat — party
// chat (sendChatMessage/subscribeChatForRoom below) has zero token
// involvement by design.
//
// Guests (not signed in) have no Firestore profile, so they aren't token-
// gated at all — hosting stays free for guest play, same as before this
// feature. Only signed-in accounts draw from/spend the tokens field.
const AD_COOLDOWN_MS = 60000; // mirrors the Firestore rule's 55s floor with a little headroom

function renderTokenBalanceUI() {
    const el = document.getElementById('tokenBalanceDisplay');
    const adBtn = document.getElementById('watchAdBtn');
    if (!el) return; // element may not exist yet during early load
    if (!currentUser || !currentProfile) {
        el.classList.add('hidden');
        adBtn?.classList.add('hidden');
        return;
    }
    el.classList.remove('hidden');
    if (currentProfile.bypassTokens) {
        el.innerHTML = `<span title="Unlimited hosting">Unlimited hosting</span>`;
        adBtn?.classList.add('hidden'); // bypass accounts never need to earn tokens
    } else {
        el.innerHTML = `<span id="tokenBalanceCount">${Number(currentProfile.tokens) || 0}</span> tokens`;
        adBtn?.classList.remove('hidden');
    }
}

// Attempts to spend 1 token for hosting. Returns true if the spend
// succeeded (or the user has bypass/is a guest), false if blocked.
// Uses runTransaction so the read-then-write is atomic against concurrent
// spends from the same account in another tab; the actual anti-cheat
// enforcement is the Firestore rule (see firestore.rules), which
// independently re-validates the balance server-side regardless of what
// this function does.
async function trySpendHostToken() {
    if (!currentUser) return true; // guests: ungated, unchanged from before
    if (currentProfile?.bypassTokens) return true;

    const ref = doc(db, "users", currentUser.uid);
    try {
        await runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            const data = snap.data() || {};
            if (data.bypassTokens) return; // re-check inside the transaction too
            const tokens = data.tokens ?? 0;
            if (tokens <= 0) throw new Error("no-tokens");
            tx.update(ref, { tokens: tokens - 1 });
        });
        return true;
    } catch (err) {
        if (err?.message === "no-tokens") return false;
        console.warn("Token spend failed:", err);
        showToast("Couldn't verify your token balance. Try again.", 'error');
        return false;
    }
}

async function watchAdForToken() {
    if (!currentUser) { showToast("Sign in to earn tokens by watching an ad.", 'info'); return; }
    if (currentProfile?.bypassTokens) { showToast("Your account has unlimited hosting already.", 'info'); return; }

    const last = currentProfile?.lastAdGrant;
    const lastMs = last?.toMillis ? last.toMillis() : (last ? new Date(last).getTime() : 0);
    if (lastMs && Date.now() - lastMs < AD_COOLDOWN_MS) {
        const waitSec = Math.ceil((AD_COOLDOWN_MS - (Date.now() - lastMs)) / 1000);
        showToast(`You can watch another ad in ${waitSec}s.`, 'warning');
        return;
    }

    // ── Ad SDK integration point ──────────────────────────────────────
    // Isolated on purpose so a real rewarded-ad SDK (e.g. Google AdSense
    // H5 rewarded units) can be dropped in later without touching the
    // token-grant logic below. Swap this block for the SDK's "show
    // rewarded ad" call, and invoke onAdRewardEarned() from its completion
    // callback instead of calling it directly.
    showToast("Loading ad…", 'info', 1200);
    setTimeout(() => { onAdRewardEarned(); }, 1200); // simulated ad completion
}

async function onAdRewardEarned() {
    if (!currentUser) return;
    const ref = doc(db, "users", currentUser.uid);
    try {
        await updateDoc(ref, { tokens: (currentProfile?.tokens ?? 0) + 1, lastAdGrant: serverTimestamp() });
        showToast("+1 token earned!", 'success');
    } catch (err) {
        // Most likely cause: the Firestore rule's cooldown rejected this
        // write (e.g. a replayed/duplicate callback fired faster than the
        // cooldown allows). This is expected and not a bug — see the
        // cooldown-abuse note in firestore.rules.
        console.warn("Ad token grant failed:", err);
        showToast("Couldn't grant your token. Please try again shortly.", 'error');
    }
}

document.getElementById('watchAdBtn')?.addEventListener('click', watchAdForToken);

// ==========================================
// Lobby / Room setup
// ==========================================
document.getElementById("createRoomBtn").addEventListener("click", async () => {
    if (roomActionBusy) return;
    roomActionBusy = true; setRoomActionButtonsDisabled(true);
    try {
    if (!authReady) { showToast("Still checking your sign-in status. One moment…", 'info'); return; }

    if (currentUser && !currentProfile?.bypassTokens && (currentProfile?.tokens ?? 0) <= 0) {
        showChoiceModal(
            "You're out of tokens to host a party.",
            "Watch a short ad to earn +1 token, then try hosting again.",
            "Watch ad for 1 token",
            'violet'
        ).then((wantsAd) => { if (wantsAd) watchAdForToken(); });
        return;
    }

    const spent = await trySpendHostToken();
    if (!spent) {
        showToast("Out of tokens. Watch an ad to earn one.", 'warning');
        return;
    }

    const name = document.getElementById("usernameInput").value.trim() || "Player";
    let createdCode = null;
    for (let attempt = 0; attempt < 20 && !createdCode; attempt++) {
        const bytes = new Uint8Array(4);
        crypto.getRandomValues(bytes);
        const candidate = [...bytes].map(b => (b % 36).toString(36)).join('').toUpperCase();
        const roomRef = doc(db, 'rooms', candidate);
        const freshState = {
            gameType: 'dutch', code: candidate, stateVersion: 0, status: "LOBBY", hostId: localPlayerId,
            turnOrder: [localPlayerId], currentTurnIdx: 0, roundNumber: 0,
            players: { [localPlayerId]: { name, ready: false, cards: [], score: 0, peeked: false, cardSkin: currentProfile?.equippedSkin || 'classic', avatarEmoji: currentProfile?.avatarEmoji || null, photoURL: currentProfile?.photoURL || null } },
            deck: createDeck(), discard: [], discardSnapped: false, dutchCalledBy: null, finalTurnsLeft: null, lastChanceStartedAt: null, lastChanceEndsAt: null,
            turnPhase: 'AWAIT_DRAW', drawnCard: null, ability: null, pendingGive: null,
            expireAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000)
        };
        createdCode = await runTransaction(db, async tx => {
            const exists = await tx.get(roomRef);
            if (exists.exists()) return null;
            tx.set(roomRef, freshState);
            return candidate;
        });
    }
    if (!createdCode) { showToast("Couldn't find an unused room code. Try again.", 'error'); return; }
    roomCode = createdCode;
    rememberRoom(roomCode);
    setupRoomSubscription(roomCode);
    registerPresence(roomCode, localPlayerId);
    startPresenceWatch(roomCode);
    } finally { roomActionBusy = false; setRoomActionButtonsDisabled(false); }
});

document.getElementById("joinRoomBtn").addEventListener("click", async () => {
    if (roomActionBusy) return;
    roomActionBusy = true; setRoomActionButtonsDisabled(true);
    try {
    if (!authReady) { showToast("Still checking your sign-in status. One moment…", 'info'); return; }
    const name = document.getElementById("usernameInput").value.trim() || "Player";
    const enteredCode = document.getElementById("roomCodeInput").value.trim().toUpperCase();
    if (!enteredCode) { showToast("Enter a valid room code.", 'warning'); return; }
    const roomRef = doc(db, "rooms", enteredCode);
    try {
        await runTransaction(db, async tx => {
            const snap = await tx.get(roomRef);
            if (!snap.exists() || (snap.data().gameType && snap.data().gameType !== 'dutch')) throw new Error('no-room');
            const data = snap.data();
            const players = data.players || {};
            if (players[localPlayerId]) return; // already seated: coming back after a refresh or a dropped connection
            if (data.status !== 'LOBBY') throw new Error('started');
            if (Object.keys(players).length >= 6) throw new Error('full');
            tx.update(roomRef, {
                [`players.${localPlayerId}`]: { name, ready: false, cards: [], score: 0, peeked: false, cardSkin: currentProfile?.equippedSkin || 'classic', avatarEmoji: currentProfile?.avatarEmoji || null, photoURL: currentProfile?.photoURL || null },
                turnOrder: [...(data.turnOrder || []), localPlayerId], stateVersion: (data.stateVersion || 0) + 1
            });
        });
    } catch (err) {
        forgetRoom();
        showToast(err.message === 'full' ? 'This room is full (max 6 players).' : err.message === 'started' ? 'This game has already started.' : 'No such room.', 'error');
        return;
    }
    roomCode = enteredCode;
    rememberRoom(roomCode);
    setupRoomSubscription(roomCode);
    registerPresence(roomCode, localPlayerId);
    startPresenceWatch(roomCode);
    } finally { roomActionBusy = false; setRoomActionButtonsDisabled(false); }
});

// ==========================================
// Presence / disconnect detection
// ==========================================
// Firestore has no way to know a client is "still there" — there's no
// built-in disconnect signal. Realtime Database does, via onDisconnect():
// the RTDB *server* removes a node the instant a client's connection drops,
// for ANY reason (closed tab, browser crash, lost wifi, navigating away) —
// not just a graceful page unload, which is the part client-side-only code
// (beforeunload, etc.) can't reliably cover.
//
// Each seated player writes a presence node at presence/{roomCode}/{playerId}
// and asks the server to delete it when their connection drops. A dropped
// connection is usually a blip (Wi-Fi hiccup, phone lock, Chromebook sleep), so:
//   - the node is written again every time the connection comes back, and again
//     if it ever goes missing while we are still sitting here;
//   - a missing player is shown as "Reconnecting" and only loses their seat
//     after being gone for a long stretch without a break.
const AWAY_LIMIT_MS = { LOBBY: 60000, PLAYING: 120000, ROUND_END: 120000 };
const CLOSED_LIMIT_MS = 25000;   // they closed the page (a refresh comes back well inside this)
let ownPresence = null;          // { code, pid } while we hold a seat
let ownPresenceUnsub = null;
let rtdbConnected = true;
let presentNow = null;           // latest presence list, or null before it loads
let missingSince = {};           // pid -> when we first saw them missing
let closedSeen = {};             // pid -> true when their page said it was closing
let lastSweepAt = 0;

function rememberRoom(code) {
    try { sessionStorage.setItem('dutch_room', JSON.stringify({ code, pid: localPlayerId })); } catch (e) { }
}
function forgetRoom() {
    try { sessionStorage.removeItem('dutch_room'); } catch (e) { }
}

let presenceUnsub = null;
let presenceWatchTimer = null;

let roomExpiryHeartbeat = null; // interval id — see startRoomExpiryHeartbeat()

// TTL cleanup: keeps a room's expireAt pushed forward while at least one
// client has it open, even if nobody's taken a game action recently (e.g.
// idling in the lobby). pushState() below refreshes expireAt on real
// gameplay updates — this covers the idle gap. Failure here is non-fatal.
function startRoomExpiryHeartbeat(code) {
    stopRoomExpiryHeartbeat();
    const touch = () => {
        updateDoc(doc(db, 'rooms', code), {
            expireAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000)
        }).catch(() => {});
    };
    roomExpiryHeartbeat = setInterval(touch, 10 * 60 * 1000);
}
function stopRoomExpiryHeartbeat() {
    if (roomExpiryHeartbeat) { clearInterval(roomExpiryHeartbeat); roomExpiryHeartbeat = null; }
}

function writeOwnPresence() {
    if (!ownPresence) return;
    const presenceRef = ref(rtdb, `presence/${ownPresence.code}/${ownPresence.pid}`);
    onDisconnect(presenceRef).remove().catch(() => {});
    set(presenceRef, { joinedAt: rtdbServerTimestamp() }).catch(() => {});
}

function registerPresence(code, pid) {
    stopOwnPresence();
    ownPresence = { code, pid };
    writeOwnPresence();
    ownPresenceUnsub = onValue(ref(rtdb, '.info/connected'), (snap) => {
        if (snap.val() === null) return;
        const was = rtdbConnected;
        rtdbConnected = snap.val() === true;
        if (rtdbConnected) writeOwnPresence();
        // While we were offline we knew nothing about the others: start their clocks again.
        if (rtdbConnected !== was) { missingSince = {}; refreshAwaySeats(); }
    });
    startRoomExpiryHeartbeat(code);
}

function stopOwnPresence() {
    if (ownPresenceUnsub) { ownPresenceUnsub(); ownPresenceUnsub = null; }
    ownPresence = null;
}

function clearPresence(code, pid) {
    stopOwnPresence();
    if (!code || !pid) return;
    remove(ref(rtdb, `presence/${code}/${pid}`)).catch(() => {});
    stopRoomExpiryHeartbeat();
}

// Coming back to the tab, unlocking the phone or getting the network back.
const wakePresence = () => { if (ownPresence && document.visibilityState !== 'hidden') { missingSince = {}; writeOwnPresence(); } };
document.addEventListener('visibilitychange', wakePresence);
window.addEventListener('online', wakePresence);

// True when this player has been unreachable for a few seconds.
function isAway(pid) {
    return !!missingSince[pid] && pid !== localPlayerId && Date.now() - missingSince[pid] > 4000;
}
let awaySignature = '';
function refreshAwaySeats() {
    const sig = Object.keys(gameState.players || {}).filter(isAway).join();
    if (sig === awaySignature) return;
    awaySignature = sig;
    if (gameState.status === 'PLAYING') renderGameBoard();
}

// Watches who is connected and, after a long wait, frees the seat of someone
// who really has gone. Every client runs it; only one (the host if connected,
// else the first connected id) acts.
function startPresenceWatch(code) {
    stopPresenceWatch();
    lastSweepAt = Date.now();
    presenceUnsub = onValue(ref(rtdb, `presence/${code}`), (snap) => {
        if (roomCode !== code) return;
        presentNow = snap.val() || {};
        // Our own entry vanished while we are still here (a late disconnect from
        // an old connection, or a second tab closing): put it back.
        if (ownPresence && (!presentNow[localPlayerId] || presentNow[localPlayerId].closed)) writeOwnPresence();
        Object.entries(presentNow).forEach(([pid, info]) => {
            if (info?.closed) closedSeen[pid] = true;
            else { delete closedSeen[pid]; }
        });
        sweepPresence(code);
    }, () => {});
    presenceWatchTimer = setInterval(() => sweepPresence(code), 2000);
}

let sweepBusy = false;
async function sweepPresence(code) {
    if (roomCode !== code || !gameState.players || !presentNow) return;
    const now = Date.now();
    // This tab was asleep, so the time that passed says nothing about the others.
    if (now - lastSweepAt > 90000) missingSince = {};
    lastSweepAt = now;
    if (!rtdbConnected) { missingSince = {}; refreshAwaySeats(); return; }
    Object.keys(gameState.players).forEach(pid => {
        if (presentNow[pid] && !presentNow[pid].closed) delete missingSince[pid];
        else if (!missingSince[pid]) missingSince[pid] = now;
    });
    Object.keys(missingSince).forEach(pid => { if (!gameState.players[pid]) delete missingSince[pid]; });
    refreshAwaySeats();

    const here = pid => presentNow[pid] && !presentNow[pid].closed;
    const connectedIds = Object.keys(gameState.players).filter(here).sort();
    const elected = here(gameState.hostId) ? gameState.hostId : connectedIds[0];
    if (elected !== localPlayerId || sweepBusy) return;
    const limit = pid => closedSeen[pid] ? CLOSED_LIMIT_MS : (AWAY_LIMIT_MS[gameState.status] || 120000);
    const gone = Object.keys(gameState.players).find(pid => pid !== localPlayerId && missingSince[pid] && now - missingSince[pid] > limit(pid));
    if (!gone) return;
    sweepBusy = true;
    try {
        // Ask the server once more before taking the seat away.
        const check = await rtdbGet(ref(rtdb, `presence/${code}/${gone}`)).catch(() => null);
        if (!check || (check.exists() && !check.val()?.closed) || roomCode !== code || !gameState.players?.[gone]) return;
        const name = gameState.players[gone]?.name || 'A player';
        if (gameState.status === 'PLAYING') await applyKick(gone, `${name} lost connection and left the game.`);
        else {
            const order = (gameState.turnOrder || []).filter(id => id !== gone);
            const updates = { [`players.${gone}`]: deleteField(), turnOrder: order };
            if (gameState.hostId === gone && order.length) updates.hostId = order[0];
            await pushState(updates, { status: gameState.status, system: true, targetPid: gone });
        }
        delete missingSince[gone]; delete closedSeen[gone];
    } catch (err) { console.warn('Could not free an empty seat:', err); }
    finally { sweepBusy = false; }
}

function stopPresenceWatch() {
    if (presenceUnsub) { presenceUnsub(); presenceUnsub = null; }
    if (presenceWatchTimer) { clearInterval(presenceWatchTimer); presenceWatchTimer = null; }
    presentNow = null; missingSince = {}; closedSeen = {}; awaySignature = '';
}

// Best-effort fast path on top of onDisconnect: clear our own presence node
// immediately when we click Home or the tab/page is actually closing, so
// other players see us leave right away instead of waiting on RTDB's
// connection-timeout detection (which is fast, but not instant).
// onDisconnect() above remains the real guarantee for crashes/lost network/
// anything that skips these events entirely.
const backHomeLink = document.getElementById('backHomeLink');
if (backHomeLink) {
    backHomeLink.addEventListener('click', async (event) => {
        if (!roomCode) return;
        event.preventDefault();
        await leaveCurrentRoom();
        window.top.location.href = backHomeLink.href;
    });
}
window.addEventListener('pagehide', () => {
    if (roomCode && localPlayerId) {
        stopOwnPresence();
        // "Closed" frees the seat sooner than a lost connection does; a refresh is back before that.
        set(ref(rtdb, `presence/${roomCode}/${localPlayerId}`), { closed: true }).catch(() => {});
        stopRoomExpiryHeartbeat();
    }
    if (roomCode) postGameMessage('left');
    detachRoomListeners();
});
// The browser brought this page back from its memory: start clean and rejoin.
window.addEventListener('pageshow', (event) => { if (event.persisted && roomCode) location.reload(); });


async function leaveCurrentRoom() {
    if (!roomCode) return;
    const oldCode = roomCode;
    forgetRoom();
    let leaveResult = null;
    try {
        if (gameState.status === 'PLAYING' && gameState.players?.[localPlayerId]) leaveResult = await applyKick(localPlayerId, '');
        else {
            const roomRef = doc(db, 'rooms', oldCode);
            const expectedRound = gameState.roundNumber;
            const expectedStatus = gameState.status;
            await runTransaction(db, async tx => {
                const snap = await tx.get(roomRef);
                if (!snap.exists()) return;
                const data = snap.data();
                if (!data.players?.[localPlayerId] || data.roundNumber !== expectedRound || data.status !== expectedStatus) return null;
                const order = (data.turnOrder || []).filter(pid => pid !== localPlayerId);
                const patch = { [`players.${localPlayerId}`]: deleteField(), turnOrder: order, stateVersion: (data.stateVersion || 0) + 1 };
                if (data.hostId === localPlayerId && order.length) patch.hostId = order[0];
                tx.update(roomRef, patch);
                return { count: order.length, status: data.status };
            });
        }
    } catch (err) { console.warn('Room leave failed:', err); }
    if (leaveResult) {
        roomPlayerCountSent = leaveResult.count;
        postGameMessage('players', { count: leaveResult.count });
        const publicStatus = ({ LOBBY: 'lobby', PLAYING: 'playing', ROUND_END: 'finished', FINISHED: 'finished' })[leaveResult.status] || 'lobby';
        const signature = `${oldCode}:${publicStatus}`;
        if (roomStatusSent !== signature) { roomStatusSent = signature; postGameMessage('room', { code: oldCode, status: publicStatus }); }
    }
    clearPresence(oldCode, localPlayerId);
    detachRoomListeners();
    roomCode = ''; gameState = {}; revealed = {}; initialPeekIdxsRemaining = [];
    roomStatusSent = null; roomPlayerCountSent = null;
    postGameMessage('left'); onChatRoomLeft();
}

function setupRoomSubscription(code) {
    if (roomUnsub || (roomCode && roomCode !== code)) detachRoomListeners();
    roomUnsub = onSnapshot(doc(db, "rooms", code), (docSnap) => {
        if (roomCode !== code) return;
        if (!docSnap.exists()) {
            clearPresence(code, localPlayerId); forgetRoom();
            detachRoomListeners(); roomCode = ''; gameState = {}; revealed = {}; initialPeekIdxsRemaining = []; postGameMessage('left'); onChatRoomLeft();
            lobbyScreen.classList.add('hidden'); gameScreen.classList.add('hidden'); roundEndScreen.classList.add('hidden');
            if (isEmbedded && !currentUser) document.getElementById('embeddedSignInPrompt')?.classList.remove('hidden'); else landingScreen.classList.remove('hidden');
            return;
        }
        const newState = docSnap.data();
        if (newState.gameType && newState.gameType !== 'dutch') {
            detachRoomListeners(); roomCode = ''; gameState = {}; postGameMessage('left'); onChatRoomLeft();
            lobbyScreen.classList.add('hidden'); gameScreen.classList.add('hidden'); roundEndScreen.classList.add('hidden'); landingScreen.classList.remove('hidden');
            showToast('No such room.', 'error'); return;
        }

        // Detect lobby kick: we were in players, now we're not, and status is still LOBBY
        const wasInRoom = gameState.players && gameState.players[localPlayerId];
        const nowKicked = newState.players && !newState.players[localPlayerId];
        if (wasInRoom && nowKicked) {
            gameState = newState;
            notifyParentRoomState();
            leaveCurrentRoom();
            lobbyScreen.classList.add("hidden");
            gameScreen.classList.add("hidden");
            roundEndScreen.classList.add("hidden");
            landingScreen.classList.remove("hidden");
            showToast(newState.status === 'LOBBY' ? 'You were removed from this table.' : 'You are no longer in this game. Your seat was freed.', 'warning', 6000);
            return;
        }

        gameState = newState;
        notifyParentRoomState();
        renderState();
    }, (err) => {
        // The live connection to the table failed: pick it up again rather than freeze.
        console.warn('Table connection lost, retrying:', err);
        roomUnsub = null;
        setTimeout(() => { if (roomCode === code && !roomUnsub) setupRoomSubscription(code); }, 3000);
    });
    // Start the party chat for this room
    onChatRoomJoined(code);
}

// Builds the lastAction record the table animates from a move's lastEvent.
function lastActionFor(event) {
    const description = event.message || '';
    const type = /called dutch/i.test(description) ? 'knock' : /snap/i.test(description) ? 'snap' : /swap/i.test(description) ? 'swap' : /peek|look/i.test(description) ? 'peek' : /discard/i.test(description) ? 'discard' : 'move';
    return { id: event.id, type, by: localPlayerId, slots: event.highlights || [], moves: event.moves || [] };
}

// True when every value in the patch is plain data we can apply locally
// (no deleteField / serverTimestamp style placeholders).
function isPlainPatch(value) {
    if (value === null || typeof value !== 'object') return true;
    if (value instanceof Timestamp) return true;
    if (Array.isArray(value)) return value.every(isPlainPatch);
    if (Object.getPrototypeOf(value) !== Object.prototype) return false;
    return Object.values(value).every(isPlainPatch);
}

// Applies a Firestore-style patch ("players.abc.cards": [...]) to a copy of the state.
function applyPatch(state, patch) {
    const next = structuredClone(state);
    for (const [path, value] of Object.entries(patch)) {
        const keys = path.split('.');
        let at = next;
        for (const k of keys.slice(0, -1)) at = (at[k] && typeof at[k] === 'object') ? at[k] : (at[k] = {});
        at[keys.at(-1)] = structuredClone(value);
    }
    return next;
}

// Waits for the save in progress to finish. False if it failed or took too long.
async function waitForRoomIdle(maxMs = 6000) {
    const fails = pushFails, code = roomCode, until = Date.now() + maxMs;
    while (roomActionBusy && Date.now() < until) await new Promise(r => setTimeout(r, 25));
    return !roomActionBusy && pushFails === fails && roomCode === code && !!code;
}

async function pushState(partial, options = {}) {
    const code = roomCode;
    if (!code) return false;
    if (roomActionBusy) {
        // Mid-game, a quick second tap waits for the first one instead of being lost.
        if (gameState.status !== 'PLAYING' || pushQueued) return false;
        pushQueued = true;
        let ready = false;
        try { ready = await waitForRoomIdle(); } finally { pushQueued = false; }
        if (!ready || roomCode !== code) return false;
    }
    const expectedVersion = gameState.stateVersion ?? 0;
    const lockButtons = gameState.status !== 'PLAYING';
    roomActionBusy = true;
    if (lockButtons) setRoomActionButtonsDisabled(true);
    // Moves show on screen straight away instead of after the server round trips;
    // the room listener then replaces this with the confirmed state, or we roll back.
    const before = gameState;
    let shownEarly = false;
    if (before.status === 'PLAYING' && isPlainPatch(partial)) {
        try {
            const optimistic = applyPatch(before, partial);
            if (partial.lastEvent?.id && !partial.lastAction) optimistic.lastAction = lastActionFor(partial.lastEvent);
            gameState = optimistic;
            renderState();
            shownEarly = true;
        } catch (e) { gameState = before; }
    }
    try {
        const roomRef = doc(db, "rooms", code);
        await runTransaction(db, async tx => {
            const snap = await tx.get(roomRef);
            if (!snap.exists()) throw new Error('stale');
            const current = snap.data();
            const round = before.roundNumber ?? current.roundNumber;
            const patchKeys = Object.keys(partial);
            const isLobbyReady = patchKeys.length === 1 && /^players\.[^.]+\.ready$/.test(patchKeys[0]);
            const isGameMove = !(partial.status === 'PLAYING' || (partial.status === 'LOBBY' && current.status === 'ROUND_END')) && patchKeys.some(k => ['deck','discard','drawnCard','turnPhase','ability','pendingGive','currentTurnIdx','dutchCalledBy','finalTurnsLeft','lastChanceStartedAt'].includes(k) || /^players\.[^.]+\.(cards|score|lastHandScore)$/.test(k));
            const isStartOrNext = partial.status === 'PLAYING';
            const isEndGame = partial.status === 'LOBBY' && current.status === 'ROUND_END';
            const voteAction = patchKeys.some(k => k.startsWith('voteKick'));
            const usesDrawnCard = current.status === 'PLAYING' && current.turnPhase === 'AWAIT_DECISION' &&
                (Object.prototype.hasOwnProperty.call(partial, 'drawnCard') || Object.prototype.hasOwnProperty.call(partial, 'discard') || patchKeys.some(k => /^players\.[^.]+\.cards$/.test(k)));
            const invalid = (!options.anyVersion && (current.stateVersion || 0) !== expectedVersion) || current.roundNumber !== round ||
                !current.players?.[localPlayerId] ||
                (current.gameType && current.gameType !== 'dutch') ||
                (isLobbyReady && current.status !== 'LOBBY') ||
                (isGameMove && (current.status !== 'PLAYING' || (!options.system && current.turnOrder?.[current.currentTurnIdx] !== localPlayerId))) ||
                (isGameMove && current.turnPhase !== before.turnPhase) ||
                ((isStartOrNext || isEndGame || (partial.players && !isGameMove)) && current.hostId !== localPlayerId) ||
                (isStartOrNext && !['LOBBY','ROUND_END'].includes(current.status)) ||
                (partial.status === 'ROUND_END' && (current.status !== 'PLAYING' || (!options.system && current.turnOrder?.[current.currentTurnIdx] !== localPlayerId))) ||
                (options.status && current.status !== options.status) ||
                (options.phase && current.turnPhase !== options.phase) ||
                (options.phase === 'AWAIT_DRAW' && current.drawnCard) ||
                (options.phase === 'AWAIT_DECISION' && (!current.drawnCard || (current.drawnCard.ownerPid && current.drawnCard.ownerPid !== localPlayerId))) ||
                (usesDrawnCard && (!current.drawnCard || current.turnOrder?.[current.currentTurnIdx] !== localPlayerId || (current.drawnCard.ownerPid && current.drawnCard.ownerPid !== localPlayerId))) ||
                (isStartOrNext && current.status === 'LOBBY' && (Object.keys(current.players || {}).length < 2 || !Object.values(current.players || {}).every(p => p.ready))) ||
                (options.turn && current.turnOrder?.[current.currentTurnIdx] !== localPlayerId) ||
                (current.status === 'PLAYING' && !options.system && !voteAction && current.turnOrder?.[current.currentTurnIdx] !== localPlayerId) ||
                (options.host && current.hostId !== localPlayerId) ||
                (options.targetPid && (!current.players?.[options.targetPid] || (options.targetPid === localPlayerId && !options.system))) ||
                (options.voteSession && (!current.voteKick || current.voteKick.resolved || current.voteKick.targetPid === localPlayerId || current.voteKick.deadline <= Date.now())) ||
                (options.status === 'LOBBY' && current.status !== 'LOBBY');
            if (invalid) throw new Error('stale');
            // Per-player bookkeeping (opening peeks, card skins) can't clash with
            // a move, so it neither needs nor bumps the version.
            const committed = { ...partial };
            if (partial.lastEvent?.id) committed.lastAction = lastActionFor(partial.lastEvent);
            if (current.status === 'PLAYING' && !options.targetPid) {
                if (partial.drawnCard && !current.drawnCard) Object.assign(committed, countStat(current, localPlayerId, 'turns'));
                // A power counts once it is finished; a power with nothing to use it on is skipped.
                if (current.ability && partial.ability === null && !/skipped/.test(partial.lastEvent?.message || '')) Object.assign(committed, countStat(current, localPlayerId, 'powers'));
            }
            const oldDiscardIds = new Set((current.discard || []).map(card => card?.id));
            const addedDiscardCard = Array.isArray(partial.discard) && partial.discard.some(card => card?.id && !oldDiscardIds.has(card.id));
            if (addedDiscardCard && !Object.prototype.hasOwnProperty.call(partial, 'discardSnapped')) committed.discardSnapped = false;
            tx.update(roomRef, { ...committed, stateVersion: (current.stateVersion || 0) + (options.anyVersion ? 0 : 1),
                expireAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000) });
        });
        if (!options.anyVersion && (gameState.stateVersion ?? 0) <= expectedVersion) gameState.stateVersion = expectedVersion + 1;
        return true;
    } catch (err) {
        pushFails++;
        // Undo the early display unless a newer confirmed state has already arrived.
        if (shownEarly && (gameState.stateVersion ?? 0) === expectedVersion) { gameState = before; renderState(); }
        showToast('That action is no longer available. Please try again.', 'info', 2500);
        return false;
    } finally {
        roomActionBusy = false;
        if (lockButtons) setRoomActionButtonsDisabled(false);
    }
}

function setRoomActionButtonsDisabled(disabled) {
    document.querySelectorAll('button').forEach(button => {
        if (disabled) { button.dataset.roomDisabled = button.disabled ? '1' : '0'; button.disabled = true; }
        else if (button.dataset.roomDisabled !== undefined) { button.disabled = button.dataset.roomDisabled === '1'; delete button.dataset.roomDisabled; }
    });
}

function notifyParentRoomState() {
    const status = ({ LOBBY: 'lobby', PLAYING: 'playing', ROUND_END: 'finished', FINISHED: 'finished' })[gameState.status] || 'lobby';
    const signature = `${roomCode}:${status}`;
    if (roomStatusSent !== signature) { roomStatusSent = signature; postGameMessage('room', { code: roomCode, status }); }
    const count = Object.keys(gameState.players || {}).length;
    if (roomPlayerCountSent !== count) { roomPlayerCountSent = count; postGameMessage('players', { count }); }
}

function detachRoomListeners() {
    if (roomUnsub) { roomUnsub(); roomUnsub = null; }
    stopPresenceWatch(); stopRoomExpiryHeartbeat();
    if (typeof unsubscribeChat === 'function') unsubscribeChat();
    if (typeof unsubscribeChatMembers === 'function') unsubscribeChatMembers();
    if (voteKickTimerInterval) { clearInterval(voteKickTimerInterval); voteKickTimerInterval = null; }
    roomTimeouts.forEach(id => clearTimeout(id)); roomTimeouts.clear();
    roomStatusSent = null; roomPlayerCountSent = null;
}

// ==========================================
// Public event log — lets every player see that *something* happened
// (a swap, a peek, an ability, a snap) WITHOUT revealing any card identity.
// Each event has a unique id; clients track the last id they've shown so
// they don't re-toast on every snapshot, and the player who acted already
// got their own specific toast, so this is shown to everyone else only.
// ==========================================
let lastShownEventId = null;

function makeEvent(message, targetPid = null, targetMessage = null, highlights = [], moves = []) {
    return {
        id: Math.random().toString(36).substring(2, 10),
        message,
        targetMessage,
        actorId: localPlayerId,
        targetId: targetPid,
        highlights,
        moves
    };
}

function maybeShowPublicEvent() {
    const evt = gameState.lastEvent;
    if (!evt || evt.id === lastShownEventId) return;
    lastShownEventId = evt.id;
    // The player who performed the action already saw their own specific toast —
    // don't double-toast them with the generic public version.
    if (evt.actorId === localPlayerId) return;
    const isTarget = evt.targetId === localPlayerId;
    showToast((isTarget && evt.targetMessage) ? evt.targetMessage : evt.message, 'info', NOTIFY_MS);
}

// Every event also carries a list of board slots that just changed or were
// looked at. We show a glow on those slots for every client (including the
// actor) WITHOUT revealing any card value — that's exactly the "I can see
// something happened here" feedback you get sitting at a real table.
function maybeApplyEventHighlights() {
    const evt = gameState.lastEvent;
    if (!evt || evt.id === lastHighlightEventId) return;
    lastHighlightEventId = evt.id;
    // Events that carry moves (the drawn-card swap, J/Q swap, King swaps) now
    // get the FLIP card-move animation instead of a glow — showing both would
    // be redundant. Peeks, snaps, and the post-snap give-away never carry
    // moves, so they're untouched and still get their glow exactly as before.
    if (evt.moves && evt.moves.length) return;
    if (evt.highlights && evt.highlights.length) {
        highlightSlots(evt.highlights, NOTIFY_MS);
    }
}
// ==========================================
// Activity Log — visible to all players,
// records what happened without card values
// ==========================================
let logEntries = [];       // { id, msg, type, time }
let lastLogEventId = null;
let logCollapsed = true;
let logUnreadCount = 0;

function classifyEventType(msg) {
    if (!msg) return 'default';
    const m = msg.toLowerCase();
    if (m.includes('snap')) return 'snap';
    if (m.includes('dutch')) return 'dutch';
    if (m.includes('swap')) return 'swap';
    if (m.includes('ability') || m.includes('peek') || m.includes('spy') || m.includes('king') || m.includes('7/8') || m.includes('9/10')) return 'ability';
    return 'default';
}

function appendToActivityLog(message, type) {
    const now = new Date();
    const t = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const entry = { id: Math.random().toString(36).slice(2), msg: message, type, time: t };
    logEntries.push(entry);
    if (logEntries.length > 80) logEntries = logEntries.slice(-80);

    const container = document.getElementById('log-entries');
    if (!container) return;
    const div = document.createElement('div');
    div.className = 'log-entry log-' + type;
    div.innerHTML = '<div class="log-time">' + escapeHtml(t) + '</div><div class="log-msg">' + escapeHtml(stripLeadingEmoji(message)) + '</div>';
    container.appendChild(div);
    // auto-scroll to bottom if open
    if (!logCollapsed) container.scrollTop = container.scrollHeight;

    // badge
    if (logCollapsed) {
        logUnreadCount++;
        const badge = document.getElementById('log-badge');
        if (badge) { badge.textContent = logUnreadCount > 9 ? '9+' : logUnreadCount; badge.classList.add('has-new'); }
    }
}

function maybeLogPublicEvent() {
    const evt = gameState.lastEvent;
    if (!evt || evt.id === lastLogEventId) return;
    lastLogEventId = evt.id;
    const type = classifyEventType(evt.message);
    appendToActivityLog(evt.message, type);
}

// Toggle log open/close
document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('log-toggle');
    const panel = document.getElementById('activity-log-panel');
    const chevron = document.getElementById('log-chevron');
    const badge = document.getElementById('log-badge');
    const entries = document.getElementById('log-entries');
    if (toggle && panel) {
        toggle.addEventListener('click', () => {
            logCollapsed = !logCollapsed;
            panel.classList.toggle('log-collapsed', logCollapsed);
            if (chevron) chevron.style.transform = logCollapsed ? '' : 'rotate(180deg)';
            if (!logCollapsed) { const b = document.getElementById('log-badge'); if (b) b.textContent = ''; }
            if (!logCollapsed) {
                logUnreadCount = 0;
                if (badge) badge.classList.remove('has-new');
                if (entries) setTimeout(() => { entries.scrollTop = entries.scrollHeight; }, 50);
            }
        });
    }
});

// ==========================================
// Card-move animation (FLIP technique)
// ==========================================
// renderGameBoard() fully wipes and rebuilds every player zone's DOM on
// every snapshot. That means we can't animate a card sliding from A to B
// by just transitioning styles on a persistent element — by the time we'd
// want to animate, the old element is already gone and a new one sits in
// its final position. Instead: capture the source element's on-screen
// rect BEFORE the rebuild runs, let the rebuild happen exactly as it does
// today, then animate a cloned "ghost" element from the old coordinates to
// the destination element's real (post-rebuild) coordinates. This is
// purely a presentation layer — it never touches game state.
const CARD_MOVE_MS = 360; // flight time for the ghost card, separate from NOTIFY_MS
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Resolves a move endpoint to the element it is on screen right now.
function resolveMoveEl(ref, evt = null) {
    if (!ref) return null;
    const holding = document.getElementById('drawnCardArea')?.classList.contains('visible');
    if (ref.type === 'hand') {
        const el = document.querySelector(`.game-card[data-pid="${CSS.escape(ref.pid)}"][data-cidx="${Number(ref.idx)}"]`);
        bringCardIntoView(el);
        return el;
    }
    if (ref.type === 'discard') return document.getElementById('discardPile');
    if (ref.type === 'deck') return document.getElementById('drawDeck');
    // Only the player who drew sees the card itself; for everyone else it goes to that player's seat.
    if (ref.type === 'drawn') return holding ? document.getElementById('drawnCardDisplay')
        : document.querySelector(`[data-seat="${CSS.escape(evt?.actorId || '')}"] .player-meta`);
    return null;
}

// Where a card is and which way it lies. Uses the layout size, so a card that
// is mid-flip still reports its real shape.
function cardGeometry(el) {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    let w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h) return null;
    const turned = w > h * 1.05;
    if (turned) [w, h] = [h, w];
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w, h, rot: turned ? 90 : 0,
        skin: [...el.classList].find(c => c.startsWith('skin-')) || '' };
}

// Flies one card from a spot to an element. It travels face down unless `face`
// is given (only for cards everyone can see, i.e. landing on the discard pile).
// The real card stays hidden until the flying one lands, so there is never a double.
function animateCardMove(from, toEl, { face = null, toSeat = false } = {}) {
    if (!from || !toEl || reducedMotion() || document.hidden) return;
    const to = cardGeometry(toEl);
    if (!to) return;
    const ghost = document.createElement('div');
    ghost.className = 'card-move-ghost';
    ghost.style.cssText = `left:${from.cx - from.w / 2}px;top:${from.cy - from.h / 2}px;width:${from.w}px;height:${from.h}px;--cw:${from.w}px`;
    ghost.innerHTML = `<div class="ghost-side card-back ${from.skin}"></div>${face ? `<div class="ghost-side is-face">${renderFaceCard(face)}</div>` : ''}`;
    document.body.appendChild(ghost);

    const dx = to.cx - from.cx, dy = to.cy - from.cy;
    const sc = toSeat ? .45 : to.w / from.w;
    const lift = Math.min(60, 18 + Math.hypot(dx, dy) * .1);
    const r0 = from.rot, r1 = toSeat ? 0 : to.rot;
    if (!toSeat) toEl.style.opacity = '0';
    const flight = ghost.animate([
        { transform: `translate3d(0,0,0) rotate(${r0}deg) scale(1)`, opacity: 1 },
        { transform: `translate3d(${dx * .5}px,${dy * .5 - lift}px,0) rotate(${(r0 + r1) / 2}deg) scale(${(1 + sc) / 2 * 1.08})`, opacity: 1, offset: .5 },
        { transform: `translate3d(${dx}px,${dy}px,0) rotate(${r1}deg) scale(${sc})`, opacity: toSeat ? 0 : 1 }
    ], { duration: CARD_MOVE_MS, easing: 'cubic-bezier(.4,.1,.25,1)', fill: 'forwards' });
    if (face) ghost.querySelectorAll('.ghost-side').forEach((side, i) => side.animate(
        i ? [{ transform: 'rotateY(-90deg)' }, { transform: 'rotateY(-90deg)', offset: .5 }, { transform: 'rotateY(0)' }]
          : [{ transform: 'rotateY(0)' }, { transform: 'rotateY(90deg)', offset: .5 }, { transform: 'rotateY(90deg)' }],
        { duration: CARD_MOVE_MS, fill: 'forwards' }));
    let landed = false;
    const land = () => { if (landed) return; landed = true; ghost.remove(); if (!toSeat) toEl.style.opacity = ''; };
    flight.finished.then(land, land);
    setTimeout(land, CARD_MOVE_MS + 250); // safety net if the tab is throttled
}

// Reads gameState.lastEvent and, if it's a new event carrying moves, captures
// each move's source element's current on-screen rect right now — before
// renderGameBoard() wipes and rebuilds the DOM. Returns the list of
// {toRef, fromRect} pairs to resolve and play back AFTER the rebuild, or
// null if there's nothing new to animate. Crossing-pair swaps (J/Q/K) share
// one gameState write with two moves; both halves get captured here before
// either is applied, so when played back they correctly cross each other.
function maybeCaptureMoveAnimSources() {
    const evt = gameState.lastEvent;
    if (!evt || evt.id === lastMoveAnimEventId) return null;
    lastMoveAnimEventId = evt.id; // safe to overwrite immediately — each event is keyed by its own unique id,
                                   // so overlapping fast actions just start independent capture/play cycles
    if (!evt.moves || !evt.moves.length) return null;
    // The actor's own drawn card leaves from where they can see it, not from the pile.
    const holding = document.getElementById('drawnCardArea')?.classList.contains('visible');
    return evt.moves.map(m => {
        const fromDrawn = holding && evt.actorId === localPlayerId && (m.from?.type === 'deck' || m.from?.type === 'discard');
        return { evt, toRef: m.to, from: cardGeometry(fromDrawn ? document.getElementById('drawnCardDisplay') : resolveMoveEl(m.from, evt)) };
    });
}


// ==========================================
// Global UI Rendering Router
// ==========================================
function renderState() {
    // Capture must happen before ANYTHING else runs, including the existing
    // maybeShowPublicEvent()/maybeApplyEventHighlights() calls below — those
    // don't touch the DOM layout, but renderGameBoard() (called further down,
    // inside the PLAYING branch) does, and capture has to happen before that
    // rebuild wipes out the source elements' current positions.
    const pendingMoveAnims = maybeCaptureMoveAnimSources();
    const action = gameState.lastAction;
    if (action?.id && action.id !== lastActionAnimId) {
        lastActionAnimId = action.id;
        if (action.type === 'peek') {
            publicLiftActionId = action.id; publicLiftUntil = Date.now() + 800;
            setTimeout(() => { if (publicLiftActionId === action.id) { publicLiftUntil = 0; if (gameState.status === 'PLAYING') renderGameBoard(); } }, 850);
        }
        if (action.type === 'knock') {
            playSfx('knock'); const table = document.getElementById('table-root');
            table?.classList.add('table-knock'); setTimeout(() => table?.classList.remove('table-knock'), 420);
        }
    }
    maybeShowPublicEvent();
    maybeApplyEventHighlights();
    maybeLogPublicEvent();
    const tbRoom = document.getElementById('tbRoomCode');
    if (tbRoom) tbRoom.textContent = roomCode ? `Table ${roomCode}` : '';
    if (roomCode) renderChatMembers(chatPresenceMap);
    landingScreen.classList.add("hidden");
    lobbyScreen.classList.toggle("hidden", gameState.status !== "LOBBY");
    gameScreen.classList.toggle("hidden", gameState.status !== "PLAYING");
    roundEndScreen.classList.toggle("hidden", gameState.status !== "ROUND_END");
    if (gameState.status !== 'PLAYING') { clearSeats(); if (inlineAsk) inlineAsk.resolve(null); }

    if (gameState.status === "LOBBY") {
        closeVoteKickModal();
        renderLobby();
    } else if (gameState.status === "PLAYING") {
        const key = `${roomCode}-${gameState.roundNumber}`;
        if (roundSeenKey !== key) {
            roundSeenKey = key;
            const handSize = gameState.players[localPlayerId]?.cards?.length || 4;
            // Only the bottom two cards (last two indices) may be peeked at, in order — no choice.
            const requiredPeekIdxs = [handSize - 2, handSize - 1];
            const savedProgress = gameState.openingPeekProgress?.[localPlayerId];
            const peekedIndices = savedProgress?.round === gameState.roundNumber ? (savedProgress.indices || []) : [];
            initialPeekIdxsRemaining = gameState.openingPeekDone?.[localPlayerId] === gameState.roundNumber ? [] : requiredPeekIdxs.filter(i => !peekedIndices.includes(i));
            revealed = {};
            highlightMap = {};
            clearSeats();
            lastAbilityType = null;
            lastShownEventId = gameState.lastEvent?.id || null;
            lastHighlightEventId = gameState.lastEvent?.id || null;
            lastMoveAnimEventId = gameState.lastEvent?.id || null;
            playSfx('shuffle');
            playSfx('roundStart');
            const tableRoot = document.getElementById('table-root');
            tableRoot?.classList.add('table-dealing');
            setTimeout(() => tableRoot?.classList.remove('table-dealing'), 2200);
        }
        renderGameBoard();
        renderVoteKickModal();
        // Let renderGameBoard() run exactly as it does today, completely
        // unmodified — THEN resolve each destination and play the flight.
        // This ordering (capture before rebuild, play after) is the trick
        // that makes animating across a full-DOM-rebuild pattern work at all.
        if (pendingMoveAnims) {
            pendingMoveAnims.forEach(({ evt, toRef, from }) => {
                const toEl = resolveMoveEl(toRef, evt);
                animateCardMove(from, toEl, {
                    face: toRef?.type === 'discard' ? gameState.discard?.at(-1) : null,
                    toSeat: toEl?.classList.contains('player-meta')
                });
            });
        }
    } else if (gameState.status === "ROUND_END") {
        closeVoteKickModal();
        renderRoundEnd();
        // Each signed-in client records its OWN result for this finished round.
        // Keyed the same way as roundSeenKey so it can never double-count if
        // this snapshot handler fires again for the same round.
        const roundKey = `${roomCode}-${gameState.roundNumber}`;
        recordRoundResultForCurrentUser(roundKey);
    }
}

function renderLobby() {
    document.getElementById("lobbyCodeDisplay").innerText = gameState.code;
    const playerList = document.getElementById("lobbyPlayerList");
    const isHost = gameState.hostId === localPlayerId;
    const pids = Object.keys(gameState.players);
    const seats = pids.map(pid => {
        const p = gameState.players[pid];
        const canKick = isHost && pid !== localPlayerId;
        const avatar = buildAvatarStyle(p?.name, p?.avatarEmoji, p?.photoURL);
        return `
            <div class="seat ${p.ready ? 'is-ready' : ''}">
                <div class="avatar avatar-lg" style="${avatar.bg}">${avatar.html}</div>
                <div class="seat-name">
                    <span class="seat-name-row">${pid === gameState.hostId ? '<svg class="crown" width="14" height="14" aria-label="Host"><use href="#i-crown"/></svg>' : ''}<span class="seat-name-text">${escapeHtml(p?.name || 'Player')}</span></span>
                    <small class="seat-state">${pid === localPlayerId ? (p.ready ? "You're ready" : "You're not ready") : (p.ready ? 'Ready' : 'Not ready')}</small>
                </div>
                ${canKick ? `<button class="lobby-kick-btn seat-kick" data-pid="${escapeHtml(pid)}" title="Remove ${escapeHtml(p?.name || 'player')}" aria-label="Remove ${escapeHtml(p?.name || 'player')}"><svg width="14" height="14"><use href="#i-x"/></svg></button>` : ''}
            </div>`;
    });
    for (let i = pids.length; i < 6; i++) seats.push('<div class="seat is-open">Open seat</div>');
    playerList.innerHTML = seats.join('');
    // Wire up lobby kick buttons
    playerList.querySelectorAll('.lobby-kick-btn').forEach(btn => {
        btn.addEventListener('click', () => lobbyKickPlayer(btn.dataset.pid));
    });
    const startBtn = document.getElementById("startMatchBtn");
    if (gameState.hostId === localPlayerId) {
        startBtn.classList.remove("hidden");
        const allReady = Object.values(gameState.players).every(p => p.ready);
        const enoughPlayers = Object.keys(gameState.players).length >= 2;
        startBtn.disabled = !(allReady && enoughPlayers);
    } else {
        startBtn.classList.add("hidden");
    }

    const readyBtn = document.getElementById("readyBtn");
    const myReady = gameState.players[localPlayerId]?.ready;
    readyBtn.textContent = myReady ? 'Ready (tap to undo)' : "I'm ready";
    readyBtn.className = myReady ? 'btn btn-ok btn-lg is-on' : 'btn btn-ok btn-lg';
    const readyCount = Object.values(gameState.players).filter(p => p.ready).length;
    const total = Object.keys(gameState.players).length;
    const sub = document.querySelector('#screen-lobby .lobby-sub');
    if (sub) sub.textContent = total < 2
        ? 'Share the code. You need at least one more player.'
        : `${readyCount} of ${total} ready. ${gameState.hostId === localPlayerId ? 'Deal when everyone is ready.' : 'The host deals once everyone is ready.'}`;
}

// ==========================================
// Lobby kick — host-only, instant removal (no vote needed in the lobby)
// ==========================================
async function lobbyKickPlayer(targetPid) {
    if (gameState.hostId !== localPlayerId) return;
    if (gameState.status !== 'LOBBY') return;
    if (!gameState.players[targetPid]) return;
    const targetName = gameState.players[targetPid]?.name || 'that player';
    const confirmed = await showConfirm(
        `Remove ${targetName} from the table?`,
        'They can join again with the table code.'
    );
    if (!confirmed) return;
    if (roomActionBusy) return;
    roomActionBusy = true; setRoomActionButtonsDisabled(true);
    const refRoom = doc(db, 'rooms', roomCode);
    const expectedRound = gameState.roundNumber;
    let removed = false;
    try { removed = await runTransaction(db, async tx => {
        const snap = await tx.get(refRoom);
        if (!snap.exists()) return false;
        const data = snap.data();
        if (data.status !== 'LOBBY' || data.roundNumber !== expectedRound || data.hostId !== localPlayerId || !data.players?.[targetPid]) return false;
        const newTurnOrder = (data.turnOrder || []).filter(pid => pid !== targetPid);
        const updates = { [`players.${targetPid}`]: deleteField(), turnOrder: newTurnOrder, stateVersion: (data.stateVersion || 0) + 1 };
        if (data.hostId === targetPid && newTurnOrder.length) updates.hostId = newTurnOrder[0];
        tx.update(refRoom, updates); return true;
    }); } catch (_) { removed = false; } finally { roomActionBusy = false; setRoomActionButtonsDisabled(false); }
    if (!removed) { showToast('That player is no longer in the lobby.', 'info', 2500); return; }
    showToast(`${targetName} was removed from the lobby.`, 'info');
    playSfx('kick');
}

document.getElementById('copyCodeBtn')?.addEventListener('click', async () => {
    const code = gameState.code || roomCode;
    if (!code) return;
    try { await navigator.clipboard.writeText(code); showToast(`Copied table code ${code}`, 'success', 2000); }
    catch (_) { showToast(`Table code: ${code}`, 'info', 3000); }
});
['drawDeck', 'chat-launcher'].forEach(id => document.getElementById(id)?.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); }
}));

document.getElementById("readyBtn").addEventListener("click", async () => {
    const isReady = gameState.players[localPlayerId].ready;
    await pushState({ [`players.${localPlayerId}.ready`]: !isReady }, { status: 'LOBBY', anyVersion: true });
});

// ==========================================
// Dealing / starting a round
// ==========================================
const handTotal = cards => (cards || []).reduce((sum, c) => sum + (c?.score || 0), 0);

// End-of-round fields shared by every way a round can finish. `players` must be scored already.
function roundEndFields(players, tableWins) {
    const low = Math.min(...Object.values(players).map(p => p.score || 0));
    const wins = { ...(tableWins || {}) };
    Object.entries(players).forEach(([pid, p]) => { if ((p.score || 0) === low) wins[pid] = (wins[pid] || 0) + 1; });
    return { tableWins: wins, roundEndedAt: Date.now() + serverClockOffsetMs };
}

// Adds one to a count on the end screen, e.g. { 'roundStats.me.snaps': 3 }.
function countStat(room, pid, stat) {
    return { [`roundStats.${pid}.${stat}`]: (room.roundStats?.[pid]?.[stat] || 0) + 1 };
}

async function dealNewRound() {
    let freshDeck = createDeck();
    let updatedPlayers = { ...gameState.players };
    Object.keys(updatedPlayers).forEach(pid => {
        // Each round stands alone — clear last round's score along with
        // dealing fresh cards, so nothing stale lingers until this round ends.
        updatedPlayers[pid] = { ...updatedPlayers[pid], cards: [freshDeck.pop(), freshDeck.pop(), freshDeck.pop(), freshDeck.pop()], ready: false, score: 0, lastHandScore: null };
    });

    // Randomize the turn order once, at the start of a fresh game from the
    // lobby — so the party leader (or whoever joined first) doesn't always
    // take the first turn. dealNewRound() is also called by "Start Next
    // Round" to continue an already-running game (status is ROUND_END at
    // that point, not LOBBY); in that case we deliberately keep the SAME
    // turnOrder the game already picked, so seating stays stable for the
    // whole game rather than reshuffling every round. Only actually
    // starting a brand-new game (from LOBBY) shuffles again.
    const isFreshGame = gameState.status === 'LOBBY' || !gameState.turnOrder || gameState.turnOrder.length === 0;
    const turnOrder = isFreshGame ? shuffleArray(Object.keys(updatedPlayers)) : gameState.turnOrder;
    // Seats stay put between rounds, but who opens each round is random.
    const firstIdx = shuffleArray(turnOrder.map((_, i) => i))[0] || 0;
    // Numbers for the end screen: what each player was dealt, then counts that go up as they play.
    const roundStats = Object.fromEntries(Object.entries(updatedPlayers).map(([pid, p]) =>
        [pid, { dealt: handTotal(p.cards), turns: 0, powers: 0, snaps: 0, misses: 0 }]));

    await pushState({
        status: "PLAYING", deck: freshDeck, discard: [], discardSnapped: false, lastChanceStartedAt: null, lastChanceEndsAt: null, lastChanceClientNow: null,
        players: updatedPlayers, roundNumber: (gameState.roundNumber || 0) + 1,
        turnOrder, currentTurnIdx: firstIdx, turnPhase: 'AWAIT_DRAW', drawnCard: null,
        ability: null, dutchCalledBy: null, finalTurnsLeft: null, pendingGive: null,
        roundStats, roundStartedAt: Date.now() + serverClockOffsetMs, roundEndedAt: null,
        ...(isFreshGame ? { tableWins: {} } : {})
    }, { host: true, status: isFreshGame ? 'LOBBY' : 'ROUND_END' });
}

document.getElementById("startMatchBtn").addEventListener("click", dealNewRound);
document.getElementById("nextRoundBtn").addEventListener("click", dealNewRound);

// ==========================================
// End Game — host-only, offered alongside "Start Next Round" on the
// round-end screen. Returns everyone to the lobby for this same room
// (same code, same seated players) rather than dissolving the room or
// sending people back to the landing screen. Each round's score is
// standalone (see dealNewRound/advanceTurn), so there's no running
// scoreboard to preserve or wipe here — the last round's score just sits
// until dealNewRound resets it for whatever game starts next in this room.
// Nothing here touches per-account Firestore stats (users/{uid}.stats) —
// those are already finalized at the moment a round ends (see
// recordRoundResultForCurrentUser, hooked into the ROUND_END render branch),
// so ending the game afterward has nothing left to record or undo.
// ==========================================
async function endGame() {
    const updatedPlayers = { ...gameState.players };
    Object.keys(updatedPlayers).forEach(pid => {
        updatedPlayers[pid] = { ...updatedPlayers[pid], ready: false, cards: [] };
    });
    await pushState({
        status: "LOBBY",
        players: updatedPlayers,
        turnOrder: gameState.turnOrder || Object.keys(updatedPlayers), currentTurnIdx: 0,
        deck: [], discard: [], drawnCard: null, ability: null,
        dutchCalledBy: null, finalTurnsLeft: null, pendingGive: null,
        voteKick: deleteField()
    }, { host: true, status: 'ROUND_END' });
}

document.getElementById("endGameBtn").addEventListener("click", async () => {
    if (gameState.hostId !== localPlayerId) return;
    const confirmed = await showChoiceModal(
        'End this game?',
        "Everyone goes back to the lobby with the same table code. You can deal a fresh game from there.",
        'Back to lobby',
        'brass'
    );
    if (!confirmed) return;
    await endGame();
});

// ==========================================
// Game board rendering
// ==========================================
function activePid() {
    return gameState.turnOrder[gameState.currentTurnIdx];
}

function setInstruction(text) {
    document.getElementById("actionInstruction").innerText = text;
}

function renderGameBoard() {
    applyTips();
    const activeTurnPlayerId = activePid();
    const isMyTurn = activeTurnPlayerId === localPlayerId;
    const turnBanner = document.getElementById("gameTurnBanner");

    if (gameState.turnPhase === 'LAST_CHANCE') {
        const endsAt = gameState.lastChanceEndsAt?.toMillis?.() || ((gameState.lastChanceStartedAt?.toMillis?.() || 0) + (gameState.lastChanceDurationMs || 5000));
        const remaining = Math.max(0, endsAt - (Date.now() + serverClockOffsetMs));
        turnBanner.textContent = `Last chance to snap: ${(remaining / 1000).toFixed(1)}s`;
        turnBanner.className = 'is-urgent';
        if (lastChanceTicker) clearInterval(lastChanceTicker);
        lastChanceTicker = setInterval(() => {
            const left = Math.max(0, endsAt - (Date.now() + serverClockOffsetMs));
            turnBanner.textContent = `Last chance to snap: ${(left / 1000).toFixed(1)}s`;
            if (left <= 0 && Date.now() - lastFinalizeTry > 1000) { lastFinalizeTry = Date.now(); finalizeLastChanceRound(); }
        }, 100);
    } else if (lastChanceTicker) { clearInterval(lastChanceTicker); lastChanceTicker = null; }

    if (gameState.turnPhase === 'LAST_CHANCE') {
        // Countdown banner replaces the active-turn banner in this short window.
    } else if (isMyTurn) {
        turnBanner.textContent = gameState.dutchCalledBy ? 'Your last turn' : 'Your turn';
        turnBanner.className = 'is-mine';
    } else {
        const opposingName = gameState.players[activeTurnPlayerId]?.name || "Opponent";
        turnBanner.textContent = `${opposingName} is playing${gameState.dutchCalledBy ? ' (final turns)' : ''}`;
        turnBanner.className = '';
    }

    // Discard pile
    const discPile = document.getElementById("discardPile");
    if (gameState.discard && gameState.discard.length > 0) {
        const topCard = gameState.discard[gameState.discard.length - 1];
        const discKey = `${topCard.id}|${cardLabel(topCard)}|${!!gameState.discardSnapped}`;
        if (discPile._key !== discKey) {
            discPile._key = discKey;
            discPile.className = `stack-top playing-card ${topCard.isJoker ? 'is-joker' : ''}`;
            discPile.setAttribute('aria-label', `Discard pile, ${cardLabel(topCard)} on top`);
            discPile.innerHTML = faceCardInner(topCard) + (gameState.discardSnapped ? '<span class="snapped-marker">Snapped</span>' : '');
        }
    } else if (discPile._key !== 'empty') {
        discPile._key = 'empty';
        discPile.className = 'stack-top is-empty';
        discPile.innerHTML = 'Empty';
    }

    // Draw deck — show drawn card if we have one and it's our turn
    const drawDeckEl = document.getElementById("drawDeck");
    const drawnCardArea = document.getElementById("drawnCardArea");
    const discardDrawnBtn = document.getElementById("discardDrawnBtn");
    const discardDrawnNABtn = document.getElementById("discardDrawnNoAbilityBtn");

    if (isMyTurn && gameState.turnPhase === 'AWAIT_DECISION' && gameState.drawnCard) {
        const c = gameState.drawnCard.card;
        const abilityType = isSpecial(c);
        const hasAbility = !!abilityType && gameState.drawnCard.source === 'deck';

        drawnCardArea.classList.add('visible');
        const drawnEl = document.getElementById('drawnCardDisplay');
        if (drawnEl._key !== c.id) { drawnEl._key = c.id; drawnEl.innerHTML = renderFaceCard(c, 'drawn-card-display'); }

        if (hasAbility) {
            discardDrawnBtn.classList.remove('hidden');
            discardDrawnBtn.textContent = `Discard and ${ABILITY_CONFIG[abilityType]?.verb || 'use power'}`;
            discardDrawnNABtn.classList.remove('hidden');
            discardDrawnNABtn.textContent = 'Just discard';
        } else if (gameState.drawnCard.source === 'deck') {
            discardDrawnBtn.classList.add('hidden');
            discardDrawnNABtn.classList.remove('hidden');
            discardDrawnNABtn.textContent = 'Discard it';
        } else {
            discardDrawnBtn.classList.add('hidden');
            discardDrawnNABtn.classList.add('hidden');
        }

    } else {
        drawnCardArea.classList.remove('visible');
        document.getElementById('drawnCardDisplay')._key = null;
        discardDrawnBtn.classList.add('hidden');
        discardDrawnNABtn.classList.add('hidden');
    }

    const dutchBtn = document.getElementById("callDutchBtn");
    // A player can call Dutch as long as they have at least 1 card.
    // If they have 0 cards they must draw from the deck instead.
    const myCardsForDutch = gameState.players[localPlayerId]?.cards || [];
    const hasNoCards = myCardsForDutch.every(c => c === null || c === undefined);
    dutchBtn.disabled = !(isMyTurn && gameState.turnPhase === 'AWAIT_DRAW' && !gameState.dutchCalledBy && !hasNoCards);
    dutchBtn.title = hasNoCards ? "Your hand is empty: draw a card first." : gameState.dutchCalledBy ? "Dutch has already been called" : "End the round: everyone else gets one last turn";

    // Vote-kick button: available to anyone, any time mid-game (not gated to
    // your own turn, unlike Dutch), as long as no vote is already running
    // and there are enough players left that a kick wouldn't break the game.
    const voteKickBtn = document.getElementById("vote-kick-btn");
    const voteInProgress = gameState.voteKick && !gameState.voteKick.resolved;
    const enoughToKick = Object.keys(gameState.players).length > MIN_PLAYERS_TO_REMAIN;
    voteKickBtn.disabled = voteInProgress || !enoughToKick;
    voteKickBtn.title = voteInProgress
        ? "A kick vote is already in progress"
        : !enoughToKick
            ? `Need more than ${MIN_PLAYERS_TO_REMAIN} players to start a kick vote`
            : "Vote to remove a player";

    // Ability panel
    const activeAbility = gameState.turnPhase === 'AWAIT_ABILITY' && gameState.ability;
    const isAbilityPhase = isMyTurn && activeAbility;
    if (isAbilityPhase) {
        const a = gameState.ability;
        showAbilityPanel(a.type, a.step || 1);

    } else {
        hideAbilityPanel();
    }

    // Power in play and questions: along the table edge and beside the piles, never over cards.
    renderInlineAsk();
    renderPowerBar();

    // Instruction text
    const topCard = gameState.discard?.[gameState.discard.length - 1];
    const canSnap = topCard && gameState.status === 'PLAYING' && !gameState.pendingGive && !gameState.discardSnapped;

    if (gameState.pendingGive && gameState.pendingGive.fromPid === localPlayerId) {
        setInstruction(`Pick one of your cards to hand to ${gameState.players[gameState.pendingGive.toPid]?.name || 'them'}.`);
    } else if (initialPeekIdxsRemaining.length > 0) {
        setInstruction(`Press and hold your card ${initialPeekIdxsRemaining[0] + 1} to peek. Remember it.`);
    } else if (isMyTurn && gameState.turnPhase === 'AWAIT_DRAW' && !(gameState.players[localPlayerId]?.cards || []).some(Boolean)) {
        setInstruction('Your hand is empty: draw a card to look at and keep.');
    } else if (gameState.turnPhase === 'LAST_CHANCE') {
        setInstruction('Last chance: snap a matching card before the cards go face up.');
    } else if (isMyTurn && gameState.turnPhase === 'AWAIT_DRAW') {
        setInstruction(gameState.dutchCalledBy ? "Your last turn: draw from the pile or take the top discard." : "Draw from the pile or take the top discard. Or knock to call Dutch.");
    } else if (isMyTurn && gameState.turnPhase === 'AWAIT_DECISION') {
        setInstruction(gameState.drawnCard?.source === 'deck'
            ? "Tap one of your cards to swap it for this one, or discard it."
            : "Tap one of your cards to swap it for this one.");
    } else if (isAbilityPhase) {
        setInstruction(abilityInstructionText());
    } else {
        setInstruction(gameState.discardSnapped ? "This discard has been snapped. Wait for the next one." : "Know a card that matches the discard? Tap it to snap, from any hand.");
    }

    // Seat everyone like a long table (the user's sketch): two seats on each
    // long side, one at each end, you on the bottom side. Turns pass
    // clockwise, so from your chair the next player sits to your left, the
    // order runs up the left, across the top, down the right and back to you.
    const SEATS = ['tl', 'tc', 'tr', 'l', 'r', 'bl', 'bc', 'br'];
    const seated = {}; // seat -> element; only seats that changed are touched
    const seatOrder = (gameState.turnOrder && gameState.turnOrder.length)
        ? gameState.turnOrder
        : Object.keys(gameState.players);
    const heroIdx = seatOrder.indexOf(localPlayerId);
    const rotated = heroIdx >= 0 ? [...seatOrder.slice(heroIdx + 1), ...seatOrder.slice(0, heroIdx)] : seatOrder;
    const opponents = rotated.filter(pid => pid !== localPlayerId && gameState.players[pid]);
    const total = opponents.length + 1;
    // Hero seat first, then the clockwise seats for everyone else.
    const LAYOUTS = {
        2: ['bc', 'tc'],
        3: ['bc', 'l', 'r'],
        4: ['bl', 'tl', 'tr', 'br'],
        5: ['bc', 'l', 'tl', 'tr', 'r'],
        6: ['bl', 'l', 'tl', 'tr', 'r', 'br']
    };
    const layout = LAYOUTS[Math.min(6, Math.max(2, total))];
    const tableRootEl = document.getElementById('table-root');
    if (tableRootEl) tableRootEl.dataset.players = String(Math.min(6, Math.max(2, total)));
    opponents.forEach((pid, i) => {
        const pos = layout[i + 1] || 'tc';
        const zone = pos === 'l' || pos === 'r' ? `side-${pos}` : (pos.startsWith('t') ? 'top' : 'bottom');
        seated[pos] = updateSeat(gameState.players[pid], pid, false, zone, pos.endsWith('c') ? 5 : 3);
    });

    const heroObj = gameState.players[localPlayerId];
    if (heroObj) {
        seated[layout[0]] = updateSeat(heroObj, localPlayerId, true, 'hero', layout[0] === 'bc' ? 5 : 3);
    }
    // How wide the longest corner hand and your own hand are, for the table's sizing.
    const colsAt = k => Math.max(2, Number(seated[k]?.style.getPropertyValue('--vis')) || 2);
    if (tableRootEl) {
        const c = Math.max(...['tl', 'tr', 'bl', 'br'].map(colsAt)), hc = colsAt(layout[0]);
        if (tableRootEl._fit !== `${c}/${hc}`) { tableRootEl._fit = `${c}/${hc}`; tableRootEl.style.setProperty('--c', c); tableRootEl.style.setProperty('--hc', hc); }
    }
    SEATS.forEach(k => {
        const slot = document.getElementById(`seat-${k}`);
        if (!slot) return;
        const want = seated[k] || null;
        if (slot.firstElementChild === want && slot.childNodes.length === (want ? 1 : 0)) return;
        if (want) slot.replaceChildren(want); else slot.replaceChildren();
    });
}

function abilityInstructionText() {
    const a = gameState.ability;
    if (!a) return "";
    const cfg = ABILITY_CONFIG[a.type];
    if (cfg) return cfg.steps[(a.step || 1) - 1] || cfg.steps[0];
    return "";
}

function isRevealed(pid, idx) {
    const r = revealed[`${pid}-${idx}`];
    if (!r) return null;
    if (Date.now() > r.until) return null;
    // The card in that slot has been swapped or snapped since we looked.
    const now = gameState.players?.[pid]?.cards?.[idx];
    if (r.card?.id && now?.id !== r.card.id) return null;
    return r.card;
}

function reveal(pid, idx, card, ms = NOTIFY_MS) {
    revealed[`${pid}-${idx}`] = { card, until: Date.now() + ms, at: Date.now() };
    renderGameBoard();
    setRoomTimeout(() => { renderGameBoard(); }, ms + 50);
}

// ---------- Seats ----------
// Every seat and card keeps its own element for the whole round and is changed
// in place. Rebuilding them on each update used to cut flips short, restart
// glows, and swallow taps that started on a card that no longer existed.
const seatEls = new Map();
function clearSeats() { seatEls.forEach(el => el.remove()); seatEls.clear(); }

function seatElement(pid) {
    let root = seatEls.get(pid);
    if (root) return root;
    root = document.createElement('div');
    root.dataset.seat = pid;
    root.innerHTML = '<div class="player-meta"></div><div class="hand-grid"></div>';
    const cardFrom = e => { const el = e.target.closest('.game-card'); return el && root.contains(el) ? el : null; };
    const idxOf = el => Number(el.dataset.cidx);
    root.addEventListener('pointerdown', (event) => {
        const el = cardFrom(event);
        suppressClickKey = null;
        if (!el || event.button > 0) return;
        const idx = idxOf(el);
        const card = gameState.players[pid]?.cards?.[idx];
        // Only cards you are allowed to look at right now: the next opening-peek
        // card, your own card for a 7/8, an opponent's card for a 9/10.
        const abilityPeek = activePid() === localPlayerId && gameState.turnPhase === 'AWAIT_ABILITY' && !gameState.pendingGive &&
            ((gameState.ability?.type === '78' && pid === localPlayerId) || (gameState.ability?.type === '910' && pid !== localPlayerId));
        const openingPeek = pid === localPlayerId && initialPeekIdxsRemaining[0] === idx && !gameState.pendingGive;
        if (!card || !(abilityPeek || openingPeek)) return;
        const key = `${pid}-${idx}`;
        heldPeekKey = key; suppressClickKey = key; heldPeekVisible = true;
        handleCardInteraction(pid, idx); // shows the card at once, saves in the background
        if (revealed[key]) { revealed[key] = { ...revealed[key], until: Date.now() + 8000, held: true }; renderGameBoard(); }
    });
    root.addEventListener('click', (event) => {
        const el = cardFrom(event);
        if (!el) return;
        const key = `${pid}-${idxOf(el)}`;
        if (suppressClickKey === key) { suppressClickKey = null; return; }
        handleCardInteraction(pid, idxOf(el));
    });
    root.addEventListener('keydown', (event) => {
        const el = cardFrom(event);
        if (el && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); handleCardInteraction(pid, idxOf(el)); }
    });
    // A long press peeks; it must not open the browser's own menu.
    root.addEventListener('contextmenu', (event) => { if (cardFrom(event)) event.preventDefault(); });
    seatEls.set(pid, root);
    const grid = root.querySelector('.hand-grid');
    grid.addEventListener('scroll', () => updateHandNav(root), { passive: true });
    grid.addEventListener('wheel', (event) => {
        if (!root.classList.contains('scrolls') || root.classList.contains('seat-side') || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        event.preventDefault();
        grid.scrollBy({ left: Math.sign(event.deltaY) * grid.clientWidth * .5, behavior: 'smooth' });
    }, { passive: false });
    root.addEventListener('click', (event) => {
        const more = event.target.closest('.hand-more');
        if (!more) return;
        const by = Number(more.dataset.dir), opts = { behavior: reducedMotion() ? 'instant' : 'smooth' };
        if (root.classList.contains('seat-side')) grid.scrollBy({ top: by * (grid.clientHeight - 28), ...opts });
        else grid.scrollBy({ left: by * (grid.clientWidth - 28), ...opts });
    });
    return root;
}

// The arrows by a player's name: how many of their cards are scrolled out of sight each way.
function updateHandNav(root) {
    const grid = root.querySelector('.hand-grid');
    let before = 0, after = 0;
    if (root.classList.contains('scrolls')) {
        const side = root.classList.contains('seat-side');
        const start = side ? grid.scrollTop : grid.scrollLeft, size = side ? grid.clientHeight : grid.clientWidth;
        [...grid.children].forEach(el => {
            const mid = side ? el.offsetTop + el.offsetHeight / 2 : el.offsetLeft + el.offsetWidth / 2;
            if (mid < start) before++; else if (mid > start + size) after++;
        });
    }
    root.querySelectorAll('.hand-more').forEach(btn => {
        const n = btn.dataset.dir === '1' ? after : before;
        btn.hidden = !n;
        btn.querySelector('b').textContent = n;
        btn.setAttribute('aria-label', `Show ${n} more card${n === 1 ? '' : 's'}`);
    });
}

// Scrolls a hand so this card can be seen (a card that is about to move or light up).
function bringCardIntoView(el) {
    const root = el?.closest?.('.scrolls');
    if (!root) return;
    const grid = el.parentElement, pad = 14;
    if (root.classList.contains('seat-side')) {
        if (el.offsetTop < grid.scrollTop) grid.scrollTo({ top: el.offsetTop - pad, behavior: 'instant' });
        else if (el.offsetTop + el.offsetHeight > grid.scrollTop + grid.clientHeight) grid.scrollTo({ top: el.offsetTop + el.offsetHeight + pad - grid.clientHeight, behavior: 'instant' });
    } else if (el.offsetLeft < grid.scrollLeft) grid.scrollTo({ left: el.offsetLeft - pad, behavior: 'instant' });
    else if (el.offsetLeft + el.offsetWidth > grid.scrollLeft + grid.clientWidth) grid.scrollTo({ left: el.offsetLeft + el.offsetWidth + pad - grid.clientWidth, behavior: 'instant' });
}

// Shows `want` on a card element. A change between face down and face up turns
// the card over; everything else just swaps classes.
function paintCard(el, want) {
    el._want = want;
    if (el._flipping) return; // the turn in progress picks the latest up at its midpoint
    const show = () => {
        const w = el._want;
        if (el._shown !== w.key) { el._shown = w.key; el.innerHTML = w.inner; }
        const cls = `game-card ${w.base} ${w.extra}`.replace(/\s+/g, ' ').trim();
        if (el._cls !== cls) { el._cls = cls; el.className = cls; }
    };
    const was = el._shown;
    const flips = was && was !== want.key && was !== 'empty' && want.key !== 'empty' && was[0] !== want.key[0];
    if (!flips || reducedMotion() || document.hidden || !el.isConnected) { show(); return; }
    el._flipping = true;
    const done = () => { el._flipping = false; paintCard(el, el._want); };
    const out = el.animate([
        { transform: 'perspective(800px) rotateY(0) scale(1)' },
        { transform: 'perspective(800px) rotateY(90deg) scale(1.06)' }
    ], { duration: 130, easing: 'ease-in', fill: 'forwards' });
    out.finished.catch(() => {}).then(() => {
        show();
        const back = el.animate([
            { transform: 'perspective(800px) rotateY(-90deg) scale(1.06)' },
            { transform: 'perspective(800px) rotateY(0) scale(1)' }
        ], { duration: 170, easing: 'cubic-bezier(.2,.7,.3,1)' });
        out.cancel();
        back.finished.then(done, done);
    });
}

function updateSeat(player, pid, isHero, zone = 'top', vis = 3) {
    const root = seatElement(pid);
    const isMyTurn = activePid() === localPlayerId;
    const isPendingGiveFrom = gameState.pendingGive?.fromPid === localPlayerId;
    const isPendingGiveTo = gameState.pendingGive?.toPid === pid;
    const isAbilityPhase = isMyTurn && gameState.turnPhase === 'AWAIT_ABILITY' && gameState.ability;
    const isActiveTurn = activePid() === pid;
    const isSide = zone.startsWith('side');
    const away = isAway(pid);
    const count = player.cards.length;

    const rootCls = [isHero ? 'hero-zone' : 'opp-zone',
        gameState.discardSnapped && 'snap-locked', isActiveTurn && 'active-turn', away && 'is-away',
        isSide && `seat-side ${zone === 'side-r' ? 'seat-r' : 'seat-l'}`, zone === 'bottom' && 'seat-bottom',
        count > 4 && 'many', Math.ceil(count / 2) > vis && 'scrolls'].filter(Boolean).join(' ');
    if (root.className !== rootCls) root.className = rootCls;
    const half = Math.max(2, Math.ceil(count / 2));
    if (root._half !== half) { root._half = half; root.style.setProperty('--cols', half); root.style.setProperty('--vis', Math.min(half, vis)); }
    const dealDelay = `${Math.max(0, (gameState.turnOrder || []).indexOf(pid)) * 150}ms`;
    if (root._dealDelay !== dealDelay) { root._dealDelay = dealDelay; root.style.setProperty('--deal-seat-delay', dealDelay); }

    const avatar = buildAvatarStyle(player.name, player.avatarEmoji, player.photoURL);
    const more = (dir, path) => `<button type="button" class="hand-more" data-dir="${dir}" hidden>${dir < 0 ? path + '<b></b>' : '<b></b>' + path}</button>`;
    const metaHtml = `${more(-1, '<svg viewBox="0 0 12 12"><path d="M8 1.5 3.5 6 8 10.5"/></svg>')}
            ${isActiveTurn ? '<span class="turn-dot"></span>' : `<span class="seat-avatar" style="${avatar.bg}">${avatar.html}</span>`}
            <span class="player-name">${escapeHtml(player.name || 'Player')}</span>
            ${isHero ? '<span class="status-badge is-you">You</span>' : ''}
            ${away ? '<span class="status-badge is-waiting">Away</span>' : ''}
            ${gameState.dutchCalledBy === pid ? '<span class="status-badge is-dutch">Knocked</span>' : ''}
            ${isPendingGiveTo ? '<span class="status-badge is-receiving">Receiving</span>' : ''}
            ${Number(player.score) ? `<span class="score-chip">${Number(player.score)} pts</span>` : ''}${more(1, '<svg viewBox="0 0 12 12"><path d="M4 1.5 8.5 6 4 10.5"/></svg>')}`;
    if (root._meta !== metaHtml) { root._meta = metaHtml; root.querySelector('.player-meta').innerHTML = metaHtml; }

    const grid = root.querySelector('.hand-grid');
    while (grid.children.length > count) grid.lastElementChild.remove();
    player.cards.forEach((card, idx) => {
        let el = grid.children[idx];
        if (!el) {
            el = document.createElement('div');
            el.dataset.pid = pid; el.dataset.cidx = idx;
            el.style.setProperty('--deal-slot-delay', `${idx * 70}ms`);
            // 1 to 4 sit two by two; later cards fill new columns to the right.
            if (idx > 3) { el.style.setProperty('--gc', (idx >> 1) + 1); el.style.setProperty('--gr', (idx % 2) + 1); }
            else { el.style.setProperty('--gc', (idx % 2) + 1); el.style.setProperty('--gr', (idx >> 1) + 1); }
            el.setAttribute('role', 'button');
            grid.appendChild(el);
        }
        const seen = card ? isRevealed(pid, idx) : null;

        let abilityClass = '';
        if (isAbilityPhase && gameState.ability && !inlineAsk) {
            const a = gameState.ability;
            if (a.type === '78' && pid === localPlayerId) abilityClass = 'ability-own-target';
            if (a.type === '910' && pid !== localPlayerId) abilityClass = 'ability-opp-target';
            if (a.type === 'jq') {
                if (a.step === 1 && pid === localPlayerId) abilityClass = 'ability-own-target';
                if (a.step === 2 && pid !== localPlayerId) abilityClass = 'ability-opp-target';
                if (a.step === 2 && pid === localPlayerId && a.ownIdx === idx) abilityClass = 'ability-selected';
            }
            if (a.type === 'k') {
                if (a.step === 1) {
                    // Any card is a valid first pick — colour by whose board
                    // it's on so it's clear both yours and opponents' cards
                    // are equally clickable, not just opponents'.
                    abilityClass = pid === localPlayerId ? 'ability-own-target' : 'ability-opp-target';
                } else if (a.step === 2 && a.first) {
                    const isFirstSlot = a.first.pid === pid && a.first.idx === idx;
                    const bothWouldBeOwn = a.first.pid === localPlayerId && pid === localPlayerId;
                    if (isFirstSlot) abilityClass = 'ability-selected';
                    else if (!bothWouldBeOwn) abilityClass = pid === localPlayerId ? 'ability-own-target' : 'ability-opp-target';
                } else if (a.step === 3) {
                    // Free-pick step 3: all cards are valid targets
                    abilityClass = pid === localPlayerId ? 'ability-own-target' : 'ability-opp-target';
                } else if (a.step === 4 && a.swapFirst) {
                    const isSwapFirstSlot = a.swapFirst.pid === pid && a.swapFirst.idx === idx;
                    if (isSwapFirstSlot) abilityClass = 'ability-selected';
                    else abilityClass = pid === localPlayerId ? 'ability-own-target' : 'ability-opp-target';
                }
            }
        }
        if (isPendingGiveFrom && pid === localPlayerId) abilityClass = 'ability-own-target';

        const hl = isHighlighted(pid, idx) ? 'highlight-glow' : '';
        if (hl && !el._lit) bringCardIntoView(el);
        el._lit = !!hl;
        const heldClass = revealed[`${pid}-${idx}`]?.held ? 'peek-held' : '';
        const publiclyLifted = publicLiftActionId === gameState.lastAction?.id && Date.now() < publicLiftUntil && (gameState.lastAction?.slots || []).some(slot => slot.pid === pid && slot.idx === idx);
        const snapping = snapPendingKey === `${pid}-${idx}` ? 'is-snapping' : '';
        const chosen = inlineAsk?.slots?.some(slot => slot.pid === pid && slot.idx === idx) ? 'ability-selected' : '';
        const extra = `${chosen || abilityClass} ${hl} ${heldClass} ${snapping} ${publiclyLifted ? 'public-peek-lift' : ''}`;
        const slotNo = `<div class="card-slot-number">${idx + 1}</div>`;
        // The first letter of the key says which side is up: e(mpty), f(ace) or b(ack).
        if (!card) paintCard(el, { key: 'empty', base: 'is-empty', extra: hl, inner: slotNo });
        else if (seen) paintCard(el, { key: `face:${seen.id || cardLabel(seen)}`, base: `playing-card ${seen.isJoker ? 'is-joker' : ''}`, extra, inner: faceCardInner(seen) + slotNo });
        else { const skin = skinClassFor(player); paintCard(el, { key: 'back', base: `card-back ${skin}`, extra, inner: slotNo }); }
        const label = `${player.name || 'Player'} card ${idx + 1}${card ? (seen ? `, showing ${cardLabel(seen)}` : ', face down') : ', empty slot'}`;
        if (el._label !== label) { el._label = label; el.setAttribute('aria-label', label); el.tabIndex = card ? 0 : -1; }
    });
    requestAnimationFrame(() => updateHandNav(root));
    return root;
}

document.addEventListener('pointerup', releaseHeldPeek, true);
document.addEventListener('pointercancel', releaseHeldPeek, true);
function releaseHeldPeek() {
    if (!heldPeekKey) return;
    const key = heldPeekKey;
    const peek = revealed[key];
    const shouldRender = heldPeekVisible && peek?.held;
    if (heldPeekTimer) { clearTimeout(heldPeekTimer); heldPeekTimer = null; }
    if (peek?.held) {
        peek.held = false;
        peek.until = Math.max(peek.until, Date.now() + 3000);
        setRoomTimeout(() => renderGameBoard(), peek.until - Date.now() + 50);
    }
    heldPeekKey = null;
    heldPeekVisible = false;
    if (shouldRender && gameState.status === 'PLAYING') renderGameBoard();
}

// ==========================================
// Draw / Discard pile interactions
// ==========================================

// When the draw deck runs out, the discard pile (minus its top card, which
// must stay face-up and in play) is shuffled and becomes the new deck.
// Returns { card, deck, discard } on success, or null if there's truly
// nowhere left to draw from (deck empty AND discard has 0-1 cards).
function reshuffleDiscardIntoDeckIfNeeded(deck, discard, { silent = false } = {}) {
    if (deck.length > 0) return { deck, discard };
    if (!discard || discard.length <= 1) return null; // nothing to reshuffle (need to keep the top card)
    const topCard = discard[discard.length - 1];
    const rest = discard.slice(0, -1);
    const reshuffled = shuffleArray(rest);
    // Not shown when called from inside attemptSnap's transaction — that
    // callback can be retried by the SDK on contention, which would fire
    // this toast more than once for what the player experiences as a
    // single click.
    if (!silent) showToast("Deck empty. The discard pile was shuffled in.", 'info', NOTIFY_MS);
    return { deck: reshuffled, discard: [topCard] };
}

// Draws one card from the deck, reshuffling the discard pile in first if the
// deck is empty. Used both for a normal turn draw and for snap penalty cards.
// Returns { card, deck, discard } or null if there are no cards anywhere.
async function drawCardReplenishingIfNeeded() {
    let deck = [...(gameState.deck || [])];
    let discard = [...(gameState.discard || [])];
    const replenished = reshuffleDiscardIntoDeckIfNeeded(deck, discard);
    if (!replenished) {
        showToast("No cards left to draw. Deck and discard are both empty!", 'warning');
        return null;
    }
    deck = replenished.deck;
    discard = replenished.discard;
    const card = deck.pop();
    return { card, deck, discard };
}

document.getElementById("drawDeck").addEventListener("click", async () => {
    if (gameState.status !== 'PLAYING') return;
    if (activePid() !== localPlayerId) return;
    if (gameState.turnPhase !== 'AWAIT_DRAW') return;
    if (initialPeekIdxsRemaining.length > 0) { showToast("Peek at your cards 3 and 4 first.", 'warning'); return; }
    const myHand = gameState.players[localPlayerId]?.cards || [];
    if (!myHand.some(Boolean)) {
        showToast('Your hand is empty: draw a card to look at and keep.', 'info', 3500);
        await drawForEmptyHand();
        return;
    }

    const drawn = await drawCardReplenishingIfNeeded();
    if (!drawn) return;
    playSfx('cardDraw');
    const myName = gameState.players[localPlayerId]?.name || 'A player';
    await pushState({ deck: drawn.deck, discard: drawn.discard, drawnCard: { card: drawn.card, source: 'deck', ownerPid: localPlayerId }, turnPhase: 'AWAIT_DECISION',
        lastEvent: makeEvent(`${myName} drew a card.`, null, null, [], [{ from: { type: 'deck' }, to: { type: 'drawn' } }]) }, { status: 'PLAYING', phase: 'AWAIT_DRAW', turn: true });
});

document.getElementById("discardPile").addEventListener("click", async () => {
    if (gameState.status !== 'PLAYING') return;
    if (activePid() !== localPlayerId) return;
    if (gameState.turnPhase !== 'AWAIT_DRAW') return;
    if (initialPeekIdxsRemaining.length > 0) { showToast("Peek at your cards 3 and 4 first.", 'warning'); return; }
    if (!gameState.discard || gameState.discard.length === 0) { showToast("The discard pile is empty!", 'warning'); return; }

    const freshDiscard = [...gameState.discard];
    const card = freshDiscard.pop();
    playSfx('cardDraw');
    const myName = gameState.players[localPlayerId]?.name || 'A player';
    await pushState({ discard: freshDiscard, drawnCard: { card, source: 'discard', ownerPid: localPlayerId }, turnPhase: 'AWAIT_DECISION',
        lastEvent: makeEvent(`${myName} picked up the top discard.`, null, null, [], [{ from: { type: 'discard' }, to: { type: 'drawn' } }]) }, { status: 'PLAYING', phase: 'AWAIT_DRAW', turn: true });
});

// Discard with ability
document.getElementById("discardDrawnBtn").addEventListener("click", async () => {
    if (activePid() !== localPlayerId) return;
    playSfx('ability');
    playSfx('cardPlace');
    if (gameState.turnPhase !== 'AWAIT_DECISION' || !gameState.drawnCard || gameState.drawnCard.source !== 'deck') return;
    const card = gameState.drawnCard.card;
    const newDiscard = [...gameState.discard, card];
    const abilityType = isSpecial(card);
    const myName = gameState.players[localPlayerId]?.name || 'A player';
    const discardMoveEvent = makeEvent(`${myName} discarded their drawn card.`, null, null, [], [
        { from: { type: 'deck' }, to: { type: 'discard' } }
    ]);
    if (abilityType && !abilityHasLegalTarget(abilityType)) {
        // No legal card anywhere to resolve this ability against — skip it
        // gracefully right now rather than entering AWAIT_ABILITY with no
        // clickable card able to ever get us back out of it.
        showToast("No legal target for that ability. It's skipped.", 'info', NOTIFY_MS);
        await advanceTurn({
            discard: newDiscard, drawnCard: null,
            lastEvent: makeEvent(`${myName}'s ${ABILITY_CONFIG[abilityType]?.title || 'ability'} was skipped. No legal target was available.`)
        });
    } else if (abilityType) {
        await pushState({
            discard: newDiscard, drawnCard: null,
            turnPhase: 'AWAIT_ABILITY',
            ability: { type: abilityType, step: 1, ownIdx: null, oppPid: null, oppIdx: null, first: null, second: null },
            lastEvent: discardMoveEvent
        });
    } else {
        await advanceTurn({ discard: newDiscard, drawnCard: null, lastEvent: discardMoveEvent });
    }
});

// Discard without ability (or non-special card discard)
document.getElementById("discardDrawnNoAbilityBtn").addEventListener("click", async () => {
    if (activePid() !== localPlayerId) return;
    playSfx('cardPlace');
    if (gameState.turnPhase !== 'AWAIT_DECISION' || !gameState.drawnCard || gameState.drawnCard.source !== 'deck') return;
    const card = gameState.drawnCard.card;
    const newDiscard = [...gameState.discard, card];
    const myName = gameState.players[localPlayerId]?.name || 'A player';
    await advanceTurn({
        discard: newDiscard, drawnCard: null,
        lastEvent: makeEvent(`${myName} discarded their drawn card.`, null, null, [], [
            { from: { type: 'deck' }, to: { type: 'discard' } }
        ])
    });
});

// ==========================================
// Call Dutch
// ==========================================
document.getElementById("callDutchBtn").addEventListener("click", async () => {
    if (activePid() !== localPlayerId) return;
    if (gameState.turnPhase !== 'AWAIT_DRAW' || gameState.dutchCalledBy) return;
    const myCards = gameState.players[localPlayerId]?.cards || [];
    if (myCards.every(c => c === null || c === undefined)) {
        showToast("You have no cards. Draw a card from the deck first!", 'warning', NOTIFY_MS);
        return;
    }
    if (inlineAsk) return;
    const confirmed = await askOnTable('Call Dutch? Everyone else gets one last turn.', [
        { value: 'yes', label: 'Yes, call Dutch', tone: 'brass' },
        { value: '', label: 'Not now', tone: 'quiet' }
    ], () => activePid() === localPlayerId && gameState.turnPhase === 'AWAIT_DRAW' && !gameState.dutchCalledBy);
    if (!confirmed) return;
    await advanceTurn({ dutchCalledBy: localPlayerId, finalTurnsLeft: Object.keys(gameState.players).length - 1,
        lastEvent: makeEvent(`${gameState.players[localPlayerId]?.name || 'A player'} called Dutch!`) });
});

// ==========================================
// Vote-to-Kick
// ==========================================
// Data shape, stored at gameState.voteKick:
//   {
//     targetPid, initiatorPid, startedAt, deadline,
//     votes: { [voterPid]: 'yes' | 'no' },   // never includes targetPid
//     threshold,                              // yes-votes needed, frozen at creation time
//     eligibleVoterCount,                     // frozen at creation time, for an accurate live tally display
//     resolved: bool                          // true once the host has applied the outcome — guards against double-resolution
//   }
//
// The initiator's own vote is pre-filled as 'yes' so they never have to
// re-vote on a request they just made, but it's a normal vote entry like
// anyone else's — they CAN change it in the modal like everyone else, it's
// just pre-set rather than locked.
//
// Resolution (applying the kick, or closing out a failed vote) is done by
// the host's client only, mirroring how round-end advancement already
// works in this codebase (host-gated via gameState.hostId) — this avoids two
// different players' browsers both trying to apply the outcome at once.

document.getElementById("vote-kick-btn").addEventListener("click", () => {
    if (gameState.status !== 'PLAYING') {
        showToast("Vote-kick is only available during an active game.", 'warning');
        return;
    }
    if (gameState.voteKick && !gameState.voteKick.resolved) {
        showToast("A kick vote is already in progress.", 'warning');
        return;
    }
    const eligibleTargets = Object.keys(gameState.players).filter(pid => pid !== localPlayerId);
    if (eligibleTargets.length === 0) {
        showToast("There's nobody else to vote to kick.", 'warning');
        return;
    }
    if (Object.keys(gameState.players).length <= MIN_PLAYERS_TO_REMAIN) {
        showToast(`Can't kick. The game needs at least ${MIN_PLAYERS_TO_REMAIN} players.`, 'warning');
        return;
    }
    openTargetPickerModal();
});

function openTargetPickerModal() {
    const targets = Object.keys(gameState.players).filter(pid => pid !== localPlayerId);
    const overlay = openDialog({
        title: 'Vote to remove a player',
        text: `Pick who to put to a vote. Everyone else gets ${Math.round(VOTE_KICK_DURATION_MS / 1000)} seconds to vote.`,
        bodyHtml: `<div id="vk-target-list" class="rule-rows" style="margin-top:16px"></div>
            <div class="dlg-actions">
                <button class="vk-cancel-btn btn btn-quiet">Cancel</button>
                <button class="vk-submit-btn btn btn-danger" disabled>Start vote</button>
            </div>`
    });

    let selectedPid = null;
    const list = overlay.querySelector('#vk-target-list');
    const submitBtn = overlay.querySelector('.vk-submit-btn');
    targets.forEach(pid => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'vk-target-row lb-row';
        row.style.width = '100%';
        row.textContent = gameState.players[pid]?.name || 'Unknown player';
        row.addEventListener('click', () => {
            selectedPid = pid;
            list.querySelectorAll('.vk-target-row').forEach(r => r.classList.remove('is-me'));
            row.classList.add('is-me');
            submitBtn.disabled = false;
        });
        list.appendChild(row);
    });

    overlay.querySelector('.vk-cancel-btn').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    submitBtn.addEventListener('click', async () => {
        if (!selectedPid) return;
        overlay.remove();
        await startVoteKick(selectedPid);
    });
}

async function startVoteKick(targetPid) {
    const eligibleVoterCount = Object.keys(gameState.players).length - 1; // everyone except the target
    const threshold = Math.floor(eligibleVoterCount * VOTE_KICK_THRESHOLD_RATIO) + 1; // strict majority
    const now = Date.now();
    const voteKick = {
        targetPid,
        initiatorPid: localPlayerId,
        startedAt: now,
        deadline: now + VOTE_KICK_DURATION_MS,
        votes: { [localPlayerId]: 'yes' }, // initiator auto-counted as yes, but can still change it below
        threshold,
        eligibleVoterCount,
        resolved: false
    };
    await pushState({
        voteKick,
        lastEvent: makeEvent(`${gameState.players[localPlayerId]?.name || 'A player'} started a vote to kick ${gameState.players[targetPid]?.name || 'a player'}.`)
    }, { targetPid, status: gameState.status });
}

async function castVoteKickBallot(choice) {
    if (!gameState.voteKick || gameState.voteKick.resolved) return;
    if (localPlayerId === gameState.voteKick.targetPid) return; // the target doesn't get a vote
    await pushState({ [`voteKick.votes.${localPlayerId}`]: choice }, { voteSession: true, status: 'PLAYING', anyVersion: true });
}

// Renders (or re-renders) the live vote modal for everyone — including the
// initiator, per the spec, so the whole room watches the same tally update
// in real time. Re-render happens every time gameState changes (driven from
// the main render loop below), NOT on a separate timer, so the tally is
// always exactly what's in Firestore; only the countdown digits tick locally.
function renderVoteKickModal() {
    const vk = gameState.voteKick;
    if (!vk || vk.resolved) {
        closeVoteKickModal();
        return;
    }

    let overlay = document.getElementById('vote-kick-modal-overlay');
    const isNewSession = voteKickModalShownForId !== vk.startedAt;
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'vote-kick-modal-overlay';
        overlay.className = 'dlg-backdrop';
        document.body.appendChild(overlay);
    }
    if (isNewSession) {
        voteKickModalShownForId = vk.startedAt;
    }

    const targetName = gameState.players[vk.targetPid]?.name || 'this player';
    const initiatorName = gameState.players[vk.initiatorPid]?.name || 'A player';
    const isTarget = localPlayerId === vk.targetPid;
    const myVote = vk.votes?.[localPlayerId] || null;
    const yesCount = Object.values(vk.votes || {}).filter(v => v === 'yes').length;
    const noCount = Object.values(vk.votes || {}).filter(v => v === 'no').length;
    const votedNames = Object.entries(vk.votes || {}).map(([pid, v]) =>
        `<span style="color:${v === 'yes' ? 'var(--ok)' : '#ff9196'}">${escapeHtml(gameState.players[pid]?.name || '?')} (${v === 'yes' ? 'yes' : 'no'})</span>`
    ).join(', ');
    const secondsLeft = Math.max(0, Math.ceil((vk.deadline - Date.now()) / 1000));

    overlay.innerHTML = `
        <div class="dlg" role="dialog" aria-modal="true">
            <div class="dlg-head"><h3 class="dlg-title">Remove ${escapeHtml(targetName)}?</h3></div>
            <div class="dlg-body">
                <p class="dlg-text">${escapeHtml(initiatorName)} started this vote. It needs ${Number(vk.threshold) || 0} of ${Number(vk.eligibleVoterCount) || 0} votes to pass.</p>
                <div class="rule-row" style="margin-top:14px">
                    <span style="color:var(--ok);font-weight:700">Yes ${yesCount}</span>
                    <span style="color:#ff9196;font-weight:700">No ${noCount}</span>
                    <span class="val" id="vk-countdown" style="color:var(--brass-hi);font-variant-numeric:tabular-nums">${secondsLeft}s</span>
                </div>
                <p class="dlg-text-sm" style="margin-top:10px">${votedNames || 'No votes yet.'}</p>
                ${isTarget
                    ? `<p class="dlg-text" style="margin-top:16px;text-align:center">You're the one being voted on. Sit tight.</p>`
                    : `<div class="dlg-actions">
                            <button class="vk-vote-no btn ${myVote === 'no' ? 'btn-danger' : 'btn-quiet'}">No, keep them</button>
                            <button class="vk-vote-yes btn ${myVote === 'yes' ? 'btn-ok' : 'btn-quiet'}">Yes, remove</button>
                       </div>
                       <p class="hint" style="text-align:center">${myVote ? `You voted ${myVote}. You can change it until time runs out.` : 'Cast your vote.'}</p>`
                }
            </div>
        </div>`;

    if (!isTarget) {
        overlay.querySelector('.vk-vote-yes').addEventListener('click', () => castVoteKickBallot('yes'));
        overlay.querySelector('.vk-vote-no').addEventListener('click', () => castVoteKickBallot('no'));
    }

    // Local countdown ticking, AND (for the host only) a periodic check for
    // whether the vote should resolve on a timeout. We can't rely solely on
    // resolution-via-render (triggered from Firestore snapshots) because if
    // nobody does anything else in the game while a vote is open, the host's
    // client might never re-render purely because time passed — this interval
    // guarantees the deadline still gets checked even in total silence.
    // The actual deadline comparison always uses the synced `deadline`
    // timestamp from Firestore, never local elapsed time, so clock drift
    // between browsers can't cause an unfair early/late resolution.
    if (voteKickTimerInterval) clearInterval(voteKickTimerInterval);
    voteKickTimerInterval = setInterval(() => {
        const el = document.getElementById('vk-countdown');
        if (!gameState.voteKick || gameState.voteKick.resolved) { clearInterval(voteKickTimerInterval); return; }
        const left = Math.max(0, Math.ceil((gameState.voteKick.deadline - Date.now()) / 1000));
        if (el) el.textContent = `${left}s`;
        if (gameState.hostId === localPlayerId) {
            maybeResolveVoteKick();
        }
    }, 500);

    // Also check immediately on render (covers the majority-already-reached
    // case without waiting for the next 500ms tick).
    if (gameState.hostId === localPlayerId) {
        maybeResolveVoteKick();
    }
}

function closeVoteKickModal() {
    const overlay = document.getElementById('vote-kick-modal-overlay');
    if (overlay) overlay.remove();
    if (voteKickTimerInterval) { clearInterval(voteKickTimerInterval); voteKickTimerInterval = null; }
    voteKickModalShownForId = null;
}

// Host-only: checks whether the current vote should resolve right now
// (majority already reached, or time's up) and applies the outcome exactly
// once. Safe to call on every render — `resolved` flag prevents re-firing.
async function maybeResolveVoteKick() {
    const vk = gameState.voteKick;
    if (!vk || vk.resolved) return;
    const yesCount = Object.values(vk.votes || {}).filter(v => v === 'yes').length;
    const timeUp = Date.now() >= vk.deadline;
    const majorityReached = yesCount >= vk.threshold;
    if (!majorityReached && !timeUp) return;

    // Mark the vote resolved FIRST, in its own write, before doing any of the
    // actual kick work below. This closes a real race: applyKick's own write
    // and this function's write are two separate pushState calls, and the
    // local gameState snapshot doesn't update synchronously — so if this
    // function got called again (e.g. the next 500ms interval tick) before
    // the snapshot listener caught up, it would see `target` still present
    // and try to kick them a second time, double-reshuffling the deck and
    // corrupting turn order. Setting `resolved: true` up front means any
    // re-entrant call hits the guard above and bails immediately, even
    // before the snapshot round-trips.
    gameState.voteKick = { ...vk, resolved: true }; // optimistic local update, ahead of the snapshot
    await pushState({ [`voteKick.resolved`]: true });

    // Capture the target's name BEFORE applyKick removes them from gameState,
    // so the event message below is correct regardless of exactly when the
    // local onSnapshot listener happens to pick up the removal.
    const targetName = gameState.players[vk.targetPid]?.name || 'a player';

    if (majorityReached) {
        await applyKick(vk.targetPid);
        await pushState({
            lastEvent: makeEvent(`The vote passed. ${targetName} was removed from the game.`)
        }, { system: true });
    } else {
        await pushState({
            lastEvent: makeEvent(`The vote to kick ${targetName} did not pass.`)
        }, { system: true });
    }
    // Clear it fully a moment later so the next vote-kick attempt starts clean.
    setRoomTimeout(() => { pushState({ voteKick: deleteField() }).catch(() => {}); }, 1500);
}

// Removes a player from the game: deletes their players entry, folds their
// hand cards back into the deck+discard (shuffled, keeping the current top
// discard card in play — same rule as the existing deck-empty reshuffle),
// removes them from turnOrder, and fixes up currentTurnIdx so the correct
// player remains/becomes active.
// `note` is what the person doing the removing is told (empty string for none).
async function applyKick(targetPid, note = null) {
    const target = gameState.players[targetPid];
    if (!target) return null; // already gone somehow — nothing to do

    // Fold the kicked player's hand into deck + discard (minus discard's
    // current top card, which must stay face-up and in play), then shuffle.
    const handCards = (target.cards || []).filter(Boolean);
    const discard = [...(gameState.discard || [])];
    const topDiscard = discard.length > 0 ? discard.pop() : null; // keep this one out of the reshuffle
    const combined = [...(gameState.deck || []), ...discard, ...handCards];
    const reshuffledDeck = shuffleArray(combined);
    const newDiscard = topDiscard ? [topDiscard] : [];

    // Recompute turn order + active player BEFORE removing anything, using
    // the active player's id (not their old numeric index) so we can find
    // them again correctly in the shortened array.
    const oldTurnOrder = gameState.turnOrder || [];
    const activePlayerId = oldTurnOrder[gameState.currentTurnIdx];
    const newTurnOrder = oldTurnOrder.filter(pid => pid !== targetPid);

    let newCurrentTurnIdx;
    if (activePlayerId === targetPid) {
        // The kicked player WAS active. The next player in the original
        // order takes over "now" — find the kicked player's old position
        // and the player that was right after them; that player's new
        // index is where currentTurnIdx should land.
        const oldIdx = oldTurnOrder.indexOf(targetPid);
        const nextPlayerId = oldTurnOrder[(oldIdx + 1) % oldTurnOrder.length];
        newCurrentTurnIdx = newTurnOrder.indexOf(nextPlayerId);
    } else {
        // Active player is untouched by the removal — just find their new
        // position in the shortened array (shifts left if the kicked player
        // was earlier in turn order, otherwise unchanged).
        newCurrentTurnIdx = newTurnOrder.indexOf(activePlayerId);
    }
    if (newCurrentTurnIdx < 0) newCurrentTurnIdx = 0; // defensive fallback, shouldn't happen

    // If a Dutch call is in progress and finalTurnsLeft was counting down
    // based on the original player count, shrinking turnOrder by one means
    // one fewer "lap" remains to complete it.
    const updates = {
        [`players.${targetPid}`]: deleteField(),
        deck: reshuffledDeck,
        discard: newDiscard,
        turnOrder: newTurnOrder,
        currentTurnIdx: newCurrentTurnIdx,
        turnPhase: 'AWAIT_DRAW',
        drawnCard: null,
        ability: null
    };
    // A card owed to or by the leaver can never be handed over now.
    if (gameState.pendingGive && [gameState.pendingGive.fromPid, gameState.pendingGive.toPid].includes(targetPid)) updates.pendingGive = null;
    let triggersRoundEnd = false;
    if (gameState.dutchCalledBy && gameState.dutchCalledBy !== targetPid && typeof gameState.finalTurnsLeft === 'number') {
        updates.finalTurnsLeft = Math.max(0, gameState.finalTurnsLeft - 1);
        // IMPORTANT: removing a player can itself be the action that completes
        // Dutch's final lap (e.g. the last remaining player owed a turn is the
        // one who gets kicked). advanceTurn() always checks for this and ends
        // the round right then — this code path bypassed that check entirely,
        // leaving finalTurnsLeft stuck at 0 with status still 'PLAYING' and
        // the round never scored until someone happened to take another
        // (unearned) turn. Mirror advanceTurn's round-end branch here too.
        if (updates.finalTurnsLeft <= 0) triggersRoundEnd = true;
    }
    if (gameState.dutchCalledBy === targetPid) {
        // The Dutch-caller themselves got kicked — there's no one left who
        // "called" it, so the cleanest behavior is to cancel the call rather
        // than score a round around a player who no longer exists.
        updates.dutchCalledBy = deleteField();
        updates.finalTurnsLeft = deleteField();
        showToast("The Dutch caller was removed. The call has been cancelled.", 'info');
    }

    if (gameState.hostId === targetPid) {
        // The host was the one kicked — hand host duties to whoever's first
        // in the new turn order, so round-end advancement (which is
        // host-gated) doesn't get permanently stuck with no host left.
        updates.hostId = newTurnOrder[0];
    }

    // 1v1 case: kicking this player leaves only one person in the room —
    // there's nobody left to play against, so end immediately and return
    // everyone to the lobby rather than leaving the last player stuck in
    // a dead game with no way out except closing the tab.
    if (newTurnOrder.length < 2 && gameState.status === 'PLAYING') {
        const targetName = target.name || 'A player';
        const saved = await pushState({
            ...updates,
            status: 'LOBBY',
            turnPhase: 'AWAIT_DRAW',
            drawnCard: null, ability: null, snapLock: deleteField(),
            dutchCalledBy: null, finalTurnsLeft: null,
            lastEvent: makeEvent(`${targetName} left. Not enough players to continue.`)
        }, { system: true, targetPid });
        if (saved && targetPid !== localPlayerId) showToast(`${targetName} left. Not enough players. Returning to lobby.`, 'warning', 5000);
        return saved ? { count: newTurnOrder.length, status: 'LOBBY' } : null;
    }
    if (triggersRoundEnd) {
        // Score off the post-kick player set (the kicked player's entry is
        // already gone from `gameState.players` here via deleteField — but
        // deleteField() only takes effect once Firestore applies the write,
        // so build the scored snapshot from the players that remain instead).
        const remainingPlayers = { ...gameState.players };
        delete remainingPlayers[targetPid];
        Object.keys(remainingPlayers).forEach(pid => {
            const handScore = (remainingPlayers[pid].cards || []).reduce((sum, c) => sum + (c ? (c.score || 0) : 0), 0);
            remainingPlayers[pid] = {
                ...remainingPlayers[pid],
                // Each round stands alone — this round's score, not a running
                // sum across every round played in this room.
                score: handScore,
                lastHandScore: handScore
            };
        });
        delete updates[`players.${targetPid}`];
        updates.players = remainingPlayers;
        updates.status = 'ROUND_END';
        Object.assign(updates, roundEndFields(remainingPlayers, gameState.tableWins));
    }

    const saved = await pushState(updates, { system: true, targetPid });
    if (!saved) return null;
    if (note !== '') showToast(note || `${target.name || 'A player'} was removed from the game.`, 'warning', 4000);
    return { count: newTurnOrder.length, status: triggersRoundEnd ? 'ROUND_END' : gameState.status };
}

// ==========================================
// Turn advancement / round end
// ==========================================
async function advanceTurn(extraFields = {}, pushOptions = {}) {
    const nextIdx = (gameState.currentTurnIdx + 1) % gameState.turnOrder.length;
    let finalTurnsLeft = extraFields.finalTurnsLeft !== undefined ? extraFields.finalTurnsLeft : gameState.finalTurnsLeft;
    const dutchCalledBy = extraFields.dutchCalledBy !== undefined ? extraFields.dutchCalledBy : gameState.dutchCalledBy;
    if (dutchCalledBy && extraFields.finalTurnsLeft === undefined) {
        finalTurnsLeft = (finalTurnsLeft || 0) - 1;
    }
    const payload = {
        ...extraFields, currentTurnIdx: nextIdx,
        turnPhase: 'AWAIT_DRAW', ability: null,
        finalTurnsLeft: finalTurnsLeft ?? null
    };
    if (dutchCalledBy && finalTurnsLeft !== null && finalTurnsLeft <= 0) {
        // The last player has completed their whole turn. Keep the round live
        // for a shared final snap window; the server timestamp anchors every client's countdown.
        payload.currentTurnIdx = nextIdx;
        payload.turnPhase = 'LAST_CHANCE';
        payload.lastChanceStartedAt = serverTimestamp();
        payload.lastChanceClientNow = Date.now();
        payload.lastChanceEndsAt = Timestamp.fromMillis(Date.now() + serverClockOffsetMs + 5000);
        payload.lastChanceDurationMs = 5000;
        payload.finalTurnsLeft = 0;
        await pushState(payload, { ...pushOptions, system: true });
        return;
    }
    await pushState(payload, pushOptions);
}

async function finalizeLastChanceRound() {
    if (!roomCode || gameState.status !== 'PLAYING' || gameState.turnPhase !== 'LAST_CHANCE') {
        if (lastChanceTicker) { clearInterval(lastChanceTicker); lastChanceTicker = null; }
        return;
    }
    const roomRef = doc(db, 'rooms', roomCode);
    try {
        await runTransaction(db, async tx => {
            const snap = await tx.get(roomRef);
            if (!snap.exists()) return;
            const data = snap.data();
            const endsAt = data.lastChanceEndsAt?.toMillis?.() || ((data.lastChanceStartedAt?.toMillis?.() || 0) + (data.lastChanceDurationMs || 5000));
            if (data.status !== 'PLAYING' || data.turnPhase !== 'LAST_CHANCE' || data.pendingGive || !endsAt || Date.now() + serverClockOffsetMs < endsAt) return;
            const players = JSON.parse(JSON.stringify(data.players || {}));
            Object.values(players).forEach(p => {
                const score = (p.cards || []).reduce((sum, card) => sum + (card?.score || 0), 0);
                p.score = score; p.lastHandScore = score;
            });
            tx.update(roomRef, { status: 'ROUND_END', players, turnPhase: 'ROUND_END', lastChanceFinalized: true,
                ...roundEndFields(players, data.tableWins),
                stateVersion: (data.stateVersion || 0) + 1, expireAt: Timestamp.fromMillis(Date.now() + 86400000) });
        });
    } catch (err) { console.warn('Last chance finalization failed:', err); }
}

async function drawForEmptyHand() {
    if (roomActionBusy || activePid() !== localPlayerId || gameState.turnPhase !== 'AWAIT_DRAW') return;
    roomActionBusy = true;
    const roomRef = doc(db, 'rooms', roomCode);
    let kept = null;
    let keptIdx = -1;
    try {
        await runTransaction(db, async tx => {
            const snap = await tx.get(roomRef); if (!snap.exists()) return;
            const data = snap.data();
            const hand = [...(data.players?.[localPlayerId]?.cards || [])];
            if (data.status !== 'PLAYING' || data.turnPhase !== 'AWAIT_DRAW' || data.turnOrder?.[data.currentTurnIdx] !== localPlayerId || hand.some(Boolean)) return;
            const drawn = drawCardFromRoomData(data); if (!drawn) return;
            keptIdx = firstEmptySlot(hand);
            if (keptIdx === -1) { keptIdx = hand.length; hand.push(drawn.card); } else hand[keptIdx] = drawn.card;
            kept = drawn.card;
            const finalEmptyTurn = !!data.dutchCalledBy;
            const patch = { deck: drawn.deck, discard: drawn.discard, [`players.${localPlayerId}.cards`]: hand,
                stateVersion: (data.stateVersion || 0) + 1, ...countStat(data, localPlayerId, 'turns'),
                lastEvent: makeEvent(`${data.players[localPlayerId]?.name || 'A player'} drew a card to refill an empty hand.`, null, null, [], [{ from: { type: 'deck' }, to: { type: 'hand', pid: localPlayerId, idx: keptIdx } }]) };
            if (finalEmptyTurn) {
                // Dutch has been called: this is the player's last turn, which is
                // just the draw. Pass to the next player, or open the snap window
                // if this was the last turn of the final rotation.
                const nextIdx = (data.currentTurnIdx + 1) % data.turnOrder.length;
                const left = (data.finalTurnsLeft || 0) - 1;
                patch.currentTurnIdx = nextIdx; patch.ability = null; patch.drawnCard = null; patch.discardSnapped = data.discardSnapped || false;
                if (left <= 0) {
                    patch.turnPhase = 'LAST_CHANCE'; patch.finalTurnsLeft = 0;
                    patch.lastChanceStartedAt = serverTimestamp(); patch.lastChanceDurationMs = 5000;
                    patch.lastChanceEndsAt = Timestamp.fromMillis(Date.now() + serverClockOffsetMs + 5000);
                } else {
                    patch.turnPhase = 'AWAIT_DRAW'; patch.finalTurnsLeft = left;
                }
            }
            tx.update(roomRef, patch);
        });
        if (kept) { playSfx('cardDraw'); reveal(localPlayerId, keptIdx, kept, 2000); showToast('Card drawn and kept face down.', 'info', 2500); }
    } catch (err) { pushFails++; console.warn('Empty-hand draw failed:', err); }
    finally { roomActionBusy = false; }
}

// ==========================================
// Round end screen
// ==========================================
const roundPoints = p => Number(p?.lastHandScore ?? p?.score) || 0;
const joinNames = names => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
const pointsText = n => `${n} ${Math.abs(n) === 1 ? 'point' : 'points'}`;

// One short line under a player's name: the thing they did best (or worst) this round.
function roundCaptions(ids, score, stats, low) {
    const out = {};
    const caller = gameState.dutchCalledBy;
    if (ids.includes(caller)) out[caller] = score[caller] === low ? 'Dutch paid off' : 'Dutch backfired';
    const best = (value, min, text) => {
        const top = ids.filter(id => !out[id]).sort((a, b) => value(b) - value(a))[0];
        if (top && value(top) >= min && value(top) === Math.max(...ids.map(value))) out[top] = text(top);
    };
    best(id => stats(id).snaps || 0, 1, () => 'Most snaps');
    best(id => stats(id).dealt == null ? 0 : stats(id).dealt - score[id], 5, id => `Dropped ${pointsText(stats(id).dealt - score[id])}`);
    best(id => stats(id).powers || 0, 2, () => 'Most powers');
    best(id => stats(id).misses || 0, 2, () => 'Most misses');
    return out;
}

function renderRoundEnd() {
    const isHost = gameState.hostId === localPlayerId;
    document.getElementById("nextRoundBtn").classList.toggle("hidden", !isHost);
    document.getElementById("endGameBtn").classList.toggle("hidden", !isHost);
    document.getElementById("nextRoundWaitMsg").classList.toggle("hidden", isHost);

    const revealKey = `${roomCode}-${gameState.roundNumber}`;
    if (roundRevealKey === revealKey) return;
    roundRevealKey = revealKey;
    revealTimers.forEach(clearTimeout);
    revealTimers = [];

    const players = gameState.players;
    const ids = Object.keys(players).sort((a, b) => roundPoints(players[a]) - roundPoints(players[b]));
    const score = Object.fromEntries(ids.map(id => [id, roundPoints(players[id])]));
    const stats = id => gameState.roundStats?.[id] || {};
    const low = ids.length ? score[ids[0]] : 0;
    const winners = ids.filter(id => score[id] === low);
    const captions = roundCaptions(ids, score, stats, low);
    const nameOf = id => players[id]?.name || 'A player';

    // Headline
    const iWon = winners.includes(localPlayerId);
    const headline = winners.length > 1 ? `${joinNames(winners.map(id => id === localPlayerId ? 'You' : nameOf(id)))} tie`
        : iWon ? 'You win the round' : `${nameOf(winners[0])} wins the round`;
    const caller = gameState.dutchCalledBy;
    const callerName = caller === localPlayerId ? 'You' : nameOf(caller);
    const subtitle = !players[caller] ? `The lowest hand is ${pointsText(low)}.`
        : winners.includes(caller) ? `${callerName} called Dutch with ${pointsText(low)}.`
        : `${callerName} called Dutch with ${pointsText(score[caller])}. The lowest hand is ${low}.`;
    const face = buildAvatarStyle(players[winners[0]]?.name, players[winners[0]]?.avatarEmoji, players[winners[0]]?.photoURL);
    const total = stat => ids.reduce((n, id) => n + (stats(id)[stat] || 0), 0);
    const ms = gameState.roundEndedAt && gameState.roundStartedAt ? gameState.roundEndedAt - gameState.roundStartedAt : 0;
    const facts = [['Round', gameState.roundNumber || 1]];
    if (ms > 0) facts.push(['Time', `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`]);
    if (gameState.roundStats) facts.push(['Turns', total('turns')], ['Snaps', total('snaps')]);
    document.getElementById('roundEndFacts').innerHTML = facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');

    // Standings. They appear from last place up, so the winner comes last.
    const step = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : Math.min(320, 1600 / Math.max(1, ids.length));
    const doneAt = step * ids.length + (step ? 250 : 0);
    const cols = [['dealt', 'Dealt', 'Points in the hand they were dealt'], ['turns', 'Turns', 'Turns taken'], ['powers', 'Powers', 'Card powers used'],
        ['snaps', 'Snaps', 'Cards snapped'], ['misses', 'Misses', 'Wrong or late snaps'], ['wins', 'Wins', 'Rounds won in this game']];
    const value = (id, col) => col === 'wins' ? gameState.tableWins?.[id] || 0 : stats(id)[col] ?? (col === 'dealt' ? null : 0);
    const bestOf = Object.fromEntries(['powers', 'snaps', 'wins'].map(col => [col, Math.max(...ids.map(id => value(id, col)))]));
    const rows = ids.map((id, i) => {
        const p = players[id], place = ids.filter(o => score[o] < score[id]).length + 1, won = winners.includes(id);
        const av = buildAvatarStyle(p?.name, p?.avatarEmoji, p?.photoURL);
        const hand = (p.cards || []).filter(Boolean);
        return `<div class="round-reveal-row result-row ${won ? 'is-winner' : ''} ${id === localPlayerId ? 'is-me' : ''}" role="row" style="animation-delay:${Math.round((ids.length - 1 - i) * step)}ms">
            <div class="result-place" role="cell" aria-label="Place ${place}">${won ? '<svg aria-hidden="true"><use href="#i-crown"/></svg>' : place}</div>
            <div class="result-who" role="cell"><div class="avatar" style="${av.bg}">${av.html}</div>
                <div class="result-id"><div class="result-name"><span>${escapeHtml(nameOf(id))}</span>${id === localPlayerId ? '<span class="status-badge is-you">You</span>' : ''}</div>
                ${captions[id] ? `<div class="result-cap ${id === caller ? 'is-dutch' : ''}">${captions[id]}</div>` : ''}</div></div>
            <div class="result-cards" role="cell" style="--n:${Math.max(hand.length, 1)}">${hand.map(card => renderFaceCard(card)).join('') || '<span class="result-none">No cards left</span>'}</div>
            ${cols.map(([col]) => { const v = value(id, col); return `<div class="result-stat stat-${col}${v ? '' : ' is-zero'}${v && bestOf[col] === v ? ' is-best' : ''}" role="cell">${v ?? ''}</div>`; }).join('')}
            <div class="result-score" role="cell"><b class="score-count" data-score="${score[id]}" data-delay="${Math.round((ids.length - 1 - i) * step)}">${step ? 0 : score[id]}</b></div>
        </div>`;
    }).join('');
    const scoresEl = document.getElementById("roundEndScores");
    scoresEl.innerHTML = `<div class="result-row result-head" role="row"><span></span><span></span><span class="head-cards" role="columnheader">Hand</span>${cols.map(([col, label, tip]) => `<span class="result-stat stat-${col}" role="columnheader" title="${tip}">${label}</span>`).join('')}<span class="result-score" role="columnheader">Points</span></div>${rows}`;
    scoresEl.querySelectorAll('.score-count').forEach(el => { if (step) countUp(el, Number(el.dataset.score) || 0, Number(el.dataset.delay)); });

    // The headline names the winner once their row is in.
    const title = document.getElementById('roundEndTitle'), sub = document.getElementById("roundEndSubtitle");
    const head = document.getElementById('roundEndHead');
    title.textContent = 'Cards up';
    sub.textContent = 'Lowest hand wins.';
    head.classList.remove('is-done');
    const finish = () => {
        if (roundRevealKey !== revealKey) return;
        title.textContent = headline;
        sub.textContent = subtitle;
        const av = document.getElementById('roundEndAvatar');
        av.innerHTML = face.html; av.setAttribute('style', face.bg);
        head.classList.add('is-done');
        if (iWon && step) tossSuits(head);
    };
    if (step) revealTimers.push(setTimeout(finish, doneAt)); else finish();

    setUpRoundRewards(revealKey, score, stats, doneAt);
}

// Counts a number up to its final value.
function countUp(el, target, delay = 0, ms = 600) {
    const start = performance.now() + delay;
    const tick = now => {
        const t = Math.max(0, Math.min(1, (now - start) / ms));
        el.textContent = String(Math.round(target * (1 - (1 - t) ** 3)));
        if (t < 1 && el.isConnected) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

// A handful of card suits thrown up behind the headline when you win.
function tossSuits(host) {
    const box = document.createElement('div');
    box.className = 'suit-toss';
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = Array.from({ length: 18 }, (_, i) => `<i class="s${i % 4}" style="--x:${Math.round(Math.random() * 520 - 120)}px;--y:${Math.round(-30 - Math.random() * 70)}px;--r:${Math.round(Math.random() * 300 - 150)}deg;animation-delay:${Math.round(Math.random() * 160)}ms">${'♠♥♣♦'[i % 4]}</i>`).join('');
    host.appendChild(box);
    setTimeout(() => box.remove(), 2000);
}

// What you earned this round. Shards go to your wallet once, then the panel shows the result.
function setUpRoundRewards(key, score, stats, delay) {
    roundRewards = null;
    const panel = document.getElementById('roundEndMine');
    const playing = score[localPlayerId] !== undefined;
    panel.classList.toggle('hidden', !playing);
    if (!playing) return;
    const place = Object.values(score).filter(s => s < score[localPlayerId]).length + 1;
    const rewards = roundRewards = {
        key, place, of: Object.keys(score).length, xp: null, result: null, signedIn: currentUser?.uid === localPlayerId,
        pay: dutchPayout({ scores: score, pid: localPlayerId, caller: gameState.dutchCalledBy, snaps: stats(localPlayerId).snaps || 0 }), delay
    };
    // Nothing shows until the last hand is turned over, so it can't give the result away.
    panel.innerHTML = '';
    revealTimers.push(setTimeout(() => { rewards.shown = true; if (roundRewards === rewards) renderRoundRewards(); }, delay));
    if (!rewards.signedIn) return;
    awardShards({ db, doc, getDoc, setDoc, runTransaction, serverTimestamp }, currentUser.uid, `dutch-${key}-${gameState.roundEndedAt || ''}`, rewards.pay.total, Date.now() + serverClockOffsetMs)
        .then(result => { rewards.result = result; if (roundRewards === rewards) renderRoundRewards(); });
}

const ordinal = n => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
function renderRoundRewards() {
    const w = roundRewards, panel = document.getElementById('roundEndMine');
    if (!w?.shown || !panel) return;
    const first = panel.dataset.key !== w.key;
    panel.dataset.key = w.key;
    const r = w.result, status = r?.status;
    const total = status === 'paid' ? r.gain : status === 'cap' || status === 'full' ? 0 : w.pay.total;
    const note = !w.signedIn ? 'Sign in before you join a table to keep the Shards you earn.'
        : status === 'cap' ? `You've earned all ${PER_DAY_MAX} Shards for today. More tomorrow.`
        : status === 'full' ? 'Your wallet is full. Spend some Shards in the shop.'
        : status === 'failed' ? "These Shards couldn't be saved. Check your connection."
        : '';
    const today = r && status !== 'failed' ? r.today : null;
    const level = w.xp ? `<div class="earn-xp"><span>+${w.xp.gained} XP</span><span>${w.xp.up ? `Level up! ${LEVEL_NAMES[w.xp.level] || 'Legend'}` : `Level ${w.xp.level}`}</span><i style="--p:${w.xp.level >= 50 ? 100 : Math.round(xpForCurrentLevel(w.xp.total) / xpToNextLevel(w.xp.total) * 100)}%"></i></div>` : '';
    panel.innerHTML = `<h3 class="earn-title">${w.of > 1 && w.place === 1 ? 'You came first' : `You came ${ordinal(w.place)} of ${w.of}`}</h3>
        <ul class="earn-lines${first && w.delay ? ' is-new' : ''}">${w.pay.lines.map((l, i) => `<li style="--i:${i}"><span>${l.label}</span><b>+${l.amount}</b></li>`).join('')}</ul>
        <div class="earn-total${w.signedIn && !note ? '' : ' is-off'}"><img src="assets/img/cosmetics/shard-icon.svg" alt="" width="28" height="28"><b id="earnCount">${total}</b><span>${total === 1 ? 'Shard' : 'Shards'}</span>${today !== null && !note ? `<small>${today} of ${PER_DAY_MAX} today</small>` : ''}</div>
        ${note ? `<p class="earn-note">${note}</p>` : ''}${level}`;
    if (first && w.delay) countUp(document.getElementById('earnCount'), total, w.pay.lines.length * 110, 700);
}

// ==========================================
// Card click interaction
// ==========================================
async function handleCardInteraction(pid, idx) {
    if (gameState.status !== 'PLAYING') return;

    // 1. Resolving a "give a card away" after snapping an opponent's card
    if (gameState.pendingGive && gameState.pendingGive.fromPid === localPlayerId) {
        if (pid !== localPlayerId) return;
        const giverCards = [...gameState.players[localPlayerId].cards];
        const givenCard = giverCards[idx];
        if (!givenCard) return; // can't give away an already-empty slot
        giverCards[idx] = null; // leave the giver's slot empty in place, don't shift other cards
        const toPid = gameState.pendingGive.toPid;
        const toIdx = gameState.pendingGive.toIdx;
        const receiverCards = [...gameState.players[toPid].cards];
        receiverCards[toIdx] = givenCard; // drop straight into the slot that was just snapped
        await pushState({
            [`players.${localPlayerId}.cards`]: giverCards,
            [`players.${toPid}.cards`]: receiverCards,
            pendingGive: null
        }, { system: true, targetPid: toPid });
        showToast(`Card given to ${gameState.players[toPid]?.name || 'them'}.`, 'info', NOTIFY_MS);
        highlightSlots([{ pid: localPlayerId, idx }, { pid: toPid, idx: toIdx }], NOTIFY_MS);
        await pushState({ lastEvent: makeEvent(`${gameState.players[localPlayerId]?.name || 'A player'} handed a card to ${gameState.players[toPid]?.name || 'someone'}.`, toPid, null, [{ pid: localPlayerId, idx }, { pid: toPid, idx: toIdx }]) }, { system: true });
        return;
    }

    const isMyTurn = activePid() === localPlayerId;

    // Guard: an empty slot (card already snapped away earlier this round)
    // can't be peeked at or swapped-with during an ability, nor snapped
    // again. It's fine during the initial peek (exempt, see below) and it's
    // fine as a target when swapping in a freshly-drawn card (case 3) —
    // dropping a drawn card into a gap is exactly how you'd refill it.
    const clickedCard = gameState.players[pid]?.cards?.[idx];
    const isInitialPeekClick = initialPeekIdxsRemaining.length > 0 && pid === localPlayerId;
    const isDrawnCardSwapClick = isMyTurn && gameState.turnPhase === 'AWAIT_DECISION' && pid === localPlayerId;
    if (!isInitialPeekClick && !isDrawnCardSwapClick && !clickedCard) {
        if (isMyTurn && gameState.turnPhase === 'AWAIT_ABILITY') {
            showToast("That slot is empty. Pick a card that's actually there.", 'warning', NOTIFY_MS);
        }
        return;
    }

    // 2. Resolving an active special ability
    if (isMyTurn && gameState.turnPhase === 'AWAIT_ABILITY' && gameState.ability) {
        await resolveAbilityClick(pid, idx);
        return;
    }

    // 3. Deciding what to do with a drawn card (swap it into my hand)
    if (isMyTurn && gameState.turnPhase === 'AWAIT_DECISION' && pid === localPlayerId) {
        const myCards = [...gameState.players[localPlayerId].cards];
        const oldCard = myCards[idx];
        myCards[idx] = gameState.drawnCard.card;
        // If that slot was already empty (e.g. snapped away earlier this round),
        // there's nothing to discard — just fill the gap, nothing goes to the pile.
        const newDiscard = oldCard ? [...gameState.discard, oldCard] : gameState.discard;
        showToast("Card swapped!", 'success', NOTIFY_MS);
        playSfx('cardPlace');
        const myName = gameState.players[localPlayerId]?.name || 'A player';
        const moves = [{ from: { type: gameState.drawnCard.source }, to: { type: 'hand', pid: localPlayerId, idx } }];
        if (oldCard) moves.push({ from: { type: 'hand', pid: localPlayerId, idx }, to: { type: 'discard' } });
        await advanceTurn({
            [`players.${localPlayerId}.cards`]: myCards, discard: newDiscard, drawnCard: null,
            lastEvent: makeEvent(`${myName} swapped their card ${idx + 1}.`, null, null, [{ pid: localPlayerId, idx }], moves)
        });
        return;
    }

    // 4. Initial peek phase — only the bottom two cards may be peeked, one at a time, in order
    if (initialPeekIdxsRemaining.length > 0 && pid === localPlayerId) {
        const nextRequiredIdx = initialPeekIdxsRemaining[0];
        if (idx !== nextRequiredIdx) {
            showToast(`Peek at your card ${nextRequiredIdx + 1} first.`, 'warning', NOTIFY_MS);
            return;
        }
        const card = gameState.players[localPlayerId].cards[idx];
        const nextRemaining = initialPeekIdxsRemaining.slice(1);
        const oldProgress = gameState.openingPeekProgress?.[localPlayerId];
        const oldIndices = oldProgress?.round === gameState.roundNumber ? (oldProgress.indices || []) : [];
        const progress = [...new Set([...oldIndices, idx])];
        const peekDone = progress.length >= 2;
        const openingPeekProgress = { ...(gameState.openingPeekProgress || {}), [localPlayerId]: { round: gameState.roundNumber, indices: progress } };
        const openingPeekDone = { ...(gameState.openingPeekDone || {}), ...(peekDone ? { [localPlayerId]: gameState.roundNumber } : {}) };
        const remainingBefore = initialPeekIdxsRemaining;
        initialPeekIdxsRemaining = nextRemaining;
        reveal(pid, idx, card, 2000);
        playSfx('peek');
        showToast(`Card ${idx + 1} peeked. Remember it. ${initialPeekIdxsRemaining.length > 0 ? `${initialPeekIdxsRemaining.length} more to go.` : 'Play begins now.'}`, 'info', NOTIFY_MS);
        const saved = await pushState({ [`openingPeekProgress.${localPlayerId}`]: openingPeekProgress[localPlayerId], ...(peekDone ? { [`openingPeekDone.${localPlayerId}`]: gameState.roundNumber } : {}),
            lastEvent: makeEvent(`${gameState.players[localPlayerId]?.name || 'A player'} peeked at a card.`, null, null, [{ pid, idx }]) }, { status: 'PLAYING', system: true, anyVersion: true });
        if (!saved) { initialPeekIdxsRemaining = remainingBefore; renderGameBoard(); return; }
        gameState.openingPeekProgress = openingPeekProgress;
        gameState.openingPeekDone = openingPeekDone;
        return;
    }

    // 5. Snap attempt
    if (isMyTurn && (gameState.turnPhase === 'AWAIT_DECISION' || gameState.turnPhase === 'AWAIT_ABILITY')) {
        return;
    }
    if (gameState.discardSnapped) return;
    await attemptSnap(pid, idx);
}

async function resolveAbilityClick(pid, idx) {
    const a = gameState.ability;
    if (inlineAsk) return; // answering a question about this ability

    if (a.type === '78') {
        if (pid !== localPlayerId) { showToast("Pick one of YOUR OWN cards to peek at.", 'warning', NOTIFY_MS); return; }
        const card = gameState.players[pid].cards[idx];
        if (!card) { showToast("That slot is empty. Pick a card that's still in your hand.", 'warning', NOTIFY_MS); return; }
        reveal(pid, idx, card, 2000);
        showToast(`You peeked at your card ${idx + 1}. It's ${card.name}${card.isJoker ? '' : card.suit}!`, 'ability', NOTIFY_MS);
        const myName = gameState.players[localPlayerId]?.name || 'A player';
        await advanceTurn({ ability: null, lastEvent: makeEvent(`${myName} used the 7/8 ability to look at their own card ${idx + 1}.`, null, null, [{ pid, idx }]) });
        return;
    }

    if (a.type === '910') {
        if (pid === localPlayerId) { showToast("Pick an OPPONENT'S card to spy on.", 'warning', NOTIFY_MS); return; }
        const targetCards = gameState.players[pid]?.cards || [];
        const hasAnyCard = targetCards.some(Boolean);
        if (!hasAnyCard) {
            // Target has no cards left (all snapped) — ability can't be used on them.
            // Don't softlock; just skip and end the turn gracefully.
            showToast(`${gameState.players[pid]?.name || 'That player'} has no cards left. Ability skipped.`, 'info', NOTIFY_MS);
            const myName = gameState.players[localPlayerId]?.name || 'A player';
            await advanceTurn({ ability: null, lastEvent: makeEvent(`${myName}'s 9/10 ability was skipped. Target had no cards.`) });
            return;
        }
        const card = targetCards[idx];
        if (!card) { showToast("That slot is empty. Pick a card that's still in their hand.", 'warning', NOTIFY_MS); return; }
        reveal(pid, idx, card, 2000);
        showToast(`Spied on ${gameState.players[pid]?.name}'s card ${idx + 1}. It's ${card.name}${card.isJoker ? '' : card.suit}!`, 'ability', NOTIFY_MS);
        const myName = gameState.players[localPlayerId]?.name || 'A player';
        const targetName = gameState.players[pid]?.name || 'an opponent';
        await advanceTurn({
            ability: null,
            lastEvent: makeEvent(
                `${myName} used the 9/10 ability to look at ${targetName}'s card ${idx + 1}.`,
                pid,
                `${myName} used the 9/10 ability to look at your card ${idx + 1}.`,
                [{ pid, idx }]
            )
        });
        return;
    }

    if (a.type === 'jq') {
        if (a.step === 1) {
            if (pid !== localPlayerId) { showToast("First, pick one of YOUR OWN cards to swap.", 'warning', NOTIFY_MS); return; }
            // Softlock guard: this ability needs an opponent's card as the second
            // half of the swap. If every opponent's hand is completely empty
            // (e.g. their cards all got snapped away earlier this round, or a
            // concurrent snap emptied the last one), there's nothing to swap
            // with and step 2 could never be completed. Skip the ability
            // gracefully instead of leaving the turn stuck forever.
            const anyOpponentHasCard = Object.keys(gameState.players).some(
                otherPid => otherPid !== localPlayerId && (gameState.players[otherPid].cards || []).some(Boolean)
            );
            if (!anyOpponentHasCard) {
                const myName = gameState.players[localPlayerId]?.name || 'A player';
                showToast("No opponent has a card left to swap with. Ability skipped.", 'info', NOTIFY_MS);
                await advanceTurn({ ability: null, lastEvent: makeEvent(`${myName}'s J/Q ability was skipped. No opponent had a card left.`) });
                return;
            }
            showToast("Your card is selected. Now pick an opponent's card to swap with.", 'ability', NOTIFY_MS);
            await pushState({ ability: { ...a, step: 2, ownIdx: idx } });
        } else {
            if (pid === localPlayerId) { showToast("Now pick an OPPONENT'S card to swap with.", 'warning', NOTIFY_MS); return; }
            const myCards = [...gameState.players[localPlayerId].cards];
            const oppCards = [...gameState.players[pid].cards];
            const tmp = myCards[a.ownIdx];
            myCards[a.ownIdx] = oppCards[idx];
            oppCards[idx] = tmp;
            showToast(`Swapped with ${gameState.players[pid]?.name}'s card ${idx + 1}!`, 'success', NOTIFY_MS);
            const myName = gameState.players[localPlayerId]?.name || 'A player';
            const targetName = gameState.players[pid]?.name || 'an opponent';
            await advanceTurn({
                [`players.${localPlayerId}.cards`]: myCards,
                [`players.${pid}.cards`]: oppCards,
                ability: null,
                lastEvent: makeEvent(
                    `${myName} blind-swapped their card ${a.ownIdx + 1} with ${targetName}'s card ${idx + 1}.`,
                    pid,
                    `${myName} blind-swapped their card ${a.ownIdx + 1} with your card ${idx + 1}.`,
                    [{ pid: localPlayerId, idx: a.ownIdx }, { pid, idx }],
                    [
                        { from: { type: 'hand', pid: localPlayerId, idx: a.ownIdx }, to: { type: 'hand', pid, idx } },
                        { from: { type: 'hand', pid, idx }, to: { type: 'hand', pid: localPlayerId, idx: a.ownIdx } }
                    ]
                )
            });
        }
        return;
    }

    if (a.type === 'k') {
        if (a.step === 1) {
            // First card: ANY card, yours or any opponent's.
            const card = gameState.players[pid].cards[idx];
            if (!card) { showToast("That slot is empty. Pick a card that's still in play.", 'warning', NOTIFY_MS); return; }

            // Softlock guard: if this first pick was one of the acting player's
            // own cards, the second pick can only legally be an opponent's card
            // (you can't peek at two of your own). If every opponent's hand is
            // completely empty at this point, there is no legal second card and
            // step 2 could never be completed — skip the ability instead of
            // leaving the turn stuck.
            if (pid === localPlayerId) {
                const anyOpponentHasCard = Object.keys(gameState.players).some(
                    otherPid => otherPid !== localPlayerId && (gameState.players[otherPid].cards || []).some(Boolean)
                );
                if (!anyOpponentHasCard) {
                    reveal(pid, idx, card, KING_NOTIFY_MS);
                    const myName = gameState.players[localPlayerId]?.name || 'A player';
                    showToast("No opponent has a card left to peek at. Ability ends after one peek.", 'info', NOTIFY_MS);
                    await advanceTurn({ ability: null, lastEvent: makeEvent(`${myName} used the Black King ability to peek at one card. No opponent had a second card available.`, null, null, [{ pid, idx }]) });
                    return;
                }
            } else {
                // Symmetric softlock guard for the other case: the first pick was
                // an OPPONENT's card, so any other card in the game is a legal
                // second pick (yours or any opponent's). But if this was the only
                // card left anywhere on the board (e.g. concurrent snaps emptied
                // everything else in the moment between drawing the King and
                // clicking it), there's no legal second card either — skip the
                // same way instead of leaving the turn stuck.
                const anyOtherCardExists = Object.entries(gameState.players).some(([otherPid, p]) =>
                    (p.cards || []).some((c, i) => Boolean(c) && !(otherPid === pid && i === idx))
                );
                if (!anyOtherCardExists) {
                    reveal(pid, idx, card, KING_NOTIFY_MS);
                    const myName = gameState.players[localPlayerId]?.name || 'A player';
                    showToast("No other card left to peek at. Ability ends after one peek.", 'info', NOTIFY_MS);
                    await advanceTurn({ ability: null, lastEvent: makeEvent(`${myName} used the Black King ability to peek at one card. No second card was available.`, null, null, [{ pid, idx }]) });
                    return;
                }
            }

            reveal(pid, idx, card, KING_NOTIFY_MS);
            showToast(`First card: ${describeSlot(pid, idx)} is ${card.name}${card.isJoker ? '' : card.suit}. Now pick a second card to peek at.`, 'ability', KING_NOTIFY_MS);
            await pushState({ ability: { ...a, step: 2, first: { pid, idx } } });
            return;
        }

        if (a.step === 2) {
            // Second card: any card EXCEPT the one already picked, not two of your own.
            if (a.first && a.first.pid === pid && a.first.idx === idx) {
                showToast("That's the card you already picked. Choose a different one.", 'warning', NOTIFY_MS);
                return;
            }
            if (a.first && a.first.pid === localPlayerId && pid === localPlayerId) {
                showToast("You can't peek at two of your own cards. Pick an opponent's card.", 'warning', NOTIFY_MS);
                return;
            }

            const firstPid = a.first.pid;
            const firstIdx = a.first.idx;
            const card = gameState.players[pid].cards[idx];
            if (!card) { showToast("That slot is empty. Pick a card that's still in play.", 'warning', NOTIFY_MS); return; }
            reveal(pid, idx, card, KING_NOTIFY_MS);
            const secondPid = pid;
            const secondIdx = idx;

            // Keep both cards face up, and ask beside the piles so nothing is covered.
            const firstCard = gameState.players[firstPid]?.cards?.[firstIdx];
            const holdKeys = [`${firstPid}-${firstIdx}`, `${secondPid}-${secondIdx}`];
            [firstCard, card].forEach((c, i) => { if (c) revealed[holdKeys[i]] = { card: c, until: Infinity, at: Date.now() }; });
            (async () => {
                let choice = await askOnTable('You saw both cards. What now?', [
                    { value: 'swap_peeked', label: 'Swap these two', tone: 'brass' },
                    { value: 'pick_any', label: 'Swap two others', tone: 'violet' },
                    { value: 'keep', label: 'Leave them', tone: 'quiet' }
                ], () => activePid() === localPlayerId && gameState.turnPhase === 'AWAIT_ABILITY' && gameState.ability?.type === 'k' && gameState.ability.step === 2,
                [{ pid: firstPid, idx: firstIdx }, { pid: secondPid, idx: secondIdx }]);
                holdKeys.forEach(k => { delete revealed[k]; });
                renderGameBoard();
                if (!choice) return; // the turn moved on without us
                // Someone may have snapped one of the two while we were deciding.
                if (choice === 'swap_peeked' && (!gameState.players[firstPid]?.cards?.[firstIdx] || !gameState.players[secondPid]?.cards?.[secondIdx])) choice = 'keep';
                const myName = gameState.players[localPlayerId]?.name || 'A player';

                if (choice === 'swap_peeked') {
                    // Swap the two peeked cards directly
                    const firstCards = [...gameState.players[firstPid].cards];
                    const secondCards = firstPid === secondPid ? firstCards : [...gameState.players[secondPid].cards];
                    const tmp = firstCards[firstIdx];
                    firstCards[firstIdx] = secondCards[secondIdx];
                    secondCards[secondIdx] = tmp;
                    const updates = { [`players.${firstPid}.cards`]: firstCards };
                    if (firstPid !== secondPid) updates[`players.${secondPid}.cards`] = secondCards;
                    const involvesMe = firstPid === localPlayerId || secondPid === localPlayerId;
                    const otherPid = firstPid === localPlayerId ? secondPid : (secondPid === localPlayerId ? firstPid : null);
                    showToast(`Swapped ${describeSlot(firstPid, firstIdx)} with ${describeSlot(secondPid, secondIdx)}!`, 'success', NOTIFY_MS);
                    const publicMsg = `${myName} used the Black King ability and swapped ${describeSlot(firstPid, firstIdx)} with ${describeSlot(secondPid, secondIdx)}.`;
                    let targetMsg = null;
                    if (involvesMe && otherPid) {
                        const myIdx = firstPid === localPlayerId ? firstIdx : secondIdx;
                        const otherIdx = firstPid === otherPid ? firstIdx : secondIdx;
                        targetMsg = `${myName} used the Black King ability and swapped your card ${otherIdx + 1} with their own card ${myIdx + 1}.`;
                    }
                    await advanceTurn({
                        ...updates,
                        ability: null,
                        lastEvent: makeEvent(
                            publicMsg, otherPid, targetMsg,
                            [{ pid: firstPid, idx: firstIdx }, { pid: secondPid, idx: secondIdx }],
                            [
                                { from: { type: 'hand', pid: firstPid, idx: firstIdx }, to: { type: 'hand', pid: secondPid, idx: secondIdx } },
                                { from: { type: 'hand', pid: secondPid, idx: secondIdx }, to: { type: 'hand', pid: firstPid, idx: firstIdx } }
                            ]
                        )
                    });

                } else if (choice === 'pick_any') {
                    // Enter free-pick mode — step 3: player clicks any first card to swap
                    showToast("Now pick any card as the first card to swap.", 'ability', NOTIFY_MS);
                    await pushState({
                        ability: {
                            ...a,
                            step: 3,
                            peekFirst: { pid: firstPid, idx: firstIdx },
                            peekSecond: { pid: secondPid, idx: secondIdx },
                            swapFirst: null
                        }
                    });

                } else {
                    // Keep everything
                    const otherPid = firstPid === localPlayerId ? secondPid : (secondPid === localPlayerId ? firstPid : null);
                    showToast("Kept everything as is.", 'info', NOTIFY_MS);
                    await advanceTurn({
                        ability: null,
                        lastEvent: makeEvent(
                            `${myName} used the Black King ability to peek at two cards, then kept everything as is.`,
                            otherPid,
                            otherPid ? `${myName} used the Black King ability to peek at your card and another, then kept everything as is.` : null,
                            [{ pid: firstPid, idx: firstIdx }, { pid: secondPid, idx: secondIdx }]
                        )
                    });
                }
            })();
            return;
        }

        if (a.step === 3) {
            // Free-pick mode: player selects the first card they want to swap (any card on the board)
            showToast(`Selected ${describeSlot(pid, idx)}. Now pick the second card to swap it with.`, 'ability', NOTIFY_MS);
            await pushState({ ability: { ...a, step: 4, swapFirst: { pid, idx } } });
            return;
        }

        if (a.step === 4) {
            // Free-pick mode: second card — must not be the exact same slot as the first
            if (a.swapFirst && a.swapFirst.pid === pid && a.swapFirst.idx === idx) {
                showToast("That's the same card. Pick a different one.", 'warning', NOTIFY_MS);
                return;
            }
            const sfPid = a.swapFirst.pid;
            const sfIdx = a.swapFirst.idx;
            const firstCards = [...gameState.players[sfPid].cards];
            const secondCards = sfPid === pid ? firstCards : [...gameState.players[pid].cards];
            const tmp = firstCards[sfIdx];
            firstCards[sfIdx] = secondCards[idx];
            secondCards[idx] = tmp;
            const updates = { [`players.${sfPid}.cards`]: firstCards };
            if (sfPid !== pid) updates[`players.${pid}.cards`] = secondCards;
            const myName = gameState.players[localPlayerId]?.name || 'A player';
            const involvesMe = sfPid === localPlayerId || pid === localPlayerId;
            const otherPid = sfPid === localPlayerId ? pid : (pid === localPlayerId ? sfPid : null);
            showToast(`Swapped ${describeSlot(sfPid, sfIdx)} with ${describeSlot(pid, idx)}!`, 'success', NOTIFY_MS);
            const publicMsg = `${myName} used the Black King ability and swapped ${describeSlot(sfPid, sfIdx)} with ${describeSlot(pid, idx)}.`;
            let targetMsg = null;
            if (involvesMe && otherPid) {
                const myIdx = sfPid === localPlayerId ? sfIdx : idx;
                const opIdx = sfPid === otherPid ? sfIdx : idx;
                targetMsg = `${myName} used the Black King ability and swapped your card ${opIdx + 1} with their card ${myIdx + 1}.`;
            }
            await advanceTurn({
                ...updates,
                ability: null,
                lastEvent: makeEvent(
                    publicMsg, otherPid, targetMsg,
                    [{ pid: sfPid, idx: sfIdx }, { pid, idx }],
                    [
                        { from: { type: 'hand', pid: sfPid, idx: sfIdx }, to: { type: 'hand', pid, idx } },
                        { from: { type: 'hand', pid, idx }, to: { type: 'hand', pid: sfPid, idx: sfIdx } }
                    ]
                )
            });
            return;
        }
    }
}

// ==========================================
// Snap
// ==========================================
// NOTE ON HAND ARRAYS: a player's `cards` array always keeps its original
// slot positions for the whole round. Removing a card (successful snap)
// sets that slot to `null` rather than splicing it out — splicing would
// shift every later card down an index, silently reshuffling the player's
// own memorised layout. Likewise, adding a card back in (a given-away card,
// or a penalty card) fills the first available `null` slot if one exists,
// and only appends a brand new slot at the end if the hand has no gaps.
function firstEmptySlot(cards) {
    for (let i = 0; i < cards.length; i++) {
        if (cards[i] === null || cards[i] === undefined) return i;
    }
    return -1;
}

// Guards against a single client firing off multiple overlapping snap
// transactions. Each snap now does a real network round-trip (a Firestore
// transaction always hits the server, never the local cache), so if a
// player double- or triple-clicks while waiting — which is exactly what
// people do when something feels slow — every extra click used to kick off
// its own competing transaction. Those don't just waste a request: they
// contend with each other AND with the transaction already in flight,
// which is what actually made things feel laggy. Now only one snap
// attempt per client is ever in flight at a time.
let snapInFlight = false;

// Draws a penalty card straight from a room-document snapshot (as read
// inside a Firestore transaction), rather than from the local `gameState`
// cache. Mirrors `drawCardReplenishingIfNeeded`, but must not touch
// `gameState` because transaction callbacks can be retried by the SDK with
// a fresher read — using the stale local cache here would silently
// reintroduce the exact race this rewrite is meant to close.
function drawCardFromRoomData(data) {
    let deck = [...(data.deck || [])];
    let discard = [...(data.discard || [])];
    const replenished = reshuffleDiscardIntoDeckIfNeeded(deck, discard, { silent: true });
    if (!replenished) return null;
    deck = replenished.deck;
    discard = replenished.discard;
    const card = deck.pop();
    return { card, deck, discard };
}

// Snap resolution is done as a single Firestore transaction so that when
// several players click "snap" at the same instant, exactly one of them
// can win it — Firestore serializes the competing transactions, and every
// loser's callback is automatically retried against the state left behind
// by the winner, so it naturally sees the card already gone (or the
// discard pile already changed) instead of racing against a stale local
// cache. This replaces the old two-step "claim a snapLock field, then
// hope nobody else claimed it in the same window" approach, which had a
// real window where two clients could both read the lock as free and both
// think they'd won.
async function attemptSnap(pid, idx) {
    if (snapInFlight) return; // prevent overlapping room transactions
    snapInFlight = true;
    // Lift the card at once, so the tap is felt before the server answers.
    snapPendingKey = `${pid}-${idx}`;
    renderGameBoard();
    const clearSnap = () => { snapInFlight = false; snapPendingKey = null; if (gameState.status === 'PLAYING') renderGameBoard(); };
    if (roomActionBusy && !(await waitForRoomIdle())) { clearSnap(); return; }
    roomActionBusy = true;

    // If the round-trip is taking a noticeable moment (slow connection,
    // heavy contention from several people snapping at once), let the
    // player know something is actually happening rather than leaving them
    // wondering if their click registered at all. Cleared as soon as we
    // have an answer, so on a fast connection this never appears.
    const slowNoticeTimer = setRoomTimeout(() => {
        showToast("Checking your snap...", 'info', 1200);
    }, 500);

    playSfx('cardSnap');
    const roomRef = doc(db, "rooms", roomCode);
    const myName = gameState.players[localPlayerId]?.name || 'A player';

    let result;
    try {
        result = await runTransaction(db, async (tx) => {
            const snapDoc = await tx.get(roomRef);
            if (!snapDoc.exists()) return { outcome: 'noop' };
            const data = snapDoc.data();

            const active = data.turnOrder?.[data.currentTurnIdx] === localPlayerId;
            const lastChanceEndsAt = data.lastChanceEndsAt?.toMillis?.() || ((data.lastChanceStartedAt?.toMillis?.() || 0) + (data.lastChanceDurationMs || 5000));
            const lastChanceOpen = data.turnPhase === 'LAST_CHANCE' && lastChanceEndsAt && Date.now() + serverClockOffsetMs < lastChanceEndsAt;
            if (data.status !== 'PLAYING' || (data.gameType && data.gameType !== 'dutch') || data.pendingGive || !data.players?.[localPlayerId] || !data.players?.[pid] || data.roundNumber !== gameState.roundNumber || !data.discard || data.discard.length === 0 || (active && data.turnPhase !== 'AWAIT_DRAW' && !lastChanceOpen) || (data.turnPhase === 'LAST_CHANCE' && !lastChanceOpen)) {
                return { outcome: 'noop' };
            }
            if (data.discardSnapped) return { outcome: 'locked' };
            const topCard = data.discard[data.discard.length - 1];
            const targetCard = data.players?.[pid]?.cards?.[idx];

            // The slot is already empty — someone else's snap (or a give-away)
            // beat us to it between when we clicked and when this transaction
            // got to run. Penalize us for being too slow rather than silently
            // doing nothing, and don't try to guess who won it.
            if (!targetCard) {
                const drawn = drawCardFromRoomData(data);
                if (!drawn) return { outcome: 'no-cards' };
                const myCards = [...(data.players[localPlayerId].cards || [])];
                const emptyIdx = firstEmptySlot(myCards);
                const penaltyIdx = emptyIdx !== -1 ? emptyIdx : myCards.length;
                if (emptyIdx !== -1) { myCards[emptyIdx] = drawn.card; } else { myCards.push(drawn.card); }
                const slowEvent = makeEvent(`${myName} was too slow. That card was already snapped! ${myName} takes a penalty.`, null, null, [], [{ from: { type: 'deck' }, to: { type: 'hand', pid: localPlayerId, idx: penaltyIdx } }]);
                tx.update(roomRef, { stateVersion: (data.stateVersion || 0) + 1, ...countStat(data, localPlayerId, 'misses'),
                    deck: drawn.deck, discard: drawn.discard,
                    [`players.${localPlayerId}.cards`]: myCards,
                    lastEvent: slowEvent, lastAction: { id: slowEvent.id, type: 'penalty', by: localPlayerId, to: { pid: localPlayerId, idx: penaltyIdx } }
                });
                return { outcome: 'too-slow', penaltyIdx };
            }

            if (targetCard.name === topCard.name) {
                const targetCards = [...data.players[pid].cards];
                targetCards[idx] = null; // leave the slot empty in place — don't shift other cards
                const newDiscard = [...data.discard, targetCard];
                if (pid === localPlayerId) {
                    tx.update(roomRef, { stateVersion: (data.stateVersion || 0) + 1, ...countStat(data, localPlayerId, 'snaps'),
                        [`players.${pid}.cards`]: targetCards, discard: newDiscard, discardSnapped: true,
                        lastEvent: makeEvent(`${myName} snapped one of their own cards.`, null, null, [{ pid, idx }], [{ from: { type: 'hand', pid, idx }, to: { type: 'discard' } }]),
                        lastAction: { id: Math.random().toString(36).slice(2, 10), type: 'snap', by: localPlayerId, from: { pid, idx }, to: { type: 'discard' }, slots: [{ pid, idx }] }
                    });
                    return { outcome: 'snap-own' };
                } else {
                    const oppName = data.players[pid]?.name || 'them';
                    // Normally the snapper now owes the victim a card from
                    // their own hand. But if the snapper's hand is itself
                    // completely empty (every one of their cards already
                    // snapped away earlier this round), there's nothing to
                    // give — creating a pendingGive here would softlock the
                    // game waiting on a card that can never be picked. In
                    // that case, just let the snap stand with no give-away.
                    const giverHasCard = (data.players[localPlayerId]?.cards || []).some(Boolean);
                    const updates = {
                        stateVersion: (data.stateVersion || 0) + 1,
                        [`players.${pid}.cards`]: targetCards,
                        discard: newDiscard, discardSnapped: true,
                        lastEvent: makeEvent(
                            giverHasCard
                                ? `${myName} snapped ${oppName}'s card ${idx + 1}!`
                                : `${myName} snapped ${oppName}'s card ${idx + 1}, but had no card of their own to give in return!`,
                            pid,
                            giverHasCard
                                ? `${myName} snapped your card ${idx + 1}!`
                                : `${myName} snapped your card ${idx + 1}, but had nothing to give you in return!`,
                            [{ pid, idx }], [{ from: { type: 'hand', pid, idx }, to: { type: 'discard' } }]
                        ),
                        lastAction: { id: Math.random().toString(36).slice(2, 10), type: 'snap', by: localPlayerId, from: { pid, idx }, to: { type: 'discard' }, slots: [{ pid, idx }] }
                    };
                    if (giverHasCard) {
                        updates.pendingGive = { fromPid: localPlayerId, toPid: pid, toIdx: idx };
                    }
                    tx.update(roomRef, { ...updates, ...countStat(data, localPlayerId, 'snaps'), stateVersion: (data.stateVersion || 0) + 1 });
                    return { outcome: 'snap-opponent', oppName, giverHasCard };
                }
            }

            // Wrong card — penalty.
            const drawn = drawCardFromRoomData(data);
            if (!drawn) return { outcome: 'no-cards' };
            const myCards = [...(data.players[localPlayerId].cards || [])];
            const emptyIdx = firstEmptySlot(myCards);
            const penaltyIdx = emptyIdx !== -1 ? emptyIdx : myCards.length;
            if (emptyIdx !== -1) { myCards[emptyIdx] = drawn.card; } else { myCards.push(drawn.card); }
            const wrongEvent = makeEvent(`${myName} attempted a snap but got it wrong and took a penalty card.`, null, null, [], [{ from: { type: 'deck' }, to: { type: 'hand', pid: localPlayerId, idx: penaltyIdx } }]);
            tx.update(roomRef, { stateVersion: (data.stateVersion || 0) + 1, ...countStat(data, localPlayerId, 'misses'),
                deck: drawn.deck, discard: drawn.discard,
                [`players.${localPlayerId}.cards`]: myCards,
                lastEvent: wrongEvent, lastAction: { id: wrongEvent.id, type: 'wrongSnap', by: localPlayerId, from: { pid, idx }, to: { pid: localPlayerId, idx: penaltyIdx } }
            });
            return { outcome: 'wrong', penaltyIdx };
        });
    } catch (e) {
        console.error('Snap transaction failed', e);
        showToast("Couldn't process that snap. Try again.", 'error', NOTIFY_MS);
        clearRoomTimeout(slowNoticeTimer);
        pushFails++;
        roomActionBusy = false;
        clearSnap();
        return;
    }
    clearRoomTimeout(slowNoticeTimer);
    roomActionBusy = false;
    clearSnap();

    switch (result.outcome) {
        case 'snap-own':
            showToast("Snap! The card left your hand.", 'success', NOTIFY_MS);
            highlightSlots([{ pid, idx }], NOTIFY_MS);
            break;
        case 'snap-opponent':
            if (result.giverHasCard) {
                showToast(`Snapped ${result.oppName}'s card! Now pick one of your cards to give them.`, 'success', NOTIFY_MS);
            } else {
                showToast(`Snapped ${result.oppName}'s card! You had nothing to give back.`, 'success', NOTIFY_MS);
            }
            highlightSlots([{ pid, idx }], NOTIFY_MS);
            break;
        case 'wrong':
            playSfx('error');
            if (gameState.players[pid]?.cards?.[idx]) reveal(pid, idx, gameState.players[pid].cards[idx], 900);
            showToast("Wrong snap. A penalty card was added to your hand.", 'error', NOTIFY_MS);
            highlightSlots([{ pid: localPlayerId, idx: result.penaltyIdx }], NOTIFY_MS);
            break;
        case 'too-slow':
            showToast("Too slow, someone snapped that first. A penalty card was added.", 'error', NOTIFY_MS);
            highlightSlots([{ pid: localPlayerId, idx: result.penaltyIdx }], NOTIFY_MS);
            break;
        case 'no-cards':
            showToast("No cards left to draw. Deck and discard are both empty!", 'warning');
            break;
        default:
            break; // noop — stale click, nothing to do
    }
}

// ==========================================
// Rules Modal
// ==========================================
const rulesModal = document.getElementById("rulesModal");
document.getElementById("rulesBtn").addEventListener("click", () => rulesModal.classList.remove("hidden"));
document.getElementById("closeRulesBtn").addEventListener("click", () => rulesModal.classList.add("hidden"));
rulesModal.addEventListener("click", (e) => { if (e.target === rulesModal) rulesModal.classList.add("hidden"); });

// ==========================================
// Leaderboard Modal
// ==========================================
document.getElementById("leaderboardBtn").addEventListener("click", openLeaderboard);
document.getElementById("closeLeaderboardBtn").addEventListener("click", () => {
    document.getElementById("leaderboardModal").classList.add("hidden");
});
document.getElementById("leaderboardModal").addEventListener("click", (e) => {
    if (e.target === document.getElementById("leaderboardModal"))
        document.getElementById("leaderboardModal").classList.add("hidden");
});

// ==========================================
// Party Chat (Discord-style)
// ==========================================
let chatUnsub = null;         // Firestore listener for the room's chat subcollection
let chatOpen = false;         // whether the full panel is open
let chatPresenceMap = null; // last presence snapshot, so the member list can repaint when players change
let chatMembersUnsub = null;  // RTDB presence listener feeding the member list
let chatMembersVisible = true; // member sidebar shown/hidden inside the open panel
let chatLastGroupSenderId = null; // for message grouping (consecutive same-sender)
let chatLastGroupAt = 0;         // time of the last line, so a long gap starts a new block
let chatUnreadCount = 0;
const CHAT_GROUP_GAP_MS = 5 * 60 * 1000;

const chatLauncher = document.getElementById('chat-launcher');
const chatPanel = document.getElementById('party-chat-panel');
const chatToggle = document.getElementById('chat-toggle');
const chatCloseBtn = document.getElementById('chat-close-btn');
const chatMembersToggleBtn = document.getElementById('chat-members-toggle');
const chatBadge = document.getElementById('chat-badge');
const chatMessages = document.getElementById('chat-messages');
const chatEmpty = document.getElementById('chat-empty');
const chatInput = document.getElementById('chat-input');
const chatSendBtn = document.getElementById('chat-send-btn');
const chatMembersList = document.getElementById('chat-members-list');
const chatMembersHeading = document.getElementById('chat-members-heading');

// Only show the launcher/panel when a game room is active
function showChatPanel() { if (!chatOpen) chatLauncher.classList.remove('is-hidden'); }
function hideChatPanel() {
    chatLauncher.classList.add('is-hidden');
    chatPanel.classList.add('chat-collapsed');
}
hideChatPanel(); // hidden on load until a room is joined

function openChatPanel() {
    chatOpen = true;
    chatPanel.classList.remove('chat-collapsed');
    chatLauncher.classList.add('is-hidden');
    setChatUnread(0);
    requestAnimationFrame(() => { chatMessages.scrollTop = chatMessages.scrollHeight; });
    chatInput.focus();
}

function closeChatPanel() {
    chatOpen = false;
    chatPanel.classList.add('chat-collapsed');
    chatLauncher.classList.remove('is-hidden');
}

chatToggle.addEventListener('click', (e) => {
    // Ignore clicks on header action buttons — they have their own handlers
    if (e.target.closest('.chat-header-btn')) return;
    if (chatOpen) closeChatPanel(); else openChatPanel();
});
chatLauncher.addEventListener('click', openChatPanel);
chatLauncher.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openChatPanel(); }
});
chatPanel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeChatPanel(); chatLauncher.focus(); }
});

function setChatUnread(n) {
    chatUnreadCount = n;
    chatBadge.classList.toggle('has-new', n > 0);
    chatBadge.textContent = n > 9 ? '9+' : n || '';
    chatLauncher.setAttribute('aria-label', n ? `Party chat, ${n} new` : 'Party chat');
}
chatCloseBtn.addEventListener('click', closeChatPanel);

chatMembersToggleBtn.addEventListener('click', () => {
    chatMembersVisible = !chatMembersVisible;
    chatPanel.classList.toggle('members-hidden', !chatMembersVisible);
    chatMembersToggleBtn.classList.toggle('is-active', chatMembersVisible);
});

function formatChatTime(ts) {
    if (!ts) return '';
    const d = ts.toDate ? ts.toDate() : new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// Profile photo that fills its circle; falls back to the initial if the photo fails to load.
function avatarImg(src, initial) {
    return `<img src="${escapeHtml(src)}" alt="" referrerpolicy="no-referrer" decoding="async" data-i="${escapeHtml(initial)}" onerror="this.replaceWith(this.dataset.i)" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block">`;
}

// Renders a Discord-style avatar circle: emoji > photo > initial-letter fallback
function buildAvatarStyle(name, avatarEmoji, photoURL) {
    if (avatarEmoji && glyphKey(avatarEmoji)) {
        return { html: glyph(avatarEmoji, 20), bg: '' };
    } else if (photoURL) {
        try {
            const url = new URL(photoURL, location.origin);
            if (!['http:', 'https:'].includes(url.protocol)) throw new Error('invalid avatar URL');
            return { html: avatarImg(url.href, (name || '?').trim().charAt(0).toUpperCase() || '?'), bg: '' };
        } catch (_) { /* use the initial fallback for an invalid profile URL */ }
    }
    const initial = (name || '?').trim().charAt(0).toUpperCase() || '?';
    return { html: escapeHtml(initial), bg: '' };
}

function getPlayerAvatarInfo(pid, fallbackName) {
    const p = gameState.players && gameState.players[pid];
    return {
        name: p?.name || fallbackName || 'Player',
        avatarEmoji: p?.avatarEmoji || null,
        photoURL: p?.photoURL || null
    };
}

function appendChatMessage({ senderId, senderName, text, ts }, quiet = false) {
    const isMe = senderId === localPlayerId;

    // Remove "no messages" placeholder
    if (chatEmpty && chatEmpty.parentNode === chatMessages) {
        chatEmpty.remove();
    }

    const info = getPlayerAvatarInfo(senderId, senderName);
    const avatar = buildAvatarStyle(info.name, info.avatarEmoji, info.photoURL);
    const timeStr = formatChatTime(ts);

    const at = ts?.toMillis ? ts.toMillis() : Date.now();
    const nearBottom = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 60;

    // Lines from the same person stack under their first one. Each line is its own
    // row in the list, so a long run never squeezes into columns.
    const row = document.createElement('div');
    if (chatLastGroupSenderId === senderId && at - chatLastGroupAt < CHAT_GROUP_GAP_MS) {
        row.className = 'chat-msg-solo';
        row.innerHTML = `
            <span class="chat-msg-hover-time">${timeStr}</span>
            <span class="chat-msg-line">${escapeHtml(text)}</span>`;
    } else {
        row.className = 'chat-msg-group';
        row.innerHTML = `
            <div class="chat-group-avatar" style="${avatar.bg}">${avatar.html}</div>
            <div class="chat-group-body">
                <div class="chat-group-headline">
                    <span class="chat-group-sender${isMe ? ' is-me' : ''}">${isMe ? 'You' : escapeHtml(info.name)}</span>
                    <span class="chat-group-time">${timeStr}</span>
                </div>
                <div class="chat-msg-line">${escapeHtml(text)}</div>
            </div>`;
    }
    chatMessages.appendChild(row);
    chatLastGroupSenderId = senderId;
    chatLastGroupAt = at;

    // Keep the newest line in view unless the reader has scrolled up to read back
    if (nearBottom || isMe) chatMessages.scrollTop = chatMessages.scrollHeight;

    if (!chatOpen && !isMe && !quiet) setChatUnread(chatUnreadCount + 1);
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Subscribe to the room's chat subcollection (most recent 80 messages)
function subscribeChatForRoom(code) {
    if (chatUnsub) { chatUnsub(); chatUnsub = null; }

    // Reset messages area + grouping state
    chatMessages.innerHTML = '';
    chatMessages.appendChild(chatEmpty);
    chatEmpty.style.display = '';
    chatLastGroupSenderId = null;
    chatLastGroupAt = 0;
    setChatUnread(0);

    const chatRef = collection(db, 'rooms', code, 'chat');
    const chatQuery = query(chatRef, orderBy('ts', 'asc'), limitToLast(80));

    let firstLoad = true;
    chatUnsub = onSnapshot(chatQuery, (snap) => {
        if (roomCode !== code) return;
        if (firstLoad) {
            // On first load, render all existing messages without unread badges
            snap.docs.forEach(d => appendChatMessage(d.data({ serverTimestamps: 'estimate' }), true));
            firstLoad = false;
        } else {
            // Incremental: only process new messages
            snap.docChanges().forEach(change => {
                if (change.type === 'added') {
                    appendChatMessage(change.doc.data({ serverTimestamps: 'estimate' }));
                }
            });
        }
    }, (err) => console.warn('Chat listener stopped:', err));
}

function unsubscribeChat() {
    if (chatUnsub) { chatUnsub(); chatUnsub = null; }
}

async function sendChatMessage() {
    const text = chatInput.value.trim();
    if (!text || !roomCode) return;

    // Verify sender is still in the room players list
    if (!gameState.players || !gameState.players[localPlayerId]) return;

    const senderName = gameState.players[localPlayerId]?.name || 'Player';

    chatInput.value = '';
    chatInput.focus();

    try {
        await addDoc(collection(db, 'rooms', roomCode, 'chat'), {
            senderId: localPlayerId,
            senderName,
            text,
            ts: serverTimestamp()
        });
    } catch (err) {
        console.warn('Chat send failed:', err);
        showToast('Could not send message. Check your connection.', 'error', 3000);
    }
}

chatSendBtn.addEventListener('click', sendChatMessage);
chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); sendChatMessage(); }
});

// ==========================================
// Party Chat — member list (Discord-style sidebar)
// ==========================================
// Renders the member sidebar from gameState.players, marking online status
// from the same RTDB presence data already used for disconnect detection.
function renderChatMembers(presentMap) {
    if (!gameState.players) { chatMembersList._html = ''; chatMembersList.innerHTML = ''; chatMembersHeading.textContent = 'Players: 0'; return; }

    const pids = Object.keys(gameState.players);
    chatMembersHeading.textContent = `Players: ${pids.length}`;

    // Online members first, then offline, alphabetical-ish by join order otherwise
    const sorted = [...pids].sort((a, b) => {
        const aOnline = presentMap ? !!presentMap[a] : true;
        const bOnline = presentMap ? !!presentMap[b] : true;
        if (aOnline === bOnline) return 0;
        return aOnline ? -1 : 1;
    });

    const listHtml = sorted.map(pid => {
        const p = gameState.players[pid];
        const isMe = pid === localPlayerId;
        const isHost = gameState.hostId === pid;
        const isOnline = presentMap ? !!presentMap[pid] : true; // unknown until presence loads
        const avatar = buildAvatarStyle(p?.name, p?.avatarEmoji, p?.photoURL);
        return `
            <div class="chat-member-row${isOnline ? ' is-online' : ''}">
                <div class="chat-member-avatar-wrap">
                    <div class="chat-member-avatar" style="${avatar.bg}${isOnline ? '' : 'filter:grayscale(60%);opacity:0.6;'}">${avatar.html}</div>
                    <div class="chat-member-status${isOnline ? ' is-online' : ''}"></div>
                </div>
                <span class="chat-member-name">${escapeHtml(p?.name || 'Player')}${isHost ? '<svg class="chat-member-crown" width="11" height="11" aria-label="Host"><use href="#i-crown"/></svg>' : ''}${isMe ? ' <span class="you-tag">(you)</span>' : ''}</span>
            </div>`;
    }).join('');
    if (chatMembersList._html !== listHtml) { chatMembersList._html = listHtml; chatMembersList.innerHTML = listHtml; }
}

function subscribeChatMembers(code) {
    unsubscribeChatMembers();
    const presenceListRef = ref(rtdb, `presence/${code}`);
    chatMembersUnsub = onValue(presenceListRef, (snap) => {
        if (roomCode !== code) return;
        chatPresenceMap = snap.val() || {};
        renderChatMembers(chatPresenceMap);
    }, () => { /* presence unreadable: the list still shows everyone at the table */ });
}

function unsubscribeChatMembers() {
    if (chatMembersUnsub) { chatMembersUnsub(); chatMembersUnsub = null; }
}

// Hook into room subscription setup — show chat when a room is joined
function onChatRoomJoined(code) {
    showChatPanel();
    subscribeChatForRoom(code);
    subscribeChatMembers(code);
    renderChatMembers(null); // paint immediately from gameState while presence loads
}

function onChatRoomLeft() {
    hideChatPanel();
    const tbRoom = document.getElementById('tbRoomCode');
    if (tbRoom) tbRoom.textContent = '';
    unsubscribeChat();
    unsubscribeChatMembers();
    chatPresenceMap = null;
    chatOpen = false;
    chatPanel.classList.add('chat-collapsed');
    chatPanel.classList.remove('members-hidden');
    chatMembersVisible = true;
    chatMembersToggleBtn.classList.add('is-active');
    setChatUnread(0);
    chatMessages.innerHTML = '';
    chatMessages.appendChild(chatEmpty);
    chatMembersList.innerHTML = '';
    chatMembersHeading.textContent = 'Players: 0';
    chatLastGroupSenderId = null;
    chatLastGroupAt = 0;
}


// Card tips: hover a face-up card (or tap it on touch screens) to see its value and power.
(() => {
    const tip = document.getElementById('cardTip');
    if (!tip) return;
    let current = null, hideTimer = 0;
    const findCard = (el) => {
        for (let n = el; n && n !== document.body; n = n.parentElement) {
            if (n.classList.contains('game-card')) return null; // a tip here would cover the cards beside it
            if (n.querySelector?.(':scope > .card-tip-data')) return n;
        }
        return null;
    };
    const show = (card) => {
        const text = card.querySelector(':scope > .card-tip-data')?.textContent;
        if (!text) return hide();
        clearTimeout(hideTimer);
        current = card;
        tip.textContent = text;
        tip.hidden = false;
        const r = card.getBoundingClientRect(), t = tip.getBoundingClientRect();
        let x = r.left + r.width / 2 - t.width / 2;
        x = Math.max(8, Math.min(innerWidth - t.width - 8, x));
        let y = r.top - t.height - 8;
        if (y < 8) y = r.bottom + 8;
        tip.style.left = `${x}px`;
        tip.style.top = `${y}px`;
    };
    const hide = () => { current = null; tip.hidden = true; };
    document.addEventListener('pointerover', (e) => {
        if (e.pointerType !== 'mouse') return;
        const card = findCard(e.target);
        if (card) show(card); else if (current) hideTimer = setTimeout(hide, 80);
    });
    document.addEventListener('click', (e) => {
        const card = findCard(e.target);
        if (card && card !== current) show(card); else if (!card) hide();
    }, true);
    addEventListener('scroll', hide, true);
    addEventListener('resize', hide);
})();
