import { burstFrom, working } from './fx.js';
import { db, doc, getDoc, setDoc, collection, getDocs, runTransaction, updateDoc, serverTimestamp } from './firebase.js';
import { avatar, colorCss, esc, hashColor, toast, toMs, nameHtml, levelFromXP } from './util.js';
import { DECORATIONS, NAME_STYLES, CARD_BACKS, DICE_SKINS, PRICES, TYPE_LABEL, TYPE_PLURAL, itemIdFor, cardBackSrc, dieFace } from './cosmetic-art.js';
import { PER_DAY_MAX, earnedToday } from './shards.js';
import { S, who } from './state.js';
import { modal } from './ui.js';
import { ic } from './icons.js';
import { purchaseCosmeticGift, giftDirectMessage } from './cosmetic-gifts.js';

// One list for the shop. `id` is the shop id (what you own); `ref` is the value saved on your profile.
const entry = (type, x) => ({ ...x, type, ref: x.id, id: itemIdFor(type, x.id), price: PRICES[type], description: x.blurb });
export const COSMETICS = [
    ...DECORATIONS.map(x => entry('decoration', x)),
    ...NAME_STYLES.map(x => entry('name', x)),
    ...CARD_BACKS.map(x => entry('cardback', x)),
    ...DICE_SKINS.map(x => entry('dice', x))
];
// Profile field each type is saved in, and the value that means "nothing on".
const FIELD = { decoration: 'avatarDecoration', name: 'nameStyle', cardback: 'equippedSkin', dice: 'diceSkin' };
const OFF = { decoration: null, name: null, cardback: 'classic', dice: null };
const VERB = { decoration: 'Wear', name: 'Use', cardback: 'Use', dice: 'Use' };
const SHARD = '<img class="shard-icon" src="/assets/img/cosmetics/shard-icon.svg" alt="">';

const QUESTS = [
    { id: 'messages-5', kind: 'messages', threshold: 5, reward: 5, field: 'quest5At', name: 'Say hello', description: 'Send 5 messages today.' },
    { id: 'dutch-finish', kind: 'game', gameId: 'dutch', threshold: 1, reward: 5, field: 'quest5At', name: 'Finish a Dutch game', description: 'Finish one Dutch game today.' },
    { id: 'skyhop-finish', kind: 'game', gameId: 'skyhop', threshold: 1, reward: 5, field: 'quest5At', name: 'Fly a Skyhop race', description: 'Finish one Skyhop match today.' },
    { id: 'messages-20', kind: 'messages', threshold: 20, reward: 15, field: 'quest20At', name: 'Keep chatting', description: 'Send 20 messages today.' },
    { id: 'diceup-finish', kind: 'game', gameId: 'diceup', threshold: 1, reward: 15, field: 'quest20At', name: 'Finish a DiceUp game', description: 'Finish one DiceUp game today.' },
    { id: 'landlord-finish', kind: 'game', gameId: 'landlord', threshold: 1, reward: 15, field: 'quest20At', name: 'Finish a Landlord match', description: 'Finish one Landlord match today.' }
];
const QUEST_GAMES = ['dutch', 'diceup', 'landlord', 'skyhop'];
const WALLET_ID = 'wallet';
const TOKEN_CAP = 5000;
let quotaBlocked = false;
const QUEST_KEY = uid => `chatloop.quests.${uid}`;
const walletRef = uid => doc(db, 'users', uid, 'cosmetics', WALLET_ID);

function utcDay() { return new Date().toISOString().slice(0, 10); }
function questState(uid) {
    const day = utcDay();
    try {
        const saved = JSON.parse(localStorage.getItem(QUEST_KEY(uid)) || 'null');
        if (saved?.day === day) return {
            day,
            messages: Math.max(0, Math.min(20, Number(saved.messages) || 0)),
            ...Object.fromEntries(QUEST_GAMES.map(g => [`${g}Games`, Math.max(0, Math.min(20, Number(saved[`${g}Games`]) || 0))]))
        };
    } catch {}
    return { day, messages: 0, ...Object.fromEntries(QUEST_GAMES.map(g => [`${g}Games`, 0])) };
}
function questProgress(progress, quest) {
    return quest.kind === 'messages' ? progress.messages : progress[`${quest.gameId}Games`] || 0;
}
function questUnit(quest) {
    if (quest.kind === 'messages') return quest.threshold === 1 ? 'message' : 'messages';
    return quest.threshold === 1 ? 'game' : 'games';
}
function saveQuestState(uid, progress) {
    try { localStorage.setItem(QUEST_KEY(uid), JSON.stringify(progress)); } catch {}
    window.dispatchEvent(new CustomEvent('chatloop:quest-progress'));
}
export function recordSentMessage(uid) {
    if (!uid) return;
    const progress = questState(uid);
    progress.messages = Math.min(20, progress.messages + 1);
    saveQuestState(uid, progress);
}
export function recordCompletedGame(uid, gameId, completionKey = '') {
    if (!uid || !QUEST_GAMES.includes(gameId)) return;
    if (completionKey) {
        const key = `chatloop.quest.completions.${uid}.${gameId}`;
        let saved = [];
        try { saved = JSON.parse(localStorage.getItem(key) || '[]'); } catch {}
        if (saved.includes(completionKey)) return;
        try { localStorage.setItem(key, JSON.stringify([...saved.slice(-19), completionKey])); } catch {}
    }
    const progress = questState(uid);
    const field = `${gameId}Games`;
    progress[field] = Math.min(20, progress[field] + 1);
    saveQuestState(uid, progress);
}

async function ensureWallet(uid) {
    const ref = walletRef(uid);
    const snap = await getDoc(ref);
    if (snap.exists()) return snap.data();
    const initial = {
        tokens: 0, quest5At: null, quest20At: null, lastPurchase: null,
        createdAt: serverTimestamp()
    };
    await setDoc(ref, initial);
    return { ...initial, createdAt: new Date() };
}
function cooldownReady(value) {
    const ms = toMs(value);
    return !ms || Date.now() - ms >= 24 * 60 * 60 * 1000;
}
function cooldownText(value) {
    const remaining = 24 * 60 * 60 * 1000 - (Date.now() - toMs(value));
    if (remaining <= 0) return '';
    const hours = Math.ceil(remaining / 3600000);
    return `Available in about ${hours}h`;
}
function quotaMessage(error) {
    if (error?.code === 'resource-exhausted') {
        quotaBlocked = true;
        return 'The site has used up its free saves for today. Buying and equipping work again tomorrow.';
    }
    if (error?.code === 'permission-denied') return 'The site owner still has to publish an update before this can be saved.';
    return 'Could not save that right now. Check your connection and try again.';
}
function byId(id) { return COSMETICS.find(item => item.id === id); }

function cosmeticsLoadingMarkup(activeSection) {
    const isQuests = activeSection === 'quests';
    const cards = Array.from({ length: isQuests ? 3 : 8 }, () => '<div class="cos-skel"></div>').join('');
    return `<div class="store"><p class="sr-only" role="status">Loading ${isQuests ? 'quests' : 'shop'}…</p>
        <nav class="store-bar"><div class="store-tabs"><a class="on">${isQuests ? 'All quests' : 'Browse'}</a></div></nav>
        <section class="store-main"><div class="${isQuests ? 'qgrid' : 'sgrid'}">${cards}</div></section></div>`;
}

// Your profile card as other people see it. Used by the preview dialog.
function profileCardMarkup(p) {
    const banner = colorCss(p.bannerColor) || colorCss(p.profileColor) || hashColor(p.username || p.name);
    return `<div class="pcard cos-card">
        <div class="pc-banner" style="background:${banner}"></div>
        <div class="pc-av">${avatar(p, 80)}</div>
        <div class="pc-body" style="--profile-panel-fill:${colorCss(p.profileBodyColor) || 'var(--rail)'}"><div class="pc-name">${nameHtml(p)}</div>
            <div class="pc-sec"><h5>About me</h5><p>${esc(p.bio || 'This is how your profile card looks to other people.')}</p></div></div>
    </div>`;
}
// A chat line with your name in the style, for name style cards.
function chatLineMarkup(p, big) {
    return `<div class="cos-chat${big ? ' big' : ''}">${avatar({ ...p, avatarDecoration: null }, big ? 40 : 32)}<div><b class="cos-chat-name">${nameHtml(p)}</b><span>${big ? 'Good game, everyone. Rematch?' : 'Good game, everyone.'}</span></div></div>`;
}
// Shop art for an item, small (grid card) or big (preview dialog).
function itemArt(item, profile, big = false) {
    if (item.type === 'decoration') return `<div class="cos-deco-stage">${avatar({ ...profile, avatarDecoration: item.ref }, big ? 132 : 104)}</div>`;
    if (item.type === 'name') return chatLineMarkup({ ...profile, nameStyle: item.ref }, big);
    if (item.type === 'cardback') return `<div class="cos-cards${big ? ' big' : ''}"><img src="${cardBackSrc(item.ref)}" alt=""><img src="${cardBackSrc(item.ref)}" alt=""><img src="${cardBackSrc(item.ref)}" alt=""></div>`;
    return `<div class="cos-dice${big ? ' big' : ''}">${dieFace(item.ref, 5)}${dieFace(item.ref, 3)}${big ? dieFace(item.ref, 6) : ''}</div>`;
}

const STAGE = { purple: ['#3b2380', '#120a2c'], gold: ['#7a5410', '#1d1404'], pink: ['#6d2559', '#1a0a1d'], green: ['#0f5a4a', '#06191a'], orange: ['#7a2e0c', '#1c0a04'], red: ['#6d1825', '#1b070b'], white: ['#3a3d4a', '#121319'], blue: ['#173f6d', '#081425'] };
function openCosmeticPreview(item, profile, trigger, state = {}) {
    const p = { ...profile, [FIELD[item.type]]: item.ref };
    const [c1, c2] = STAGE[item.colour] || STAGE.purple;
    const label = state.owned ? (state.equipped ? 'Take off' : `${VERB[item.type]} this ${TYPE_LABEL[item.type].toLowerCase()}`) : `Buy for ${item.price} shards`;
    const stage = item.type === 'decoration' || item.type === 'name' ? `<div class="cpv-card">${profileCardMarkup(p)}</div>` : `<div class="cpv-game">${itemArt(item, profile, true)}</div>`;
    const overlay = document.createElement('div');
    overlay.className = 'cos-preview-backdrop';
    overlay.innerHTML = `<section class="cpv" role="dialog" aria-modal="true" aria-labelledby="cosPreviewTitle" tabindex="-1">
        <div class="cpv-info">
            <div class="cpv-thumb">${item.type === 'name' ? chatLineMarkup(p) : item.type === 'decoration' ? avatar(p, 88) : itemArt(item, profile)}</div>
            <h2 id="cosPreviewTitle">${esc(item.name)}</h2>
            <p>${esc(item.description)}</p>
            <div class="cpv-row"><span>${TYPE_LABEL[item.type]}</span><b>${state.owned ? (state.why || 'Owned') : `${SHARD}${item.price}`}</b></div>
            <button class="btn btn-primary btn-block" type="button" data-cpv-act ${!state.owned && !state.canAfford ? 'disabled' : ''}>${label}</button>
            ${!state.owned && !state.canAfford ? `<small class="cos-muted">You need ${item.price} shards. <a href="#/quests" data-cpv-link>Earn more in quests</a></small>` : ''}
        </div>
        <div class="cpv-stage" style="--s1:${c1};--s2:${c2}">
            <button class="icon-x" type="button" aria-label="Close preview" data-preview-close>×</button>
            ${stage}
        </div>
    </section>`;
    const dialog = overlay.querySelector('.cpv');
    let closed = false;
    const close = () => { if (closed) return; closed = true; overlay.remove(); window.removeEventListener('keydown', onKey); trigger?.focus?.(); };
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    overlay.querySelectorAll('[data-preview-close], [data-cpv-link]').forEach(b => b.addEventListener('click', close));
    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    overlay.querySelector('[data-cpv-act]').addEventListener('click', () => { close(); state.onAction?.(); });
    window.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    dialog.focus();
}

async function buy(uid, item) {
    const wallet = walletRef(uid), itemRef = doc(db, 'users', uid, 'cosmetics', item.id);
    return runTransaction(db, async tx => {
        const [w, owned] = await Promise.all([tx.get(wallet), tx.get(itemRef)]);
        if (!w.exists()) throw new Error('wallet-missing');
        if (owned.exists()) throw new Error('already-owned');
        const tokens = Number(w.data().tokens) || 0;
        if (tokens < item.price) throw new Error('not-enough-tokens');
        tx.update(wallet, { tokens: tokens - item.price, lastPurchase: item.id });
        tx.set(itemRef, { ownedAt: serverTimestamp(), type: item.type });
    });
}

function openGiftDialog(uid, item, ownerMode, wallet, onComplete) {
    const friends = Object.entries(S.friends).filter(([id, f]) => id !== uid && f.state === 'friends')
        .map(([id, f]) => ({ id, person: who(id, { name: f.name }) }));
    let selected = null, giftedTo = null;
    const m = modal({
        title: `Gift ${item.name}`, left: true,
        sub: ownerMode ? 'Owner mode covers the cost of this gift.' : `This gift costs ${item.price} Shards.`,
        body: `<div class="gift-picker">
            <label class="field"><span>Find a friend or enter a user ID</span><input data-gift-search maxlength="128" placeholder="Name or user ID" autocomplete="off"></label>
            <div class="gift-find"><button class="btn btn-ghost btn-sm" type="button" data-gift-find>Find by ID</button></div>
            <div class="gift-results" data-gift-results></div><p class="gift-status" data-gift-status role="status"></p>
            <label class="field"><span>Personal DM note (optional)</span><textarea data-gift-note maxlength="240" rows="2" placeholder="Write a little note"></textarea></label>
        </div>`,
        foot: `<button class="btn btn-ghost" type="button" data-gift-cancel>Cancel</button><button class="btn btn-primary" type="button" data-gift-confirm disabled>${ic('gift', 18)} ${ownerMode ? 'Send free gift' : `Gift for ${item.price} Shards`}</button>`
    });
    const search = m.body.querySelector('[data-gift-search]');
    const results = m.body.querySelector('[data-gift-results]');
    const status = m.body.querySelector('[data-gift-status]');
    const note = m.body.querySelector('[data-gift-note]');
    const confirm = m.foot.querySelector('[data-gift-confirm]');
    const canAfford = ownerMode || Number(wallet.tokens) >= item.price;
    function drawResults() {
        const term = search.value.trim().toLowerCase();
        const matches = friends.filter(({ id, person }) => id.toLowerCase().includes(term) || person.username.toLowerCase().includes(term));
        results.innerHTML = matches.length ? matches.map(({ id, person }) => `<button type="button" class="gift-person${selected?.id === id ? ' selected' : ''}" data-gift-person="${esc(id)}" aria-pressed="${selected?.id === id}">${avatar(person, 32)}<span>${esc(person.username)}</span></button>`).join('')
            : '<p class="gift-empty">No matching friends. You can find someone by their user ID.</p>';
    }
    function select(id, person) {
        if (giftedTo) return;
        selected = { id, person };
        status.textContent = canAfford ? `Gift to ${person.username}` : 'You need more Shards to send this gift.';
        confirm.disabled = !canAfford;
        drawResults();
    }
    search.addEventListener('input', drawResults);
    results.addEventListener('click', e => {
        const id = e.target.closest('[data-gift-person]')?.dataset.giftPerson;
        const friend = friends.find(f => f.id === id);
        if (friend) select(friend.id, friend.person);
    });
    m.body.querySelector('[data-gift-find]').addEventListener('click', async () => {
        const id = search.value.trim();
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || id === uid) { status.textContent = 'Enter another player’s user ID.'; return; }
        status.textContent = 'Looking up player…';
        try {
            const snap = await getDoc(doc(db, 'users', id));
            if (!m.node.isConnected) return;
            if (!snap.exists()) { status.textContent = 'No player found with that ID.'; return; }
            select(id, who(id, { name: snap.data().username || 'Player' }));
        } catch { if (m.node.isConnected) status.textContent = 'Could not find that player right now.'; }
    });
    m.foot.querySelector('[data-gift-cancel]').onclick = () => m.close();
    confirm.onclick = async () => {
        if ((!selected && !giftedTo) || !canAfford) return;
        confirm.disabled = true;
        try {
            if (!giftedTo) {
                status.textContent = 'Sending gift…';
                const recipient = selected;
                await purchaseCosmeticGift({ db, doc, runTransaction, serverTimestamp, levelFromXP }, uid, recipient.id, item, ownerMode);
                giftedTo = recipient;
                search.disabled = true;
                m.body.querySelector('[data-gift-find]').disabled = true;
                onComplete();
            }
            status.textContent = 'Gift saved. Sending the DM…';
            const chat = await import('./chat.js');
            const sent = await chat.sendDirect(giftedTo.id, giftDirectMessage(item, note.value));
            if (!sent) throw new Error('gift-dm-failed');
            m.close();
            toast(`${item.name} gifted to ${giftedTo.person.username}.`, 'success');
        } catch (e) {
            if (giftedTo) {
                status.textContent = 'The gift was saved, but the DM could not be sent. Retry the DM without buying again.';
                confirm.textContent = 'Retry DM';
            } else status.textContent = e.message === 'already-owned' ? 'This player already owns that item.'
                : e.message === 'not-enough-tokens' ? 'You need more Shards for this gift.'
                : e.message === 'recipient-missing' ? 'That player could not be found.'
                : quotaMessage(e);
            confirm.disabled = false;
        }
    };
    drawResults();
}
async function claim(uid, quest) {
    const wallet = walletRef(uid);
    await ensureWallet(uid);
    return runTransaction(db, async tx => {
        const snap = await tx.get(wallet);
        if (!snap.exists()) throw new Error('wallet-missing');
        const data = snap.data();
        if (!cooldownReady(data[quest.field])) throw new Error('quest-cooldown');
        const tokens = Number(data.tokens) || 0;
        if (tokens + quest.reward > TOKEN_CAP) throw new Error('wallet-full');
        tx.update(wallet, { tokens: tokens + quest.reward, [quest.field]: serverTimestamp() });
    });
}
// Puts an item on, or takes it off when it is already on. Also clears the old profile effect field.
async function equip(uid, item, profile) {
    const field = FIELD[item.type];
    const value = isOn(profile, item) ? OFF[item.type] : item.ref;
    const patch = { [field]: value };
    if (profile.profileEffect) patch.profileEffect = null;
    await updateDoc(doc(db, 'users', uid), patch);
    profile[field] = value;
    if (profile.profileEffect) profile.profileEffect = null;
    return value !== OFF[item.type];
}
const isOn = (profile, item) => (profile[FIELD[item.type]] || OFF[item.type]) === item.ref;

// Owner mode: an admins/{uid} document, made by hand in the Firebase console, unlocks every item.
// Players cannot write to that collection, so nobody can turn it on for themselves.
async function isAdmin(uid) {
    try { return (await getDoc(doc(db, 'admins', uid))).exists(); } catch { return false; }
}

const COLOURS = { purple: '#8f6bff', blue: '#3e9bd6', green: '#2fb17a', gold: '#e3b341', orange: '#f08a3a', red: '#e0475b', pink: '#e45fa8', white: '#ecebe6' };
const THEMES = { space: 'Space', games: 'Card and dice', fire: 'Fire', royal: 'Royal', arcade: 'Arcade', nature: 'Nature', magic: 'Magic' };
const TYPES = ['decoration', 'name', 'cardback', 'dice'];
const TYPE_DESCRIPTIONS = {
    decoration: 'Decorations for your avatar across ChatLoop.',
    name: 'Fonts and colours for your display name.',
    cardback: 'Card designs to use when playing Dutch.',
    dice: 'Dice designs to use when playing DiceUp.'
};
const QUEST_LOOK = {
    messages: { art: '/assets/img/cosmetics/shop-aurora.svg', icon: '/assets/img/chatloop-icon.png', brand: 'ChatLoop', kind: 'Chat quest', go: '#/friends', goText: 'Open chats' },
    dutch: { art: '/assets/img/dutch-cover-v2.webp', icon: '/assets/img/dutch-icon-v2.svg', brand: 'Dutch', kind: 'Dutch quest', go: '#/games', goText: 'Play Dutch' },
    diceup: { art: '/assets/img/diceup-cover-v2.webp', icon: '/assets/img/diceup-icon-v2.png', brand: 'DiceUp', kind: 'DiceUp quest', go: '#/games', goText: 'Play DiceUp' },
    landlord: { art: '/games/landlord/cover.webp', icon: '/games/landlord/icon.png', brand: 'Landlord', kind: 'Landlord quest', go: '#/games', goText: 'Play Landlord' },
    skyhop: { art: '/games/skyhop/cover.webp', icon: '/games/skyhop/icon.png', brand: 'Skyhop', kind: 'Skyhop quest', go: '#/games', goText: 'Play Skyhop' }
};
const view = { types: new Set(), owned: false, afford: false, colour: null, theme: null, sort: 'featured', filters: innerWidth > 1050, questTab: 'all' };
function untilReset() {
    const now = new Date(), next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const h = Math.floor((next - now) / 3600000), m = Math.floor((next - now) / 60000) % 60;
    return h ? `${h}h ${m}m` : `${m}m`;
}

export async function renderCosmetics(container, uid, profile, onProfileChange = () => {}, activeSection = 'shop') {
    container.setAttribute('aria-busy', 'true');
    container.innerHTML = cosmeticsLoadingMarkup(activeSection);
    try {
        const [walletData, ownedSnap, admin] = await Promise.all([
            ensureWallet(uid),
            getDocs(collection(db, 'users', uid, 'cosmetics')),
            isAdmin(uid)
        ]);
        let wallet = walletData;
        let owned = new Set(ownedSnap.docs.filter(d => d.id !== WALLET_ID).map(d => d.id));
        const quests = questState(uid);
        const draw = () => {
            container.removeAttribute('aria-busy');
            const dutchLevel = levelFromXP(profile.stats?.xp || 0);
            // Why an item is yours: bought, unlocked by Dutch level, or owner mode.
            const ownedWhy = item => owned.has(item.id) ? 'Owned' : item.type === 'cardback' && dutchLevel >= item.level ? `Unlocked at level ${item.level}` : admin ? 'Owner' : '';
            const isQuests = activeSection === 'quests';
            const questCard = q => {
                const look = QUEST_LOOK[q.kind === 'messages' ? 'messages' : q.gameId];
                const current = questProgress(quests, q);
                const done = current >= q.threshold;
                const ready = cooldownReady(wallet[q.field]);
                const progress = Math.min(100, Math.round(Math.min(current, q.threshold) / q.threshold * 100));
                const primary = !ready ? `<button class="btn btn-ghost" disabled>Claimed</button>`
                    : done ? `<button class="btn btn-primary" data-claim="${q.id}" ${quotaBlocked ? 'disabled' : ''}>Claim ${SHARD}${q.reward}</button>`
                    : `<button class="btn btn-ghost" disabled><span class="cosmetic-progress">${Math.min(current, q.threshold)} of ${q.threshold} ${questUnit(q)}</span></button>`;
                return `<article class="qcard cosmetic-quest${done && ready ? ' is-ready' : ''}" data-quest="${q.id}">
                    <div class="qcard-art" style="background-image:url('${look.art}')">
                        <div class="qcard-brand"><img src="${look.icon}" alt=""><b>${look.brand}</b></div>
                        <div class="qcard-meta"><span>Daily quest</span><span>Resets in ${untilReset()}</span></div>
                    </div>
                    <div class="qcard-body">
                        <div class="qcard-reward"><img src="/assets/img/cosmetics/shard-icon.svg" alt=""></div>
                        <div class="qcard-copy"><small>${look.kind}</small><b>Earn ${SHARD}${q.reward} shards</b><p>${esc(q.description)}${!ready ? ` ${esc(cooldownText(wallet[q.field]))}.` : ''}</p>
                            <div class="cos-track cosmetic-quest-track" aria-hidden="true"><span style="width:${progress}%"></span></div></div>
                    </div>
                    <div class="qcard-acts"><a class="btn btn-ghost" href="${look.go}">${look.goText}</a>${primary}</div>
                </article>`;
            };
            const shownQuests = QUESTS.filter(q => view.questTab === 'claimed' ? !cooldownReady(wallet[q.field]) : true);
            const itemsHtml = COSMETICS.map(item => {
                const why = ownedWhy(item), isOwned = !!why;
                const equipped = isOn(profile, item);
                const action = isOwned
                    ? `<button class="btn ${equipped ? 'btn-ghost' : 'btn-primary'}" data-equip="${item.id}">${equipped ? 'Take off' : VERB[item.type]}</button>`
                    : `<button class="btn btn-primary" data-buy="${item.id}" aria-label="Buy ${esc(item.name)} for ${item.price} shards" ${wallet.tokens < item.price ? 'disabled' : ''}>Buy ${SHARD}${item.price}</button>`;
                return `<article class="sitem cosmetic-item" data-item-id="${item.id}" data-kind="${item.type}" data-owned="${isOwned}" data-equipped="${equipped}" data-colour="${item.colour}" data-theme="${item.theme}" data-price="${item.price}">
                    <button class="sitem-art" type="button" data-preview="${item.id}" aria-label="Preview ${esc(item.name)}">${itemArt(item, profile)}</button>
                    ${equipped ? '<span class="sitem-flag">Equipped</span>' : isOwned ? `<span class="sitem-flag dim">${esc(why)}</span>` : ''}
                    <div class="sitem-foot"><h3>${esc(item.name)}</h3><div class="sitem-price">${isOwned ? TYPE_LABEL[item.type] : `${SHARD}${item.price}`}</div>
                        <div class="sitem-acts">${action}<button class="btn btn-ghost sitem-eye" type="button" data-gift="${item.id}" aria-label="Gift ${esc(item.name)}" title="Gift item">${ic('gift', 18)}</button><button class="btn btn-ghost sitem-eye" type="button" data-preview="${item.id}" aria-label="Preview ${esc(item.name)}" title="Preview">${ic('eye', 18)}</button></div></div>
                </article>`;
            });
            const check = (attr, value, label, on) => `<label class="sf-check"><input type="checkbox" ${attr}="${value}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
            const tabs = isQuests
                ? `<button type="button" class="${view.questTab === 'all' ? 'on' : ''}" data-qtab="all">All quests</button><button type="button" class="${view.questTab === 'claimed' ? 'on' : ''}" data-qtab="claimed">Claimed</button><a href="#/shop">${ic('store', 18)} Shop</a>`
                : `<a class="on" href="#/shop">${ic('store', 18)} Browse</a><a href="#/quests">${ic('trophy', 18)} Quests</a>`;
            container.innerHTML = `<div class="store cosmetics-page" data-active-section="${isQuests ? 'quests' : 'shop'}">
                <nav class="store-bar"><div class="store-tabs">${tabs}</div>${admin ? '<span class="cos-owner" title="Every item is unlocked for you. Turn this off by deleting admins/your-uid in Firebase.">Owner mode</span>' : ''}<div class="cos-balance" title="Your shards">${SHARD}<b>${wallet.tokens || 0}</b></div></nav>
                ${isQuests ? `<section class="store-main quests-main">
                    <div class="store-head"><h2>${view.questTab === 'claimed' ? 'Claimed today' : 'Available quests'}</h2><p>Claim one small and one big reward each day. Every game you finish pays Shards too: ${earnedToday(wallet)} of ${PER_DAY_MAX} earned today. <span class="quest-count">${quests.messages} of 20 messages sent</span></p></div>
                    <div class="qgrid">${shownQuests.map(questCard).join('') || '<p class="cos-muted">Nothing claimed yet today.</p>'}</div>
                </section>`
                : `<div class="store-body${view.filters ? '' : ' no-filters'}"><section class="store-main">
                    <div class="store-tools"><label class="cos-sort"><span>Sort by</span><select data-cosmetic-sort>
                        <option value="featured" ${view.sort === 'featured' ? 'selected' : ''}>Featured</option><option value="price-low" ${view.sort === 'price-low' ? 'selected' : ''}>Price, low to high</option><option value="price-high" ${view.sort === 'price-high' ? 'selected' : ''}>Price, high to low</option><option value="name" ${view.sort === 'name' ? 'selected' : ''}>Name</option></select></label>
                        <button class="btn btn-ghost" type="button" data-toggle-filters>${view.filters ? 'Hide filters' : 'Show filters'}</button></div>
                    <div class="store-hero"><div class="store-hero-copy"><h2>Bring your look to the table</h2><p>Card backs for Dutch and dice for DiceUp. Everyone at the table sees them when you play.</p>${view.types.has('cardback') && view.types.has('dice') && view.types.size === 2 ? '<button class="btn btn-ghost" type="button" data-clear-filters>Show all items</button>' : '<button class="btn btn-primary" type="button" data-type-jump>See game items</button>'}</div>
</div>
                    <div class="price-strip">${TYPES.map(t => `<span><b>${TYPE_PLURAL[t]}</b>${SHARD}${PRICES[t]} each</span>`).join('')}</div>
                    <div class="active-filters" hidden></div>
                    <div class="cosmetic-sections">${TYPES.map(t => `<section class="cosmetic-section" data-section="${t}">
                        <header><div><h3>${TYPE_PLURAL[t]}</h3><p>${TYPE_DESCRIPTIONS[t]}</p></div><span class="section-count"></span></header>
                        <div class="sgrid cosmetic-grid">${itemsHtml.filter((_, i) => COSMETICS[i].type === t).join('')}</div>
                    </section>`).join('')}</div>
                    <p class="cos-empty" hidden>No items match these filters. <button class="link-btn" type="button" data-clear-filters>Clear filters</button></p>
                    <p class="cos-foot">Earn Shards by playing any game and from <a href="#/quests">daily quests</a>. They are separate from DiceUp host tokens.</p>
                </section>
                <aside class="store-filters" aria-label="Filters">
                    <h4>Item type</h4>${TYPES.map(t => check('data-f-type', t, TYPE_PLURAL[t], view.types.has(t))).join('')}
                    <h4>Show only</h4>${check('data-f-flag', 'owned', 'Owned', view.owned)}${check('data-f-flag', 'afford', 'I can afford', view.afford)}
                    <h4>Colour</h4><div class="sf-swatches">${Object.entries(COLOURS).map(([k, c]) => `<button type="button" class="sf-swatch" style="--c:${c}" data-f-colour="${k}" aria-label="${k}" aria-pressed="${view.colour === k}"></button>`).join('')}</div>
                    <h4>Theme</h4><div class="sf-chips">${Object.entries(THEMES).map(([k, t]) => `<button type="button" class="sf-chip" data-f-theme="${k}" aria-pressed="${view.theme === k}">${t}</button>`).join('')}</div>
                </aside></div>`}
                ${quotaBlocked ? '<p class="cos-foot" role="status">The site has used up its free saves for today. Buying, claiming and equipping work again tomorrow.</p>' : ''}
            </div>`;
            const applyView = () => {
                const sections = [...container.querySelectorAll('.cosmetic-section')];
                if (!sections.length) return;
                let shown = 0;
                const cards = [...container.querySelectorAll('.cosmetic-item')];
                cards.forEach(card => {
                    const d = card.dataset, item = byId(d.itemId);
                    const ok = (!view.types.size || view.types.has(d.kind)) && (!view.owned || d.owned === 'true')
                        && (!view.afford || d.owned === 'true' || item.price <= (wallet.tokens || 0))
                        && (!view.colour || d.colour === view.colour) && (!view.theme || d.theme === view.theme);
                    card.hidden = !ok; if (ok) shown++;
                });
                const order = new Map(COSMETICS.map((item, i) => [item.id, i]));
                cards.sort((a, b) => {
                    const x = byId(a.dataset.itemId), y = byId(b.dataset.itemId);
                    return view.sort === 'price-low' ? x.price - y.price : view.sort === 'price-high' ? y.price - x.price
                        : view.sort === 'name' ? x.name.localeCompare(y.name) : order.get(x.id) - order.get(y.id);
                }).forEach(card => {
                    const section = sections.find(s => s.dataset.section === card.dataset.kind);
                    section.querySelector('.sgrid').appendChild(card);
                });
                sections.forEach(section => {
                    const count = section.querySelectorAll('.cosmetic-item:not([hidden])').length;
                    section.hidden = count === 0;
                    section.querySelector('.section-count').textContent = `${count} ${count === 1 ? 'item' : 'items'}`;
                });
                container.querySelector('.cos-empty').hidden = shown > 0;
                const bar = container.querySelector('.active-filters');
                const chips = [
                    ...[...view.types].map(t => [`type:${t}`, TYPE_PLURAL[t]]),
                    ...(view.owned ? [['flag:owned', 'Owned']] : []), ...(view.afford ? [['flag:afford', 'I can afford']] : []),
                    ...(view.colour ? [['colour', `Colour: ${view.colour}`]] : []), ...(view.theme ? [['theme', THEMES[view.theme]]] : [])
                ];
                bar.hidden = !chips.length;
                bar.innerHTML = chips.length ? `<span>Showing ${shown} of ${COSMETICS.length}</span>${chips.map(([k, label]) => `<button type="button" class="af-chip" data-unfilter="${k}" aria-label="Remove filter ${esc(label)}">${esc(label)}<b aria-hidden="true">×</b></button>`).join('')}<button type="button" class="link-btn" data-clear-filters>Clear all</button>` : '';
                bar.querySelectorAll('[data-unfilter]').forEach(b => b.addEventListener('click', () => {
                    const [k, v] = b.dataset.unfilter.split(':');
                    if (k === 'type') view.types.delete(v); else if (k === 'flag') view[v] = false; else view[k] = null;
                    draw();
                }));
                bar.querySelector('[data-clear-filters]')?.addEventListener('click', clearFilters);
            };
            const clearFilters = () => { Object.assign(view, { types: new Set(), owned: false, afford: false, colour: null, theme: null }); draw(); };
            applyView();
            container.querySelectorAll('[data-f-type]').forEach(b => b.addEventListener('change', () => { b.checked ? view.types.add(b.dataset.fType) : view.types.delete(b.dataset.fType); applyView(); }));
            container.querySelectorAll('[data-f-flag]').forEach(b => b.addEventListener('change', () => { view[b.dataset.fFlag] = b.checked; applyView(); }));
            container.querySelectorAll('[data-f-colour]').forEach(b => b.addEventListener('click', () => { view.colour = view.colour === b.dataset.fColour ? null : b.dataset.fColour; container.querySelectorAll('[data-f-colour]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.fColour === view.colour))); applyView(); }));
            container.querySelectorAll('[data-f-theme]').forEach(b => b.addEventListener('click', () => { view.theme = view.theme === b.dataset.fTheme ? null : b.dataset.fTheme; container.querySelectorAll('[data-f-theme]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.fTheme === view.theme))); applyView(); }));
            container.querySelector('[data-cosmetic-sort]')?.addEventListener('change', e => { view.sort = e.currentTarget.value; applyView(); });
            container.querySelector('[data-toggle-filters]')?.addEventListener('click', () => { view.filters = !view.filters; draw(); });
            container.querySelector('[data-type-jump]')?.addEventListener('click', () => { view.types = new Set(['cardback', 'dice']); draw(); container.querySelector('.cosmetic-section:not([hidden])')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
            container.querySelectorAll('.store-hero [data-clear-filters], .cos-empty [data-clear-filters]').forEach(b => b.addEventListener('click', clearFilters));
            container.querySelectorAll('[data-qtab]').forEach(b => b.addEventListener('click', () => { view.questTab = b.dataset.qtab; draw(); }));
            container.querySelectorAll('[data-buy]').forEach(button => button.addEventListener('click', async () => {
                const item = byId(button.dataset.buy);
                button.disabled = true; working(button);
                try {
                    await buy(uid, item);
                    wallet.tokens -= item.price; owned.add(item.id); wallet.lastPurchase = item.id;
                    burstFrom(button, [COLOURS[item.colour] || '#8f6bff', '#f2c14e', '#ffffff'], { n: 18, spread: 100 });
                    toast(`${item.name} added to your collection.`, 'success'); draw();
                } catch (e) {
                    toast(e.message === 'not-enough-tokens' ? 'You need more Shards for that.' : e.message === 'already-owned' ? 'You already own this cosmetic.' : quotaMessage(e), 'error');
                    draw();
                }
            }));
            container.querySelectorAll('[data-gift]').forEach(button => button.addEventListener('click', () => {
                const item = byId(button.dataset.gift);
                if (!item) return;
                openGiftDialog(uid, item, admin, wallet, () => {
                    if (!admin) { wallet.tokens -= item.price; wallet.lastPurchase = item.id; }
                    draw();
                });
            }));
            container.querySelectorAll('[data-equip]').forEach(button => button.addEventListener('click', async () => {
                const item = byId(button.dataset.equip);
                button.disabled = true; working(button);
                try {
                    const on = await equip(uid, item, profile);
                    onProfileChange();
                    toast(on ? `${item.name} is on.` : `Took off ${item.name}.`, 'success'); draw();
                } catch (e) { toast(quotaMessage(e), 'error'); draw(); }
            }));
            container.querySelectorAll('[data-preview]').forEach(button => button.addEventListener('click', () => {
                const item = byId(button.dataset.preview);
                if (!item) return;
                const why = ownedWhy(item), isOwned = !!why;
                const card = container.querySelector(`.sitem[data-item-id="${item.id}"]`);
                openCosmeticPreview(item, profile, button, {
                    owned: isOwned, why, equipped: card?.dataset.equipped === 'true', canAfford: (wallet.tokens || 0) >= item.price,
                    onAction: () => card?.querySelector(isOwned ? '[data-equip]' : '[data-buy]')?.click()
                });
            }));
            container.querySelectorAll('[data-claim]').forEach(button => button.addEventListener('click', async () => {
                const quest = QUESTS.find(q => q.id === button.dataset.claim);
                button.disabled = true; working(button);
                try {
                    await claim(uid, quest);
                    wallet.tokens = (wallet.tokens || 0) + quest.reward;
                    wallet[quest.field] = new Date();
                    burstFrom(button, ['#8fb4ff', '#f2c14e', '#ffffff'], { n: 18, spread: 100 });
                    toast(`Quest complete: +${quest.reward} Shards.`, 'success'); draw();
                } catch (e) {
                    toast(e.message === 'quest-cooldown' ? 'You have claimed this quest reward within the last 24 hours.' : e.message === 'wallet-full' ? 'Your Shard wallet is full. Spend some Shards before earning more.' : quotaMessage(e), 'error');
                    try { wallet = (await getDoc(walletRef(uid))).data() || wallet; } catch {}
                    draw();
                }
            }));
        };
        draw();
        const updateProgress = () => {
            const next = questState(uid);
            Object.assign(quests, next);
            const count = container.querySelector('.quest-count');
            if (count) count.textContent = `${quests.messages} of 20 messages sent`;
            container.querySelectorAll('.cosmetic-quest').forEach(row => {
                const q = QUESTS.find(item => item.id === row.dataset.quest);
                if (!q) return;
                const current = questProgress(quests, q);
                const progress = row.querySelector('.cosmetic-progress');
                if (progress) progress.textContent = `${Math.min(current, q.threshold)} of ${q.threshold} ${questUnit(q)}`;
                const track = row.querySelector('.cosmetic-quest-track span');
                if (track) track.style.width = `${Math.min(100, Math.round(Math.min(current, q.threshold) / q.threshold * 100))}%`;
                const button = row.querySelector('[data-claim]');
                if (!button && current >= q.threshold && cooldownReady(wallet[q.field])) draw();
            });
        };
        window.addEventListener('chatloop:quest-progress', updateProgress);
        const oldCleanup = container._cosmeticCleanup;
        oldCleanup?.();
        container._cosmeticCleanup = () => window.removeEventListener('chatloop:quest-progress', updateProgress);
        return container._cosmeticCleanup;
    } catch (e) {
        console.error('store', e);
        const message = e?.code ? quotaMessage(e).replace('Could not save that right now. ', '') : 'Something on this page broke. Reload it, and tell the site owner if it keeps happening.';
        container.removeAttribute('aria-busy');
        container.innerHTML = `<div class="store-main cosmetics-error" role="alert"><h2>${activeSection === 'quests' ? 'Quests' : 'The shop'} didn’t load</h2><p>${esc(message)}</p>${quotaBlocked ? '' : '<button class="btn btn-ghost" data-retry>Try again</button>'}</div>`;
        container.querySelector('[data-retry]')?.addEventListener('click', () => renderCosmetics(container, uid, profile, onProfileChange));
        return () => {};
    }
}
