// Messages: list, composer, typing, replies, edits, reactions, pins,
// search, mentions and activity invite cards.
import {
    db, rtdb, doc, setDoc, getDoc, updateDoc, onSnapshot, collection, addDoc, query, orderBy,
    serverTimestamp, getDocs, deleteDoc, deleteField, where, limit, limitToLast, endBefore, Timestamp,
    ref, set, push, onDisconnect, onValue, remove
} from './firebase.js';
import { esc, $, el, avatar, toast, fmtTime, fmtStamp, fmtDay, toMs, renderMarkdown, blip, debounce, copyText, QUICK_REACTIONS, dmIdFor, EMOJI_SET, nameHtml } from './util.js';
import { S, on, emit, ctxKey, markRead, who, statusOf } from './state.js';
import { menu, popover, closePopover, togglePopover, emojiPicker, confirmBox, modal } from './ui.js';
import { GAMES, STATUS_LABEL } from './activities.js';
import { profileCard, rulesToast, toggleMembers, membersVisible, watchProfile, go, jumpToKey } from './main.js';
import * as Dock from './dock.js';
import { ic } from './icons.js';
import { recordSentMessage } from './cosmetics.js';
import { GIPHY_API_KEY, GIPHY_STICKERS_API_KEY, VOICE_TOKEN_URL } from './config.js';

const MAX_LEN = 2000;
const OLD_RULE_LIMIT = 500;
const PAGE = 40;
const GROUP_MS = 7 * 60 * 1000;
const SEARCH_PAGE = 100;
const GIPHY_LIMIT = 6;
const GIPHY_LOCAL_LIMIT = 5;
const GIPHY_WINDOW_MS = 60 * 60 * 1000;
let memoryGiphyCalls = [];
const VOICE_ROOM_LIMIT = 8;
let voiceRoom = null;
let voiceQuotaReached = false;
let voiceServiceUnavailable = false;

let cur = null;            // {type, id, channelId, name, otherUid}
let unsubMsgs = null, unsubTyping = null;
let messages = [];         // [{id, ref, data}]
let windowSize = PAGE;
let replyTo = null;
let editingId = null;
let readBoundary = 0;
let lastRenderKey = '';
const messageHtmlCache = new Map();
let hasMore = false;
let firestoreReadQuotaReached = false;
let firestoreWriteQuotaReached = false;
let loadingOlder = false;
let oldestLoaded = null; // QueryDocumentSnapshot used by Firestore cursor pagination.
const olderPages = [];
const pending = new Map(); // local id -> {data, failed}
const drafts = {};
let draftsOwner = null;
const persistDraftsSoon = debounce(() => {
    if (!draftsOwner) return;
    try { localStorage.setItem(`hub.drafts.${draftsOwner}`, JSON.stringify(drafts)); } catch {}
}, 250);

function loadDrafts() {
    const uid = S.user?.uid;
    if (!uid || draftsOwner === uid) return;
    Object.keys(drafts).forEach(k => delete drafts[k]);
    draftsOwner = uid;
    try { Object.assign(drafts, JSON.parse(localStorage.getItem(`hub.drafts.${uid}`) || '{}')); } catch {}
}

const msgsEl = () => $('#msgs');
const input = () => $('#input');

export function init() {
    const inp = input();
    inp.addEventListener('keydown', onKey);
    inp.addEventListener('input', () => { autoSize(); updateCount(); onTypingInput(); mentionAutocomplete(); if (cur) { drafts[ctxKey(cur)] = inp.value; persistDraftsSoon(); } });
    inp.addEventListener('paste', () => setTimeout(autoSize, 0));
    $('#compEmoji').addEventListener('click', (e) => emojiPicker(e.currentTarget, (em) => insertAtCursor(em), { keepOpen: false }));
    $('#compGame').addEventListener('click', (e) => gameMenu(e.currentTarget));
    $('#compGif').addEventListener('click', (e) => gifPicker(e.currentTarget));
    $('#jumpNew').addEventListener('click', () => scrollToBottom(true));
    msgsEl().addEventListener('scroll', onScroll, { passive: true });
    msgsEl().addEventListener('click', onMsgClick);
    msgsEl().addEventListener('contextmenu', onMsgContext);
    on('profiles', () => cur && rerender(true));
    on('presence', () => cur && rerenderActivityCards());
}

export function isOpen(type, id) { return cur && cur.type === type && cur.id === id; }

function msgsRef(c = cur) {
    return c.type === 'server'
        ? collection(db, 'servers', c.id, 'channels', c.channelId, 'messages')
        : collection(db, 'dms', c.id, 'messages');
}
function compareMessages(a, b) {
    return toMs(a.data.ts) - toMs(b.data.ts) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function open(c) {
    const same = cur && cur.type === c.type && cur.id === c.id && cur.channelId === c.channelId;
    if (same) { Object.assign(cur, c); return; } // keep the same object so live listeners stay attached
    close();
    loadDrafts();
    cur = c;
    windowSize = PAGE;
    hasMore = false;
    messages = [];
    messageHtmlCache.clear();
    olderPages.length = 0;
    oldestLoaded = null;
    loadingOlder = false;
    replyTo = null; editingId = null;
    const key = ctxKey(c);
    readBoundary = S.read[key] || 0;
    msgsEl().innerHTML = `<div class="msgs-intro"><p>Loading messages…</p></div>`;
    input().placeholder = c.type === 'dm' ? `Message @${c.name}` : `Message #${c.name}`;
    input().disabled = firestoreWriteQuotaReached;
    input().value = drafts[key] || '';
    autoSize(); updateCount(); renderReply();
    subscribe();
    subscribeTyping();
    markRead(key, S.lastMsg[key] || Date.now());
    if (matchMedia('(pointer:fine)').matches) setTimeout(() => input().focus(), 30);
}

export function close() {
    voiceCallUnsub?.(); voiceCallUnsub = null;
    if (cur) {
        const key = ctxKey(cur);
        drafts[key] = input().value;
        persistDraftsSoon();
        stopTyping();
    }
    unsubMsgs?.(); unsubMsgs = null;
    unsubTyping?.(); unsubTyping = null;
    $('#typing').innerHTML = '';
    cur = null;
    lastRenderKey = '';
    $('#mentionPop').hidden = true;
}

function subscribe() {
    unsubMsgs?.();
    const c = cur;
    if (firestoreReadQuotaReached) {
        msgsEl().innerHTML = `<div class="empty-state"><h3>Message history is paused</h3><p>Firestore’s free daily read quota was reached. History will resume after it resets.</p></div>`;
        return;
    }
    const q = query(msgsRef(c), orderBy('ts', 'asc'), limitToLast(windowSize + 1));
    unsubMsgs = onSnapshot(q, (snap) => {
        if (cur !== c) return;
        const docs = snap.docs.map(d => ({ id: d.id, ref: d.ref, snapshot: d, data: d.data({ serverTimestamps: 'estimate' }) }));
        if (!olderPages.length) hasMore = docs.length > windowSize;
        const latest = docs.length > windowSize ? docs.slice(1) : docs;
        const byId = new Map([...olderPages.flat(), ...latest].map(m => [m.id, m]));
        messages = [...byId.values()].sort(compareMessages);
        oldestLoaded = messages[0]?.snapshot || null;
        // drop local pending copies that have arrived
        for (const [lid, p] of pending) if (messages.some(m => m.data.nonce === lid)) pending.delete(lid);
        const atBottom = nearBottom();
        rerender();
        if (atBottom) scrollToBottom();
        else if (snap.docChanges().some(ch => ch.type === 'added' && !snap.metadata.hasPendingWrites)) $('#jumpNew').hidden = false;
        const key = ctxKey(c);
        if (document.visibilityState === 'visible' && atBottom) markRead(key, S.lastMsg[key] || Date.now());
        messages.forEach(m => watchProfile(m.data.senderId));
    }, (err) => {
        console.warn('messages', err);
        if (err.code === 'resource-exhausted') firestoreReadQuotaReached = true;
        const message = err.code === 'permission-denied' ? 'You may not have access to this conversation any more.' : err.code === 'resource-exhausted' ? 'Firestore’s free daily quota was reached. Message loading will resume after it resets.' : 'Check your connection, then reopen this conversation.';
        msgsEl().innerHTML = `<div class="empty-state"><h3>Can't load messages</h3><p>${message}</p></div>`;
    });
}

function nearBottom() {
    const m = msgsEl();
    return m.scrollHeight - m.scrollTop - m.clientHeight < 140;
}
function scrollToBottom(smooth) {
    const m = msgsEl();
    m.scrollTo({ top: m.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    $('#jumpNew').hidden = true;
}
function onScroll() {
    const m = msgsEl();
    if (nearBottom()) {
        $('#jumpNew').hidden = true;
        const key = ctxKey(cur);
        if (key && document.visibilityState === 'visible') markRead(key, S.lastMsg[key] || Date.now());
    }
    if (m.scrollTop < 80 && hasMore && !loadingOlder) loadOlder();
}
async function loadOlder() {
    if (!cur || !oldestLoaded || loadingOlder || !hasMore || firestoreReadQuotaReached) return;
    loadingOlder = true;
    const m = msgsEl();
    const fromBottom = m.scrollHeight - m.scrollTop;
    rerender(true);
    const c = cur;
    const anchor = oldestLoaded;
    let addedPage = false;
    try {
        const snap = await getDocs(query(msgsRef(c), orderBy('ts', 'asc'), endBefore(anchor), limitToLast(PAGE + 1)));
        if (cur !== c) return;
        const docs = snap.docs.map(d => ({ id: d.id, ref: d.ref, snapshot: d, data: d.data({ serverTimestamps: 'estimate' }) }));
        hasMore = docs.length > PAGE;
        const page = hasMore ? docs.slice(-PAGE) : docs;
        if (!page.length) { hasMore = false; return; }
        olderPages.push(page);
        messages = [...new Map([...page, ...messages].map(m => [m.id, m])).values()].sort(compareMessages);
        oldestLoaded = messages[0].snapshot;
        addedPage = true;
    } catch (err) {
        if (err.code === 'resource-exhausted') firestoreReadQuotaReached = true;
        toast(err.code === 'permission-denied' ? 'You no longer have permission to read older messages.' : err.code === 'resource-exhausted' ? 'Firestore’s free daily quota was reached. Older history is paused until it resets.' : 'Could not load older messages. Check your connection and try again.', 'error');
    } finally {
        loadingOlder = false;
        if (cur === c) {
            rerender(true);
            if (addedPage) m.scrollTop = m.scrollHeight - fromBottom;
        }
    }
}

// ── Rendering ─────────────────────────────────────────────────────
function nameFor(uid) {
    const sd = cur?.type === 'server' ? S.serverDocs[cur.id] : null;
    const m = sd?.members?.[uid];
    return who(uid, m ? { name: m.name } : {}).username;
}

function senderOf(d) {
    const sd = cur?.type === 'server' ? S.serverDocs[cur.id] : null;
    const mem = sd?.members?.[d.senderId];
    return who(d.senderId, {
        name: mem?.name || d.senderName, avatarEmoji: mem?.avatarEmoji ?? d.senderAvatarEmoji,
        photoURL: mem?.photoURL ?? d.senderPhotoURL, profileColor: mem?.profileColor ?? d.senderProfileColor,
        avatarDecoration: mem?.avatarDecoration ?? d.senderAvatarDecoration,
        nameStyle: mem?.nameStyle ?? d.senderNameStyle
    });
}

function rerender(force) {
    if (!cur) return;
    const all = [...messages, ...[...pending.entries()].filter(([, p]) => p.ctx === ctxKey(cur)).map(([lid, p]) => ({ id: lid, local: true, failed: p.failed, data: p.data }))];
    const k = all.map(m => `${m.id}:${m.data.text?.length}:${toMs(m.data.editedAt)}:${JSON.stringify(m.data.reactions || {}).length}:${m.data.pinned ? 1 : 0}:${m.failed ? 1 : 0}`).join('|') + `|${editingId}|${S.prefs.compact}`;
    if (!force && k === lastRenderKey) return;
    lastRenderKey = k;
    const m = msgsEl();
    const keepEdit = editingId ? m.querySelector('.edit-box textarea')?.value : null;
    const html = [];
    if (hasMore) html.push(`<button class="btn btn-ghost btn-sm load-older" data-older ${loadingOlder ? 'aria-busy="true"' : ''} ${loadingOlder || firestoreReadQuotaReached ? 'disabled' : ''}>${firestoreReadQuotaReached ? 'History paused · free daily quota reached' : loadingOlder ? 'Loading older messages…' : 'Load older messages'}</button>`);
    else html.push(introHtml());
    let prev = null, lastDay = null, sepDone = false;
    for (const msg of all) {
        const d = msg.data;
        const t = toMs(d.ts) || Date.now();
        const day = new Date(t).toDateString();
        if (day !== lastDay) { html.push(`<div class="day-sep">${fmtDay(t)}</div>`); lastDay = day; prev = null; }
        if (!sepDone && readBoundary && t > readBoundary && d.senderId !== S.user.uid && !msg.local) {
            html.push(`<div class="new-sep">New</div>`); sepDone = true; prev = null;
        }
        const grouped = prev && prev.data.senderId === d.senderId && !d.replyTo && d.kind !== 'activity' && prev.data.kind !== 'activity'
            && t - (toMs(prev.data.ts) || Date.now()) < GROUP_MS;
        html.push(msgHtml(msg, !grouped));
        prev = msg;
    }
    m.innerHTML = html.join('');
    if (keepEdit != null) { const ta = m.querySelector('.edit-box textarea'); if (ta) { ta.value = keepEdit; ta.focus(); } }
}

function introHtml() {
    if (cur.type === 'dm') {
        const p = who(cur.otherUid, { name: cur.name });
        return `<div class="msgs-intro">${avatar(p, 80)}<h3 style="margin-top:12px">${esc(p.username)}</h3><p>This is the start of your conversation with <b>${esc(p.username)}</b>. Say hi, or press the game controller to start a game together.</p></div>`;
    }
    return `<div class="msgs-intro"><div class="intro-ico">#</div><h3>Welcome to #${esc(cur.name)}</h3><p>This is the start of the #${esc(cur.name)} channel.${S.channels[cur.channelId]?.topic ? ' ' + esc(S.channels[cur.channelId].topic) : ''}</p></div>`;
}

function giphyMediaUrl(value) {
    try {
        const url = new URL(String(value || '').trim());
        return url.protocol === 'https:' && /(?:^|\.)giphy\.com$/i.test(url.hostname) && /\.(?:gif|webp|png|jpe?g)$/i.test(url.pathname) ? url.href : '';
    } catch { return ''; }
}
function messageSnippetHtml(data) {
    if (data.kind === 'gif' || giphyMediaUrl(data.gifUrl || data.text)) return '<span class="gif-text-placeholder">GIF</span>';
    return renderMarkdown(data.text, { nameFor, meUid: S.user.uid }).html;
}
function replyPreviewText(value) {
    const text = String(value || '');
    return giphyMediaUrl(text) ? 'GIF' : text;
}
function msgHtml(msg, head) {
    const d = msg.data;
    const key = `${ctxKey(cur)}:${msg.id}`;
    const server = cur.type === 'server' ? S.serverDocs[cur.id] : null;
    const activity = d.kind === 'activity' ? [S.presence[d.senderId]?.act?.c, S.presence[d.senderId]?.act?.st, S.activity?.code] : null;
    const signature = JSON.stringify([head, d, msg.local, msg.failed, server?.ownerId, server?.members?.[d.senderId], S.profiles[d.senderId], activity]);
    const cached = messageHtmlCache.get(key);
    if (cached?.signature === signature) return cached.html;
    const html = buildMessageHtml(msg, head);
    messageHtmlCache.set(key, { signature, html });
    if (messageHtmlCache.size > 1200) messageHtmlCache.delete(messageHtmlCache.keys().next().value);
    return html;
}
function buildMessageHtml(msg, head) {
    const d = msg.data;
    const p = senderOf(d);
    const t = toMs(d.ts) || Date.now();
    const rawText = String(d.text || '');
    const mediaUrl = giphyMediaUrl(d.gifUrl || rawText);
    const gifMessage = d.kind === 'gif' || !!giphyMediaUrl(rawText);
    const { html, images, mentionsMe, jumbo } = renderMarkdown(gifMessage ? '' : d.text, { nameFor, meUid: S.user.uid });
    const mine = d.senderId === S.user.uid;
    const sd = cur.type === 'server' ? S.serverDocs[cur.id] : null;
    const canDelete = mine || sd?.ownerId === S.user.uid;
    const reply = d.replyTo ? `<div class="m-reply" data-jump="${esc(d.replyTo.msgId || '')}">${avatar(who(d.replyTo.senderId, { name: d.replyTo.senderName }), 16)}<b>${esc(who(d.replyTo.senderId, { name: d.replyTo.senderName }).username)}</b><span>${esc(replyPreviewText(d.replyTo.text))}</span></div>` : '';
    const reactions = Object.entries(d.reactions || {}).filter(([, u]) => u && Object.keys(u).length).map(([em, u]) => {
        const n = Object.keys(u).length;
        const names = Object.keys(u).slice(0, 6).map(nameFor).join(', ');
        return `<button class="react${u[S.user.uid] ? ' mine' : ''}" data-react="${esc(em)}" data-tip="${esc(names)}${n > 6 ? ' and others' : ''}">${esc(em)}<span class="n">${n}</span></button>`;
    }).join('');
    const body = d.kind === 'activity' ? activityCardHtml(d) : gifMessage ? (mediaUrl ? '' : '<div class="m-body gif-unavailable">GIF preview unavailable.</div>') : `<div class="m-body${jumbo ? ' jumbo' : ''}">${html}${d.editedAt ? '<span class="m-edited" title="' + esc(fmtStamp(d.editedAt)) + '">(edited)</span>' : ''}</div>`;
    const editBox = editingId === msg.id ? `<div class="edit-box"><textarea rows="2" maxlength="${MAX_LEN}">${esc(d.text)}</textarea><div class="edit-hint">Esc to <button data-edit-cancel>cancel</button>, Enter to <button data-edit-save>save</button></div></div>` : '';
    const imgs = d.kind === 'activity' ? '' : gifMessage ? (mediaUrl ? `<div class="m-images gif-message-media"><img src="${esc(mediaUrl)}" alt="GIF from ${esc(p.username)}" loading="lazy" data-img></div>` : '') : images.length ? `<div class="m-images">${images.map(u => `<img src="${esc(u)}" alt="Image from ${esc(p.username)}" loading="lazy" data-img>`).join('')}</div>` : '';
    const cls = ['msg', head ? 'head' : '', mentionsMe && !mine ? 'mentioned' : '', msg.local ? (msg.failed ? 'failed' : 'pending') : ''].join(' ');
    return `<div class="${cls}" data-mid="${msg.id}" ${msg.local ? 'data-local="1"' : ''}>
        ${head ? `<span class="m-av" data-user="${d.senderId}">${avatar(p, 40)}</span>` : `<span class="m-side-time">${fmtTime(t)}</span>`}
        ${head ? `${reply}<div class="m-top"><span class="m-name" data-user="${d.senderId}">${nameHtml(p)}</span>${sd?.ownerId === d.senderId ? `<span class="owner-crown" title="Server owner">${ic('crown', 14)}</span>` : ''}<span class="m-time" title="${esc(new Date(t).toLocaleString())}">${fmtStamp(t)}</span>${d.pinned ? `<span class="m-time" title="Pinned">${ic('pin', 14)}</span>` : ''}</div>` : reply}
        ${editingId === msg.id ? editBox : body}
        ${imgs}
        ${msg.failed ? `<div class="m-edited" style="color:var(--danger)">Not sent. <button class="link-btn" data-retry="${msg.id}">Try again</button> or <button class="link-btn" data-discard="${msg.id}">delete it</button>.</div>` : ''}
        ${reactions ? `<div class="reactions">${reactions}<button class="react react-add" data-react-add aria-label="Add reaction">${ic('plus', 16)}</button></div>` : ''}
        ${msg.local ? '' : `<div class="m-tools">
            ${QUICK_REACTIONS.slice(0, 3).map(e => `<button data-quick="${e}" aria-label="React ${e}">${e}</button>`).join('')}
            <button data-react-add data-tip="Add reaction" aria-label="Add reaction">${ic('smile', 18)}</button>
            <button data-reply data-tip="Reply" aria-label="Reply">${ic('reply', 18)}</button>
            ${mine && d.kind !== 'activity' && !gifMessage ? `<button data-edit data-tip="Edit" aria-label="Edit">${ic('edit', 18)}</button>` : ''}
            <button data-more data-tip="More" aria-label="More">${ic('dots', 18)}</button>
        </div>`}
    </div>`;
}

// ── Activity invite cards ─────────────────────────────────────────
function activityCardHtml(d) {
    const a = d.activity || {};
    const g = GAMES[a.g] || { name: 'Game', art: '' };
    const live = S.presence[d.senderId]?.act;
    const isLive = live && live.c === a.c;
    const status = isLive ? live.st : 'finished';
    const host = senderOf(d).username;
    const mine = d.senderId === S.user.uid;
    const inIt = S.activity?.code === a.c;
    let btn;
    if (inIt) btn = `<button class="btn btn-ghost btn-sm" data-act-focus>Open game</button>`;
    else if (isLive && status === 'lobby') btn = `<button class="btn btn-brass btn-sm" data-act-join="${esc(a.c)}" data-g="${esc(a.g)}">Join game</button>`;
    else if (isLive) btn = `<button class="btn btn-ghost btn-sm" data-act-join="${esc(a.c)}" data-g="${esc(a.g)}">Try to join</button>`;
    else btn = `<button class="btn btn-ghost btn-sm" data-act-new="${esc(a.g)}">Start a new game</button>`;
    return `<div class="act-card${isLive ? '' : ' ended'}" data-act-card="${esc(a.c)}">
        <div class="ac-art" style="background-image:url('${g.art}')"></div>
        <div class="ac-body">
            <span class="ac-kicker">${mine ? 'You are hosting' : `${esc(host)} is hosting`}</span>
            <span class="ac-title">${esc(g.name)}</span>
            <span class="ac-meta">${isLive ? esc(STATUS_LABEL[status] || 'Playing') : 'This game has ended'}, room <span class="code">${esc(a.c)}</span></span>
            <div class="ac-row">${btn}</div>
        </div>
    </div>`;
}
function rerenderActivityCards() {
    if (!messages.some(m => m.data.kind === 'activity')) return;
    rerender(true);
}

// ── Click handling in the list ────────────────────────────────────
function findMsg(id) { return messages.find(m => m.id === id); }

function onMsgClick(e) {
    const t = e.target;
    const row = t.closest('[data-mid]');
    const msg = row && findMsg(row.dataset.mid);
    if (t.closest('[data-older]')) { loadOlder(); return; }
    const u = t.closest('[data-user]');
    if (u) { profileCard(u.dataset.user, u); return; }
    const men = t.closest('.mention[data-uid]');
    if (men) { profileCard(men.dataset.uid, men); return; }
    const sp = t.closest('.md-spoiler'); if (sp) { sp.classList.add('shown'); return; }
    const img = t.closest('[data-img]');
    if (img) {
        const lb = el(`<div class="lightbox" role="dialog" aria-label="Image"><img src="${esc(img.src)}" alt=""></div>`);
        lb.addEventListener('click', () => lb.remove());
        document.getElementById('layer').appendChild(lb);
        return;
    }
    const j = t.closest('[data-jump]');
    if (j && j.dataset.jump) { jumpTo(j.dataset.jump); return; }
    const join = t.closest('[data-act-join]'); if (join) { Dock.openActivity(join.dataset.g, { join: join.dataset.actJoin, ctx: cur }); return; }
    if (t.closest('[data-act-focus]')) { Dock.showDock(); return; }
    const nw = t.closest('[data-act-new]'); if (nw) { Dock.openActivity(nw.dataset.actNew, { host: true, ctx: cur }); return; }
    const retry = t.closest('[data-retry]'); if (retry) { const p = pending.get(retry.dataset.retry); if (p) { pending.delete(retry.dataset.retry); sendRaw(p.data.text, p.extra); } return; }
    const disc = t.closest('[data-discard]'); if (disc) { pending.delete(disc.dataset.discard); rerender(true); return; }
    if (!msg) return;
    const r = t.closest('[data-react]'); if (r) { toggleReaction(msg, r.dataset.react); return; }
    const q = t.closest('[data-quick]'); if (q) { toggleReaction(msg, q.dataset.quick); return; }
    if (t.closest('[data-react-add]')) { row.querySelector('.m-tools')?.classList.add('open'); emojiPicker(t.closest('button'), em => toggleReaction(msg, em), { side: 'left' }); return; }
    if (t.closest('[data-reply]')) { startReply(msg); return; }
    if (t.closest('[data-edit]')) { startEdit(msg.id); return; }
    if (t.closest('[data-edit-cancel]')) { editingId = null; rerender(true); return; }
    if (t.closest('[data-edit-save]')) { saveEdit(msg, row.querySelector('.edit-box textarea').value); return; }
    if (t.closest('[data-more]')) { moreMenu(msg, t.closest('button')); return; }
}

function onMsgContext(e) {
    const row = e.target.closest('[data-mid]');
    if (!row || row.dataset.local || e.target.closest('a') || window.getSelection()?.toString()) return;
    const msg = findMsg(row.dataset.mid);
    if (!msg) return;
    e.preventDefault();
    moreMenu(msg, { x: e.clientX, y: e.clientY });
}

function moreMenu(msg, anchor) {
    const d = msg.data;
    const mine = d.senderId === S.user.uid;
    const sd = cur.type === 'server' ? S.serverDocs[cur.id] : null;
    const owner = sd?.ownerId === S.user.uid;
    const canPin = cur.type === 'dm' || owner || mine;
    menu(anchor, [
        { label: 'Add reaction', onClick: () => emojiPicker(anchor instanceof Element ? anchor : document.querySelector(`[data-mid="${msg.id}"]`), em => toggleReaction(msg, em), { side: 'left' }) },
        { label: 'Reply', onClick: () => startReply(msg) },
        mine && d.kind !== 'activity' && d.kind !== 'gif' && !giphyMediaUrl(d.gifUrl || d.text) && { label: 'Edit message', onClick: () => startEdit(msg.id) },
        canPin && { label: d.pinned ? 'Unpin message' : 'Pin message', onClick: () => togglePin(msg) },
        { label: 'Copy text', onClick: () => copyText(d.text).then(() => toast('Copied.')) },
        { label: 'Mark unread from here', onClick: () => { const k = ctxKey(cur); S.read[k] = (toMs(d.ts) || Date.now()) - 1; readBoundary = S.read[k]; emit('unread'); rerender(true); } },
        { label: 'Copy message link', onClick: () => copyText(`${location.origin}${location.pathname}${location.hash}?m=${msg.id}`).then(() => toast('Link copied.')) },
        !mine && { label: `Message ${senderOf(d).username}`, onClick: () => import('./main.js').then(m => m.openDmWith(d.senderId)) },
        (mine || owner) && 'sep',
        (mine || owner) && { label: 'Delete message', danger: true, onClick: () => deleteMsg(msg) }
    ], { side: 'left' });
}

function jumpTo(id) {
    const node = msgsEl().querySelector(`[data-mid="${CSS.escape(id)}"]`);
    if (node) {
        node.scrollIntoView({ block: 'center', behavior: 'smooth' });
        node.classList.remove('highlight'); void node.offsetWidth; node.classList.add('highlight');
    } else toast('That message is too far back to show.');
}

// ── Reactions, edits, pins, deletes ───────────────────────────────
async function toggleReaction(msg, emoji) {
    closePopover();
    try {
        const s = await getDoc(msg.ref);
        if (!s.exists()) return;
        const map = { ...((s.data().reactions || {})[emoji] || {}) };
        if (map[S.user.uid]) delete map[S.user.uid]; else map[S.user.uid] = true;
        await updateDoc(msg.ref, { [`reactions.${emoji}`]: map });
    } catch (e) { rulesToast(e, 'react to that message'); }
}

function startEdit(id) {
    editingId = id;
    rerender(true);
    const ta = msgsEl().querySelector('.edit-box textarea');
    if (ta) {
        ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
        ta.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.stopPropagation(); editingId = null; rerender(true); input().focus(); }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(findMsg(id), ta.value); }
        });
    }
}
async function saveEdit(msg, text) {
    text = text.trim();
    editingId = null;
    if (!msg) { rerender(true); return; }
    if (!text) { rerender(true); deleteMsg(msg); return; }
    if (text === msg.data.text) { rerender(true); return; }
    try {
        await updateDoc(msg.ref, { text: toStorage(text), editedAt: serverTimestamp() });
    } catch (e) { rulesToast(e, 'edit messages'); rerender(true); }
    input().focus();
}
async function togglePin(msg) {
    try {
        await updateDoc(msg.ref, { pinned: !msg.data.pinned, pinnedBy: S.user.uid });
        toast(msg.data.pinned ? 'Message unpinned.' : 'Message pinned. Find it with the pin button at the top.');
    } catch (e) { rulesToast(e, 'pin messages'); }
}
async function deleteMsg(msg) {
    const ok = await confirmBox({ title: 'Delete message', text: 'This message will be deleted for everyone. This cannot be undone.', confirm: 'Delete', danger: true });
    if (!ok) return;
    try { await deleteDoc(msg.ref); }
    catch (e) { rulesToast(e, 'delete that message'); }
}

// ── Reply ─────────────────────────────────────────────────────────
function startReply(msg) {
    replyTo = { msgId: msg.id, senderId: msg.data.senderId, senderName: senderOf(msg.data).username, text: replyPreviewText(msg.data.gifUrl || msg.data.text).slice(0, 100) };
    renderReply();
    input().focus();
}
function renderReply() {
    const bar = $('#replyBar');
    if (!replyTo) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.innerHTML = `<span class="grow">Replying to <b>${esc(replyTo.senderName)}</b></span><button class="icon-btn" aria-label="Cancel reply" id="replyX">${ic('x', 18)}</button>`;
    $('#replyX').onclick = () => { replyTo = null; renderReply(); };
}

// ── Composer ──────────────────────────────────────────────────────
function autoSize() {
    const t = input();
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, innerHeight * 0.4) + 'px';
}
function updateCount() {
    const n = input().value.length;
    const c = $('#charCount');
    c.innerHTML = n > MAX_LEN - 200 ? `<span class="${n > MAX_LEN ? 'over' : ''}">${MAX_LEN - n}</span>` : '';
}
function insertAtCursor(text) {
    const t = input();
    const s = t.selectionStart ?? t.value.length, e = t.selectionEnd ?? t.value.length;
    t.value = t.value.slice(0, s) + text + t.value.slice(e);
    t.selectionStart = t.selectionEnd = s + text.length;
    t.focus(); autoSize(); updateCount();
}
export function insertMention(uid) { insertAtCursor(`@${nameFor(uid)} `); }

function onKey(e) {
    const pop = $('#mentionPop');
    if (!pop.hidden) {
        const rows = [...pop.querySelectorAll('.mp-row')];
        let i = rows.findIndex(r => r.classList.contains('sel'));
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            i = (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
            rows.forEach((r, n) => r.classList.toggle('sel', n === i));
            return;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && rows[i]) { e.preventDefault(); rows[i].click(); return; }
        if (e.key === 'Escape') { pop.hidden = true; e.stopPropagation(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); return; }
    if (e.key === 'ArrowUp' && !input().value) {
        const last = [...messages].reverse().find(m => m.data.senderId === S.user.uid && m.data.kind !== 'activity' && m.data.kind !== 'gif' && !giphyMediaUrl(m.data.gifUrl || m.data.text));
        if (last) { e.preventDefault(); startEdit(last.id); }
        return;
    }
    if (e.key === 'Escape' && replyTo) { replyTo = null; renderReply(); e.stopPropagation(); }
}

// @mention and /command autocomplete
function mentionAutocomplete() {
    const t = input();
    const before = t.value.slice(0, t.selectionStart);
    const pop = $('#mentionPop');
    const slash = /^\/(\w*)$/.exec(before);
    if (slash) {
        const cmds = [
            { c: 'dutch', d: 'Start a game of Dutch here' }, { c: 'diceup', d: 'Start a game of DiceUp here' },
            { c: 'shrug', d: 'Adds ¯\\_(ツ)_/¯' }, { c: 'tableflip', d: 'Adds (╯°□°)╯︵ ┻━┻' }, { c: 'unflip', d: 'Adds ┬─┬ノ( º _ ºノ)' },
            { c: 'spoiler', d: 'Hide your message behind a spoiler' }, { c: 'roll', d: 'Roll a die, like /roll 20' }
        ].filter(x => x.c.startsWith(slash[1].toLowerCase()));
        if (!cmds.length) { pop.hidden = true; return; }
        pop.innerHTML = `<div class="mp-title">Commands</div>${cmds.map((x, i) => `<button class="mp-row${i ? '' : ' sel'}" data-cmd="${x.c}"><b>/${x.c}</b><small>${esc(x.d)}</small></button>`).join('')}`;
        pop.hidden = false;
        pop.querySelectorAll('[data-cmd]').forEach(b => b.onclick = () => { t.value = `/${b.dataset.cmd} ` + t.value.slice(t.selectionStart); pop.hidden = true; t.focus(); autoSize(); });
        return;
    }
    const m = /(^|\s)@([\w.-]{0,24})$/.exec(before);
    if (!m) { pop.hidden = true; return; }
    const term = m[2].toLowerCase();
    let people = [];
    if (cur?.type === 'server') people = Object.entries(S.serverDocs[cur.id]?.members || {}).map(([uid, mm]) => ({ uid, p: who(uid, { name: mm.name, avatarEmoji: mm.avatarEmoji, profileColor: mm.profileColor }) }));
    else if (cur?.type === 'dm') people = [{ uid: cur.otherUid, p: who(cur.otherUid, { name: cur.name }) }, { uid: S.user.uid, p: who(S.user.uid) }];
    people = people.filter(x => x.p.username.toLowerCase().includes(term)).sort((a, b) => (statusOf(a.uid) === 'offline') - (statusOf(b.uid) === 'offline')).slice(0, 8);
    const extra = cur?.type === 'server' && 'everyone'.startsWith(term) ? [{ uid: '@everyone', p: { username: 'everyone' } }] : [];
    const all = [...people, ...extra];
    if (!all.length) { pop.hidden = true; return; }
    pop.innerHTML = `<div class="mp-title">Members</div>${all.map((x, i) => `<button class="mp-row${i ? '' : ' sel'}" data-mu="${x.uid}">${x.uid === '@everyone' ? '<span style="width:24px;text-align:center">@</span>' : avatar(x.p, 24)}<span>${esc(x.p.username)}</span>${x.uid === '@everyone' ? '<small>Notify everyone here</small>' : ''}</button>`).join('')}`;
    pop.hidden = false;
    pop.querySelectorAll('[data-mu]').forEach(b => b.onclick = () => {
        const name = b.dataset.mu === '@everyone' ? 'everyone' : nameFor(b.dataset.mu);
        const start = before.length - m[2].length - 1;
        t.value = t.value.slice(0, start) + `@${name} ` + t.value.slice(t.selectionStart);
        t.selectionStart = t.selectionEnd = start + name.length + 2;
        pop.hidden = true; t.focus(); autoSize();
    });
}

// Converts "@Name" into "<@uid>" for members whose name matches exactly.
function toStorage(text) {
    let people = [];
    if (cur?.type === 'server') people = Object.entries(S.serverDocs[cur.id]?.members || {}).map(([uid, mm]) => [uid, who(uid, { name: mm.name }).username]);
    else if (cur?.type === 'dm') people = [[cur.otherUid, who(cur.otherUid, { name: cur.name }).username], [S.user.uid, S.me.username]];
    people.sort((a, b) => b[1].length - a[1].length);
    for (const [uid, name] of people) {
        if (!name) continue;
        const re = new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s.,!?:;])`, 'gi');
        text = text.replace(re, `$1<@${uid}>`);
    }
    return text;
}

async function send() {
    if (!cur) return;
    let text = input().value.trim();
    $('#mentionPop').hidden = true;
    if (!text) return;
    if (text.length > MAX_LEN) { toast(`Messages can be up to ${MAX_LEN} characters. Yours has ${text.length}.`); return; }
    // slash commands
    const cmd = /^\/(\w+)\s*([\s\S]*)$/.exec(text);
    if (cmd) {
        const [, c, rest] = cmd;
        const lc = c.toLowerCase();
        if (lc === 'dutch' || lc === 'diceup') { clearInput(); Dock.openActivity(lc, { host: true, ctx: cur }); return; }
        if (lc === 'shrug') text = `${rest} ¯\\\\_(ツ)_/¯`.trim();
        else if (lc === 'tableflip') text = `${rest} (╯°□°)╯︵ ┻━┻`.trim();
        else if (lc === 'unflip') text = `${rest} ┬─┬ノ( º _ ºノ)`.trim();
        else if (lc === 'spoiler') { if (!rest.trim()) return; text = `||${rest.trim()}||`; }
        else if (lc === 'roll') {
            const sides = Math.max(2, Math.min(1000, parseInt(rest) || 6));
            const r = crypto.getRandomValues(new Uint32Array(1))[0] % sides + 1;
            text = `rolled **${r}** on a d${sides}`;
        }
    }
    clearInput();
    await sendRaw(text);
}
function clearInput() {
    input().value = '';
    autoSize(); updateCount();
    drafts[ctxKey(cur)] = '';
    persistDraftsSoon();
    stopTyping();
}

async function sendRaw(text, extra = {}, target = cur) {
    if (!target) return;
    const me = S.me;
    const stored = extra.kind ? text : toStorage(text);
    const nonce = 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const payload = {
        senderId: S.user.uid,
        senderName: me.username || 'Player',
        senderAvatarEmoji: me.avatarEmoji || null,
        senderPhotoURL: me.photoURL || null,
        senderProfileColor: me.profileColor || null,
        senderAvatarDecoration: me.avatarDecoration || null,
        senderNameStyle: me.nameStyle || null,
        text: stored,
        ts: serverTimestamp(),
        expireAt: Timestamp.fromMillis(Date.now() + 30 * 24 * 60 * 60 * 1000),
        nonce,
        ...extra
    };
    if (replyTo && target === cur && !extra.kind) payload.replyTo = replyTo;
    const usedReply = replyTo;
    if (target === cur) { replyTo = null; renderReply(); }
    const key = ctxKey(target);
    pending.set(nonce, { ctx: key, data: { ...payload, ts: Date.now() }, extra });
    if (target === cur) { rerender(); scrollToBottom(); }
    try {
        await addDoc(msgsRef(target), payload);
        const now = Date.now();
        const lmPath = target.type === 'server' ? `lastMsg/s/${target.id}/${target.channelId}` : `lastMsg/d/${target.id}`;
        set(ref(rtdb, lmPath), { t: now, by: S.user.uid }).catch(() => {});
        markRead(key, now);
        if (target.type === 'dm') {
            setDoc(doc(db, 'users', S.user.uid, 'dms', target.id), { lastActive: serverTimestamp(), hidden: false }, { merge: true }).catch(() => {});
            setDoc(doc(db, 'users', target.otherUid, 'dms', target.id), { lastActive: serverTimestamp(), hidden: false }, { merge: true }).catch(() => {});
        }
        recordSentMessage(S.user.uid);
        notifyMentions(stored, target);
        return true;
    } catch (e) {
        console.warn('send', e);
        const p = pending.get(nonce);
        if (p) { p.failed = true; }
        if (e.code === 'permission-denied' && stored.length > OLD_RULE_LIMIT) toast(`Long messages need the updated Firebase rules. Until then, keep it under ${OLD_RULE_LIMIT} characters.`, 'error');
        else if (e.code === 'permission-denied') toast('You do not have permission to post here.', 'error');
        else if (e.code === 'resource-exhausted') {
            firestoreWriteQuotaReached = true;
            input().disabled = true;
            input().placeholder = 'Sending paused · Firestore free daily quota reached';
            toast('Firestore’s free daily write quota was reached. Message sending is paused until it resets.', 'error');
        }
        else toast('Message not sent. Check your connection.', 'error');
        if (target === cur) { if (usedReply) replyTo = usedReply; rerender(true); }
        return false;
    }
}

function notifyMentions(text, target) {
    const uids = new Set();
    for (const m of text.matchAll(/<@([A-Za-z0-9_-]{6,64})>/g)) uids.add(m[1]);
    if (target.type === 'server' && /(^|\s)@(everyone|here)\b/.test(text)) {
        Object.keys(S.serverDocs[target.id]?.members || {}).forEach(u => uids.add(u));
    }
    uids.delete(S.user.uid);
    if (!uids.size) return;
    const sname = target.type === 'server' ? `#${target.name} in ${S.serverDocs[target.id]?.name || ''}` : 'Direct message';
    const clean = text.replace(/<@([A-Za-z0-9_-]{6,64})>/g, (_, u) => '@' + nameFor(u)).slice(0, 140);
    uids.forEach(uid => {
        push(ref(rtdb, `inbox/${uid}`), { k: ctxKey(target), n: sname, from: S.user.uid, fromName: S.me.username || 'Player', text: clean, t: Date.now() }).catch(() => {});
    });
}

// Sends a message into a DM with someone, creating the DM if needed.
export async function sendDirect(otherUid, text) {
    const dmId = dmIdFor(S.user.uid, otherUid);
    try {
        await setDoc(doc(db, 'dms', dmId), { participants: { [S.user.uid]: true, [otherUid]: true } }, { merge: true });
        const other = who(otherUid);
        await setDoc(doc(db, 'users', S.user.uid, 'dms', dmId), { otherUid, otherName: other.username, lastActive: serverTimestamp() }, { merge: true });
        await setDoc(doc(db, 'users', otherUid, 'dms', dmId), { otherUid: S.user.uid, otherName: S.me.username || 'Player', otherAvatarEmoji: S.me.avatarEmoji || null, lastActive: serverTimestamp() }, { merge: true });
        await sendRaw(text, {}, { type: 'dm', id: dmId, otherUid, name: other.username });
    } catch (e) { rulesToast(e, 'send that invite'); }
}

// Posts an activity invite card into a chat context.
export async function postActivity(target, game, code) {
    if (!target || !code) return;
    const g = GAMES[game];
    await sendRaw(`started a game of ${g?.name || game}. Room code: ${code}`, { kind: 'activity', activity: { g: game, c: code, host: S.user.uid } }, target);
}

// ── Typing indicator (RTDB, compatible with the old chat) ─────────
let typingOn = false, typingT = null;
function typingPath(c = cur) {
    if (!c) return null;
    return c.type === 'server' ? `typing/server_${c.id}_${c.channelId}` : `typing/dm_${c.id}`;
}
function onTypingInput() {
    if (!cur || !input().value.trim() || S.me?.status === 'invisible') { if (!input().value.trim()) stopTyping(); return; }
    const p = `${typingPath()}/${S.user.uid}`;
    if (!typingOn) {
        typingOn = true;
        set(ref(rtdb, p), true).catch(() => {});
        onDisconnect(ref(rtdb, p)).remove().catch(() => {});
    }
    clearTimeout(typingT);
    typingT = setTimeout(stopTyping, 5000);
}
function stopTyping() {
    clearTimeout(typingT);
    if (typingOn && cur) remove(ref(rtdb, `${typingPath()}/${S.user.uid}`)).catch(() => {});
    typingOn = false;
}
function subscribeTyping() {
    unsubTyping?.();
    const c = cur;
    unsubTyping = onValue(ref(rtdb, typingPath()), (snap) => {
        if (cur !== c) return;
        const names = Object.keys(snap.val() || {}).filter(u => u !== S.user.uid).map(nameFor);
        const t = $('#typing');
        if (!names.length) { t.innerHTML = ''; return; }
        const txt = names.length === 1 ? `<b>${esc(names[0])}</b> is typing…` : names.length === 2 ? `<b>${esc(names[0])}</b> and <b>${esc(names[1])}</b> are typing…` : 'Several people are typing…';
        t.innerHTML = `<span class="dots"><i></i><i></i><i></i></span> ${txt}`;
    }, () => {});
}

// ── Header actions: pins, search, inbox, members ──────────────────
export function renderHeadActions(opts = {}) {
    $('#mainActions').innerHTML = `
        <button class="icon-btn" id="haGame" data-tip="Start an activity" aria-label="Start an activity">${ic('gamepad', 20)}</button>
        ${opts.members ? `<button class="icon-btn" id="haCall" data-tip="Voice call" aria-label="Voice call"><svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.24 11.4 11.4 0 0 0 3.55.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.4 11.4 0 0 0 .57 3.55 1 1 0 0 1-.25 1.03z"/></svg></button>` : ''}
        <button class="icon-btn" id="haPins" data-tip="Pinned messages" aria-label="Pinned messages">${ic('pin', 20)}</button>
        ${opts.members ? `<button class="icon-btn${membersVisible() ? ' is-on' : ''}" id="haMembers" data-tip="${membersVisible() ? 'Hide' : 'Show'} member list" aria-label="Toggle member list">${ic('users', 20)}</button>` : ''}
        <button class="icon-btn" id="haInbox" data-tip="Mentions" aria-label="Mentions">${ic('bell', 20)}</button>
        <input class="head-search" id="haSearch" placeholder="Search" aria-label="Search messages">`;
    $('#haGame').onclick = (e) => gameMenu(e.currentTarget);
    $('#haPins').onclick = (e) => pinsPanel(e.currentTarget);
    $('#haInbox').onclick = (e) => inboxPanel(e.currentTarget);
    const hm = $('#haMembers'); if (hm) hm.onclick = () => { toggleMembers(); renderHeadActions(opts); };
    $('#haSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.value.trim()) searchPanel(e.target.value.trim(), e.target); });
}

function gameMenu(anchor) {
    if (togglePopover(anchor)) return;
    if (!cur) { Dock.openActivity('dutch', { host: true }); return; }
    const node = el(`<div class="menu" style="width:300px;padding:10px"><div style="font-size:12px;color:var(--faint);font-weight:600;margin:0 4px 8px">Start a game here. An invite is posted so others can join.</div>
        ${Object.values(GAMES).map(g => `<button class="game-mini" data-g="${g.id}" style="margin-bottom:6px"><img src="${g.icon}" alt=""><span><b>${g.name}</b><small>${g.players}, ${g.length}</small></span></button>`).join('')}</div>`);
    node.addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) { closePopover(); Dock.openActivity(b.dataset.g, { host: true, ctx: cur }); } });
    popover(node, anchor, { side: anchor.id === 'compGame' ? 'top' : 'bottom', align: anchor.id === 'compGame' ? 'start' : 'end' });
}

let voiceCallUnsub = null;

function voicePerson(uid, serverId) {
    const member = S.serverDocs[serverId]?.members?.[uid] || {};
    return who(uid, { name: member.name, avatarEmoji: member.avatarEmoji, photoURL: member.photoURL, profileColor: member.profileColor });
}
const VOICE_TILE_COLORS = ['#49324f', '#351c4d', '#485361', '#674353', '#514b39', '#35534e', '#3a4e68', '#62423a'];
function voiceTileColor(uid, person) {
    const color = person.profileColor?.c1;
    if (typeof color === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return color;
    let hash = 0;
    for (const ch of String(uid || person.username || '?')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
    return VOICE_TILE_COLORS[hash % VOICE_TILE_COLORS.length];
}
function voiceTileHtml(uid, serverId, room, speakingUids) {
    const person = voicePerson(uid, serverId);
    const local = uid === S.user.uid;
    const participant = room ? (local ? room.localParticipant : room.remoteParticipants.get(uid)) : null;
    let muted = null;
    if (participant && local) muted = !participant.isMicrophoneEnabled;
    else if (participant) {
        const publications = participant.audioTrackPublications ? [...participant.audioTrackPublications.values()] : [];
        muted = publications.length ? publications.every(publication => publication.isMuted) : false;
    }
    const speaking = speakingUids?.has(uid) || false;
    const state = speaking ? 'Speaking' : muted === true ? 'Microphone off' : local ? 'You · connected' : 'In voice';
    const stateIcon = speaking ? 'sound' : muted === true ? 'mic-off' : 'mic';
    return `<button type="button" class="voice-tile${speaking ? ' is-speaking' : ''}" data-voice-profile="${esc(uid)}" style="--voice-tile-color:${voiceTileColor(uid, person)}" aria-label="Open ${esc(person.username)}’s profile${speaking ? ', speaking' : ''}">
        <span class="voice-tile-avatar">${avatar(person, 112)}</span>
        <span class="voice-tile-meta"><b>${esc(person.username)}${local ? ' <small>(you)</small>' : ''}</b><span class="voice-tile-state">${ic(stateIcon, 15)}${esc(state)}</span>${person.customStatus ? `<span class="voice-tile-custom">${esc(person.customStatus)}</span>` : ''}</span>
        <span class="voice-tile-audio" aria-label="${muted === true ? 'Microphone off' : speaking ? 'Speaking' : 'Microphone on'}">${ic(stateIcon, 18)}</span>
    </button>`;
}
function renderVoiceTiles(body, uids, serverId, room = null, speakingUids = new Set()) {
    const grid = body?.querySelector('.voice-tiles');
    if (!grid) return;
    const ids = [...new Set(uids)].slice(0, VOICE_ROOM_LIMIT);
    grid.innerHTML = ids.map(uid => voiceTileHtml(uid, serverId, room, speakingUids)).join('') || '<p class="voice-roster-empty">No one is connected yet.</p>';
    grid.onclick = event => {
        const tile = event.target.closest('[data-voice-profile]');
        if (tile) profileCard(tile.dataset.voiceProfile, tile);
    };
    const count = body.querySelector('.voice-stage-count');
    if (count) count.textContent = `${ids.length}/${VOICE_ROOM_LIMIT}`;
}

function renderVoiceDock() {
    const dock = $('#voiceDock');
    if (!dock) return;
    if (!voiceRoom) { dock.hidden = true; dock.replaceChildren(); return; }
    const { room, uid, serverId, host, channelName, connected } = voiceRoom;
    const ids = [uid, ...room.remoteParticipants.keys()];
    const micOn = room.localParticipant.isMicrophoneEnabled;
    const serverName = S.serverDocs[serverId]?.name || S.servers[serverId]?.name || 'Server';
    dock.hidden = false;
    dock.innerHTML = `<div class="voice-dock-head"><span class="voice-dot"></span><span class="voice-dock-title"><b>${connected ? 'Voice connected' : 'Connecting to voice'}</b><small>${esc(serverName)} · ${esc(channelName)}</small></span><span class="voice-dock-count">${ids.length}/${VOICE_ROOM_LIMIT}</span></div><div class="voice-dock-people">${ids.slice(0, 4).map(id => { const person = voicePerson(id, serverId); return `<span title="${esc(person.username)}">${avatar(person, 24)}</span>`; }).join('')}${ids.length > 4 ? `<small>+${ids.length - 4}</small>` : ''}</div><div class="voice-dock-controls"><button class="btn btn-ghost" data-voice-dock-mic ${connected ? '' : 'disabled'}>${micOn ? 'Mute' : 'Unmute'}</button><button class="btn btn-ghost" data-voice-dock-leave>${host ? 'End call' : 'Leave'}</button></div>`;
    dock.querySelector('[data-voice-dock-mic]').onclick = e => toggleVoiceMic(e.currentTarget);
    dock.querySelector('[data-voice-dock-leave]').onclick = () => leaveVoiceCall();
}

function refreshVoiceControls(body) {
    if (!voiceRoom || !body) return;
    const { room, uid, serverId, speakingUids, deafened } = voiceRoom;
    const micOn = room.localParticipant.isMicrophoneEnabled;
    const micButton = body.querySelector('[data-voice-mic]');
    if (micButton) {
        micButton.disabled = !voiceRoom.connected;
        micButton.innerHTML = `<span class="voice-control-icon">${ic(micOn ? 'mic' : 'mic-off', 21)}</span><span>${micOn ? 'Mute' : 'Unmute'}</span>`;
        micButton.setAttribute('aria-label', micOn ? 'Mute microphone' : 'Unmute microphone');
        micButton.setAttribute('aria-pressed', String(micOn));
    }
    const deafenButton = body.querySelector('[data-voice-deafen]');
    if (deafenButton) {
        deafenButton.disabled = !voiceRoom.connected;
        deafenButton.innerHTML = `<span class="voice-control-icon">${ic(deafened ? 'sound-off' : 'sound', 21)}</span><span>${deafened ? 'Undeafen' : 'Deafen'}</span>`;
        deafenButton.setAttribute('aria-label', deafened ? 'Turn audio back on' : 'Mute other people');
        deafenButton.setAttribute('aria-pressed', String(deafened));
    }
    const status = body.querySelector('.voice-call-status');
    if (status) status.textContent = deafened ? 'You are deafened · microphone muted' : micOn ? 'Microphone on · audio-only call' : 'Microphone off · audio-only call';
    body.querySelectorAll('.voice-audio audio').forEach(audio => { audio.muted = deafened; });
    renderVoiceTiles(body, [uid, ...room.remoteParticipants.keys()], serverId, room, speakingUids);
}

async function toggleVoiceMic(button, body = null) {
    const state = voiceRoom;
    const local = state?.room.localParticipant;
    if (!local) return;
    try {
        await local.setMicrophoneEnabled(!local.isMicrophoneEnabled);
        if (state.deafened && local.isMicrophoneEnabled) {
            state.deafened = false;
            state.body?.querySelectorAll('.voice-audio audio').forEach(audio => { audio.muted = false; });
        }
        refreshVoiceControls(body || state.body);
        renderVoiceDock();
    } catch {
        const status = (body || state.body)?.querySelector('.voice-call-status');
        if (status) status.textContent = 'Microphone permission or device unavailable. Check browser permissions and try again.';
        else toast('Microphone permission or device unavailable. Check browser permissions and try again.', 'error');
    }
}

async function toggleVoiceDeafen(body) {
    const state = voiceRoom;
    if (!state) return;
    const next = !state.deafened;
    if (next) {
        try { await state.room.localParticipant.setMicrophoneEnabled(false); }
        catch { toast('Could not safely mute your microphone. Check browser permissions and try again.', 'error'); return; }
    }
    state.deafened = next;
    const stage = body || state.body;
    stage?.querySelectorAll('.voice-audio audio').forEach(audio => { audio.muted = next; });
    refreshVoiceControls(stage);
    renderVoiceDock();
}

async function toggleVoiceFullscreen(body) {
    try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await body.requestFullscreen();
    } catch { toast('Full-screen mode is unavailable in this browser.'); }
}

function attachVoiceAudio(room, body, deafened) {
    const holder = body.querySelector('.voice-audio');
    if (!holder) return;
    for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.audioTrackPublications.values()) {
            const track = publication.track;
            if (!track || track.kind !== 'audio') continue;
            track.detach().forEach(element => element.remove());
            const audio = track.attach();
            audio.autoplay = true;
            audio.muted = deafened;
            holder.appendChild(audio);
        }
    }
}
function renderConnectedVoicePanel(body) {
    if (!voiceRoom) return;
    const state = voiceRoom;
    state.body = body;
    const { uid, serverId, channelName, host, room, connected } = state;
    const serverName = S.serverDocs[serverId]?.name || S.servers[serverId]?.name || 'Server';
    body.innerHTML = `<div class="voice-stage">
        <div class="voice-stage-head"><span class="voice-stage-live"><i></i><b>${connected ? 'Voice connected' : 'Connecting to voice…'}</b><small>${esc(serverName)} · ${esc(channelName)}</small></span><span class="voice-stage-count">${[uid, ...room.remoteParticipants.keys()].length}/${VOICE_ROOM_LIMIT}</span></div>
        <div class="voice-tiles" role="list" aria-label="People in this voice call"></div>
        <div class="voice-stage-foot"><p class="voice-call-status" aria-live="polite"></p>
            <div class="voice-controls-bar" role="toolbar" aria-label="Voice call controls">
                <button type="button" class="voice-control" data-voice-mic></button>
                <button type="button" class="voice-control" data-voice-deafen></button>
                <button type="button" class="voice-control" disabled title="Video is not enabled for audio-only calls" aria-label="Video is not enabled"><span class="voice-control-icon">${ic('camera-off', 21)}</span><span>Video</span></button>
                <button type="button" class="voice-control" disabled title="Screen sharing is not enabled for audio-only calls" aria-label="Screen sharing is not enabled"><span class="voice-control-icon">${ic('screen-share', 21)}</span><span>Share</span></button>
                <button type="button" class="voice-control voice-control-leave" data-voice-leave aria-label="${host ? 'End call for everyone' : 'Leave call'}"><span class="voice-control-icon">${ic('call-end', 21)}</span><span>${host ? 'End call' : 'Leave'}</span></button>
                <button type="button" class="voice-control voice-control-fullscreen" data-voice-fullscreen aria-label="Full screen" title="Full screen"><span class="voice-control-icon">${ic('expand', 20)}</span><span>Full screen</span></button>
            </div>
        </div>
        <div class="voice-audio" aria-hidden="true"></div>
    </div>`;
    attachVoiceAudio(room, body, state.deafened);
    renderVoiceTiles(body, [uid, ...room.remoteParticipants.keys()], serverId, room, state.speakingUids);
    body.querySelector('[data-voice-mic]').onclick = e => toggleVoiceMic(e.currentTarget, body);
    body.querySelector('[data-voice-deafen]').onclick = () => toggleVoiceDeafen(body);
    body.querySelector('[data-voice-leave]').onclick = () => leaveVoiceCall();
    body.querySelector('[data-voice-fullscreen]').onclick = () => toggleVoiceFullscreen(body);
    refreshVoiceControls(body);
}

export function renderVoiceChannel(container, serverId, channelId = '__voice__', channelName = 'Voice Lounge') {
    voiceCallUnsub?.();
    voiceCallUnsub = null;
    container.innerHTML = `<div class="voice-page"><section class="voice-page-card" aria-live="polite"><div class="voice-empty-state">Loading ${esc(channelName)}…</div></section></div>`;
    const body = container.querySelector('.voice-page-card');

    if (voiceRoom) {
        if (voiceRoom.serverId === serverId && voiceRoom.channelId === channelId) renderConnectedVoicePanel(body);
        else {
            const otherServer = S.serverDocs[voiceRoom.serverId]?.name || 'another server';
            body.innerHTML = `<div class="voice-empty-state"><div class="voice-empty-icon">${ic('sound', 28)}</div><h2>You’re already in a call</h2><p>You’re connected to ${esc(voiceRoom.channelName)} in ${esc(otherServer)}.</p><button class="btn btn-danger" data-current-leave>Leave that call</button></div>`;
            body.querySelector('[data-current-leave]').onclick = () => leaveVoiceCall();
        }
        return;
    }
    if (!VOICE_TOKEN_URL) {
        body.innerHTML = '<div class="voice-empty-state"><div class="voice-empty-icon">' + ic('sound', 28) + '</div><h2>Voice is not configured</h2><p>Voice calls need the Cloudflare Worker token endpoint. Follow the setup steps in SETUP.md.</p></div>';
        return;
    }
    if (voiceQuotaReached || voiceServiceUnavailable) {
        body.innerHTML = `<div class="voice-empty-state"><div class="voice-empty-icon">${ic('sound-off', 28)}</div><h2>Voice calls are paused</h2><p>${voiceQuotaReached ? 'A free voice quota was reached. Calls are disabled in this browser until the provider allowance resets.' : 'The free voice token service is unavailable. Check your connection and try again later.'}</p></div>`;
        return;
    }

    const calls = collection(db, 'servers', serverId, 'voiceCalls');
    const q = query(calls, where('active', '==', true), limit(20));
    voiceCallUnsub = onSnapshot(q, (snap) => {
        if (!container.isConnected || voiceRoom || voiceQuotaReached || voiceServiceUnavailable) return;
        const channels = {};
        snap.forEach(call => {
            const callData = call.data();
            const callChannel = callData.channelId || '__voice__';
            if (!channels[callChannel]) channels[callChannel] = Object.entries(callData.participants || {}).filter(([, joined]) => joined).map(([uid]) => uid);
        });
        emit('voice-roster', { serverId, channels });
        const item = snap.docs.find(docSnap => (docSnap.data().channelId || '__voice__') === channelId);
        if (!item) {
            body.innerHTML = `<div class="voice-empty-state"><div class="voice-empty-icon">${ic('sound', 30)}</div><h2>${esc(channelName)}</h2><p>No one is connected yet. Start an audio-only call for your server members.</p><button class="btn btn-brass" data-voice-start>Start voice call</button><p class="voice-budget-note">Microphone starts muted · up to ${VOICE_ROOM_LIMIT} people · free-plan minutes are shared across callers.</p></div>`;
            body.querySelector('[data-voice-start]').onclick = () => startVoiceCall(serverId, channelId, channelName, body);
            return;
        }
        const data = item.data();
        const ids = Object.entries(data.participants || {}).filter(([, joined]) => joined).map(([uid]) => uid);
        body.innerHTML = `<div class="voice-prejoin"><div class="voice-prejoin-head"><span class="voice-room-mark is-live">${ic('sound', 21)}</span><span><b>${esc(channelName)}</b><small>${ids.length}/${VOICE_ROOM_LIMIT} in voice · audio only</small></span><span class="voice-live-tag">LIVE</span></div><div class="voice-tiles" role="list" aria-label="People in this voice call"></div><div class="voice-prejoin-foot"><p class="voice-budget-note">Free-plan allowance is shared: 8 people use about 480 participant-minutes per hour.</p><button class="btn btn-brass" data-voice-join ${ids.length >= VOICE_ROOM_LIMIT && !data.participants?.[S.user.uid] ? 'disabled' : ''}>${data.participants?.[S.user.uid] ? 'Reconnect to call' : 'Join voice call'}</button><p class="voice-note">Your microphone starts muted. Video is not enabled.</p></div></div>`;
        renderVoiceTiles(body, ids, serverId);
        body.querySelector('[data-voice-join]')?.addEventListener('click', () => joinVoiceCall(serverId, channelId, channelName, item.id, data, body, false));
    }, (err) => {
        emit('voice-roster-error', { serverId, code: err.code });
        if (err.code === 'resource-exhausted') voiceQuotaReached = true;
        body.innerHTML = `<div class="voice-empty-state"><div class="voice-empty-icon">${ic(err.code === 'permission-denied' ? 'lock' : 'sound-off', 28)}</div><h2>${err.code === 'permission-denied' ? 'Permission needed' : err.code === 'resource-exhausted' ? 'Free quota reached' : 'Could not load voice'}</h2><p>${err.code === 'permission-denied' ? 'You need server membership to view this call.' : err.code === 'resource-exhausted' ? 'Firestore’s free daily quota was reached. Voice call presence is paused until it resets.' : 'Could not load voice calls. Check your connection and try again.'}</p></div>`;
    });
}
async function startVoiceCall(serverId, channelId, channelName, body) {
    const callId = crypto.randomUUID();
    const call = doc(db, 'servers', serverId, 'voiceCalls', callId);
    const data = { active: true, hostId: S.user.uid, roomName: `${serverId}_${callId}`, channelId, participants: { [S.user.uid]: true }, createdAt: serverTimestamp() };
    body.innerHTML = '<p class="sp-empty">Starting voice call…</p>';
    try { await setDoc(call, data); await joinVoiceCall(serverId, channelId, channelName, callId, data, body, true); }
    catch (e) {
        if (e.code === 'resource-exhausted') voiceQuotaReached = true;
        body.innerHTML = `<p class="sp-empty">${e.code === 'permission-denied' ? 'Your server rules need the voice-call section from SETUP.md.' : e.code === 'resource-exhausted' ? 'Firestore’s free daily quota was reached. Voice calls are paused until it resets.' : 'Could not start the call. Check your connection and try again.'}</p>`;
    }
}

async function joinVoiceCall(serverId, channelId, channelName, callId, callData, body, host = false) {
    if (!VOICE_TOKEN_URL) { body.innerHTML = '<p class="sp-empty">Voice calls are not configured yet. See SETUP.md.</p>'; return; }
    const uid = S.user.uid;
    const callRef = doc(db, 'servers', serverId, 'voiceCalls', callId);
    body.innerHTML = '<p class="sp-empty">Checking access and connecting…</p>';
    let reserved = host;
    try {
        if (!host) { await updateDoc(callRef, { [`participants.${uid}`]: true }); reserved = true; }
        const idToken = await S.user.getIdToken();
        let response;
        try {
            response = await fetch(VOICE_TOKEN_URL, {
                method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
                body: JSON.stringify({ serverId, callId, channelId })
            });
        } catch {
            voiceServiceUnavailable = true;
            throw new Error('voice-token-endpoint-unavailable');
        }
        const responseText = await response.text().catch(() => '');
        let result = {};
        try { result = JSON.parse(responseText); } catch {}
        if (!response.ok) {
            const errorText = `${result.error || ''} ${responseText}`;
            if (response.status === 429 || /(?:\b1027\b|free tier daily request limit)/i.test(errorText)) throw new Error('free-quota');
            if (response.status >= 500) throw new Error('voice-service-unavailable');
            throw new Error(result.error || 'token-failed');
        }
        const { Room, RoomEvent } = await import('https://cdn.jsdelivr.net/npm/livekit-client@2.26.2/dist/livekit-client.esm.mjs');
        const room = new Room({ adaptiveStream: true, dynacast: true });
        let speakingUids = new Set();
        const state = { room, callRef, uid, host, serverId, channelId, channelName, callId, speakingUids, deafened: false, connected: false, body };
        room.on(RoomEvent.TrackSubscribed, track => {
            if (track.kind === 'audio') {
                const audio = track.attach(); audio.autoplay = true; audio.muted = state.deafened;
                body.querySelector('.voice-audio')?.appendChild(audio);
            }
        });
        room.on(RoomEvent.TrackUnsubscribed, track => track.detach());
        const updateRoster = () => {
            attachVoiceAudio(room, body, state.deafened);
    renderVoiceTiles(body, [uid, ...room.remoteParticipants.keys()], serverId, room, state.speakingUids);
            renderVoiceDock();
        };
        room.on(RoomEvent.ParticipantConnected, updateRoster);
        room.on(RoomEvent.ParticipantDisconnected, updateRoster);
        room.on(RoomEvent.ActiveSpeakersChanged, speakers => {
            speakingUids = new Set(speakers.map(participant => participant.identity));
            state.speakingUids = speakingUids;
            renderVoiceTiles(body, [uid, ...room.remoteParticipants.keys()], serverId, room, speakingUids);
        });
        room.on(RoomEvent.Disconnected, () => {
            if (voiceRoom?.room === room) { voiceRoom = null; renderVoiceDock(); }
            updateDoc(callRef, { [`participants.${uid}`]: deleteField() }).then(() => {
                if (host) return updateDoc(callRef, { active: false });
            }).catch(() => {});
        });
        voiceRoom = state;
        renderVoiceDock();
        renderConnectedVoicePanel(body);
        await room.connect(result.url, result.token);
        if (voiceRoom !== state) { await room.disconnect(); return; }
        state.connected = true;
        state.speakingUids = new Set(room.activeSpeakers.map(participant => participant.identity));
        refreshVoiceControls(body);
        renderVoiceDock();
    } catch (e) {
        if (voiceRoom?.callId === callId) {
            const failedRoom = voiceRoom.room; voiceRoom = null; renderVoiceDock();
            await failedRoom.disconnect().catch(() => {});
        }
        if (reserved) {
            if (host) await updateDoc(callRef, { active: false }).catch(() => {});
            else await updateDoc(callRef, { [`participants.${uid}`]: deleteField() }).catch(() => {});
        }
        const quota = /quota|limit.?reached|resource.?exhausted/i.test([e.message, e.code, e.name].join(' '));
        const serviceUnavailable = /voice-token-endpoint-unavailable|voice-service-unavailable|worker-unavailable/i.test(e.message);
        if (serviceUnavailable) voiceServiceUnavailable = true;
        const quotaSource = /firebase-quota/i.test(e.message) || e.code === 'resource-exhausted' ? 'Firestore’s free daily quota was reached. Voice calls are disabled for this session until it resets.' : e.message === 'free-quota' ? 'The Cloudflare Worker free daily quota was reached. Calls are disabled for this session until it resets.' : 'The LiveKit free usage quota was reached. Calls are disabled for this session; wait for the free allowance to reset.';
        const roomFull = /room.?full|participant.?limit|maximum.?participant/i.test(e.message);
        if (quota) voiceQuotaReached = true;
        const retry = quota || roomFull || serviceUnavailable ? '' : '<button class="btn btn-ghost" data-voice-retry>Retry</button>';
        body.innerHTML = `<p class="sp-empty">${quota ? quotaSource : serviceUnavailable ? 'The free voice token service is unavailable. You may be offline or its 100,000-request daily cap may be reached; calls are paused for this session.' : roomFull ? 'This voice room has reached its 8 person limit. Wait for a member to leave before joining.' : e.message === 'voice-channel-unavailable' ? 'This voice channel was removed or is no longer available.' : /permission|denied/i.test(e.message) ? 'Microphone permission was denied, or your server membership changed.' : 'Could not connect to the voice service. Check the connection and Worker setup.'}</p>${retry}`;
        body.querySelector('[data-voice-retry]')?.addEventListener('click', () => host ? startVoiceCall(serverId, channelId, channelName, body) : joinVoiceCall(serverId, channelId, channelName, callId, callData, body, false));
    }
}

async function leaveVoiceCall() {
    if (!voiceRoom) return;
    const state = voiceRoom; voiceRoom = null;
    renderVoiceDock();
    try { await state.room.localParticipant.setMicrophoneEnabled(false); } catch {}
    await state.room.disconnect();
    await updateDoc(state.callRef, { [`participants.${state.uid}`]: deleteField() }).catch(() => {});
    if (state.host) await updateDoc(state.callRef, { active: false }).catch(() => {});
    toast('You left the voice call.');
}
function sidePanel(anchor, title, bodyHtml, onClose) {
    if (togglePopover(anchor)) return null;
    const node = el(`<div class="side-panel" data-keep-pop><header><h4>${esc(title)}</h4><button class="icon-btn" aria-label="Close" data-x>${ic('x', 18)}</button></header><div class="sp-body">${bodyHtml}</div></div>`);
    node.querySelector('[data-x]').onclick = closePopover;
    popover(node, anchor, { side: 'bottom', align: 'end', onClose });
    return node;
}

async function pinsPanel(anchor) {
    if (!cur) return;
    const node = sidePanel(anchor, 'Pinned messages', '<p class="sp-empty">Loading…</p>');
    if (!node) return;
    try {
        const snap = await getDocs(query(msgsRef(), where('pinned', '==', true)));
        const items = snap.docs.map(d => ({ id: d.id, ref: d.ref, data: d.data() })).sort((a, b) => toMs(b.data.ts) - toMs(a.data.ts));
        node.querySelector('.sp-body').innerHTML = items.length ? items.map(m => {
            const p = senderOf(m.data);
            return `<div class="sp-item" data-go="${m.id}"><div class="sp-top">${avatar(p, 20)}<b>${esc(p.username)}</b><small>${fmtStamp(m.data.ts)}</small></div><div class="sp-text">${messageSnippetHtml(m.data)}</div></div>`;
        }).join('') : `<p class="sp-empty">Nothing is pinned yet. Open the ⋯ menu on a message and choose Pin message.</p>`;
        node.querySelector('.sp-body').addEventListener('click', e => { const it = e.target.closest('[data-go]'); if (it) { closePopover(); jumpTo(it.dataset.go); } });
    } catch (e) { node.querySelector('.sp-body').innerHTML = `<p class="sp-empty">Could not load pins.</p>`; }
}

async function searchPanel(term, anchor) {
    const node = sidePanel(anchor, `Results for "${term}"`, '<p class="sp-empty">Searching the latest messages…</p>');
    if (!node) return;
    if (firestoreReadQuotaReached) {
        node.querySelector('.sp-body').innerHTML = '<p class="sp-empty">Firestore’s free daily read quota was reached. Search is paused until it resets.</p>';
        return;
    }
    const words = term.replace(/from:\S+/i, '').trim().toLowerCase();
    const fromM = /from:(\S+)/i.exec(term);
    const found = new Map();
    let cursor = null, exhausted = false, searching = false, loaded = 0, searchStatus = '';
    const draw = (state = searchStatus) => {
        const items = [...found.values()].sort((a, b) => compareMessages(b, a)).slice(0, 50);
        const results = items.map(m => {
            const p = senderOf(m.data);
            return `<div class="sp-item" data-go="${m.id}"><div class="sp-top">${avatar(p, 20)}<b>${esc(p.username)}</b><small>${fmtStamp(m.data.ts)}</small></div><div class="sp-text">${messageSnippetHtml(m.data)}</div></div>`;
        }).join('');
        const status = state ? `<p class="sp-empty">${esc(state)}</p>` : '';
        const more = !exhausted ? `<button class="btn btn-ghost btn-sm" data-search-older ${searching ? 'disabled' : ''}>${searching ? 'Searching older messages…' : 'Search older messages'}</button>` : '';
        node.querySelector('.sp-body').innerHTML = `${status}${items.length ? `<p class="hint" style="margin:4px 6px 8px">${items.length}${found.size > 50 ? '+' : ''} matching results shown; searched ${loaded} messages. Search continues in small pages.</p>${results}` : !state ? '<p class="sp-empty">No matches in the messages searched so far.</p>' : ''}${more}<div class="sp-attribution">Searches scan at most 100 messages per step.</div>`;
    };
    const searchNext = async () => {
        if (searching || exhausted) return;
        searching = true; draw();
        try {
            const q = cursor
                ? query(msgsRef(), orderBy('ts', 'asc'), endBefore(cursor), limitToLast(SEARCH_PAGE))
                : query(msgsRef(), orderBy('ts', 'asc'), limitToLast(SEARCH_PAGE));
            const snap = await getDocs(q);
            const docs = snap.docs;
            if (!docs.length) exhausted = true;
            cursor = docs[0] || cursor;
            loaded += docs.length;
            for (const d of docs) {
                const data = d.data();
                if (fromM && !senderOf(data).username.toLowerCase().startsWith(fromM[1].toLowerCase())) continue;
                if (!words || String(data.text || '').toLowerCase().includes(words)) found.set(d.id, { id: d.id, ref: d.ref, snapshot: d, data });
            }
            if (docs.length < SEARCH_PAGE) exhausted = true;
            searchStatus = exhausted && !found.size ? 'No messages match this search.' : '';
            draw();
        } catch (e) {
            if (e.code === 'resource-exhausted') firestoreReadQuotaReached = true;
            searchStatus = e.code === 'permission-denied' ? 'You do not have permission to search this conversation.' : e.code === 'resource-exhausted' ? 'Firestore’s free daily quota was reached. Search is paused until it resets.' : 'Search failed. Check your connection and try again.';
            exhausted = true;
        } finally { searching = false; draw(); }
    };
    node.querySelector('.sp-body').addEventListener('click', async e => {
        if (e.target.closest('[data-search-older]')) { await searchNext(); return; }
        const it = e.target.closest('[data-go]');
        if (!it) return;
        const match = found.get(it.dataset.go);
        if (!match) return;
        closePopover();
        if (!messages.some(m => m.id === match.id)) {
            olderPages.push([match]);
            messages = [...new Map([...messages, match].map(m => [m.id, m])).values()].sort(compareMessages);
            if (!oldestLoaded || messages[0].id === match.id) oldestLoaded = match.snapshot;
            rerender(true);
        }
        jumpTo(match.id);
    });
    await searchNext();
}

function giphyCustomerId() {
    try {
        const saved = localStorage.getItem('hub.giphy.customerId');
        if (saved) return saved;
    } catch {}
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem('hub.giphy.customerId', id); } catch {}
    return id;
}

function gifPicker(anchor) {
    if (togglePopover(anchor)) return;
    const cfgReady = typeof GIPHY_API_KEY === 'string' && GIPHY_API_KEY.trim().length > 0;
    const stickerReady = typeof GIPHY_STICKERS_API_KEY === 'string' && GIPHY_STICKERS_API_KEY.trim().length > 0;
    const node = el(`<div class="gif-picker" data-keep-pop>
      <div class="gif-head"><b>GIFs</b><span>Powered by GIPHY · 5 requests/hour per browser</span><button class="icon-btn" data-gif-close aria-label="Close">${ic('x', 16)}</button></div>
      <div class="gif-tabs" role="tablist" aria-label="Message media">
        <button type="button" class="gif-tab active" role="tab" aria-selected="true" data-gif-tab="gifs">GIFs</button>
        <button type="button" class="gif-tab" role="tab" aria-selected="false" data-gif-tab="stickers">Stickers</button>
        <button type="button" class="gif-tab" role="tab" aria-selected="false" data-gif-tab="emoji">Emoji</button>
      </div>
      <label class="gif-search-wrap"><span>${ic('search', 16)}</span><input class="gif-query" type="search" placeholder="Search GIFs" aria-label="Search GIFs"></label>
      <div class="gif-status" aria-live="polite">Search or choose a category.</div>
      <div class="gif-content"><div class="gif-grid" hidden></div><div class="gif-start"></div><div class="gif-emoji" hidden></div></div>
      <div class="gif-credit"><a href="https://giphy.com" target="_blank" rel="noopener noreferrer">Powered by GIPHY</a></div>
    </div>`);
    node.querySelector('[data-gif-close]').onclick = closePopover;
    popover(node, anchor, { side: 'top', align: 'end' });

    const input = node.querySelector('.gif-query');
    const status = node.querySelector('.gif-status');
    const grid = node.querySelector('.gif-grid');
    const start = node.querySelector('.gif-start');
    const emojiGrid = node.querySelector('.gif-emoji');
    const cacheKey = 'hub.giphy.searches.v2';
    const favoriteKey = 'hub.giphy.favorites.v1';
    let activeTab = 'gifs';
    let requestId = 0;
    let quotaUntil = 0;
    try { quotaUntil = Number(localStorage.getItem('hub.giphy.blockedUntil') || 0); } catch {}

    const startTiles = [
        ['favorites', 'Favorites', 'Saved for later'],
        ['trending', 'Trending GIFs', 'What is popular now'],
        ['hello', 'hello', 'Say hi'],
        ['lol', 'lol', 'Make them laugh'],
        ['love', 'love', 'Send some love'],
        ['happy birthday', 'happy birthday', 'Celebrate']
    ];
    start.innerHTML = startTiles.map(([term, title, sub]) =>
        `<button type="button" class="gif-tile gif-tile-${term.replace(/\s/g, '-')}" data-gif-start="${esc(term)}"><b>${esc(title)}</b><small>${esc(sub)}</small></button>`
    ).join('');

    function callsThisHour() {
        const since = Date.now() - GIPHY_WINDOW_MS;
        let saved = memoryGiphyCalls;
        try {
            const parsed = JSON.parse(localStorage.getItem(cacheKey) || '[]');
            if (Array.isArray(parsed)) saved = [...saved, ...parsed];
        } catch {}
        memoryGiphyCalls = [...new Set(saved.map(Number).filter(t => Number.isFinite(t) && t > since))];
        return memoryGiphyCalls;
    }
    function reserveRequest() {
        if (Date.now() < quotaUntil) {
            input.disabled = true;
            status.textContent = 'GIPHY free beta quota is exhausted. Search is paused until the hourly window resets.';
            return false;
        }
        const calls = callsThisHour();
        if (calls.length >= GIPHY_LOCAL_LIMIT) {
            input.disabled = true;
            status.textContent = 'This browser reached its 5 request safety limit for the hour. Search is paused until it resets.';
            return false;
        }
        calls.push(Date.now());
        memoryGiphyCalls = calls;
        try { localStorage.setItem(cacheKey, JSON.stringify(calls)); } catch {}
        return true;
    }
    function readFavorites() {
        try { return JSON.parse(localStorage.getItem(favoriteKey) || '[]').filter(row => row && row.mediaUrl); }
        catch { return []; }
    }
    function safeHttps(url) {
        try { const parsed = new URL(url); return parsed.protocol === 'https:' ? parsed.href : ''; }
        catch { return ''; }
    }
    function track(url) {
        if (!url) return;
        try {
            const ping = new URL(url);
            ping.searchParams.set('customer_id', giphyCustomerId());
            ping.searchParams.set('ts', String(Date.now()));
            const pixel = new Image();
            pixel.src = ping.toString();
        } catch {}
    }
    function renderResults(rows, mode) {
        grid.replaceChildren();
        if (!rows.length) {
            grid.innerHTML = `<p class="gif-empty">${mode === 'favorites' ? 'No favorites saved yet. Use the star on any GIF to save one.' : 'No results found. Try another search.'}</p>`;
            grid.hidden = false;
            return;
        }
        const favorites = readFavorites();
        for (const item of rows.slice(0, GIPHY_LIMIT)) {
            const preview = safeHttps(item.preview || item.images?.fixed_width_small?.webp || item.images?.fixed_width_small?.url || item.images?.downsized_small?.url || item.images?.original?.url);
            const mediaUrl = safeHttps(item.mediaUrl || item.images?.downsized_medium?.url || item.images?.downsized?.url || item.images?.original?.url);
            const title = item.title || 'GIF';
            const id = String(item.id || mediaUrl);
            if (!mediaUrl) continue;
            const saved = favorites.some(row => String(row.id) === id);
            const card = el('<div class="gif-card"></div>');
            const send = el(`<button class="gif-result" type="button" aria-label="Send ${esc(title)}"><img loading="lazy" decoding="async" src="${esc(preview || mediaUrl)}" alt="${esc(title)}"></button>`);
            const star = el(`<button type="button" class="gif-save${saved ? ' saved' : ''}" aria-label="${saved ? 'Remove from' : 'Add to'} favorites" aria-pressed="${saved}">${saved ? '★' : '☆'}</button>`);
            send.querySelector('img').addEventListener('load', () => track(item.analytics?.onload?.url), { once: true });
            send.addEventListener('click', async () => {
                if (!cur) { status.textContent = 'Open a conversation before sending a GIF.'; return; }
                track(item.analytics?.onclick?.url);
                closePopover();
                if (await sendRaw(mediaUrl, { kind: 'gif', gifUrl: mediaUrl, gifId: id })) track(item.analytics?.onsent?.url);
            });
            star.addEventListener('click', () => {
                const savedRows = readFavorites();
                const at = savedRows.findIndex(row => String(row.id) === id);
                if (at >= 0) savedRows.splice(at, 1);
                else savedRows.unshift({ id, title, mediaUrl, preview: preview || mediaUrl, analytics: item.analytics || null });
                try { localStorage.setItem(favoriteKey, JSON.stringify(savedRows.slice(0, 30))); } catch {}
                const isSaved = at < 0;
                star.classList.toggle('saved', isSaved);
                star.setAttribute('aria-pressed', String(isSaved));
                star.setAttribute('aria-label', `${isSaved ? 'Remove from' : 'Add to'} favorites`);
                star.textContent = isSaved ? '★' : '☆';
            });
            card.append(send, star);
            grid.appendChild(card);
        }
        grid.hidden = false;
        if (!grid.children.length) grid.innerHTML = '<p class="gif-empty">The provider returned no previewable images.</p>';
    }
    function renderEmoji(term = '') {
        const query = term.trim().toLowerCase();
        const items = Object.entries(EMOJI_SET).flatMap(([category, symbols]) =>
            symbols.filter(symbol => !query || symbol.toLowerCase().includes(query)).map(symbol => ({ category, symbol }))
        );
        emojiGrid.replaceChildren();
        if (!items.length) emojiGrid.innerHTML = '<p class="gif-empty">No emoji found. Try pasting an emoji into search.</p>';
        else items.forEach(({ category, symbol }) => {
            const b = el(`<button type="button" class="gif-emoji-item" title="${esc(category)}" aria-label="${esc(category)}">${esc(symbol)}</button>`);
            b.addEventListener('click', () => { insertAtCursor(symbol); closePopover(); });
            emojiGrid.appendChild(b);
        });
        emojiGrid.hidden = false;
    }
    function showStart(tab) {
        grid.hidden = true;
        emojiGrid.hidden = true;
        start.hidden = tab === 'emoji';
        const keyReady = tab === 'stickers' ? stickerReady : cfgReady;
        const providerBlocked = tab !== 'emoji' && Date.now() < quotaUntil;
        const localLimitReached = tab !== 'emoji' && callsThisHour().length >= GIPHY_LOCAL_LIMIT;
        const keyMissing = tab !== 'emoji' && !keyReady;
        input.disabled = keyMissing || providerBlocked || localLimitReached;
        status.textContent = tab === 'stickers' && !stickerReady
            ? 'Sticker search needs a separate GIPHY beta web key. See SETUP.md.'
            : tab === 'gifs' && !cfgReady
                ? 'GIF search needs a GIPHY beta API key. See SETUP.md.'
                : providerBlocked
                    ? 'GIPHY free beta quota exhausted. Search is paused until the hourly window resets.'
                    : localLimitReached
                        ? 'This browser reached its 5 request safety limit for the hour. Search is paused until it resets.'
                        : 'Search or choose a category.';
        start.querySelectorAll('[data-gif-start]').forEach(button => {
            button.disabled = button.dataset.gifStart !== 'favorites' && (keyMissing || providerBlocked || localLimitReached);
        });
        input.placeholder = tab === 'stickers' ? 'Search stickers' : tab === 'emoji' ? 'Find emoji' : 'Search GIFs';
        if (tab === 'emoji') { start.hidden = true; renderEmoji(input.value); }
    }
    const issueSearch = debounce((term, tab) => fetchMedia(term.trim(), tab), 550);
    async function fetchMedia(term, tab, trending = false) {
        if (tab !== activeTab) return;
        if (tab === 'emoji') { renderEmoji(term); return; }
        const apiKey = tab === 'stickers' ? GIPHY_STICKERS_API_KEY : GIPHY_API_KEY;
        if (!apiKey) { showStart(tab); return; }
        if (term.length > 50) { status.textContent = 'Search terms can be up to 50 characters.'; return; }
        if (!term && !trending) { showStart(tab); return; }
        if (!reserveRequest()) return;
        const thisRequest = ++requestId;
        grid.hidden = false;
        start.hidden = true;
        emojiGrid.hidden = true;
        grid.replaceChildren();
        status.textContent = trending ? 'Loading trending GIFs…' : 'Searching…';
        try {
            const type = tab === 'stickers' ? 'stickers' : 'gifs';
            const action = trending ? 'trending' : 'search';
            const url = new URL(`https://api.giphy.com/v1/${type}/${action}`);
            const params = { api_key: apiKey, limit: String(GIPHY_LIMIT), rating: 'pg-13', bundle: 'messaging_non_clips' };
            if (term) params.q = term;
            url.search = new URLSearchParams(params);
            const response = await fetch(url);
            if (thisRequest !== requestId || tab !== activeTab) return;
            if (response.status === 429) {
                quotaUntil = Date.now() + GIPHY_WINDOW_MS;
                try { localStorage.setItem('hub.giphy.blockedUntil', String(quotaUntil)); } catch {}
                input.disabled = true;
                status.textContent = 'GIPHY free beta quota exhausted. Search is disabled for up to one hour; no paid fallback is used.';
                return;
            }
            if (!response.ok) throw new Error(`GIPHY returned ${response.status}`);
            const payload = await response.json();
            if (thisRequest !== requestId || tab !== activeTab) return;
            const rows = payload.data || [];
            if (!rows.length) { grid.hidden = true; start.hidden = false; status.textContent = 'No GIFs found. Try another search.'; return; }
            status.textContent = `${rows.length} results`;
            renderResults(rows, tab);
        } catch {
            if (thisRequest !== requestId) return;
            status.textContent = navigator.onLine ? 'GIF search failed. Please try again.' : 'You appear offline. Reconnect, then try GIF search again.';
        }
    }

    node.querySelector('[data-gif-tab="gifs"]').addEventListener('click', () => setTab('gifs'));
    node.querySelector('[data-gif-tab="stickers"]').addEventListener('click', () => setTab('stickers'));
    node.querySelector('[data-gif-tab="emoji"]').addEventListener('click', () => setTab('emoji'));
    function setTab(tab) {
        activeTab = tab;
        requestId++;
        node.querySelectorAll('[data-gif-tab]').forEach(button => {
            const active = button.dataset.gifTab === tab;
            button.classList.toggle('active', active);
            button.setAttribute('aria-selected', String(active));
        });
        input.value = '';
        showStart(tab);
    }
    start.addEventListener('click', e => {
        const tile = e.target.closest('[data-gif-start]');
        if (!tile) return;
        const term = tile.dataset.gifStart;
        if (term === 'favorites') {
            const saved = readFavorites();
            status.textContent = saved.length ? `${saved.length} saved GIF${saved.length === 1 ? '' : 's'}` : 'No favorites saved yet.';
            start.hidden = true;
            renderResults(saved, 'favorites');
        } else if (term === 'trending') fetchMedia('', activeTab, true);
        else {
            input.value = term;
            issueSearch(term, activeTab);
        }
    });
    input.addEventListener('input', () => {
        if (activeTab === 'emoji') { renderEmoji(input.value); return; }
        issueSearch(input.value, activeTab);
    });
    node.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); closePopover(); }
    });
    showStart('gifs');
    if (Date.now() < quotaUntil && cfgReady) {
        input.disabled = true;
        status.textContent = 'GIPHY free beta quota reached. Search is paused until the hourly window resets.';
    }
    input.focus();
}

function inboxPanel(anchor) {
    const items = S.inbox || [];
    const node = sidePanel(anchor, 'Mentions', items.length ? items.map(it => `<div class="sp-item" data-k="${esc(it.k)}"><div class="sp-top"><b>${esc(it.fromName)}</b><small>${esc(it.n)}, ${fmtStamp(it.t)}</small>${it.t > (S.read[it.k] || 0) ? '<span class="count" style="margin-left:auto;background:var(--danger);color:#fff;border-radius:8px;padding:0 6px;font-size:11px">New</span>' : ''}</div><div class="sp-text">${esc(it.text)}</div><button class="icon-btn sp-x" data-del="${esc(it.id)}" aria-label="Remove">${ic('x', 16)}</button></div>`).join('')
        : `<p class="sp-empty">No mentions yet. When someone @mentions you, it shows up here.</p>`);
    if (!node) return;
    node.querySelector('.sp-body').addEventListener('click', e => {
        const del = e.target.closest('[data-del]');
        if (del) { e.stopPropagation(); remove(ref(rtdb, `inbox/${S.user.uid}/${del.dataset.del}`)).catch(() => {}); del.closest('.sp-item').remove(); return; }
        const it = e.target.closest('[data-k]');
        if (it) { closePopover(); jumpToKey(it.dataset.k); }
    });
}

// Touch screens: tap a message to show its actions (reply, react, edit), tap again to hide.
document.addEventListener('click', e => {
    if (!matchMedia('(hover:none)').matches) return;
    const row = e.target.closest('#msgs .msg');
    if (e.target.closest('button, a, input, textarea, .m-tools')) return;
    document.querySelectorAll('#msgs .msg.sel').forEach(m => { if (m !== row) m.classList.remove('sel'); });
    row?.classList.toggle('sel');
});
