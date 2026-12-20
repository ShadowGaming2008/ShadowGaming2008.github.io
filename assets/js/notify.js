// Notifications: who gets one, the cards in the corner, desktop pop-ups, and
// the count on the browser tab.
import { db, messageStore, doc, getDoc, getDocs, query, orderBy, limitToLast } from './firebase.js';
import { S, ctxKey, savePrefs, who } from './state.js';
import { esc, el, avatar, blip } from './util.js';
import { ic } from './icons.js';

export const LEVELS = { all: 'All messages', mentions: 'Only @mentions', none: 'Nothing' };
const DEFAULTS = {
    popups: true, preview: true, tabCount: true, tabFlash: true, asked: false,
    messages: 'mentions',                                        // servers without their own choice
    dm: true, mention: true, friend: true, game: true,           // kinds of notification
    servers: {}, chats: {}                                       // sid -> level, ctxKey -> level
};

export function notifyPrefs() {
    const n = S.prefs.notify = { ...DEFAULTS, servers: {}, chats: {}, ...(S.prefs.notify || {}) };
    // "Mute server" from before is now the level "Nothing".
    for (const sid of Object.keys(S.prefs.mutedServers || {})) { n.servers[sid] ??= 'none'; delete S.prefs.mutedServers[sid]; }
    return n;
}
const sidOf = (key) => key.split('_')[1];
export function levelFor(key) {
    const n = notifyPrefs();
    if (n.chats[key]) return n.chats[key];
    if (key.startsWith('d_')) return n.dm ? 'all' : 'mentions';
    return n.servers[sidOf(key)] || n.messages;
}
// Muted chats stay quiet in the lists too: no bold name, no dot.
export const isMuted = (key) => !!key && levelFor(key) === 'none';
export function setLevel(key, level) {
    const n = notifyPrefs();
    const map = /^[sd]_/.test(key) ? n.chats : n.servers;
    if (level) map[key] = level; else delete map[key];
    savePrefs();
}

// ── Cards ─────────────────────────────────────────────────────────
const MAX_CARDS = 3, SHOW_MS = 6500;
const cards = new Map();       // key -> { node, left, timer, since, count }
let host = null;

function cardHost() {
    if (!host) {
        host = el('<section class="np-host" aria-label="Notifications" aria-live="polite"></section>');
        document.body.appendChild(host);
    }
    return host;
}
function arm(c) {
    clearTimeout(c.timer);
    if (document.hidden || c.held) return;
    c.since = Date.now();
    c.timer = setTimeout(() => closeCard(c), c.left);
}
function pause(c) { clearTimeout(c.timer); if (c.since) c.left = Math.max(1500, c.left - (Date.now() - c.since)); c.since = 0; }
document.addEventListener('visibilitychange', () => cards.forEach(c => (document.hidden ? pause(c) : arm(c))));

function closeCard(c, dx = 0) {
    if (!c || c.closing) return;
    c.closing = true;
    clearTimeout(c.timer);
    if (cards.get(c.key) === c) cards.delete(c.key);
    if (dx) c.node.style.setProperty('--x', `${dx > 0 ? 120 : -120}%`);
    c.node.classList.add('is-leaving');
    setTimeout(() => c.node.remove(), 200);
}
export function closeCardFor(key) { closeCard(cards.get(key)); }

function swipe(c) {
    let x0 = null, t0 = 0;
    const n = c.node;
    n.addEventListener('pointerdown', e => { if (x0 === null && !e.target.closest('[data-np-act],[data-np-x]')) { x0 = e.clientX; t0 = Date.now(); } });
    n.addEventListener('pointermove', e => {
        if (x0 === null) return;
        const dx = e.clientX - x0;
        if (Math.abs(dx) < 6) return;
        if (!n.hasPointerCapture(e.pointerId)) n.setPointerCapture(e.pointerId);
        n.classList.add('is-dragging');
        n.style.setProperty('--x', `${dx < 0 ? dx / 4 : dx}px`);
    });
    const end = e => {
        if (x0 === null) return;
        const dx = e.clientX - x0;
        x0 = null;
        if (!n.classList.contains('is-dragging')) return;
        n.classList.remove('is-dragging');
        c.swiped = Date.now();
        if (dx > 90 || dx / Math.max(1, Date.now() - t0) > .11 && dx > 24) closeCard(c, dx);
        else n.style.removeProperty('--x');
    };
    n.addEventListener('pointerup', end);
    n.addEventListener('pointercancel', end);
}

function showCard({ key, title, where, text, person, icon, open, actions = [] }) {
    let c = cards.get(key);
    const fresh = !c;
    if (fresh) {
        c = { key, count: 0, node: el('<article class="np"></article>') };
        cards.set(key, c);
    }
    c.count++;
    c.left = SHOW_MS;
    c.open = open;
    c.actions = actions;
    c.node.innerHTML = `<button class="np-main">
            <span class="np-face">${person ? avatar(person, 40) : `<span class="np-icon">${ic(icon || 'bell', 20)}</span>`}${c.count > 1 ? `<b class="np-count">${c.count > 9 ? '9+' : c.count}</b>` : ''}</span>
            <span class="np-text"><span class="np-top"><b>${esc(title)}</b>${where ? `<small>${esc(where)}</small>` : ''}</span><span class="np-body">${esc(text || '')}</span></span>
        </button>
        <button class="np-x" data-np-x aria-label="Dismiss">${ic('x', 14)}</button>
        ${actions.length ? `<span class="np-acts">${actions.map((a, i) => `<button class="btn btn-sm ${i ? 'btn-ghost' : 'btn-primary'}" data-np-act="${i}">${esc(a.label)}</button>`).join('')}</span>` : ''}`;
    if (fresh) {
        cardHost().appendChild(c.node);
        c.node.addEventListener('click', e => {
            if (Date.now() - (c.swiped || 0) < 250) return;
            const act = e.target.closest('[data-np-act]');
            if (act) c.actions[+act.dataset.npAct]?.run?.();
            else if (!e.target.closest('[data-np-x]')) c.open?.();
            closeCard(c);
        });
        c.node.addEventListener('pointerenter', () => { c.held = true; pause(c); });
        c.node.addEventListener('pointerleave', () => { c.held = false; arm(c); });
        swipe(c);
        while (cards.size > MAX_CARDS) closeCard(cards.values().next().value);
    }
    arm(c);
}

function desktopCard({ key, title, where, text, open }) {
    if (!S.prefs.desktop || !document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return false;
    try {
        const n = new Notification(where ? `${title} (${where})` : title, { body: String(text || '').slice(0, 160), icon: 'assets/img/chatloop-icon.png', tag: key, renotify: true, silent: true });
        n.onclick = () => { focus(); open?.(); n.close(); };
        return true;
    } catch { return false; }
}

// ── The one way in ────────────────────────────────────────────────
// kind: 'dm' | 'mention' | 'message' | 'friend' | 'game'
let lastSound = 0, missed = 0;
export function notify(kind, card) {
    const n = notifyPrefs();
    if (S.me?.status === 'dnd' || n[kind] === false) return;
    // A ping in a chat you follow arrives twice, as a ping and as a message. Keep the ping.
    const shown = cards.get(card.key);
    if (shown?.kind === 'mention' && kind !== 'mention' && Date.now() - shown.at < 5000) return;
    if (S.prefs.sound && Date.now() - lastSound > 900) { lastSound = Date.now(); blip(kind === 'dm' || kind === 'message' ? 'msg' : 'mention'); }
    if (n.popups) { showCard(card); Object.assign(cards.get(card.key) || {}, { kind, at: Date.now() }); }
    if (document.hidden) {
        missed++;
        desktopCard(card);
        if (n.tabFlash) flash(`${card.title}${card.where ? `, ${card.where}` : ''}`);
    }
}
// Someone who misses things on another tab gets asked once about desktop pop-ups.
document.addEventListener('visibilitychange', () => {
    if (document.hidden || !missed) return;
    missed = 0;
    const n = notifyPrefs();
    if (n.asked || S.prefs.desktop || !('Notification' in window) || Notification.permission !== 'default') return;
    n.asked = true;
    savePrefs();
    showCard({
        key: 'ask-desktop', title: 'You missed something', text: 'Get pop-ups while you are on another tab?', icon: 'bell',
        actions: [{ label: 'Turn on', run: () => turnOnDesktop() }, { label: 'Not now' }]
    });
});
export async function turnOnDesktop() {
    if (!('Notification' in window)) return false;
    const ok = Notification.permission === 'granted' || await Notification.requestPermission() === 'granted';
    S.prefs.desktop = ok;
    savePrefs();
    return ok;
}

// ── What a message says ───────────────────────────────────────────
// lastMsg only carries who and when, so the words are read when a card needs them.
export function plainText(text) {
    return String(text || '')
        .replace(/<@([A-Za-z0-9_-]{6,64})>/g, (_, u) => '@' + who(u).username)
        .replace(/https?:\/\/\S+\.(?:gif|webp|png|jpe?g)\S*/gi, 'sent a picture')
        .replace(/(\*\*|__|~~|\|\||`)/g, '')
        .replace(/\s+/g, ' ').trim().slice(0, 160);
}
const channelNames = {};
async function channelName(sid, cid) {
    if (S.ctx?.type === 'server' && S.ctx.id === sid && S.channels[cid]) return S.channels[cid].name;
    const k = `${sid}/${cid}`;
    return channelNames[k] ??= await getDoc(doc(db, 'servers', sid, 'channels', cid)).then(s => s.data()?.name || null).catch(() => null);
}
export async function notifyMessage(key, by, open) {
    const n = notifyPrefs();
    const dm = key.startsWith('d_');
    if (!dm && levelFor(key) !== 'all') return;
    if (dm && levelFor(key) === 'none') return;
    const [, sid, ...rest] = key.split('_');
    const cid = rest.join('_');
    const id = key.slice(2);
    const conversation = dm ? { type: 'dm', id } : { type: 'server', id: sid, channelId: cid };
    const [last, name] = await Promise.all([
        n.preview && S.me?.status !== 'dnd' ? getDocs(query(messageStore.forConversation(conversation), orderBy('ts', 'asc'), limitToLast(1))).then(s => s.docs[0]?.data()).catch(() => null) : null,
        dm ? null : channelName(sid, cid)
    ]);
    if (ctxKey(S.ctx) === key && !document.hidden) return;
    const person = dm ? who(S.dms[id]?.otherUid, { name: S.dms[id]?.otherName, avatarEmoji: S.dms[id]?.otherAvatarEmoji }) : who(by, { name: last?.senderName, avatarEmoji: last?.senderAvatarEmoji });
    const own = last && last.senderId === by;
    notify(dm ? 'dm' : 'message', {
        key, person, open, title: person.username,
        where: dm ? '' : `${name ? `#${name}, ` : ''}${S.serverDocs[sid]?.name || S.servers[sid]?.name || 'Server'}`,
        text: own ? plainText(last.text) || 'Sent a message' : 'Sent a message'
    });
}

// ── The browser tab ───────────────────────────────────────────────
const APP = 'ChatLoop';
let base = APP, flashT = null, iconImg = null, iconState = '';
function flash(text) {
    clearInterval(flashT);
    let on = true;
    document.title = text;
    flashT = setInterval(() => { on = !on; document.title = on ? text : base; }, 1500);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { clearInterval(flashT); flashT = null; document.title = base; } });

// pings: a number on the tab. unread: only a dot.
export function setTab(pings, unread) {
    const show = notifyPrefs().tabCount;
    base = show && pings ? `(${pings > 99 ? '99+' : pings}) ${APP}` : show && unread ? `• ${APP}` : APP;
    if (!flashT) document.title = base;
    const state = !show ? '' : pings ? (pings > 9 ? '9+' : String(pings)) : unread ? 'dot' : '';
    if (state !== iconState) { iconState = state; drawIcon(state); }
    if (show && pings) navigator.setAppBadge?.(pings).catch(() => {}); else navigator.clearAppBadge?.().catch(() => {});
}
async function drawIcon(state) {
    const link = document.querySelector('link[rel="icon"]');
    if (!link) return;
    link.dataset.plain ||= link.getAttribute('href');
    if (!state) { link.href = link.dataset.plain; return; }
    try {
        if (!iconImg) { iconImg = new Image(); iconImg.src = link.dataset.plain; }
        await iconImg.decode();
        if (state !== iconState) return;
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d');
        g.drawImage(iconImg, 0, 0, 64, 64);
        const dot = state === 'dot', r = dot ? 13 : 21, x = 64 - r, y = 64 - r;
        g.globalCompositeOperation = 'destination-out';
        g.beginPath(); g.arc(x, y, r + 4, 0, 7); g.fill();
        g.globalCompositeOperation = 'source-over';
        g.fillStyle = dot ? '#ffffff' : '#f23f43';
        g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        if (!dot) {
            g.fillStyle = '#fff';
            g.font = `700 ${state.length > 1 ? 25 : 32}px system-ui, sans-serif`;
            g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(state, x, y + 2);
        }
        link.href = c.toDataURL('image/png');
    } catch {}
}
