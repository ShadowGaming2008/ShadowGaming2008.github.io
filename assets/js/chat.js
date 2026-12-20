// Messages: list, composer, typing, replies, edits, reactions, pins,
// search, mentions and activity invite cards.
import {
    db, rtdb, doc, setDoc, getDoc, updateDoc, runTransaction, onSnapshot, collection, addDoc, query, orderBy,
    serverTimestamp, getDocs, deleteDoc, deleteField, where, limit, limitToLast, endBefore, Timestamp,
    ref, set, push, onDisconnect, onValue, remove
} from './firebase.js';
import { keepLive, refreshLive, dropLive } from './live.js';
import { voicePrefs, captureOptions } from './voice-settings.js';
import { esc, $, el, avatar, toast, fmtTime, fmtStamp, fmtDay, toMs, renderMarkdown, blip, debounce, copyText, QUICK_REACTIONS, dmIdFor, nameHtml } from './util.js';
import { S, on, emit, ctxKey, markRead, who, statusOf } from './state.js';
import { menu, popover, closePopover, togglePopover, confirmBox, modal } from './ui.js';
import { emojiPicker, emojiBrowser, loadEmoji, findEmoji, emojiByName, toned, usedEmoji } from './emoji.js';
import { GAMES, STATUS_LABEL } from './activities.js';
import { burst, burstFrom } from './fx.js';
import { profileCard, rulesToast, toggleMembers, membersVisible, watchProfile, go, jumpToKey, openSettings } from './main.js';
import * as Dock from './dock.js';
import { ic } from './icons.js';
import { recordSentMessage } from './cosmetics.js';
import { isImageAttachment, prepareImageAttachment } from './image-attachments.js';
import { createImageBudget } from './image-budget.js';
import { DISCORD_BRIDGE_SENDER, discordBridgeMessage, discordAvatar, sameMessageSender } from './discord-message.js';
import { openImageViewer } from './image-viewer.js';
import { GIPHY_API_KEY, GIPHY_STICKERS_API_KEY, KLIPY_API_KEY, VOICE_TOKEN_URL } from './config.js';

const MAX_LEN = 2000;
const OLD_RULE_LIMIT = 500;
const PAGE = 40;
const GROUP_MS = 7 * 60 * 1000;
const SEARCH_PAGE = 100;
const GIPHY_LIMIT = 6;
// Searches one browser may make per hour. Each key allows 100 an hour for everyone together.
const GIF_LOCAL_LIMIT = { giphy: 5, klipy: 20 };
const GIF_TIMEOUT_MS = 6000;
const GIF_NAME = { giphy: 'GIPHY', klipy: 'KLIPY' };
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
const imageSelections = new Map();
const imageBudget = createImageBudget();
let imageRequest = 0;
let imagePreparing = false;
let draftsOwner = null;
const persistDraftsSoon = debounce(() => {
    if (!draftsOwner) return;
    try { localStorage.setItem(`hub.drafts.${draftsOwner}`, JSON.stringify(drafts)); } catch {}
}, 250);

function loadDrafts() {
    const uid = S.user?.uid;
    if (!uid || draftsOwner === uid) return;
    Object.keys(drafts).forEach(k => delete drafts[k]);
    imageSelections.clear();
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
    $('#compImage').addEventListener('click', () => {
        if (cur && !input().disabled && imageAllowanceAvailable()) $('#imageAttachmentInput').click();
    });
    $('#imageAttachmentInput').addEventListener('change', onImageSelected);
    $('#sendImageAttachment').addEventListener('click', send);
    $('#removeImageAttachment').addEventListener('click', () => {
        imageRequest++;
        if (cur) imageSelections.delete(ctxKey(cur));
        renderImageSelection();
        input().focus();
    });
    // A picture grows the chat when it arrives. Stay at the newest message if that is where you were.
    document.addEventListener('load', (e) => {
        const m = msgsEl();
        if (e.target.matches?.('[data-img]') && m?.contains(e.target) && m.scrollHeight - m.scrollTop - m.clientHeight < 140 + e.target.offsetHeight) scrollToBottom();
    }, true);
    // A GIF that cannot load (blocked network, removed file) says so instead of showing a broken picture.
    document.addEventListener('error', (e) => {
        const box = e.target.closest?.('.gif-message-media');
        if (box) box.innerHTML = '<div class="m-body gif-unavailable">This GIF could not load on your network.</div>';
    }, true);
    $('#jumpNew').addEventListener('click', () => scrollToBottom(true));
    msgsEl().addEventListener('scroll', onScroll, { passive: true });
    msgsEl().addEventListener('click', onMsgClick);
    msgsEl().addEventListener('keydown', e => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('img[data-img]')) {
            e.preventDefault();
            openImageViewer(e.target);
        }
    });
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
    msgsEl().innerHTML = `<p class="sr-only" role="status">Loading messages</p>${[62, 38, 80, 51].map(w => `<div class="msg-skel" aria-hidden="true"><i></i><div><i style="width:110px"></i><i style="width:${w}%"></i></div></div>`).join('')}`;
    input().placeholder = c.type === 'dm' ? `Message @${c.name}` : `Message #${c.name}`;
    input().disabled = firestoreWriteQuotaReached;
    input().value = drafts[key] || '';
    autoSize(); updateCount(); renderReply(); renderImageSelection();
    subscribe();
    subscribeTyping();
    markRead(key, S.lastMsg[key] || Date.now());
    if (matchMedia('(pointer:fine)').matches) setTimeout(() => input().focus(), 30);
}

export function close() {
    imageRequest++;
    imagePreparing = false;
    voiceRedraw = null;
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
    renderImageSelection();
    lastRenderKey = '';
    $('#mentionPop').hidden = true;
}

function subscribe() {
    unsubMsgs?.();
    const c = cur;
    if (firestoreReadQuotaReached) {
        msgsEl().innerHTML = `<div class="empty-state"><h3>Message history is paused</h3><p>The site has used up its free loading for today. Your messages are safe and come back tomorrow.</p></div>`;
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
        messages.forEach(m => { if (m.data.senderId !== DISCORD_BRIDGE_SENDER) watchProfile(m.data.senderId); });
    }, (err) => {
        console.warn('messages', err);
        if (err.code === 'resource-exhausted') firestoreReadQuotaReached = true;
        const message = err.code === 'permission-denied' ? 'You may not have access to this conversation any more.' : err.code === 'resource-exhausted' ? 'The site has used up its free loading for today. Message loading will resume after it resets.' : 'Check your connection, then reopen this conversation.';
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
        toast(err.code === 'permission-denied' ? 'You no longer have permission to read older messages.' : err.code === 'resource-exhausted' ? 'The site has used up its free loading for today. Older history is paused until it resets.' : 'Could not load older messages. Check your connection and try again.', 'error');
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
    const bridge = discordBridgeMessage(d);
    if (bridge) return { uid: d.senderId, username: bridge.name, name: bridge.name };
    const sd = cur?.type === 'server' ? S.serverDocs[cur.id] : null;
    const mem = sd?.members?.[d.senderId];
    return who(d.senderId, {
        name: mem?.name || d.senderName, avatarEmoji: mem?.avatarEmoji ?? d.senderAvatarEmoji,
        photoURL: mem?.photoURL ?? d.senderPhotoURL, profileColor: mem?.profileColor ?? d.senderProfileColor,
        avatarDecoration: mem?.avatarDecoration ?? d.senderAvatarDecoration,
        nameStyle: mem?.nameStyle ?? d.senderNameStyle
    });
}

function messageAvatar(d, size = 40) {
    return discordBridgeMessage(d) ? discordAvatar(size, d) : avatar(senderOf(d), size);
}

function replySender(d) {
    const bridge = discordBridgeMessage(d);
    return bridge ? { username: bridge.name } : who(d.senderId, { name: d.senderName });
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
    if (hasMore) html.push(`<button class="btn btn-ghost btn-sm load-older" data-older ${loadingOlder ? 'aria-busy="true"' : ''} ${loadingOlder || firestoreReadQuotaReached ? 'disabled' : ''}>${firestoreReadQuotaReached ? 'Older messages are paused until tomorrow' : loadingOlder ? 'Loading older messages…' : 'Load older messages'}</button>`);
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
        const grouped = prev && sameMessageSender(prev.data, d) && !d.replyTo && d.kind !== 'activity' && prev.data.kind !== 'activity'
            && t - (toMs(prev.data.ts) || Date.now()) < GROUP_MS;
        html.push(msgHtml(msg, !grouped));
        prev = msg;
    }
    m.innerHTML = html.join('');
    if (keepEdit != null) { const ta = m.querySelector('.edit-box textarea'); if (ta) { ta.value = keepEdit; ta.focus(); } }
}

// The new reaction is drawn a moment after you pick it, so burst where it will be.
function reactBurst(msg, em) {
    const row = msgsEl().querySelector(`[data-mid="${CSS.escape(msg.id)}"]`); if (!row) return;
    const b = (row.querySelector('.reactions') || row).getBoundingClientRect();
    burst(b.left + 80, b.bottom - 10, em);
}
function introHtml() {
    if (cur.type === 'dm') {
        const p = who(cur.otherUid, { name: cur.name });
        return `<div class="msgs-intro">${avatar(p, 80)}<h3 style="margin-top:12px">${esc(p.username)}</h3><p>This is the start of your conversation with <b>${esc(p.username)}</b>. Say hi, or press the game controller to start a game together.</p></div>`;
    }
    return `<div class="msgs-intro"><div class="intro-ico">#</div><h3>Welcome to #${esc(cur.name)}</h3><p>This is the start of the #${esc(cur.name)} channel.${S.channels[cur.channelId]?.topic ? ' ' + esc(S.channels[cur.channelId].topic) : ''}</p></div>`;
}

// Only pictures from the two GIF services are shown as GIF messages.
function giphyMediaUrl(value) {
    try {
        const url = new URL(String(value || '').trim());
        return url.protocol === 'https:' && /(?:^|\.)(?:giphy|klipy)\.com$/i.test(url.hostname) && /\.(?:gif|webp|png|jpe?g)$/i.test(url.pathname) ? url.href : '';
    } catch { return ''; }
}
function messageSnippetHtml(data) {
    if (data.kind === 'gif' || giphyMediaUrl(data.gifUrl || data.text)) return '<span class="gif-text-placeholder">GIF</span>';
    return renderMarkdown(discordBridgeMessage(data)?.text ?? data.text, { nameFor, meUid: S.user.uid }).html;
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
    const { imageData, ...details } = d;
    const signature = JSON.stringify([head, details, msg.local, msg.failed, server?.ownerId, server?.members?.[d.senderId], S.profiles[d.senderId], activity]);
    const cached = messageHtmlCache.get(key);
    if (cached?.signature === signature && cached.imageData === imageData) return cached.html;
    const html = buildMessageHtml(msg, head);
    messageHtmlCache.set(key, { signature, imageData, html });
    if (messageHtmlCache.size > 1200) messageHtmlCache.delete(messageHtmlCache.keys().next().value);
    return html;
}
function buildMessageHtml(msg, head) {
    const d = msg.data;
    const p = senderOf(d);
    const bridge = discordBridgeMessage(d);
    const t = toMs(d.ts) || Date.now();
    const rawText = bridge?.text ?? String(d.text || '');
    const mediaUrl = giphyMediaUrl(d.gifUrl || rawText);
    const gifMessage = d.kind === 'gif' || !!giphyMediaUrl(rawText);
    const uploadedImage = isImageAttachment(d.imageData) ? d.imageData : '';
    const imageOnly = uploadedImage && rawText === '[Image]';
    const { html, images, mentionsMe, jumbo } = renderMarkdown(gifMessage || imageOnly ? '' : rawText, { nameFor, meUid: S.user.uid });
    const mine = d.senderId === S.user.uid;
    const sd = cur.type === 'server' ? S.serverDocs[cur.id] : null;
    const canDelete = mine || sd?.ownerId === S.user.uid;
    const reply = d.replyTo ? `<div class="m-reply" data-jump="${esc(d.replyTo.msgId || '')}">${messageAvatar(d.replyTo, 16)}<b>${esc(replySender(d.replyTo).username)}</b><span>${esc(replyPreviewText(discordBridgeMessage(d.replyTo)?.text ?? d.replyTo.text))}</span></div>` : '';
    const reactions = Object.entries(d.reactions || {}).filter(([, u]) => u && Object.keys(u).length).map(([em, u]) => {
        const n = Object.keys(u).length;
        const names = Object.keys(u).slice(0, 6).map(nameFor).join(', ');
        return `<button class="react${u[S.user.uid] ? ' mine' : ''}" data-react="${esc(em)}" data-tip="${esc(names)}${n > 6 ? ' and others' : ''}">${esc(em)}<span class="n">${n}</span></button>`;
    }).join('');
    const body = d.kind === 'activity' ? activityCardHtml(d) : gifMessage ? (mediaUrl ? '' : '<div class="m-body gif-unavailable">GIF preview unavailable.</div>') : imageOnly ? '' : `<div class="m-body${jumbo ? ' jumbo' : ''}">${html}${d.editedAt ? '<span class="m-edited" title="' + esc(fmtStamp(d.editedAt)) + '">(edited)</span>' : ''}</div>`;
    const editBox = editingId === msg.id ? `<div class="edit-box"><textarea rows="2" maxlength="${MAX_LEN}">${esc(d.text)}</textarea><div class="edit-hint">Esc to <button data-edit-cancel>cancel</button>, Enter to <button data-edit-save>save</button></div></div>` : '';
    const imgs = (d.kind === 'activity' ? '' : gifMessage ? (mediaUrl ? `<div class="m-images gif-message-media"><img src="${esc(mediaUrl)}" alt="GIF from ${esc(p.username)}" loading="lazy" data-img tabindex="0" role="button"></div>` : '') : images.length ? `<div class="m-images">${images.map(u => `<img src="${esc(u)}" alt="Image from ${esc(p.username)}" loading="lazy" data-img tabindex="0" role="button">`).join('')}</div>` : '')
        + (uploadedImage ? `<div class="m-images"><img src="${esc(uploadedImage)}" alt="Image uploaded by ${esc(p.username)}" loading="lazy" data-img tabindex="0" role="button"></div>` : '');
    const cls = ['msg', head ? 'head' : '', bridge ? 'from-discord' : '', mentionsMe && !mine ? 'mentioned' : '', msg.local ? (msg.failed ? 'failed' : 'pending') : ''].join(' ');
    return `<div class="${cls}" data-mid="${msg.id}" ${msg.local ? 'data-local="1"' : ''}>
        ${head ? `<span class="m-av" ${bridge ? '' : `data-user="${esc(d.senderId)}"`}>${messageAvatar(d)}</span>` : `<span class="m-side-time">${fmtTime(t)}</span>`}
        ${head ? `${reply}<div class="m-top"><span class="m-name" ${bridge ? '' : `data-user="${esc(d.senderId)}"`}>${nameHtml(p)}</span>${bridge ? `<span class="m-origin" title="Message from Discord">${ic('chat', 12)} Discord</span>` : ''}${sd?.ownerId === d.senderId ? `<span class="owner-crown" title="Server owner">${ic('crown', 14)}</span>` : ''}<span class="m-time" title="${esc(new Date(t).toLocaleString())}">${fmtStamp(t)}</span>${d.pinned ? `<span class="m-time" title="Pinned">${ic('pin', 14)}</span>` : ''}</div>` : reply}
        ${editingId === msg.id ? editBox : body}
        ${imgs}
        ${msg.failed ? `<div class="m-edited" style="color:var(--danger)">Not sent. <button class="link-btn" data-retry="${msg.id}">Try again</button> or <button class="link-btn" data-discard="${msg.id}">delete it</button>.</div>` : ''}
        ${reactions ? `<div class="reactions">${reactions}<button class="react react-add" data-react-add aria-label="Add reaction">${ic('plus', 16)}</button></div>` : ''}
        ${msg.local ? '' : `<div class="m-tools">
            ${QUICK_REACTIONS.slice(0, 3).map(e => `<button data-quick="${e}" aria-label="React ${e}">${e}</button>`).join('')}
            <button data-react-add data-tip="Add reaction" aria-label="Add reaction">${ic('smile', 18)}</button>
            <button data-reply data-tip="Reply" aria-label="Reply">${ic('reply', 18)}</button>
            ${mine && d.kind !== 'activity' && !gifMessage && !uploadedImage ? `<button data-edit data-tip="Edit" aria-label="Edit">${ic('edit', 18)}</button>` : ''}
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
        openImageViewer(img);
        return;
    }
    const j = t.closest('[data-jump]');
    if (j && j.dataset.jump) { jumpTo(j.dataset.jump); return; }
    const join = t.closest('[data-act-join]'); if (join) { Dock.openActivity(join.dataset.g, { join: join.dataset.actJoin, ctx: cur }); return; }
    if (t.closest('[data-act-focus]')) { Dock.showDock(); return; }
    const nw = t.closest('[data-act-new]'); if (nw) { Dock.openActivity(nw.dataset.actNew, { host: true, ctx: cur }); return; }
    const retry = t.closest('[data-retry]'); if (retry) { const p = pending.get(retry.dataset.retry); if (p) { if (p.extra?.imageData && !imageAllowanceAvailable()) return; pending.delete(retry.dataset.retry); sendRaw(p.data.text, p.extra); } return; }
    const disc = t.closest('[data-discard]'); if (disc) { pending.delete(disc.dataset.discard); rerender(true); return; }
    if (!msg) return;
    const r = t.closest('[data-react]'); if (r) { if (!r.classList.contains('mine')) burstFrom(r, r.dataset.react); toggleReaction(msg, r.dataset.react); return; }
    const q = t.closest('[data-quick]'); if (q) { toggleReaction(msg, q.dataset.quick); return; }
    if (t.closest('[data-react-add]')) { row.querySelector('.m-tools')?.classList.add('open'); emojiPicker(t.closest('button'), em => { reactBurst(msg, em); toggleReaction(msg, em); }, { side: 'left' }); return; }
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
        { label: 'Add reaction', onClick: () => emojiPicker(anchor instanceof Element ? anchor : document.querySelector(`[data-mid="${msg.id}"]`), em => { reactBurst(msg, em); toggleReaction(msg, em); }, { side: 'left' }) },
        { label: 'Reply', onClick: () => startReply(msg) },
        mine && d.kind !== 'activity' && d.kind !== 'gif' && !d.imageData && !giphyMediaUrl(d.gifUrl || d.text) && { label: 'Edit message', onClick: () => startEdit(msg.id) },
        canPin && { label: d.pinned ? 'Unpin message' : 'Pin message', onClick: () => togglePin(msg) },
        { label: 'Copy text', onClick: () => copyText(d.text).then(() => toast('Copied.')) },
        { label: 'Mark unread from here', onClick: () => { const k = ctxKey(cur); S.read[k] = (toMs(d.ts) || Date.now()) - 1; readBoundary = S.read[k]; emit('unread'); rerender(true); } },
        { label: 'Copy message link', onClick: () => copyText(`${location.origin}${location.pathname}${location.hash}?m=${msg.id}`).then(() => toast('Link copied.')) },
        !mine && d.senderId !== DISCORD_BRIDGE_SENDER && { label: `Message ${senderOf(d).username}`, onClick: () => import('./main.js').then(m => m.openDmWith(d.senderId)) },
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
        const added = await runTransaction(db, async tx => {
            const s = await tx.get(msg.ref);
            if (!s.exists()) return null;
            const reactions = s.data().reactions || {};
            const map = { ...(reactions[emoji] || {}) };
            if (map[S.user.uid]) {
                delete map[S.user.uid];
                tx.update(msg.ref, { [`reactions.${emoji}`]: Object.keys(map).length ? map : deleteField() });
                return false;
            }
            const activeTypes = Object.values(reactions).filter(users => users && Object.keys(users).length).length;
            if (!Object.keys(reactions[emoji] || {}).length && activeTypes >= 10) return null;
            map[S.user.uid] = true;
            tx.update(msg.ref, { [`reactions.${emoji}`]: map });
            return true;
        });
        if (added === null) toast('This message already has 10 different reactions.');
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
    replyTo = { msgId: msg.id, senderId: msg.data.senderId, senderName: senderOf(msg.data).username, text: replyPreviewText(discordBridgeMessage(msg.data)?.text ?? msg.data.gifUrl ?? msg.data.text).slice(0, 100) };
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
function imageAllowanceAvailable() {
    const { remaining, resetAt } = imageBudget.status(S.user?.uid);
    if (remaining) return true;
    const minutes = Math.max(1, Math.ceil((resetAt - Date.now()) / 60000));
    toast(`Image allowance reached. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`, 'error');
    return false;
}

async function onImageSelected(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !cur) return;
    const target = cur, request = ++imageRequest;
    imagePreparing = true;
    renderImageSelection();
    try {
        const data = await prepareImageAttachment(file);
        if (cur !== target || imageRequest !== request) return;
        imageSelections.set(ctxKey(target), { data, name: file.name || 'Image' });
    } catch (e) {
        if (cur === target && imageRequest === request) toast(e.message || 'Image could not be prepared.', 'error');
    } finally {
        if (imageRequest === request) { imagePreparing = false; renderImageSelection(); }
    }
}

function renderImageSelection() {
    const bar = $('#imageAttachmentPreview');
    const selected = cur && imageSelections.get(ctxKey(cur));
    bar.hidden = !selected && !imagePreparing;
    const thumb = $('#imageAttachmentThumb');
    thumb.hidden = !selected || imagePreparing;
    if (selected && !imagePreparing) thumb.src = selected.data;
    else thumb.removeAttribute('src');
    const size = selected ? Math.ceil(selected.data.split(',')[1].length * 3 / 4 / 1024) : 0;
    $('#imageAttachmentName').textContent = imagePreparing ? 'Compressing image…' : selected ? `${selected.name} · about ${size} KiB` : '';
    $('#sendImageAttachment').disabled = imagePreparing || input().disabled;
}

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
        const last = [...messages].reverse().find(m => m.data.senderId === S.user.uid && m.data.kind !== 'activity' && m.data.kind !== 'gif' && !m.data.imageData && !giphyMediaUrl(m.data.gifUrl || m.data.text));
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
            { c: 'landlord', d: 'Start a game of Landlord here' }, { c: 'skyhop', d: 'Start a Skyhop race here' },
            { c: 'shrug', d: 'Adds ¯\\_(ツ)_/¯' }, { c: 'tableflip', d: 'Adds (╯°□°)╯︵ ┻━┻' }, { c: 'unflip', d: 'Adds ┬─┬ノ( º _ ºノ)' },
            { c: 'spoiler', d: 'Hide your message behind a spoiler' }, { c: 'roll', d: 'Roll a die, like /roll 20' }
        ].filter(x => x.c.startsWith(slash[1].toLowerCase()));
        if (!cmds.length) { pop.hidden = true; return; }
        pop.innerHTML = `<div class="mp-title">Commands</div>${cmds.map((x, i) => `<button class="mp-row${i ? '' : ' sel'}" data-cmd="${x.c}"><b>/${x.c}</b><small>${esc(x.d)}</small></button>`).join('')}`;
        pop.hidden = false;
        pop.querySelectorAll('[data-cmd]').forEach(b => b.onclick = () => { t.value = `/${b.dataset.cmd} ` + t.value.slice(t.selectionStart); pop.hidden = true; t.focus(); autoSize(); });
        return;
    }
    const colon = /(^|\s)(:([\w+-]{2,32})(:?))$/.exec(before);
    if (colon) { emojiAutocomplete(t, pop, before, colon); return; }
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

// ":smi" suggests emoji and ":smile:" turns into one.
function emojiAutocomplete(t, pop, before, [, , typed, name, closed]) {
    const put = (c) => {
        const start = before.length - typed.length;
        if (t.value.slice(0, before.length) !== before) return; // they typed on while the list was loading
        t.value = t.value.slice(0, start) + c + t.value.slice(before.length);
        t.selectionStart = t.selectionEnd = start + c.length;
        usedEmoji(c); pop.hidden = true; t.focus(); autoSize(); updateCount();
    };
    loadEmoji().then(() => {
        if (t.value.slice(0, t.selectionStart) !== before) return;
        if (closed) { const e = emojiByName(name); pop.hidden = true; if (e) put(toned(e)); return; }
        const list = findEmoji(name, 8);
        if (!list.length) { pop.hidden = true; return; }
        pop.innerHTML = `<div class="mp-title">Emoji</div>${list.map((e, i) => `<button class="mp-row${i ? '' : ' sel'}" data-em="${toned(e)}"><span class="mp-emoji">${toned(e)}</span><span>:${esc(e.name.replace(/ /g, '_'))}:</span></button>`).join('')}`;
        pop.hidden = false;
        pop.querySelectorAll('[data-em]').forEach(b => b.onclick = () => put(b.dataset.em));
    }, () => {});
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
    if (!cur || input().disabled) return;
    let text = input().value.trim();
    $('#mentionPop').hidden = true;
    if (imagePreparing) { toast('Wait for the image to finish preparing.'); return; }
    const image = imageSelections.get(ctxKey(cur));
    if (!text && !image) return;
    if (text.length > MAX_LEN) { toast(`Messages can be up to ${MAX_LEN} characters. Yours has ${text.length}.`); return; }
    if (image) {
        if (!imageAllowanceAvailable()) return;
        imageSelections.delete(ctxKey(cur));
        clearInput();
        renderImageSelection();
        await sendRaw(text || '[Image]', { imageData: image.data });
        return;
    }
    // slash commands
    const cmd = /^\/(\w+)\s*([\s\S]*)$/.exec(text);
    if (cmd) {
        const [, c, rest] = cmd;
        const lc = c.toLowerCase();
        if (Object.hasOwn(GAMES, lc)) { clearInput(); Dock.openActivity(lc, { host: true, ctx: cur }); return; }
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
    const imageOwner = S.user.uid;
    const imageReservation = extra.imageData ? imageBudget.reserve(imageOwner) : null;
    if (extra.imageData && !imageReservation) { imageAllowanceAvailable(); return false; }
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
        if (imageReservation) imageBudget.release(imageOwner, imageReservation);
        console.warn('send', e);
        const p = pending.get(nonce);
        if (p) { p.failed = true; }
        if (e.code === 'permission-denied' && stored.length > OLD_RULE_LIMIT) toast(`That message is too long. Keep it under ${OLD_RULE_LIMIT} characters.`, 'error');
        else if (e.code === 'permission-denied') toast('You do not have permission to post here.', 'error');
        else if (e.code === 'resource-exhausted') {
            firestoreWriteQuotaReached = true;
            input().disabled = true;
            input().placeholder = 'Sending is paused until tomorrow';
            toast('The site has used up its free messages for today. Sending works again tomorrow.', 'error');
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
    if (!S.user || !otherUid || otherUid === S.user.uid) return false;
    const dmId = dmIdFor(S.user.uid, otherUid);
    try {
        await setDoc(doc(db, 'dms', dmId), { participants: { [S.user.uid]: true, [otherUid]: true } }, { merge: true });
        const other = who(otherUid);
        await setDoc(doc(db, 'users', S.user.uid, 'dms', dmId), { otherUid, otherName: other.username, lastActive: serverTimestamp() }, { merge: true });
        await setDoc(doc(db, 'users', otherUid, 'dms', dmId), { otherUid: S.user.uid, otherName: S.me.username || 'Player', otherAvatarEmoji: S.me.avatarEmoji || null, lastActive: serverTimestamp() }, { merge: true });
        return await sendRaw(text, {}, { type: 'dm', id: dmId, otherUid, name: other.username });
    } catch (e) { rulesToast(e, 'send that direct message'); return false; }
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

let voiceRedraw = null;     // redraws the join page of the voice channel on screen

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
    const state = speaking ? 'Speaking' : muted === true ? 'Microphone off' : local ? 'You' : 'Listening';
    return `<button type="button" class="voice-tile${speaking ? ' is-speaking' : ''}" data-voice-profile="${esc(uid)}" style="--voice-tile-color:${voiceTileColor(uid, person)}" aria-label="${esc(person.username)}, ${state.toLowerCase()}. Open profile">
        <span class="voice-tile-avatar">${avatar(person, 96)}</span>
        <span class="voice-tile-name">${muted === true ? ic('mic-off', 15) : ''}<b>${esc(person.username)}</b></span>
    </button>`;
}
function renderVoiceTiles(body, uids, serverId, room = null, speakingUids = new Set()) {
    const grid = body?.querySelector('.voice-tiles');
    if (!grid) return;
    const ids = [...new Set(uids)].slice(0, VOICE_ROOM_LIMIT);
    grid.innerHTML = ids.map(uid => voiceTileHtml(uid, serverId, room, speakingUids)).join('') ;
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
    const { room, uid, serverId, channelName, connected } = voiceRoom;
    const ids = [uid, ...room.remoteParticipants.keys()];
    const micOn = room.localParticipant.isMicrophoneEnabled;
    const serverName = S.serverDocs[serverId]?.name || S.servers[serverId]?.name || 'Server';
    dock.hidden = false;
    dock.innerHTML = `<div class="voice-dock-head"><span class="voice-dot"></span><span class="voice-dock-title"><b>${connected ? 'Voice connected' : 'Connecting to voice'}</b><small>${esc(channelName)}, ${esc(serverName)}</small></span></div><div class="voice-dock-people">${ids.slice(0, 4).map(id => { const person = voicePerson(id, serverId); return `<span title="${esc(person.username)}">${avatar(person, 24)}</span>`; }).join('')}${ids.length > 4 ? `<small>+${ids.length - 4}</small>` : ''}</div><div class="voice-dock-controls"><button class="btn btn-ghost" data-voice-dock-mic ${connected ? '' : 'disabled'}>${micOn ? 'Mute' : 'Unmute'}</button><button class="btn btn-ghost" data-voice-dock-leave>Leave</button></div>`;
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
    if (status) status.textContent = !voiceRoom.connected ? 'Connecting…' : deafened ? 'You cannot hear the others and they cannot hear you.' : micOn ? 'Your microphone is on.' : 'Your microphone is off. Unmute to talk.';
    body.querySelectorAll('.voice-audio audio').forEach(audio => { audio.muted = deafened; audio.volume = voicePrefs().output; });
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
        refreshLive(state.livePath).catch(() => {});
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
            audio.volume = voicePrefs().output;
            holder.appendChild(audio);
        }
    }
}
function renderConnectedVoicePanel(body) {
    if (!voiceRoom) return;
    const state = voiceRoom;
    state.body = body;
    const { uid, serverId, room } = state;
    const control = (act, icon, label, cls = '') => `<button type="button" class="voice-control ${cls}" ${act} aria-label="${label}"><span class="voice-control-icon">${ic(icon, 21)}</span><span>${label}</span></button>`;
    body.innerHTML = `<div class="voice-stage">
        <div class="voice-tiles" role="list" aria-label="People in this voice channel"></div>
        <div class="voice-stage-foot">
            <p class="voice-call-status" aria-live="polite"></p>
            <div class="voice-controls-bar" role="toolbar" aria-label="Voice controls">
                ${control('data-voice-mic', 'mic-off', 'Unmute')}${control('data-voice-deafen', 'sound', 'Deafen')}${control('data-voice-settings', 'gear', 'Settings')}${control('data-voice-fullscreen', 'expand', 'Full screen')}${control('data-voice-leave', 'call-end', 'Leave', 'voice-control-leave')}
            </div>
        </div>
        <div class="voice-audio" aria-hidden="true"></div>
    </div>`;
    attachVoiceAudio(room, body, state.deafened);
    body.querySelector('[data-voice-mic]').onclick = e => toggleVoiceMic(e.currentTarget, body);
    body.querySelector('[data-voice-deafen]').onclick = () => toggleVoiceDeafen(body);
    body.querySelector('[data-voice-settings]').onclick = () => openSettings('voice');
    body.querySelector('[data-voice-leave]').onclick = () => leaveVoiceCall();
    body.querySelector('[data-voice-fullscreen]').onclick = () => toggleVoiceFullscreen(body);
    refreshVoiceControls(body);
}

// Who is in a voice channel comes from the live list, so a closed tab never
// leaves someone behind. Each entry names the call it belongs to.
const voicePeople = (serverId, channelId) => S.lounges[serverId]?.[`v_${channelId}`] || {};
function liveCallId(serverId, channelId) {
    const votes = {};
    for (const p of Object.values(voicePeople(serverId, channelId))) if (p.c) votes[p.c] = (votes[p.c] || 0) + 1;
    return Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0] || null;
}
on('lounges', () => voiceRedraw?.());

const voiceMessage = (body, icon, title, text, actions = '') => {
    body.innerHTML = `<div class="voice-empty-state"><span class="voice-empty-icon">${ic(icon, 26)}</span><h2>${esc(title)}</h2><p>${esc(text)}</p>${actions}</div>`;
};

export function renderVoiceChannel(container, serverId, channelId = '__voice__', channelName = 'Voice Lounge') {
    voiceRedraw = null;
    container.innerHTML = '<div class="voice-page"><section class="voice-page-card"></section></div>';
    const body = container.querySelector('.voice-page-card');
    if (voiceRoom) {
        if (voiceRoom.serverId === serverId && voiceRoom.channelId === channelId) { renderConnectedVoicePanel(body); return; }
        const otherServer = S.serverDocs[voiceRoom.serverId]?.name || 'another server';
        voiceMessage(body, 'sound', 'You are in another voice channel', `You are connected to ${voiceRoom.channelName} in ${otherServer}.`, `<button class="btn btn-primary" data-voice-switch>Switch to ${esc(channelName)}</button>`);
        body.querySelector('[data-voice-switch]').onclick = async () => { await leaveVoiceCall(true); enterVoice(serverId, channelId, channelName, body); };
        return;
    }
    if (!VOICE_TOKEN_URL) { voiceMessage(body, 'sound', 'Voice is not set up yet', 'Follow the voice steps in SETUP.md to turn it on.'); return; }
    if (voiceQuotaReached || voiceServiceUnavailable) {
        voiceMessage(body, 'sound-off', 'Voice is paused', voiceQuotaReached ? 'The free voice minutes are used up for now. They come back when the allowance resets.' : 'The voice service did not answer. Check your connection and reload the page.');
        return;
    }
    let drawn = null;
    const draw = () => {
        if (!body.isConnected || voiceRoom || body.dataset.busy) return;
        const ids = Object.keys(voicePeople(serverId, channelId));
        const sig = ids.join();
        if (sig === drawn) return;
        drawn = sig;
        const names = ids.map(uid => voicePerson(uid, serverId).username);
        const full = ids.length >= VOICE_ROOM_LIMIT;
        body.innerHTML = `<div class="voice-prejoin">
            <div class="voice-faces">${ids.map(uid => `<button type="button" data-voice-profile="${esc(uid)}" data-tip="${esc(voicePerson(uid, serverId).username)}" aria-label="${esc(voicePerson(uid, serverId).username)}">${avatar(voicePerson(uid, serverId), 64)}</button>`).join('') || `<span class="voice-empty-icon">${ic('sound', 28)}</span>`}</div>
            <h2>${ids.length ? esc(names.length > 2 ? `${names[0]}, ${names[1]} and ${names.length - 2} more ${names.length === 3 ? 'is' : 'are'} talking` : `${names.join(' and ')} ${names.length === 1 ? 'is' : 'are'} here`) : 'Nobody is here yet'}</h2>
            <p>${full ? 'This channel is full. Wait for someone to leave.' : 'You join with your microphone off.'}</p>
            <button class="btn btn-ok btn-lg" data-voice-join ${full ? 'disabled' : ''}>${ic('sound', 18)} Join voice</button>
            <button class="link-btn" data-voice-settings>Microphone and speaker settings</button>
        </div>`;
        body.querySelector('[data-voice-join]').onclick = () => enterVoice(serverId, channelId, channelName, body);
        body.querySelector('[data-voice-settings]').onclick = () => openSettings('voice');
        body.querySelectorAll('[data-voice-profile]').forEach(b => { b.onclick = () => profileCard(b.dataset.voiceProfile, b); });
    };
    voiceRedraw = draw;
    draw();
}
async function enterVoice(serverId, channelId, channelName, body) {
    const callId = liveCallId(serverId, channelId);
    body.dataset.busy = '1';
    try {
        if (callId) await joinVoiceCall(serverId, channelId, channelName, callId, null, body, false);
        else await startVoiceCall(serverId, channelId, channelName, body);
    } finally { delete body.dataset.busy; }
}
async function startVoiceCall(serverId, channelId, channelName, body) {
    const callId = crypto.randomUUID();
    const call = doc(db, 'servers', serverId, 'voiceCalls', callId);
    const data = { active: true, hostId: S.user.uid, roomName: `${serverId}_${callId}`, channelId, participants: { [S.user.uid]: true }, createdAt: serverTimestamp() };
    voiceMessage(body, 'sound', 'Connecting…', 'This takes a few seconds.');
    try { await setDoc(call, data); await joinVoiceCall(serverId, channelId, channelName, callId, data, body, true); }
    catch (e) {
        if (e.code === 'resource-exhausted') voiceQuotaReached = true;
        voiceMessage(body, 'sound-off', 'Could not start voice', e.code === 'resource-exhausted' ? 'The free daily limit was reached. Voice comes back when it resets.' : 'Check your connection and try again.', '<button class="btn btn-primary" data-voice-retry>Try again</button>');
        body.querySelector('[data-voice-retry]').onclick = () => enterVoice(serverId, channelId, channelName, body);
    }
}

async function joinVoiceCall(serverId, channelId, channelName, callId, callData, body, host = false) {
    if (!VOICE_TOKEN_URL) { body.innerHTML = '<p class="sp-empty">Voice calls are not configured yet. See SETUP.md.</p>'; return; }
    const uid = S.user.uid;
    const callRef = doc(db, 'servers', serverId, 'voiceCalls', callId);
    voiceMessage(body, 'sound', 'Connecting…', 'This takes a few seconds.');
    let reserved = host;
    const livePath = `lounges/${serverId}/v_${channelId}/${uid}`;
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
        const room = new Room({ adaptiveStream: true, dynacast: true, audioCaptureDefaults: captureOptions(), ...(voicePrefs().speaker ? { audioOutput: { deviceId: voicePrefs().speaker } } : {}) });
        let speakingUids = new Set();
        const state = { room, callRef, uid, host, serverId, channelId, channelName, callId, speakingUids, deafened: false, connected: false, body, livePath };
        room.on(RoomEvent.TrackSubscribed, track => {
            if (track.kind === 'audio') {
                const audio = track.attach(); audio.autoplay = true; audio.muted = state.deafened; audio.volume = voicePrefs().output;
                state.body.querySelector('.voice-audio')?.appendChild(audio);
            }
        });
        room.on(RoomEvent.TrackUnsubscribed, track => track.detach());
        const updateRoster = () => {
            attachVoiceAudio(room, state.body, state.deafened);
            renderVoiceTiles(state.body, [uid, ...room.remoteParticipants.keys()], serverId, room, state.speakingUids);
            renderVoiceDock();
        };
        room.on(RoomEvent.ParticipantConnected, updateRoster);
        room.on(RoomEvent.ParticipantDisconnected, updateRoster);
        room.on(RoomEvent.ActiveSpeakersChanged, speakers => {
            speakingUids = new Set(speakers.map(participant => participant.identity));
            state.speakingUids = speakingUids;
            renderVoiceTiles(state.body, [uid, ...room.remoteParticipants.keys()], serverId, room, speakingUids);
        });
        room.on(RoomEvent.Disconnected, () => {
            if (voiceRoom?.room === room) { voiceRoom = null; renderVoiceDock(); refreshVoicePage(state); }
            endVoiceEntry(state);
        });
        voiceRoom = state;
        renderVoiceDock();
        renderConnectedVoicePanel(body);
        keepLive(livePath, () => ({ name: S.me.username || 'Player', avatarEmoji: S.me.avatarEmoji || null, profileColor: S.me.profileColor || null, photoURL: S.me.photoURL || null, c: callId, m: room.localParticipant.isMicrophoneEnabled ? 0 : 1 })).catch(() => {});
        await room.connect(result.url, result.token);
        if (voiceRoom !== state) { await room.disconnect(); return; }
        state.connected = true;
        state.speakingUids = new Set(room.activeSpeakers.map(participant => participant.identity));
        refreshVoiceControls(state.body);
        renderVoiceDock();
    } catch (e) {
        dropLive(livePath);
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
        const roomFull = /room.?full|participant.?limit|maximum.?participant/i.test(e.message);
        if (quota) voiceQuotaReached = true;
        const why = quota ? 'The free voice minutes are used up for now. They come back when the allowance resets.'
            : serviceUnavailable ? 'The voice service did not answer. Check your connection and reload the page.'
            : roomFull ? 'This channel is full. Wait for someone to leave.'
            : e.message === 'voice-channel-unavailable' ? 'This voice channel was removed.'
            : /permission|denied/i.test(e.message) ? 'That call has just ended, or you are no longer in this server.'
            : 'Check your connection and try again.';
        voiceMessage(body, 'sound-off', 'Could not join voice', why, quota || serviceUnavailable ? '' : '<button class="btn btn-primary" data-voice-retry>Try again</button>');
        const retry = body.querySelector('[data-voice-retry]');
        // A refused join means the call is dead, so the next try opens a new one.
        if (retry) retry.onclick = () => (!host && e.code === 'permission-denied' ? startVoiceCall(serverId, channelId, channelName, body) : enterVoice(serverId, channelId, channelName, body));
    }
}

// Leaves the list, and closes the call when nobody is left in it.
function endVoiceEntry(state) {
    dropLive(state.livePath);
    const others = Object.entries(voicePeople(state.serverId, state.channelId)).some(([uid, p]) => uid !== state.uid && p.c === state.callId);
    updateDoc(state.callRef, { [`participants.${state.uid}`]: deleteField() })
        .then(() => { if (state.host && !others) return updateDoc(state.callRef, { active: false }); })
        .catch(() => {});
}
function refreshVoicePage(state) {
    const page = $('#viewVoice');
    if (!page.hidden && S.ctx?.id === state.serverId && S.ctx?.channelId === state.channelId) renderVoiceChannel(page, state.serverId, state.channelId, state.channelName);
}

// Applies new microphone and speaker choices to a call that is already running.
export async function applyVoicePrefs() {
    const room = voiceRoom?.room, p = voicePrefs();
    if (!room) return;
    voiceRoom.body?.querySelectorAll('.voice-audio audio').forEach(a => { a.volume = p.output; });
    try { if (p.speaker !== undefined) await room.switchActiveDevice('audiooutput', p.speaker || 'default'); } catch {}
    try {
        const mic = room.localParticipant;
        room.options.audioCaptureDefaults = captureOptions();
        if (mic.isMicrophoneEnabled) { for (const pub of mic.audioTrackPublications.values()) await pub.track?.restartTrack?.(captureOptions()); }
    } catch {}
}

async function leaveVoiceCall(quiet) {
    if (!voiceRoom) return;
    const state = voiceRoom; voiceRoom = null;
    renderVoiceDock();
    try { await state.room.localParticipant.setMicrophoneEnabled(false); } catch {}
    await state.room.disconnect();
    endVoiceEntry(state);
    if (!quiet) refreshVoicePage(state);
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
            return `<div class="sp-item" data-go="${m.id}"><div class="sp-top">${messageAvatar(m.data, 20)}<b>${esc(p.username)}</b><small>${fmtStamp(m.data.ts)}</small></div><div class="sp-text">${messageSnippetHtml(m.data)}</div></div>`;
        }).join('') : `<p class="sp-empty">Nothing is pinned yet. Open the ⋯ menu on a message and choose Pin message.</p>`;
        node.querySelector('.sp-body').addEventListener('click', e => { const it = e.target.closest('[data-go]'); if (it) { closePopover(); jumpTo(it.dataset.go); } });
    } catch (e) { node.querySelector('.sp-body').innerHTML = `<p class="sp-empty">Could not load pins.</p>`; }
}

async function searchPanel(term, anchor) {
    const node = sidePanel(anchor, `Results for "${term}"`, '<p class="sp-empty">Searching the latest messages…</p>');
    if (!node) return;
    if (firestoreReadQuotaReached) {
        node.querySelector('.sp-body').innerHTML = '<p class="sp-empty">The site has used up its free loading for today. Search works again tomorrow.</p>';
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
            return `<div class="sp-item" data-go="${m.id}"><div class="sp-top">${messageAvatar(m.data, 20)}<b>${esc(p.username)}</b><small>${fmtStamp(m.data.ts)}</small></div><div class="sp-text">${messageSnippetHtml(m.data)}</div></div>`;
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
            searchStatus = e.code === 'permission-denied' ? 'You do not have permission to search this conversation.' : e.code === 'resource-exhausted' ? 'The site has used up its free loading for today. Search is paused until it resets.' : 'Search failed. Check your connection and try again.';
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

function gifCustomerId() {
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
    const klipyReady = typeof KLIPY_API_KEY === 'string' && KLIPY_API_KEY.trim().length > 0;
    const node = el(`<div class="gif-picker" data-keep-pop>
      <div class="gif-head"><b>GIFs</b><label class="gif-provider-wrap"><span>Provider</span><select class="gif-provider" aria-label="GIF provider"><option value="giphy">GIPHY</option><option value="klipy">KLIPY</option></select></label><span class="gif-provider-credit"></span><button class="icon-btn" data-gif-close aria-label="Close">${ic('x', 16)}</button></div>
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
    const providerSelect = node.querySelector('.gif-provider');
    const providerCredit = node.querySelector('.gif-provider-credit');
    const cacheKey = 'hub.giphy.searches.v2';
    const favoriteKey = 'hub.giphy.favorites.v1';
    let activeTab = 'gifs';
    let activeProvider = 'giphy';
    let activeSearchTerm = '';
    let requestId = 0;
    let quotaUntil = 0;
    try { quotaUntil = Number(localStorage.getItem('hub.giphy.blockedUntil') || 0); } catch {}
    try {
        if (klipyReady && localStorage.getItem('hub.gif.provider') === 'klipy') activeProvider = 'klipy';
    } catch {}
    providerSelect.value = activeProvider;
    providerSelect.disabled = activeTab !== 'gifs';
    function updateProviderCredit() {
        const klipy = activeProvider === 'klipy';
        providerCredit.textContent = klipy && !klipyReady ? 'This one is not set up yet' : '';
        node.querySelector('.gif-credit').innerHTML = klipy
            ? '<a href="https://klipy.com" target="_blank" rel="noopener noreferrer">Powered by KLIPY</a>'
            : '<a href="https://giphy.com" target="_blank" rel="noopener noreferrer">Powered by GIPHY</a>';
    }
    updateProviderCredit();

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

    const searchesKey = (provider) => provider === 'giphy' ? cacheKey : 'hub.klipy.searches.v1';
    function callsThisHour(provider = activeProvider) {
        const since = Date.now() - GIPHY_WINDOW_MS;
        let saved = provider === 'giphy' ? memoryGiphyCalls : [];
        try {
            const parsed = JSON.parse(localStorage.getItem(searchesKey(provider)) || '[]');
            if (Array.isArray(parsed)) saved = [...saved, ...parsed];
        } catch {}
        const calls = [...new Set(saved.map(Number).filter(t => Number.isFinite(t) && t > since))];
        if (provider === 'giphy') memoryGiphyCalls = calls;
        return calls;
    }
    // A provider can be used when it has a key, is not paused and has searches left this hour.
    const keyFor = (provider, tab) => provider === 'klipy' ? (klipyReady ? KLIPY_API_KEY : '') : tab === 'stickers' ? (stickerReady ? GIPHY_STICKERS_API_KEY : '') : (cfgReady ? GIPHY_API_KEY : '');
    const pausedUntil = { giphy: quotaUntil, klipy: 0 };
    const usable = (provider, tab) => !!keyFor(provider, tab) && Date.now() >= pausedUntil[provider] && callsThisHour(provider).length < GIF_LOCAL_LIMIT[provider];
    const otherProvider = (provider) => provider === 'giphy' ? 'klipy' : 'giphy';
    function pause(provider, ms) {
        pausedUntil[provider] = Date.now() + ms;
        if (provider === 'giphy') { try { localStorage.setItem('hub.giphy.blockedUntil', String(pausedUntil.giphy)); } catch {} }
    }
    function useProvider(provider) {
        activeProvider = provider;
        providerSelect.value = provider;
        updateProviderCredit();
    }
    function countSearch(provider) {
        const calls = [...callsThisHour(provider), Date.now()];
        if (provider === 'giphy') memoryGiphyCalls = calls;
        try { localStorage.setItem(searchesKey(provider), JSON.stringify(calls)); } catch {}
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
            ping.searchParams.set('customer_id', gifCustomerId());
            ping.searchParams.set('ts', String(Date.now()));
            const pixel = new Image();
            pixel.src = ping.toString();
        } catch {}
    }
    function renderResults(rows, mode, provider = 'giphy') {
        grid.replaceChildren();
        if (!rows.length) {
            grid.innerHTML = `<p class="gif-empty">${mode === 'favorites' ? 'No favorites saved yet. Use the star on any GIF to save one.' : 'No results found. Try another search.'}</p>`;
            grid.hidden = false;
            return;
        }
        const favorites = provider === 'giphy' ? readFavorites() : [];
        // KLIPY's terms require showing its result sequence and composition intact.
        // GIPHY uses the smaller local result cap; KLIPY gets the full returned page.
        const visibleRows = provider === 'klipy' ? rows : rows.slice(0, GIPHY_LIMIT);
        for (const item of visibleRows) {
            const file = item.file || {};
            const preview = safeHttps(item.preview || file.sm?.webp?.url || file.sm?.gif?.url || file.md?.webp?.url || file.md?.gif?.url || item.media_formats?.preview?.url || item.media_formats?.tinygif?.url || item.media_formats?.mediumgif?.url || item.images?.fixed_width_small?.webp || item.images?.fixed_width_small?.url || item.images?.downsized_small?.url || item.images?.original?.url);
            const mediaUrl = safeHttps(item.mediaUrl || file.md?.gif?.url || file.hd?.gif?.url || file.sm?.gif?.url || item.media_formats?.gif?.url || item.media_formats?.mediumgif?.url || item.images?.downsized_medium?.url || item.images?.downsized?.url || item.images?.original?.url);
            const title = item.title || item.content_description || 'GIF';
            const id = String(item.id || item.slug || mediaUrl);
            if (!mediaUrl) continue;
            const saved = favorites.some(row => String(row.id) === id);
            const card = el('<div class="gif-card"></div>');
            const send = el(`<button class="gif-result" type="button" aria-label="Send ${esc(title)}"><img loading="lazy" decoding="async" src="${esc(preview || mediaUrl)}" alt="${esc(title)}"></button>`);
            const star = provider === 'giphy' ? el(`<button type="button" class="gif-save${saved ? ' saved' : ''}" aria-label="${saved ? 'Remove from' : 'Add to'} favorites" aria-pressed="${saved}">${saved ? '★' : '☆'}</button>`) : null;
            if (provider === 'giphy') send.querySelector('img').addEventListener('load', () => track(item.analytics?.onload?.url), { once: true });
            send.addEventListener('click', async () => {
                if (!cur) { status.textContent = 'Open a conversation before sending a GIF.'; return; }
                if (provider === 'giphy') track(item.analytics?.onclick?.url);
                closePopover();
                const sent = await sendRaw(mediaUrl, { kind: 'gif', gifUrl: mediaUrl, gifId: id });
                if (sent && provider === 'giphy') track(item.analytics?.onsent?.url);
                if (sent && provider === 'klipy' && item.slug) {
                    const shareUrl = `https://api.klipy.com/api/v1/${encodeURIComponent(KLIPY_API_KEY)}/${mode === 'stickers' ? 'stickers' : 'gifs'}/share/${encodeURIComponent(item.slug)}`;
                    fetch(shareUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customer_id: gifCustomerId(), q: activeSearchTerm }) }).catch(() => {});
                }
            });
            star?.addEventListener('click', () => {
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
            card.append(send);
            if (star) card.append(star);
            grid.appendChild(card);
        }
        grid.hidden = false;
        if (!grid.children.length) grid.innerHTML = '<p class="gif-empty">None of these results could be shown. Try another search.</p>';
    }
    let browser = null;
    function renderEmoji(term = '') {
        if (!browser) { browser = emojiBrowser(symbol => { insertAtCursor(symbol); closePopover(); }); emojiGrid.append(browser); }
        browser.search(term);
        emojiGrid.hidden = false;
    }
    function showStart(tab) {
        grid.hidden = true;
        emojiGrid.hidden = true;
        start.hidden = tab === 'emoji';
        const ready = tab === 'emoji' || usable(activeProvider, tab) || usable(otherProvider(activeProvider), tab);
        const hasKey = tab === 'emoji' || !!(keyFor('giphy', tab) || keyFor('klipy', tab));
        input.disabled = !ready;
        status.hidden = tab === 'emoji';
        node.classList.toggle('on-emoji', tab === 'emoji');
        status.textContent = ready ? 'Search or choose a category.'
            : hasKey ? 'You have used all your searches for this hour. Favorites and emoji still work.'
                : `${tab === 'stickers' ? 'Sticker' : 'GIF'} search is not set up on this site yet.`;
        start.querySelectorAll('[data-gif-start]').forEach(button => {
            button.disabled = button.dataset.gifStart !== 'favorites' && !ready;
        });
        input.placeholder = tab === 'stickers' ? 'Search stickers' : tab === 'emoji' ? 'Find emoji' : 'Search GIFs';
        providerSelect.disabled = tab === 'emoji';
        if (tab === 'emoji') { start.hidden = true; renderEmoji(input.value); }
    }
    const issueSearch = debounce((term, tab) => fetchMedia(term.trim(), tab), 550);
    function mediaRequest(provider, tab, term, trending) {
        const type = tab === 'stickers' ? 'stickers' : 'gifs', action = trending ? 'trending' : 'search', key = keyFor(provider, tab);
        const url = new URL(provider === 'klipy'
            ? `https://api.klipy.com/api/v1/${encodeURIComponent(key)}/${type}/${action}`
            : `https://api.giphy.com/v1/${type}/${action}`);
        const params = provider === 'klipy'
            ? { page: '1', per_page: '8', customer_id: gifCustomerId(), locale: 'en_GB', content_filter: 'high' }
            : { api_key: key, limit: String(GIPHY_LIMIT), rating: 'pg-13', bundle: 'messaging_non_clips' };
        if (term) params.q = term;
        url.search = new URLSearchParams(params);
        return url;
    }
    const rowsOf = (payload) => [payload?.data, payload?.data?.data, payload?.data?.results, payload?.results].find(Array.isArray) || [];
    // One provider's answer, or a thrown error. A blocked network can leave a request hanging, so it gets a time limit.
    async function askProvider(provider, tab, term, trending) {
        countSearch(provider);
        const stop = new AbortController(), timer = setTimeout(() => stop.abort(), GIF_TIMEOUT_MS);
        try {
            const response = await fetch(mediaRequest(provider, tab, term, trending), { signal: stop.signal });
            if (!response.ok) { const err = new Error(`${provider} returned ${response.status}`); err.status = response.status; throw err; }
            return rowsOf(await response.json());
        } finally { clearTimeout(timer); }
    }
    // Asks the chosen provider first and moves to the other one when it is blocked, down or used up.
    async function fetchMedia(term, tab, trending = false) {
        if (tab !== activeTab) return;
        if (tab === 'emoji') { renderEmoji(term); return; }
        if (term.length > 50) { status.textContent = 'Search terms can be up to 50 characters.'; return; }
        if (!term && !trending) { showStart(tab); return; }
        const first = activeProvider, order = [first, otherProvider(first)].filter(p => usable(p, tab));
        if (!order.length) { showStart(tab); return; }
        activeSearchTerm = term;
        const thisRequest = ++requestId, stale = () => thisRequest !== requestId || tab !== activeTab;
        grid.hidden = false;
        start.hidden = true;
        emojiGrid.hidden = true;
        grid.replaceChildren();
        status.textContent = trending ? 'Loading what is popular…' : 'Searching…';
        for (const provider of order) {
            let rows;
            try { rows = await askProvider(provider, tab, term, trending); }
            catch (err) {
                if (navigator.onLine) pause(provider, err.status === 429 ? GIPHY_WINDOW_MS : 10 * 60 * 1000);
                if (stale()) return;
                continue;
            }
            if (stale()) return;
            if (provider !== activeProvider) useProvider(provider);
            if (!rows.length) { grid.hidden = true; start.hidden = false; status.textContent = 'Nothing found. Try another search.'; return; }
            status.textContent = provider === first ? `${rows.length} results` : `${GIF_NAME[first]} is not available right now, so these are from ${GIF_NAME[provider]}.`;
            renderResults(rows, tab, provider);
            return;
        }
        grid.hidden = true; start.hidden = false;
        if (!navigator.onLine) { status.textContent = 'You are offline. Reconnect, then search again.'; return; }
        // Let them try again straight away instead of waiting out the pause.
        for (const provider of order) if (pausedUntil[provider] - Date.now() <= 10 * 60 * 1000) pause(provider, 0);
        status.textContent = 'GIFs could not be loaded on this network. Try again in a moment.';
    }

    node.querySelector('[data-gif-tab="gifs"]').addEventListener('click', () => setTab('gifs'));
    node.querySelector('[data-gif-tab="stickers"]').addEventListener('click', () => setTab('stickers'));
    node.querySelector('[data-gif-tab="emoji"]').addEventListener('click', () => setTab('emoji'));
    providerSelect.addEventListener('change', () => {
        activeProvider = providerSelect.value === 'klipy' ? 'klipy' : 'giphy';
        try { localStorage.setItem('hub.gif.provider', activeProvider); } catch {}
        requestId++;
        updateProviderCredit();
        showStart(activeTab);
        pausedUntil[activeProvider] = activeProvider === 'giphy' ? quotaUntil : 0; // picking it by hand tries it again
        if (activeTab !== 'emoji' && input.value.trim()) fetchMedia(input.value.trim(), activeTab);
    });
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
