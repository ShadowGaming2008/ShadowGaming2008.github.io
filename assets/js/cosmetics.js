import { db, doc, getDoc, setDoc, collection, getDocs, runTransaction, updateDoc, serverTimestamp } from './firebase.js';
import { avatar, colorCss, esc, hashColor, toast, toMs } from './util.js';
import { EFFECTS, DECORATIONS, effectLayer, replayEffect } from './cosmetic-art.js';

export const COSMETICS = [
    ...EFFECTS.map(e => ({ ...e, type: 'effect', description: e.blurb })),
    ...DECORATIONS.map(d => ({ ...d, type: 'decoration', description: d.blurb }))
];
const SHARD = '<img class="shard-icon" src="/assets/img/cosmetics/shard-icon.svg" alt="">';

const QUESTS = [
    { id: 'messages-5', kind: 'messages', threshold: 5, reward: 5, field: 'quest5At', name: 'Say hello', description: 'Send 5 messages today.' },
    { id: 'dutch-finish', kind: 'game', gameId: 'dutch', threshold: 1, reward: 5, field: 'quest5At', name: 'Finish a Dutch game', description: 'Finish one Dutch game today.' },
    { id: 'messages-20', kind: 'messages', threshold: 20, reward: 15, field: 'quest20At', name: 'Keep chatting', description: 'Send 20 messages today.' },
    { id: 'diceup-finish', kind: 'game', gameId: 'diceup', threshold: 1, reward: 15, field: 'quest20At', name: 'Finish a DiceUp game', description: 'Finish one DiceUp game today.' }
];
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
            dutchGames: Math.max(0, Math.min(20, Number(saved.dutchGames) || 0)),
            diceupGames: Math.max(0, Math.min(20, Number(saved.diceupGames) || 0))
        };
    } catch {}
    return { day, messages: 0, dutchGames: 0, diceupGames: 0 };
}
function questProgress(progress, quest) {
    return quest.kind === 'messages' ? progress.messages : progress[`${quest.gameId}Games`] || 0;
}
function questUnit(quest) { return quest.kind === 'messages' ? 'messages' : 'games'; }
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
export function recordCompletedGame(uid, gameId) {
    if (!uid || !['dutch', 'diceup'].includes(gameId)) return;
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
        return 'Firebase reached its free daily quota. Cosmetic changes are paused for this session; try again after the quota resets.';
    }
    if (error?.code === 'permission-denied') return 'Cosmetics rules need to be published in Firebase before this action can be saved.';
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

// A profile card with the effect running. Used by the shop cards, the preview dialog and real profile cards.
export function effectCardMarkup(p, effect, size = 'full') {
    const banner = colorCss(p.bannerColor) || colorCss(p.profileColor) || hashColor(p.username || p.name);
    return `<div class="pcard cos-card cos-card-${size}"${effect ? ` data-fx-on="${effect}"` : ''}>
        ${effect ? effectLayer(effect) : ''}
        <div class="pc-banner" style="background:${banner}"></div>
        <div class="pc-av">${avatar(p, size === 'full' ? 80 : 56)}</div>
        <div class="pc-body" style="--profile-panel-fill:${colorCss(p.profileBodyColor) || 'var(--rail)'}"><div class="pc-name">${esc(p.username || p.name || 'Player')}</div>
            ${size === 'full' ? `<div class="pc-sec"><h5>About me</h5><p>${esc(p.bio || 'This is how your profile card looks to other people.')}</p></div>` : '<i class="cos-line"></i><i class="cos-line short"></i>'}</div>
    </div>`;
}

const STAGE = { purple: ['#3b2380', '#120a2c'], gold: ['#7a5410', '#1d1404'], pink: ['#6d2559', '#1a0a1d'], green: ['#0f5a4a', '#06191a'], orange: ['#7a2e0c', '#1c0a04'], red: ['#6d1825', '#1b070b'], white: ['#3a3d4a', '#121319'], blue: ['#173f6d', '#081425'] };
function openCosmeticPreview(item, profile, trigger, state = {}) {
    const p = { ...profile, avatarDecoration: item.type === 'decoration' ? item.id : profile.avatarDecoration };
    const effect = item.type === 'effect' ? item.id : (profile.profileEffect || '');
    const [c1, c2] = STAGE[item.colour] || STAGE.purple;
    const label = state.owned ? (state.equipped ? 'Take off' : item.type === 'effect' ? 'Use this effect' : 'Wear this decoration') : `Buy for ${item.price} shards`;
    const overlay = document.createElement('div');
    overlay.className = 'cos-preview-backdrop';
    overlay.innerHTML = `<section class="cpv" role="dialog" aria-modal="true" aria-labelledby="cosPreviewTitle" tabindex="-1">
        <div class="cpv-info">
            <div class="cpv-thumb">${item.type === 'effect' ? effectCardMarkup({ ...profile, avatarDecoration: null }, '', 'mini') : avatar(p, 88)}</div>
            <h2 id="cosPreviewTitle">${esc(item.name)}</h2>
            <p>${esc(item.description)}</p>
            <div class="cpv-row"><span>${item.type === 'effect' ? 'Profile effect' : 'Avatar decoration'}</span><b>${state.owned ? 'Owned' : `${SHARD}${item.price}`}</b></div>
            <button class="btn btn-primary btn-block" type="button" data-cpv-act ${!state.owned && !state.canAfford ? 'disabled' : ''}>${label}</button>
            ${!state.owned && !state.canAfford ? `<small class="cos-muted">You need ${item.price} shards. <a href="#/quests" data-cpv-link>Earn more in quests</a></small>` : ''}
            <button class="btn btn-ghost btn-block" type="button" data-cpv-replay>Play again</button>
        </div>
        <div class="cpv-stage" style="--s1:${c1};--s2:${c2}">
            <button class="icon-x" type="button" aria-label="Close preview" data-preview-close>×</button>
            <div class="cpv-card">${effectCardMarkup(p, effect)}</div>
        </div>
    </section>`;
    const dialog = overlay.querySelector('.cpv');
    let closed = false;
    const close = () => { if (closed) return; closed = true; overlay.remove(); window.removeEventListener('keydown', onKey); trigger?.focus?.(); };
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    overlay.querySelectorAll('[data-preview-close], [data-cpv-link]').forEach(b => b.addEventListener('click', close));
    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    overlay.querySelector('[data-cpv-replay]').addEventListener('click', () => replayEffect(overlay.querySelector('.cpv-card')));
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
async function equip(uid, item, field, currentValue) {
    const update = currentValue === item.id ? null : item.id;
    await updateDoc(doc(db, 'users', uid), { [field]: update });
}

const COLOURS = { purple: '#8f6bff', blue: '#3e9bd6', green: '#2fb17a', gold: '#e3b341', orange: '#f08a3a', red: '#e0475b', pink: '#e45fa8', white: '#ecebe6' };
const THEMES = { space: 'Space', games: 'Card and dice', fire: 'Fire', royal: 'Royal', arcade: 'Arcade', nature: 'Nature', magic: 'Magic' };
const QUEST_LOOK = {
    messages: { art: '/assets/img/cosmetics/shop-aurora.svg', icon: '/assets/img/chatloop-icon.png', brand: 'ChatLoop', kind: 'Chat quest', go: '#/friends', goText: 'Open chats' },
    dutch: { art: '/assets/img/dutch-cover-v2.webp', icon: '/assets/img/dutch-icon-v2.svg', brand: 'Dutch', kind: 'Dutch quest', go: '#/games', goText: 'Play Dutch' },
    diceup: { art: '/assets/img/diceup-cover-v2.webp', icon: '/assets/img/diceup-icon-v2.png', brand: 'DiceUp', kind: 'DiceUp quest', go: '#/games', goText: 'Play DiceUp' }
};
const view = { types: new Set(), owned: false, afford: false, colour: null, theme: null, sort: 'featured', filters: true, questTab: 'all' };
function untilReset() {
    const now = new Date(), next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const h = Math.floor((next - now) / 3600000), m = Math.floor((next - now) / 60000) % 60;
    return h ? `${h}h ${m}m` : `${m}m`;
}

export async function renderCosmetics(container, uid, profile, onProfileChange = () => {}, activeSection = 'shop') {
    container.setAttribute('aria-busy', 'true');
    container.innerHTML = cosmeticsLoadingMarkup(activeSection);
    try {
        const [walletData, ownedSnap] = await Promise.all([
            ensureWallet(uid),
            getDocs(collection(db, 'users', uid, 'cosmetics'))
        ]);
        let wallet = walletData;
        let owned = new Set(ownedSnap.docs.filter(d => d.id !== WALLET_ID).map(d => d.id));
        const quests = questState(uid);
        const draw = () => {
            container.removeAttribute('aria-busy');
            const effectNow = profile.profileEffect || null;
            const decorationNow = profile.avatarDecoration || null;
            const isQuests = activeSection === 'quests';
            const questCard = q => {
                const look = QUEST_LOOK[q.kind === 'messages' ? 'messages' : q.gameId];
                const current = questProgress(quests, q);
                const done = current >= q.threshold;
                const ready = cooldownReady(wallet[q.field]);
                const progress = Math.min(100, Math.round(Math.min(current, q.threshold) / q.threshold * 100));
                const primary = !ready ? `<button class="btn btn-ghost" disabled>Claimed</button>`
                    : done ? `<button class="btn btn-primary" data-claim="${q.id}" ${quotaBlocked ? 'disabled' : ''}>Claim ${SHARD}${q.reward}</button>`
                    : `<button class="btn btn-primary" disabled><span class="cosmetic-progress">${Math.min(current, q.threshold)} of ${q.threshold} ${questUnit(q)}</span></button>`;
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
            const me = { ...profile, avatarDecoration: null };
            const itemsHtml = COSMETICS.map(item => {
                const isOwned = owned.has(item.id);
                const equipped = item.type === 'effect' ? effectNow === item.id : decorationNow === item.id;
                const action = isOwned
                    ? `<button class="btn ${equipped ? 'btn-ghost' : 'btn-primary'}" data-equip="${item.id}">${equipped ? 'Take off' : item.type === 'effect' ? 'Use' : 'Wear'}</button>`
                    : `<button class="btn btn-primary" data-buy="${item.id}" aria-label="Buy ${esc(item.name)} for ${item.price} shards" ${wallet.tokens < item.price ? 'disabled' : ''}>Buy ${SHARD}${item.price}</button>`;
                const art = item.type === 'effect'
                    ? effectCardMarkup(me, item.id, 'mini')
                    : `<div class="cos-deco-stage">${avatar({ ...profile, avatarDecoration: item.id }, 104)}</div>`;
                return `<article class="sitem cosmetic-item" data-item-id="${item.id}" data-kind="${item.type}" data-owned="${isOwned}" data-equipped="${equipped}" data-colour="${item.colour}" data-theme="${item.theme}" data-price="${item.price}">
                    <button class="sitem-art" type="button" data-preview="${item.id}" aria-label="Preview ${esc(item.name)} on your profile">${art}</button>
                    ${equipped ? '<span class="sitem-flag">Equipped</span>' : isOwned ? '<span class="sitem-flag dim">Owned</span>' : ''}
                    <div class="sitem-foot"><h3>${esc(item.name)}</h3><div class="sitem-price">${isOwned ? (item.type === 'effect' ? 'Profile effect' : 'Avatar decoration') : `${SHARD}${item.price}`}</div>
                        <div class="sitem-acts">${action}<button class="btn btn-ghost sitem-eye" data-preview="${item.id}" aria-label="Preview ${esc(item.name)}" title="Preview">${'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>'}</button></div></div>
                </article>`;
            }).join('');
            const check = (attr, value, label, on) => `<label class="sf-check"><input type="checkbox" ${attr}="${value}" ${on ? 'checked' : ''}><span>${label}</span></label>`;
            const tabs = isQuests
                ? `<button type="button" class="${view.questTab === 'all' ? 'on' : ''}" data-qtab="all">All quests</button><button type="button" class="${view.questTab === 'claimed' ? 'on' : ''}" data-qtab="claimed">Claimed</button><a href="#/shop">Shop</a>`
                : `<a class="on" href="#/shop">Browse</a><a href="#/quests">Quests</a>`;
            container.innerHTML = `<div class="store cosmetics-page" data-active-section="${isQuests ? 'quests' : 'shop'}">
                <nav class="store-bar"><div class="store-tabs">${tabs}</div><div class="cos-balance" title="Your shards">${SHARD}<b>${wallet.tokens || 0}</b></div></nav>
                ${isQuests ? `<section class="store-main quests-main">
                    <div class="store-head"><h2>${view.questTab === 'claimed' ? 'Claimed today' : 'Available quests'}</h2><p>Claim one small and one big reward each day. Progress resets at midnight UTC. <span class="quest-count">${quests.messages} of 20 messages sent</span></p></div>
                    <div class="qgrid">${shownQuests.map(questCard).join('') || '<p class="cos-muted">Nothing claimed yet today.</p>'}</div>
                </section>`
                : `<div class="store-body${view.filters ? '' : ' no-filters'}"><section class="store-main">
                    <div class="store-tools"><label class="cos-sort"><span>Sort by</span><select data-cosmetic-sort>
                        <option value="featured" ${view.sort === 'featured' ? 'selected' : ''}>Featured</option><option value="price-low" ${view.sort === 'price-low' ? 'selected' : ''}>Price, low to high</option><option value="price-high" ${view.sort === 'price-high' ? 'selected' : ''}>Price, high to low</option><option value="name" ${view.sort === 'name' ? 'selected' : ''}>Name</option></select></label>
                        <button class="btn btn-ghost" type="button" data-toggle-filters>${view.filters ? 'Hide filters' : 'Show filters'}</button></div>
                    <div class="store-hero"><div class="store-hero-copy"><h2>Table legends</h2><p>Cards and dice for your profile. Card Storm, Dice Rain, Dice Orbit and Card Fan.</p>${view.theme === 'games' ? '<button class="btn btn-ghost" type="button" data-clear-filters>Show all items</button>' : '<button class="btn btn-primary" type="button" data-theme-jump="games">See the collection</button>'}</div>
</div>
                    <div class="active-filters" hidden></div>
                    <div class="sgrid cosmetic-grid">${itemsHtml}</div>
                    <p class="cos-empty" hidden>No items match these filters. <button class="link-btn" type="button" data-clear-filters>Clear filters</button></p>
                    <p class="cos-foot">Shards come from <a href="#/quests">daily quests</a> and are separate from DiceUp host tokens.</p>
                </section>
                <aside class="store-filters" aria-label="Filters">
                    <h4>Item type</h4>${check('data-f-type', 'decoration', 'Avatar decorations', view.types.has('decoration'))}${check('data-f-type', 'effect', 'Profile effects', view.types.has('effect'))}
                    <h4>Show only</h4>${check('data-f-flag', 'owned', 'Owned', view.owned)}${check('data-f-flag', 'afford', 'I can afford', view.afford)}
                    <h4>Colour</h4><div class="sf-swatches">${Object.entries(COLOURS).map(([k, c]) => `<button type="button" class="sf-swatch" style="--c:${c}" data-f-colour="${k}" aria-label="${k}" aria-pressed="${view.colour === k}"></button>`).join('')}</div>
                    <h4>Theme</h4><div class="sf-chips">${Object.entries(THEMES).map(([k, t]) => `<button type="button" class="sf-chip" data-f-theme="${k}" aria-pressed="${view.theme === k}">${t}</button>`).join('')}</div>
                </aside></div>`}
                ${quotaBlocked ? '<p class="cos-foot" role="status">The free Firebase quota ran out for today. Buying, claiming and equipping are paused until it resets.</p>' : ''}
            </div>`;
            const applyView = () => {
                const grid = container.querySelector('.sgrid');
                if (!grid) return;
                let shown = 0;
                const cards = [...grid.querySelectorAll('.sitem')];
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
                }).forEach(card => grid.appendChild(card));
                container.querySelector('.cos-empty').hidden = shown > 0;
                const bar = container.querySelector('.active-filters');
                const chips = [
                    ...[...view.types].map(t => [`type:${t}`, t === 'effect' ? 'Profile effects' : 'Avatar decorations']),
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
            container.querySelector('[data-theme-jump]')?.addEventListener('click', e => { view.theme = e.currentTarget.dataset.themeJump; draw(); container.querySelector('.sgrid')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
            container.querySelectorAll('.store-hero [data-clear-filters], .cos-empty [data-clear-filters]').forEach(b => b.addEventListener('click', clearFilters));
            container.querySelectorAll('[data-qtab]').forEach(b => b.addEventListener('click', () => { view.questTab = b.dataset.qtab; draw(); }));
            // Hovering an effect card replays its intro, like opening the profile again.
            container.querySelectorAll('.sitem[data-kind="effect"]').forEach(card => {
                let last = Date.now();
                card.addEventListener('pointerenter', () => { if (Date.now() - last > 2500) { last = Date.now(); replayEffect(card.querySelector('.sitem-art')); } });
            });
            container.querySelectorAll('[data-buy]').forEach(button => button.addEventListener('click', async () => {
                const item = byId(button.dataset.buy);
                button.disabled = true;
                try {
                    await buy(uid, item);
                    wallet.tokens -= item.price; owned.add(item.id); wallet.lastPurchase = item.id;
                    toast(`${item.name} added to your collection.`, 'success'); draw();
                } catch (e) {
                    toast(e.message === 'not-enough-tokens' ? 'You need more Shards for that.' : e.message === 'already-owned' ? 'You already own this cosmetic.' : quotaMessage(e), 'error');
                    draw();
                }
            }));
            container.querySelectorAll('[data-equip]').forEach(button => button.addEventListener('click', async () => {
                const item = byId(button.dataset.equip);
                const field = item.type === 'effect' ? 'profileEffect' : 'avatarDecoration';
                button.disabled = true;
                try {
                    await equip(uid, item, field, field === 'profileEffect' ? effectNow : decorationNow);
                    if (field === 'profileEffect') profile.profileEffect = profile.profileEffect === item.id ? null : item.id;
                    else profile.avatarDecoration = profile.avatarDecoration === item.id ? null : item.id;
                    onProfileChange();
                    toast(field === 'profileEffect' ? (profile.profileEffect ? `${item.name} is on.` : `${item.name} is off.`) : (profile.avatarDecoration ? `Wearing ${item.name}.` : `Took off ${item.name}.`), 'success'); draw();
                } catch (e) { toast(quotaMessage(e), 'error'); draw(); }
            }));
            container.querySelectorAll('[data-preview]').forEach(button => button.addEventListener('click', () => {
                const item = byId(button.dataset.preview);
                if (!item) return;
                const isOwned = owned.has(item.id);
                const card = container.querySelector(`.sitem[data-item-id="${item.id}"]`);
                openCosmeticPreview(item, profile, button, {
                    owned: isOwned, equipped: card?.dataset.equipped === 'true', canAfford: (wallet.tokens || 0) >= item.price,
                    onAction: () => card?.querySelector(isOwned ? '[data-equip]' : '[data-buy]')?.click()
                });
            }));
            container.querySelectorAll('[data-claim]').forEach(button => button.addEventListener('click', async () => {
                const quest = QUESTS.find(q => q.id === button.dataset.claim);
                button.disabled = true;
                try {
                    await claim(uid, quest);
                    wallet.tokens = (wallet.tokens || 0) + quest.reward;
                    wallet[quest.field] = new Date();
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
        const message = quotaMessage(e);
        container.removeAttribute('aria-busy');
        container.innerHTML = `<div class="store-main cosmetics-error" role="alert"><h2>The shop didn’t load</h2><p>${esc(message)}</p>${quotaBlocked ? '' : '<button class="btn btn-ghost" data-retry>Try again</button>'}</div>`;
        container.querySelector('[data-retry]')?.addEventListener('click', () => renderCosmetics(container, uid, profile, onProfileChange));
        return () => {};
    }
}
