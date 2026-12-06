// Messages: list, composer, typing, replies, edits, reactions, pins,
// search, mentions and activity invite cards.
import {
    db, rtdb, doc, setDoc, getDoc, updateDoc, onSnapshot, collection, addDoc, query, orderBy,
    serverTimestamp, getDocs, deleteDoc, where, limitToLast, Timestamp,
    ref, set, push, onDisconnect, onValue, remove
} from './firebase.js';
import { esc, $, el, avatar, toast, fmtTime, fmtStamp, fmtDay, toMs, renderMarkdown, blip, debounce, copyText, QUICK_REACTIONS, dmIdFor } from './util.js';
import { S, on, emit, ctxKey, markRead, who, statusOf } from './state.js';
import { menu, popover, closePopover, emojiPicker, confirmBox, modal } from './ui.js';
import { GAMES, STATUS_LABEL } from './activities.js';
import { profileCard, rulesToast, toggleMembers, membersVisible, watchProfile, go, jumpToKey } from './main.js';
import * as Dock from './dock.js';
import { ic } from './icons.js';

const MAX_LEN = 2000;
const OLD_RULE_LIMIT = 500;
const PAGE = 60;
const GROUP_MS = 7 * 60 * 1000;

let cur = null;            // {type, id, channelId, name, otherUid}
let unsubMsgs = null, unsubTyping = null;
let messages = [];         // [{id, ref, data}]
let windowSize = PAGE;
let replyTo = null;
let editingId = null;
let readBoundary = 0;
let lastRenderKey = '';
let hasMore = false;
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

export function open(c) {
    const same = cur && cur.type === c.type && cur.id === c.id && cur.channelId === c.channelId;
    if (same) { Object.assign(cur, c); return; } // keep the same object so live listeners stay attached
    close();
    loadDrafts();
    cur = c;
    windowSize = PAGE;
    messages = [];
    replyTo = null; editingId = null;
    const key = ctxKey(c);
    readBoundary = S.read[key] || 0;
    msgsEl().innerHTML = `<div class="msgs-intro"><p>Loading messages…</p></div>`;
    input().placeholder = c.type === 'dm' ? `Message @${c.name}` : `Message #${c.name}`;
    input().value = drafts[key] || '';
    autoSize(); updateCount(); renderReply();
    subscribe();
    subscribeTyping();
    markRead(key, S.lastMsg[key] || Date.now());
    if (matchMedia('(pointer:fine)').matches) setTimeout(() => input().focus(), 30);
}

export function close() {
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
    const q = query(msgsRef(c), orderBy('ts', 'asc'), limitToLast(windowSize + 1));
    unsubMsgs = onSnapshot(q, (snap) => {
        if (cur !== c) return;
        const docs = snap.docs.map(d => ({ id: d.id, ref: d.ref, data: d.data({ serverTimestamps: 'estimate' }) }));
        hasMore = docs.length > windowSize;
        messages = hasMore ? docs.slice(1) : docs;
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
        msgsEl().innerHTML = `<div class="empty-state"><h3>Can't load messages</h3><p>${err.code === 'permission-denied' ? 'You may not have access to this conversation any more.' : 'Check your connection, then reopen this conversation.'}</p></div>`;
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
let loadingOlder = false;
function loadOlder() {
    loadingOlder = true;
    const m = msgsEl();
    const fromBottom = m.scrollHeight - m.scrollTop;
    windowSize += PAGE;
    const c = cur;
    unsubMsgs?.();
    const q = query(msgsRef(c), orderBy('ts', 'asc'), limitToLast(windowSize + 1));
    let first = true;
    unsubMsgs = onSnapshot(q, (snap) => {
        if (cur !== c) return;
        const docs = snap.docs.map(d => ({ id: d.id, ref: d.ref, data: d.data({ serverTimestamps: 'estimate' }) }));
        hasMore = docs.length > windowSize;
        messages = hasMore ? docs.slice(1) : docs;
        const atBottom = !first && nearBottom();
        rerender();
        if (first) { m.scrollTop = m.scrollHeight - fromBottom; first = false; loadingOlder = false; }
        else if (atBottom) scrollToBottom();
    });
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
        photoURL: mem?.photoURL ?? d.senderPhotoURL, profileColor: mem?.profileColor ?? d.senderProfileColor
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
    if (hasMore) html.push(`<button class="btn btn-ghost btn-sm load-older" data-older>Load older messages</button>`);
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

function msgHtml(msg, head) {
    const d = msg.data;
    const p = senderOf(d);
    const t = toMs(d.ts) || Date.now();
    const { html, images, mentionsMe, jumbo } = renderMarkdown(d.text, { nameFor, meUid: S.user.uid });
    const mine = d.senderId === S.user.uid;
    const sd = cur.type === 'server' ? S.serverDocs[cur.id] : null;
    const canDelete = mine || sd?.ownerId === S.user.uid;
    const reply = d.replyTo ? `<div class="m-reply" data-jump="${esc(d.replyTo.msgId || '')}">${avatar(who(d.replyTo.senderId, { name: d.replyTo.senderName }), 16)}<b>${esc(who(d.replyTo.senderId, { name: d.replyTo.senderName }).username)}</b><span>${esc(d.replyTo.text || '')}</span></div>` : '';
    const reactions = Object.entries(d.reactions || {}).filter(([, u]) => u && Object.keys(u).length).map(([em, u]) => {
        const n = Object.keys(u).length;
        const names = Object.keys(u).slice(0, 6).map(nameFor).join(', ');
        return `<button class="react${u[S.user.uid] ? ' mine' : ''}" data-react="${esc(em)}" data-tip="${esc(names)}${n > 6 ? ' and others' : ''}">${esc(em)}<span class="n">${n}</span></button>`;
    }).join('');
    const body = d.kind === 'activity' ? activityCardHtml(d) : `<div class="m-body${jumbo ? ' jumbo' : ''}">${html}${d.editedAt ? '<span class="m-edited" title="' + esc(fmtStamp(d.editedAt)) + '">(edited)</span>' : ''}</div>`;
    const editBox = editingId === msg.id ? `<div class="edit-box"><textarea rows="2" maxlength="${MAX_LEN}">${esc(d.text)}</textarea><div class="edit-hint">Esc to <button data-edit-cancel>cancel</button>, Enter to <button data-edit-save>save</button></div></div>` : '';
    const imgs = images.length && d.kind !== 'activity' ? `<div class="m-images">${images.map(u => `<img src="${esc(u)}" alt="Image from ${esc(p.username)}" loading="lazy" data-img>`).join('')}</div>` : '';
    const cls = ['msg', head ? 'head' : '', mentionsMe && !mine ? 'mentioned' : '', msg.local ? (msg.failed ? 'failed' : 'pending') : ''].join(' ');
    return `<div class="${cls}" data-mid="${msg.id}" ${msg.local ? 'data-local="1"' : ''}>
        ${head ? `<span class="m-av" data-user="${d.senderId}">${avatar(p, 40)}</span>` : `<span class="m-side-time">${fmtTime(t)}</span>`}
        ${head ? `${reply}<div class="m-top"><span class="m-name" data-user="${d.senderId}" style="color:${p.profileColor?.c1 && p.profileColor.type !== 'gradient' ? 'inherit' : 'inherit'}">${esc(p.username)}</span>${sd?.ownerId === d.senderId ? `<span class="owner-crown" title="Server owner">${ic('crown', 14)}</span>` : ''}<span class="m-time" title="${esc(new Date(t).toLocaleString())}">${fmtStamp(t)}</span>${d.pinned ? `<span class="m-time" title="Pinned">${ic('pin', 14)}</span>` : ''}</div>` : reply}
        ${editingId === msg.id ? editBox : body}
        ${imgs}
        ${msg.failed ? `<div class="m-edited" style="color:var(--danger)">Not sent. <button class="link-btn" data-retry="${msg.id}">Try again</button> or <button class="link-btn" data-discard="${msg.id}">delete it</button>.</div>` : ''}
        ${reactions ? `<div class="reactions">${reactions}<button class="react react-add" data-react-add aria-label="Add reaction">${ic('plus', 16)}</button></div>` : ''}
        ${msg.local ? '' : `<div class="m-tools">
            ${QUICK_REACTIONS.slice(0, 3).map(e => `<button data-quick="${e}" aria-label="React ${e}">${e}</button>`).join('')}
            <button data-react-add data-tip="Add reaction" aria-label="Add reaction">${ic('smile', 18)}</button>
            <button data-reply data-tip="Reply" aria-label="Reply">${ic('reply', 18)}</button>
            ${mine && d.kind !== 'activity' ? `<button data-edit data-tip="Edit" aria-label="Edit">${ic('edit', 18)}</button>` : ''}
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
        mine && d.kind !== 'activity' && { label: 'Edit message', onClick: () => startEdit(msg.id) },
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
    replyTo = { msgId: msg.id, senderId: msg.data.senderId, senderName: senderOf(msg.data).username, text: String(msg.data.text || '').slice(0, 100) };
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
        const last = [...messages].reverse().find(m => m.data.senderId === S.user.uid && m.data.kind !== 'activity');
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
        notifyMentions(stored, target);
    } catch (e) {
        console.warn('send', e);
        const p = pending.get(nonce);
        if (p) { p.failed = true; }
        if (e.code === 'permission-denied' && stored.length > OLD_RULE_LIMIT) toast(`Long messages need the updated Firebase rules. Until then, keep it under ${OLD_RULE_LIMIT} characters.`, 'error');
        else if (e.code === 'permission-denied') toast('You do not have permission to post here.', 'error');
        else toast('Message not sent. Check your connection.', 'error');
        if (target === cur) { if (usedReply) replyTo = usedReply; rerender(true); }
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
    if (!cur) { Dock.openActivity('dutch', { host: true }); return; }
    const node = el(`<div class="menu" style="width:300px;padding:10px"><div style="font-size:12px;color:var(--faint);font-weight:600;margin:0 4px 8px">Start a game here. An invite is posted so others can join.</div>
        ${Object.values(GAMES).map(g => `<button class="game-mini" data-g="${g.id}" style="margin-bottom:6px"><img src="${g.icon}" alt=""><span><b>${g.name}</b><small>${g.players}, ${g.length}</small></span></button>`).join('')}</div>`);
    node.addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (b) { closePopover(); Dock.openActivity(b.dataset.g, { host: true, ctx: cur }); } });
    popover(node, anchor, { side: anchor.id === 'compGame' ? 'top' : 'bottom', align: anchor.id === 'compGame' ? 'start' : 'end' });
}

function sidePanel(anchor, title, bodyHtml) {
    const node = el(`<div class="side-panel" data-keep-pop><header><h4>${esc(title)}</h4><button class="icon-btn" aria-label="Close" data-x>${ic('x', 18)}</button></header><div class="sp-body">${bodyHtml}</div></div>`);
    node.querySelector('[data-x]').onclick = closePopover;
    popover(node, anchor, { side: 'bottom', align: 'end' });
    return node;
}

async function pinsPanel(anchor) {
    if (!cur) return;
    const node = sidePanel(anchor, 'Pinned messages', '<p class="sp-empty">Loading…</p>');
    try {
        const snap = await getDocs(query(msgsRef(), where('pinned', '==', true)));
        const items = snap.docs.map(d => ({ id: d.id, ref: d.ref, data: d.data() })).sort((a, b) => toMs(b.data.ts) - toMs(a.data.ts));
        node.querySelector('.sp-body').innerHTML = items.length ? items.map(m => {
            const p = senderOf(m.data);
            return `<div class="sp-item" data-go="${m.id}"><div class="sp-top">${avatar(p, 20)}<b>${esc(p.username)}</b><small>${fmtStamp(m.data.ts)}</small></div><div class="sp-text">${renderMarkdown(m.data.text, { nameFor, meUid: S.user.uid }).html}</div></div>`;
        }).join('') : `<p class="sp-empty">Nothing is pinned yet. Open the ⋯ menu on a message and choose Pin message.</p>`;
        node.querySelector('.sp-body').addEventListener('click', e => { const it = e.target.closest('[data-go]'); if (it) { closePopover(); jumpTo(it.dataset.go); } });
    } catch (e) { node.querySelector('.sp-body').innerHTML = `<p class="sp-empty">Could not load pins.</p>`; }
}

async function searchPanel(term, anchor) {
    const node = sidePanel(anchor, `Results for "${term}"`, '<p class="sp-empty">Searching…</p>');
    try {
        const snap = await getDocs(query(msgsRef(), orderBy('ts', 'asc'), limitToLast(500)));
        const t = term.toLowerCase();
        const fromM = /from:(\S+)/i.exec(term);
        const words = term.replace(/from:\S+/i, '').trim().toLowerCase();
        const items = snap.docs.map(d => ({ id: d.id, data: d.data() })).filter(m => {
            if (fromM && !senderOf(m.data).username.toLowerCase().startsWith(fromM[1].toLowerCase())) return false;
            return !words || String(m.data.text || '').toLowerCase().includes(words);
        }).reverse().slice(0, 50);
        node.querySelector('.sp-body').innerHTML = items.length ? `<p class="hint" style="margin:4px 6px 8px">${items.length} result${items.length === 1 ? '' : 's'} in the latest 500 messages. Tip: from:name filters by sender.</p>` + items.map(m => {
            const p = senderOf(m.data);
            return `<div class="sp-item" data-go="${m.id}"><div class="sp-top">${avatar(p, 20)}<b>${esc(p.username)}</b><small>${fmtStamp(m.data.ts)}</small></div><div class="sp-text">${renderMarkdown(m.data.text, { nameFor, meUid: S.user.uid }).html}</div></div>`;
        }).join('') : `<p class="sp-empty">No messages match "${esc(t)}". Try fewer words.</p>`;
        node.querySelector('.sp-body').addEventListener('click', e => {
            const it = e.target.closest('[data-go]');
            if (!it) return;
            closePopover();
            if (messages.some(m => m.id === it.dataset.go)) jumpTo(it.dataset.go);
            else { windowSize = 500; subscribe(); setTimeout(() => jumpTo(it.dataset.go), 600); }
        });
    } catch (e) { node.querySelector('.sp-body').innerHTML = `<p class="sp-empty">Search failed. Try again.</p>`; }
}

function inboxPanel(anchor) {
    const items = S.inbox || [];
    const node = sidePanel(anchor, 'Mentions', items.length ? items.map(it => `<div class="sp-item" data-k="${esc(it.k)}"><div class="sp-top"><b>${esc(it.fromName)}</b><small>${esc(it.n)}, ${fmtStamp(it.t)}</small>${it.t > (S.read[it.k] || 0) ? '<span class="count" style="margin-left:auto;background:var(--danger);color:#fff;border-radius:8px;padding:0 6px;font-size:11px">New</span>' : ''}</div><div class="sp-text">${esc(it.text)}</div><button class="icon-btn sp-x" data-del="${esc(it.id)}" aria-label="Remove">${ic('x', 16)}</button></div>`).join('')
        : `<p class="sp-empty">No mentions yet. When someone @mentions you, it shows up here.</p>`);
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
