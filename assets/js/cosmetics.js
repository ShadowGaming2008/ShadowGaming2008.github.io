import { db, doc, getDoc, setDoc, collection, getDocs, runTransaction, updateDoc, serverTimestamp } from './firebase.js';
import { esc, toast, toMs } from './util.js';

export const COSMETICS = [
    { id: 'moonlit-surge', type: 'effect', name: 'Moonlit Surge', price: 60, description: 'A deep violet wave with drifting moon sparks.' },
    { id: 'starfall', type: 'effect', name: 'Starfall', price: 90, description: 'A bright constellation burst that settles into a soft orbit.' },
    { id: 'prism-bloom', type: 'effect', name: 'Prism Bloom', price: 130, description: 'A layered colour bloom that fades into a subtle shimmer.' },
    { id: 'orbiting-comets', type: 'decoration', name: 'Orbiting Comets', price: 55, description: 'Two small teal comets tracing a clean avatar orbit.' },
    { id: 'starlight-crown', type: 'decoration', name: 'Starlight Crown', price: 85, description: 'A tiny crown of crisp violet and gold stars.' },
    { id: 'pixel-spark', type: 'decoration', name: 'Pixel Spark', price: 110, description: 'Bright pixel sparks that orbit without covering the photo.' }
];

const QUESTS = [
    { id: 'messages-5', threshold: 5, reward: 5, field: 'quest5At', name: 'Say hello', description: 'Send 5 messages today.' },
    { id: 'messages-20', threshold: 20, reward: 15, field: 'quest20At', name: 'Keep chatting', description: 'Send 20 messages today.' }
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
        if (saved?.day === day) return { day, messages: Math.max(0, Math.min(20, Number(saved.messages) || 0)) };
    } catch {}
    return { day, messages: 0 };
}
export function recordSentMessage(uid) {
    if (!uid) return;
    const progress = questState(uid);
    progress.messages = Math.min(20, progress.messages + 1);
    try { localStorage.setItem(QUEST_KEY(uid), JSON.stringify(progress)); } catch {}
    window.dispatchEvent(new CustomEvent('chatloop:quest-progress'));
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
    container.innerHTML = '<div class="cosmetics-loading" role="status">Loading your cosmetics…</div>';
    try {
        let wallet = await ensureWallet(uid);
        const ownedSnap = await getDocs(collection(db, 'users', uid, 'cosmetics'));
        let owned = new Set(ownedSnap.docs.filter(d => d.id !== WALLET_ID).map(d => d.id));
        const quests = questState(uid);
        const draw = () => {
            const effectNow = profile.profileEffect || null;
            const decorationNow = profile.avatarDecoration || null;
            const questHtml = QUESTS.map(q => {
                const done = quests.messages >= q.threshold;
                const ready = cooldownReady(wallet[q.field]);
                const state = done && ready ? `<button class="btn btn-ok btn-sm" data-claim="${q.id}" ${quotaBlocked ? 'disabled' : ''}>Claim +${q.reward} tokens</button>`
                    : !ready ? `<small class="cosmetic-cooldown">${esc(cooldownText(wallet[q.field]))}</small>`
                    : `<small class="cosmetic-progress">${Math.min(quests.messages, q.threshold)} / ${q.threshold} messages</small>`;
                return `<article class="cosmetic-quest"><div><b>${esc(q.name)}</b><p>${esc(q.description)} Reward: <strong>${q.reward} tokens</strong></p></div>${state}</article>`;
            }).join('');
            const itemsHtml = COSMETICS.map(item => {
                const isOwned = owned.has(item.id);
                const equipped = item.type === 'effect' ? effectNow === item.id : decorationNow === item.id;
                const field = item.type === 'effect' ? 'profileEffect' : 'avatarDecoration';
                const action = isOwned
                    ? `<button class="btn ${equipped ? 'btn-ghost' : 'btn-primary'} btn-sm" data-equip="${item.id}">${equipped ? 'Remove' : item.type === 'effect' ? 'Use effect' : 'Wear decoration'}</button>`
                    : `<button class="btn btn-ghost btn-sm" data-buy="${item.id}" ${wallet.tokens < item.price ? 'disabled' : ''}>Buy · ${item.price}</button>`;
                return `<article class="cosmetic-item" data-kind="${item.type}">
                    <div class="cosmetic-art" data-cosmetic-preview="${item.id}" aria-hidden="true"><span></span><i></i><b></b></div>
                    <div class="cosmetic-copy"><span class="cosmetic-type">${item.type === 'effect' ? 'PROFILE EFFECT' : 'AVATAR DECORATION'}</span><h3>${esc(item.name)}</h3><p>${esc(item.description)}</p><div class="cosmetic-action">${action}</div></div>
                </article>`;
            }).join('');
            container.innerHTML = `<div class="cosmetics-page" data-active-section="${activeSection === 'quests' ? 'quests' : 'shop'}">
                <header class="cosmetics-head"><div><h2>${activeSection === 'quests' ? 'Quests' : 'Shop'}</h2><p>${activeSection === 'quests' ? 'Complete daily message goals to earn cosmetic tokens.' : 'Spend cosmetic tokens on profile effects and avatar decorations.'}</p></div><div class="cosmetic-balance"><span>YOUR TOKENS</span><b>${wallet.tokens || 0}</b></div></header>
                <section class="cosmetic-quests"><div class="cosmetic-section-head"><div><h3>Today’s quests</h3><p>Message progress is saved on this browser and resets at midnight UTC.</p></div><span class="quest-count">${quests.messages} / 20 messages</span></div>${questHtml}</section>
                <section class="cosmetic-shop-list"><div class="cosmetic-section-head"><div><h3>Shop</h3><p>Cosmetic tokens are separate from DiceUp host tokens.</p></div></div><div class="cosmetic-grid">${itemsHtml}</div></section>
                ${quotaBlocked ? '<p class="cosmetics-quota" role="status">Free Firestore quota reached. Cosmetic purchases, rewards, and equipment changes are paused for this session.</p>' : ''}
                <section class="cosmetic-ad-note"><b>Rewarded ads</b><span>Unavailable until a real rewarded-ad provider is configured. Tokens won’t be granted for an ad that wasn’t shown.</span></section>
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
                    toast(e.message === 'not-enough-tokens' ? 'You need more cosmetic tokens for that.' : e.message === 'already-owned' ? 'You already own this cosmetic.' : quotaMessage(e), 'error');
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
            container.querySelectorAll('[data-claim]').forEach(button => button.addEventListener('click', async () => {
                const quest = QUESTS.find(q => q.id === button.dataset.claim);
                button.disabled = true;
                try {
                    await claim(uid, quest);
                    wallet.tokens = (wallet.tokens || 0) + quest.reward;
                    wallet[quest.field] = new Date();
                    toast(`Quest complete: +${quest.reward} cosmetic tokens.`, 'success'); draw();
                } catch (e) {
                    toast(e.message === 'quest-cooldown' ? 'You have claimed this quest reward within the last 24 hours.' : e.message === 'wallet-full' ? 'Your cosmetic wallet is full. Spend some tokens before earning more.' : quotaMessage(e), 'error');
                    try { wallet = (await getDoc(walletRef(uid))).data() || wallet; } catch {}
                    draw();
                }
            }));
        };
        draw();
        const updateProgress = () => {
            const next = questState(uid);
            quests.messages = next.messages;
            const count = container.querySelector('.quest-count');
            if (count) count.textContent = `${quests.messages} / 20 messages`;
            container.querySelectorAll('.cosmetic-quest').forEach((row, i) => {
                const q = QUESTS[i];
                const progress = row.querySelector('.cosmetic-progress');
                if (progress) progress.textContent = `${Math.min(quests.messages, q.threshold)} / ${q.threshold} messages`;
                const button = row.querySelector('[data-claim]');
                if (!button && quests.messages >= q.threshold && cooldownReady(wallet[q.field])) draw();
            });
        };
        window.addEventListener('chatloop:quest-progress', updateProgress);
        const oldCleanup = container._cosmeticCleanup;
        oldCleanup?.();
        container._cosmeticCleanup = () => window.removeEventListener('chatloop:quest-progress', updateProgress);
        return container._cosmeticCleanup;
    } catch (e) {
        const message = quotaMessage(e);
        container.innerHTML = `<div class="cosmetics-error" role="alert"><h2>Cosmetics could not load</h2><p>${esc(message)}</p>${quotaBlocked ? '' : '<button class="btn btn-ghost" data-retry>Try again</button>'}</div>`;
        container.querySelector('[data-retry]')?.addEventListener('click', () => renderCosmetics(container, uid, profile, onProfileChange));
        return () => {};
    }
}