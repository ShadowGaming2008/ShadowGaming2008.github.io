import { db, doc, getDoc, setDoc, collection, getDocs, runTransaction, updateDoc, serverTimestamp } from './firebase.js';
import { avatar, colorCss, esc, hashColor, toast, toMs } from './util.js';

export const COSMETICS = [
    { id: 'moonlit-surge', type: 'effect', name: 'Moonlit Surge', price: 60, description: 'A deep violet wave with drifting moon sparks.' },
    { id: 'starfall', type: 'effect', name: 'Starfall', price: 90, description: 'A bright constellation burst that settles into a soft orbit.' },
    { id: 'prism-bloom', type: 'effect', name: 'Prism Bloom', price: 130, description: 'A layered colour bloom that fades into a subtle shimmer.' },
    { id: 'orbiting-comets', type: 'decoration', name: 'Orbiting Comets', price: 55, description: 'Two small teal comets tracing a clean avatar orbit.' },
    { id: 'starlight-crown', type: 'decoration', name: 'Starlight Crown', price: 85, description: 'A tiny crown of crisp violet and gold stars.' },
    { id: 'pixel-spark', type: 'decoration', name: 'Pixel Spark', price: 110, description: 'Bright pixel sparks that orbit without covering the photo.' }
];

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
    const title = isQuests ? 'Quests' : 'Shop';
    const cardCount = isQuests ? 4 : 6;
    const cards = Array.from({ length: cardCount }, () => isQuests
        ? `<article class="cosmetic-loading-quest" aria-hidden="true"><div class="cosmetic-loading-cover"><i class="cosmetic-skeleton-block cosmetic-skeleton-tag"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-mark"></i></div><div class="cosmetic-loading-quest-copy"><i class="cosmetic-skeleton-block cosmetic-skeleton-line w72"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-line w92"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-line w55"></i><div class="cosmetic-loading-track"><i></i></div><i class="cosmetic-skeleton-block cosmetic-skeleton-button"></i></div></article>`
        : `<article class="cosmetic-loading-item" aria-hidden="true"><div class="cosmetic-skeleton-block cosmetic-loading-art"></div><div class="cosmetic-loading-item-copy"><i class="cosmetic-skeleton-block cosmetic-skeleton-line w72"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-line w42"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-button"></i></div></article>`).join('');
    const content = isQuests
        ? `<section class="cosmetic-loading-section"><div class="cosmetic-loading-section-head"><div><h3>Today’s quests</h3><p>Preparing your daily progress…</p></div><i class="cosmetic-skeleton-block cosmetic-skeleton-count"></i></div><div class="cosmetic-loading-quest-grid">${cards}</div></section>`
        : `<section class="cosmetic-loading-section"><div class="cosmetic-loading-section-head"><div><h3>Browse cosmetics</h3><p>Loading your collection and previews…</p></div><div class="cosmetic-loading-tools"><i class="cosmetic-skeleton-block cosmetic-skeleton-tool"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-tool short"></i></div></div><div class="cosmetic-loading-shop-layout"><aside class="cosmetic-loading-filters" aria-hidden="true"><i class="cosmetic-skeleton-block cosmetic-skeleton-line w55"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-filter"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-filter"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-filter"></i></aside><div class="cosmetic-loading-grid">${cards}</div></div></section>`;
    return `<div class="cosmetics-page cosmetic-loading-page" data-active-section="${isQuests ? 'quests' : 'shop'}"><p class="cosmetic-loading-status" role="status">Loading ${title.toLowerCase()}…</p><header class="cosmetics-head cosmetic-loading-head"><div class="cosmetics-head-copy"><span class="cosmetics-kicker">CHATLOOP COLLECTION</span><h2>${title}</h2><p>Getting your Shards and cosmetics ready…</p></div><div class="cosmetic-balance cosmetic-loading-balance" aria-hidden="true"><i class="cosmetic-skeleton-block cosmetic-loading-shard"></i><div><i class="cosmetic-skeleton-block cosmetic-skeleton-label"></i><i class="cosmetic-skeleton-block cosmetic-skeleton-balance"></i></div></div></header>${content}</div>`;
}

function openCosmeticPreview(item, profile, trigger) {
    const previewProfile = { ...profile, avatarDecoration: item.type === 'decoration' ? item.id : profile.avatarDecoration };
    const effect = item.type === 'effect' ? item.id : '';
    const effectClasses = effect ? ' pc-profile-fx profile-fx-intro profile-fx-loop' : '';
    const overlay = document.createElement('div');
    overlay.className = 'cosmetic-preview-backdrop';
    overlay.innerHTML = `<section class="cosmetic-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="cosmeticPreviewTitle" tabindex="-1">
        <header><div><span>PROFILE PREVIEW</span><h2 id="cosmeticPreviewTitle">${esc(item.name)}</h2></div><button class="cosmetic-preview-close" type="button" aria-label="Close preview" data-preview-close>×</button></header>
        <p class="cosmetic-preview-description">See how this ${item.type === 'effect' ? 'effect' : 'decoration'} looks on your profile card.</p>
        <div class="cosmetic-preview-stage"><div class="pcard cosmetic-preview-profile-card${effectClasses}"${effect ? ` data-profile-effect="${effect}"` : ''}>${effect ? '<div class="pc-effect-loop-layer" aria-hidden="true"><span></span><span></span></div>' : ''}
            <div class="pc-banner" style="background:${colorCss(previewProfile.bannerColor) || colorCss(previewProfile.profileColor) || hashColor(previewProfile.username || previewProfile.name)}"></div>
            <div class="pc-av">${avatar(previewProfile, 80)}</div>
            <div class="pc-body" style="--profile-panel-fill:${colorCss(previewProfile.profileBodyColor) || 'var(--rail)'}"><div class="pc-name">${esc(previewProfile.username || previewProfile.name || 'Player')}</div>${previewProfile.customStatus ? `<div class="pc-custom">${esc(previewProfile.customStatus)}</div>` : ''}<div class="pc-sec"><h5>About me</h5><p>${esc(previewProfile.bio || 'A little preview of your ChatLoop profile.')}</p></div></div>
        </div></div>
        <p class="cosmetic-preview-note">This preview won’t equip the item or change your profile.</p>
    </section>`;
    const dialog = overlay.querySelector('.cosmetic-preview-dialog');
    const closeButton = overlay.querySelector('[data-preview-close]');
    let closing = false;
    let closeTimer = 0;
    const finishClose = () => { window.clearTimeout(closeTimer); overlay.remove(); window.removeEventListener('keydown', onKey); trigger?.focus?.(); };
    const close = () => {
        if (closing) return;
        closing = true;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { finishClose(); return; }
        overlay.classList.add('is-closing');
        overlay.addEventListener('transitionend', event => {
            if (event.target === overlay && event.propertyName === 'opacity') finishClose();
        }, { once: true });
        closeTimer = window.setTimeout(finishClose, 360);
    };
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    closeButton.addEventListener('click', close);
    overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
    window.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    dialog.focus();
    if (effect) window.setTimeout(() => overlay.querySelector('.profile-fx-intro')?.classList.remove('profile-fx-intro'), 4600);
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
            const questHtml = QUESTS.map(q => {
                const current = questProgress(quests, q);
                const done = current >= q.threshold;
                const ready = cooldownReady(wallet[q.field]);
                const progress = Math.min(100, Math.round(Math.min(current, q.threshold) / q.threshold * 100));
                const state = done && ready ? `<button class="btn btn-ok btn-sm" data-claim="${q.id}" ${quotaBlocked ? 'disabled' : ''}><img class="shard-icon" src="/assets/img/cosmetics/shard-icon.svg" alt="">Claim +${q.reward} shards</button>`
                    : !ready ? `<small class="cosmetic-cooldown">${esc(cooldownText(wallet[q.field]))}</small>`
                    : `<small class="cosmetic-progress">${Math.min(current, q.threshold)} / ${q.threshold} ${questUnit(q)}</small>`;
                const cover = q.kind === 'game' ? 'GAME CHALLENGE' : 'DAILY QUEST';
                const unit = q.kind === 'game' ? (q.gameId === 'dutch' ? 'DUTCH GAME' : 'DICEUP GAME') : 'MESSAGES';
                return `<article class="cosmetic-quest" data-quest="${q.id}" data-quest-kind="${q.kind}"${q.gameId ? ` data-game="${q.gameId}"` : ''}><div class="cosmetic-quest-cover"><span>${cover}</span><b>${q.threshold}</b><i>${unit}</i><img class="shard-icon" src="/assets/img/cosmetics/shard-icon.svg" alt=""></div><div class="cosmetic-quest-content"><div class="cosmetic-quest-title"><b>${esc(q.name)}</b><span class="cosmetic-reward"><img class="shard-icon" src="/assets/img/cosmetics/shard-icon.svg" alt="">${q.reward} shards</span></div><p>${esc(q.description)}</p><div class="cosmetic-quest-track" aria-hidden="true"><span style="width:${progress}%"></span></div><div class="cosmetic-quest-footer">${state}</div></div></article>`;
            }).join('');
            const itemsHtml = COSMETICS.map(item => {
                const isOwned = owned.has(item.id);
                const equipped = item.type === 'effect' ? effectNow === item.id : decorationNow === item.id;
                const field = item.type === 'effect' ? 'profileEffect' : 'avatarDecoration';
                const previewProfile = { username: 'Mira', profileColor: { type: 'solid', c1: '#7466d9' }, avatarDecoration: item.type === 'decoration' ? item.id : null };
                const profileClass = item.type === 'effect' ? ' pc-profile-fx' : '';
                const action = isOwned
                    ? `<button class="btn ${equipped ? 'btn-ghost' : 'btn-primary'} btn-sm" data-equip="${item.id}">${equipped ? 'Remove' : item.type === 'effect' ? 'Use effect' : 'Wear decoration'}</button>`
                    : `<button class="btn btn-ghost btn-sm" data-buy="${item.id}" aria-label="Buy ${esc(item.name)} for ${item.price} Shards" ${wallet.tokens < item.price ? 'disabled' : ''}>Buy</button>`;
                return `<article class="cosmetic-item" data-item-id="${item.id}" data-kind="${item.type}" data-owned="${isOwned}" data-equipped="${equipped}">
                    <div class="cosmetic-art" data-cosmetic-preview="${item.id}"><div class="cosmetic-demo-profile${profileClass}" data-preview-art aria-hidden="true"${item.type === 'effect' ? ` data-profile-effect="${item.id}"` : ''}><div class="cosmetic-demo-banner"></div><div class="cosmetic-demo-avatar">${avatar(previewProfile, 38)}</div><div class="cosmetic-demo-copy"><b></b><i></i><span></span></div><div class="cosmetic-demo-detail"><i></i><i></i><i></i></div></div><button class="cosmetic-preview-trigger" type="button" data-preview="${item.id}" aria-label="Preview ${esc(item.name)} on your profile"><span>Preview</span></button></div>
                    <div class="cosmetic-copy"><h3>${esc(item.name)}</h3><div class="cosmetic-product-price">${isOwned ? '<span>In your collection</span>' : `<img class="shard-icon" src="/assets/img/cosmetics/shard-icon.svg" alt="">${item.price} shards`}</div><div class="cosmetic-action">${action}</div></div>
                </article>`;
            }).join('');
            container.innerHTML = `<div class="cosmetics-page" data-active-section="${activeSection === 'quests' ? 'quests' : 'shop'}">
                <header class="cosmetics-head"><div class="cosmetics-head-copy"><span class="cosmetics-kicker">CHATLOOP COLLECTION</span><h2>${activeSection === 'quests' ? 'Quests' : 'Shop'}</h2><p>${activeSection === 'quests' ? 'Complete daily challenges in chat and games to earn Shards.' : 'Give your profile a little more personality.'}</p></div><div class="cosmetic-balance"><img class="cosmetic-token-glyph" src="/assets/img/cosmetics/shard-icon.svg" alt=""><div><span>YOUR SHARDS</span><b>${wallet.tokens || 0}<small> shards</small></b></div></div></header>
                <section class="cosmetic-quests"><div class="cosmetic-section-head"><div><h3>Today’s quests</h3><p>Choose one +5 Shard reward and one +15 Shard reward each day. Progress resets at midnight UTC on this browser.</p></div><span class="quest-count">${quests.messages} <i>/ 20 messages</i></span></div><div class="cosmetic-quest-grid">${questHtml}</div></section>
                <section class="cosmetic-shop-layout"><aside class="cosmetic-filters" aria-label="Filter cosmetics"><h3>Item type</h3><button type="button" data-cosmetic-filter="all" aria-pressed="true"><span>All items</span><b>${COSMETICS.length}</b></button><button type="button" data-cosmetic-filter="effect" aria-pressed="false"><span>Profile effects</span><b>${COSMETICS.filter(item => item.type === 'effect').length}</b></button><button type="button" data-cosmetic-filter="decoration" aria-pressed="false"><span>Avatar decorations</span><b>${COSMETICS.filter(item => item.type === 'decoration').length}</b></button><p>Shards are only for cosmetics, separate from DiceUp host tokens.</p></aside><div class="cosmetic-shop-list"><div class="cosmetic-section-head"><div><h3>Browse cosmetics</h3><p>Pick a look and preview it on a profile card.</p></div><div class="cosmetic-browse-tools"><label class="cosmetic-sort"><span>Sort by</span><select data-cosmetic-sort aria-label="Sort cosmetics"><option value="featured">Featured</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></label><button class="cosmetic-filter-toggle" type="button" data-toggle-cosmetic-filters aria-expanded="true">Hide filters</button><span class="cosmetic-filter-count">${COSMETICS.length} items</span></div></div><div class="cosmetic-grid">${itemsHtml}</div></div></section>
                ${quotaBlocked ? '<p class="cosmetics-quota" role="status">Free Firestore quota reached. Cosmetic purchases, rewards, and equipment changes are paused for this session.</p>' : ''}
                <section class="cosmetic-ad-note"><b>Rewarded ads</b><span>Unavailable until a real rewarded-ad provider is configured. Shards won’t be granted for an ad that wasn’t shown.</span></section>
                <p class="cosmetic-footnote">Cosmetic rewards are virtual only. Purchases are saved to your ChatLoop account.</p>
            </div>`;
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
                    toast('Cosmetic equipped.', 'success'); draw();
                } catch (e) { toast(quotaMessage(e), 'error'); draw(); }
            }));
            container.querySelectorAll('[data-preview]').forEach(button => button.addEventListener('click', () => {
                const item = byId(button.dataset.preview);
                if (item) openCosmeticPreview(item, profile, button);
            }));
            container.querySelectorAll('[data-cosmetic-filter]').forEach(button => button.addEventListener('click', () => {
                const filter = button.dataset.cosmeticFilter;
                let visible = 0;
                container.querySelectorAll('[data-cosmetic-filter]').forEach(option => {
                    option.setAttribute('aria-pressed', String(option === button));
                });
                container.querySelectorAll('.cosmetic-item').forEach(card => {
                    card.hidden = filter !== 'all' && card.dataset.kind !== filter;
                    if (!card.hidden) visible++;
                });
                const count = container.querySelector('.cosmetic-filter-count');
                if (count) count.textContent = `${visible} item${visible === 1 ? '' : 's'}`;
            }));
            const grid = container.querySelector('.cosmetic-grid');
            const featuredOrder = new Map(COSMETICS.map((item, index) => [item.id, index]));
            container.querySelector('[data-cosmetic-sort]')?.addEventListener('change', event => {
                const mode = event.currentTarget.value;
                const cards = [...grid.querySelectorAll('.cosmetic-item')];
                cards.sort((a, b) => {
                    const aItem = byId(a.dataset.itemId);
                    const bItem = byId(b.dataset.itemId);
                    if (mode === 'price-low') return (aItem?.price || 0) - (bItem?.price || 0);
                    if (mode === 'price-high') return (bItem?.price || 0) - (aItem?.price || 0);
                    return (featuredOrder.get(aItem?.id) ?? 0) - (featuredOrder.get(bItem?.id) ?? 0);
                });
                cards.forEach(card => grid.appendChild(card));
            });
            container.querySelector('[data-toggle-cosmetic-filters]')?.addEventListener('click', event => {
                const button = event.currentTarget;
                const layout = container.querySelector('.cosmetic-shop-layout');
                const hidden = layout.classList.toggle('filters-hidden');
                button.setAttribute('aria-expanded', String(!hidden));
                button.textContent = hidden ? 'Show filters' : 'Hide filters';
            });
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
            if (count) count.innerHTML = `${quests.messages} <i>/ 20 messages</i>`;
            container.querySelectorAll('.cosmetic-quest').forEach(row => {
                const q = QUESTS.find(item => item.id === row.dataset.quest);
                if (!q) return;
                const current = questProgress(quests, q);
                const progress = row.querySelector('.cosmetic-progress');
                if (progress) progress.textContent = `${Math.min(current, q.threshold)} / ${q.threshold} ${questUnit(q)}`;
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
        container.innerHTML = `<div class="cosmetics-error" role="alert"><h2>Cosmetics could not load</h2><p>${esc(message)}</p>${quotaBlocked ? '' : '<button class="btn btn-ghost" data-retry>Try again</button>'}</div>`;
        container.querySelector('[data-retry]')?.addEventListener('click', () => renderCosmetics(container, uid, profile, onProfileChange));
        return () => {};
    }
}
