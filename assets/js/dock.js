// Activities: the game panel docked beside the chat, game lounges and
// the game library.
import { rtdb, ref, set, update, remove, onValue, onDisconnect } from './firebase.js';
import { esc, $, avatar, toast, blip, copyText, nameHtml } from './util.js';
import { S, on, emit, who } from './state.js';
import { promptBox } from './ui.js';
import { GAMES, gameUrl, standaloneUrl, STATUS_LABEL } from './activities.js';
import * as Chat from './chat.js';
import { recordCompletedGame } from './cosmetics.js';
import { refreshPresence, go, profileCard } from './main.js';
import { ic } from './icons.js';

const appEl = () => $('#app');
let postedFor = null;   // room code we already posted an invite for

export function init() {
    addEventListener('message', onGameMessage);
    $('#dockClose').addEventListener('click', () => closeActivity());
    $('#dockExpand').addEventListener('click', () => {
        const on2 = !appEl().classList.contains('dock-focus');
        setFocus(on2);
        try { localStorage.setItem('hub.gameFocus', on2 ? '1' : '0'); } catch {}
    });
    $('#dockPop').addEventListener('click', () => {
        if (!S.activity) return;
        const url = standaloneUrl(S.activity.game, { join: S.activity.code });
        open(url, '_blank', 'noopener');
        closeActivity(true);
    });
    $('#dockShare').addEventListener('click', shareInvite);
    initGrip();
    // Going to a server or Home from the rail brings the chat back beside the game.
    $('.rail').addEventListener('click', (e) => { if (e.target.closest('.rail-btn') && appEl().classList.contains('dock-focus')) setFocus(false); });
    addEventListener('beforeunload', (e) => {
        if (S.activity?.status === 'playing') { e.preventDefault(); e.returnValue = ''; }
    });
}

// Games fill the window when they open, so the table is as big as it can be.
// "Show chat" puts the chat back beside the game, and that choice is remembered.
function setFocus(on2) {
    appEl().classList.toggle('dock-focus', on2);
    const b = $('#dockExpand');
    b.dataset.tip = on2 ? 'Show chat' : 'Focus game';
    b.setAttribute('aria-label', b.dataset.tip);
}
function wantsFocus() { try { return localStorage.getItem('hub.gameFocus') !== '0'; } catch { return true; } }

function currentChatTarget() {
    const c = S.ctx;
    if (c?.type === 'dm') {
        const d = S.dms[c.id];
        return d ? { type: 'dm', id: c.id, otherUid: d.otherUid, name: who(d.otherUid, { name: d.otherName }).username } : null;
    }
    if (c?.type === 'server' && c.channelId && (S.channels[c.channelId]?.type || 'text') === 'text') {
        return { type: 'server', id: c.id, channelId: c.channelId, name: S.channels[c.channelId].name };
    }
    return null;
}

export function openActivity(game, { join = null, host = false, ctx = null } = {}) {
    const g = GAMES[game];
    if (!g) return;
    if (S.activity && S.activity.code && S.activity.code === join) { showDock(); return; }
    if (S.activity && S.activity.status === 'playing' && !confirm(`Leave your current ${GAMES[S.activity.game].name} game?`)) return;
    clearLoungeAct();
    S.activity = {
        game, code: join || null, joinedCode: join || null, status: join ? 'lobby' : null, host: !!host && !join,
        ctx: ctx || (S.lounge ? null : currentChatTarget()),
        lounge: S.lounge ? { ...S.lounge } : null
    };
    postedFor = join || null;
    const frame = $('#dockFrame');
    frame.src = gameUrl(game, { join, host: host && !join });
    $('#dockGame').innerHTML = `<img src="${g.icon}" alt="" width="22" height="22" style="border-radius:6px"> ${esc(g.name)}`;
    renderDockRoom();
    showDock();
    setFocus(wantsFocus());
    emit('activity');
    if (S.lounge) setLoungePerson();
}

export function showDock() {
    $('#dock').hidden = false;
    appEl().classList.add('dock-open');
    $('#members').hidden = true;
}

export function closeActivity(silent) {
    if (!S.activity) { hideDock(); return; }
    clearLoungeAct();
    $('#dockFrame').src = 'about:blank';
    S.activity = null;
    postedFor = null;
    hideDock();
    emit('activity');
    if (S.lounge) setLoungePerson();
    if (!silent && S.prefs.sound) blip('leave');
}

function hideDock() {
    $('#dock').hidden = true;
    appEl().classList.remove('dock-open', 'dock-focus');
    if (S.ctx?.type === 'server' && !S.prefs.hideMembers && innerWidth > 1180) $('#members').hidden = false;
}

function renderDockRoom() {
    const a = S.activity;
    if (!a) return;
    $('#dockRoom').innerHTML = a.code ? `Room <span class="code">${esc(a.code)}</span>, ${esc(STATUS_LABEL[a.status] || 'Lobby')}${a.players ? `, ${a.players} playing` : ''}` : 'Setting up…';
    $('#dockShare').hidden = !a.code;
}

function onGameMessage(e) {
    if (e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.source !== 'gamehub-activity' || !S.activity) return;
    if (e.source !== $('#dockFrame').contentWindow) return;
    const a = S.activity;
    if (d.type === 'room') {
        const codeChanged = d.code && d.code !== a.code;
        const wasPlaying = a.status === 'playing' || a.questGameStarted;
        a.code = d.code || a.code;
        a.status = d.status || a.status || 'lobby';
        if (a.status === 'playing') a.questGameStarted = true;
        if (a.game === 'diceup' && a.status === 'finished' && wasPlaying && !a.questGameRecorded) {
            a.questGameRecorded = true;
            recordCompletedGame(S.user?.uid, a.game);
        }
        if (codeChanged && a.code !== a.joinedCode) a.host = true;
        if (a.code && postedFor !== a.code && a.host && !S.prefs.noAutoInvite) {
            postedFor = a.code;
            if (a.ctx) Chat.postActivity(a.ctx, a.game, a.code);
        }
        renderDockRoom();
        emit('activity');
        syncLoungeAct();
    } else if (d.type === 'quest-complete') {
        if (a.game === 'dutch' && d.game === 'dutch' && d.completionKey) {
            recordCompletedGame(S.user?.uid, 'dutch', d.completionKey);
        }
    } else if (d.type === 'players') {
        a.players = d.count;
        renderDockRoom();
        syncLoungeAct();
    } else if (d.type === 'left') {
        clearLoungeAct();
        a.code = null; a.status = null; a.host = false; postedFor = null;
        renderDockRoom();
        emit('activity');
    } else if (d.type === 'close') {
        closeActivity();
    }
}

async function shareInvite() {
    const a = S.activity;
    if (!a?.code) return;
    const target = currentChatTarget() || a.ctx;
    if (target) {
        await Chat.postActivity(target, a.game, a.code);
        toast(`Invite posted in ${target.type === 'dm' ? target.name : '#' + target.name}.`, 'success');
    } else {
        const ok = await copyText(standaloneUrl(a.game, { join: a.code }));
        toast(ok ? 'Invite link copied. Open a channel or DM to post a Join card instead.' : `Room code: ${a.code}`);
    }
}

function initGrip() {
    const grip = $('#dockGrip');
    let startX = 0, startW = 0;
    const move = (e) => {
        const w = Math.max(520, Math.min(innerWidth * 0.75, startW + (startX - e.clientX)));
        document.documentElement.style.setProperty('--dock-w', `${w}px`);
    };
    const up = () => {
        grip.classList.remove('dragging');
        appEl().classList.remove('dragging-dock');
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        try { localStorage.setItem('hub.dockW', getComputedStyle(document.documentElement).getPropertyValue('--dock-w')); } catch {}
    };
    grip.addEventListener('pointerdown', (e) => {
        startX = e.clientX;
        startW = $('#dock').offsetWidth;
        grip.classList.add('dragging');
        appEl().classList.add('dragging-dock');
        addEventListener('pointermove', move);
        addEventListener('pointerup', up);
    });
    try { const w = localStorage.getItem('hub.dockW'); if (w) document.documentElement.style.setProperty('--dock-w', w.trim()); } catch {}
}

// ─────────────────────────────────────────────────────────────────
// Lounges: lounges/{sid}/{cid}/{uid}, loungeAct/{sid}/{cid}
// ─────────────────────────────────────────────────────────────────
const loungeUnsubs = {};
export function watchServerLounges(sid) {
    if (loungeUnsubs[sid]) return;
    const u1 = onValue(ref(rtdb, `lounges/${sid}`), (s) => {
        const prev = S.lounges[sid] || {};
        S.lounges[sid] = s.val() || {};
        // join/leave sound for my lounge
        if (S.lounge?.serverId === sid && S.prefs.sound) {
            const cid = S.lounge.channelId;
            const a = Object.keys(prev[cid] || {}), b = Object.keys(S.lounges[sid][cid] || {});
            if (b.length > a.length && a.length) blip('join');
            else if (b.length < a.length && b.includes(S.user.uid)) blip('leave');
        }
        emit('lounges');
    }, () => {});
    const u2 = onValue(ref(rtdb, `loungeAct/${sid}`), (s) => {
        S.loungeActs[sid] = s.val() || {};
        emit('lounges');
    }, () => {});
    loungeUnsubs[sid] = () => { u1(); u2(); };
}
export function unwatchServerLounges(sid) {
    loungeUnsubs[sid]?.();
    delete loungeUnsubs[sid];
    delete S.lounges[sid];
    delete S.loungeActs[sid];
}

function personPayload() {
    const me = S.me;
    return {
        name: me.username || 'Player', avatarEmoji: me.avatarEmoji || null,
        profileColor: me.profileColor || null, photoURL: me.photoURL || null,
        ...(S.activity?.code ? { g: S.activity.game } : {}), t: Date.now()
    };
}
function setLoungePerson() {
    if (!S.lounge) return;
    const r = ref(rtdb, `lounges/${S.lounge.serverId}/${S.lounge.channelId}/${S.user.uid}`);
    set(r, personPayload()).catch(() => {});
}

export function enterLounge(sid, cid) {
    if (S.lounge?.serverId === sid && S.lounge?.channelId === cid) return;
    leaveLounge(true);
    S.lounge = { serverId: sid, channelId: cid };
    const r = ref(rtdb, `lounges/${sid}/${cid}/${S.user.uid}`);
    onDisconnect(r).remove().then(() => set(r, personPayload())).catch(err => {
        console.warn('lounge', err);
        toast('Could not join the lounge. The Realtime Database rules may need the update in database.rules.json.', 'error');
    });
    renderLoungeBar();
    if (S.prefs.sound) blip('join');
}

export function leaveLounge(quiet) {
    if (!S.lounge) return;
    const { serverId, channelId } = S.lounge;
    const r = ref(rtdb, `lounges/${serverId}/${channelId}/${S.user.uid}`);
    remove(r).catch(() => {});
    onDisconnect(r).cancel?.();
    S.lounge = null;
    renderLoungeBar();
    if (!quiet && S.prefs.sound) blip('leave');
    emit('lounges');
}

function syncLoungeAct() {
    const a = S.activity;
    if (!a?.lounge || !a.code || !a.host) { if (S.lounge) setLoungePerson(); return; }
    const r = ref(rtdb, `loungeAct/${a.lounge.serverId}/${a.lounge.channelId}`);
    set(r, { g: a.game, c: a.code, st: a.status || 'lobby', host: S.user.uid, hostName: S.me.username || 'Player', n: a.players || 1, t: Date.now() }).catch(() => {});
    onDisconnect(r).remove().catch(() => {});
    setLoungePerson();
}
function clearLoungeAct() {
    const a = S.activity;
    if (a?.lounge && a.host) remove(ref(rtdb, `loungeAct/${a.lounge.serverId}/${a.lounge.channelId}`)).catch(() => {});
}

function renderLoungeBar() {
    const bar = $('#loungeBar');
    if (!S.lounge) { bar.hidden = true; return; }
    const ch = S.ctx?.type === 'server' && S.ctx.id === S.lounge.serverId ? S.channels[S.lounge.channelId] : null;
    const sname = S.serverDocs[S.lounge.serverId]?.name || S.servers[S.lounge.serverId]?.name || '';
    bar.hidden = false;
    bar.innerHTML = `<div class="lb-text"><div class="lb-state"><span class="signal"><i></i><i></i><i></i></span>In a lounge</div><div class="lb-where" id="lbWhere">${esc(ch?.name || 'Game lounge')} / ${esc(sname)}</div></div>
        <button class="icon-btn" id="lbGame" data-tip="Start a game" aria-label="Start a game" style="color:var(--online)">${ic('gamepad', 20)}</button>
        <button class="icon-btn danger" id="lbLeave" data-tip="Leave lounge" aria-label="Leave lounge">${ic('leave', 18)}</button>`;
    $('#lbWhere').onclick = () => go({ type: 'server', id: S.lounge.serverId, channelId: S.lounge.channelId });
    $('#lbLeave').onclick = () => leaveLounge();
    $('#lbGame').onclick = () => go({ type: 'server', id: S.lounge.serverId, channelId: S.lounge.channelId });
}
on('lounges', renderLoungeBar);

export function renderLoungeView(host, sid, cid) {
    const ch = S.channels[cid] || {};
    const people = S.lounges[sid]?.[cid] || {};
    const act = S.loungeActs[sid]?.[cid];
    const inside = S.lounge?.serverId === sid && S.lounge?.channelId === cid;
    const ids = Object.keys(people);
    const g = act ? GAMES[act.g] : null;
    const mineAct = act && S.activity?.code === act.c;
    host.innerHTML = `<div class="lounge">
        <div class="lounge-hero">
            <h2>${esc(ch.name || 'Game lounge')}</h2>
            <p>${ids.length ? `${ids.length} ${ids.length === 1 ? 'person is' : 'people are'} hanging out here.` : 'Nobody is here yet. Join and start a game, friends can jump in from the server.'}</p>
        </div>
        ${ids.length ? `<div class="lounge-tiles">${ids.map(uid => {
            const p = who(uid, people[uid]);
            return `<button class="lounge-tile${people[uid].g ? ' playing' : ''}" data-lp="${uid}">${avatar(p, 64)}<span class="lt-name">${esc(p.username)}</span>${people[uid].g ? `<span class="lt-game">${esc(GAMES[people[uid].g]?.name || '')}</span>` : ''}</button>`;
        }).join('')}</div>` : ''}
        ${act ? `<div class="act-card" style="max-width:460px;width:100%"><div class="ac-art" style="background-image:url('${g?.art}')"></div><div class="ac-body"><span class="ac-kicker">${esc(act.hostName)} is hosting</span><span class="ac-title">${esc(g?.name || 'Game')}</span><span class="ac-meta">${esc(STATUS_LABEL[act.st] || 'Lobby')}, room <span class="code">${esc(act.c)}</span></span><div class="ac-row">${mineAct ? '<button class="btn btn-ghost btn-sm" data-l-open>Open game</button>' : `<button class="btn btn-brass btn-sm" data-l-join>${act.st === 'lobby' ? 'Join game' : 'Try to join'}</button>`}</div></div></div>` : ''}
        <div class="lounge-acts">
            ${inside ? `<button class="btn btn-ghost" data-l-leave>Leave lounge</button>` : `<button class="btn btn-primary" data-l-enter>Join lounge</button>`}
        </div>
        ${!act ? `<div class="lounge-games">${Object.values(GAMES).map(gg => `<button class="game-mini" data-l-start="${gg.id}"><img src="${gg.icon}" alt=""><span><b>Start ${esc(gg.name)}</b><small>${gg.players}</small></span></button>`).join('')}</div>` : ''}
    </div>`;
    host.onclick = (e) => {
        if (e.target.closest('[data-l-enter]')) { enterLounge(sid, cid); emit('lounges'); return; }
        if (e.target.closest('[data-l-leave]')) { leaveLounge(); return; }
        if (e.target.closest('[data-l-open]')) { showDock(); return; }
        if (e.target.closest('[data-l-join]')) { if (!inside) enterLounge(sid, cid); openActivity(act.g, { join: act.c }); return; }
        const st = e.target.closest('[data-l-start]');
        if (st) { if (!inside) enterLounge(sid, cid); openActivity(st.dataset.lStart, { host: true }); return; }
        const lp = e.target.closest('[data-lp]');
        if (lp) profileCard(lp.dataset.lp, lp);
    };
}

// ─────────────────────────────────────────────────────────────────
// Game library
// ─────────────────────────────────────────────────────────────────
export function renderLibrary(host) {
    const friendsPlaying = Object.entries(S.friends).filter(([uid, f]) => f.state === 'friends' && S.presence[uid]?.act);
    const SHOP_LINK = { dutch: 'Card backs for Dutch', diceup: 'Dice for DiceUp' };
    host.innerHTML = `<div class="lib gl">
        <header class="gl-head"><h2>Game library</h2><p>Host a game and your friends get a join card, or type a room code to join.</p></header>
        <div class="gl-list">${Object.values(GAMES).map(g => {
            const here = friendsPlaying.filter(([uid]) => S.presence[uid].act.g === g.id);
            const faces = here.slice(0, 4).map(([uid, f]) => avatar(who(uid, { name: f.name }), 24)).join('');
            return `<article class="gl-game">
                <div class="gl-art" style="background-image:url('${g.art}')"></div>
                <div class="gl-body">
                    <div class="gl-title"><img src="${g.icon}" alt=""><h3>${esc(g.name)}</h3></div>
                    <p>${esc(g.blurb)}</p>
                    <dl class="gl-facts"><div><dt>Players</dt><dd>${esc(g.players.replace(' players', ''))}</dd></div><div><dt>Game length</dt><dd>${esc(g.length)}</dd></div></dl>
                    ${here.length ? `<div class="gl-live"><span class="gl-faces">${faces}</span>${here.length === 1 ? `${esc(who(here[0][0], { name: here[0][1].name }).username)} is playing` : `${here.length} friends are playing`}</div>` : ''}
                    <div class="gl-acts"><button class="btn btn-primary" data-lib-host="${g.id}">Host a game</button><button class="btn btn-ghost" data-lib-join="${g.id}">Join with code</button><a class="gl-shop" href="#/shop">${SHOP_LINK[g.id] || 'Shop'}</a></div>
                </div>
            </article>`;
        }).join('')}</div>
        ${friendsPlaying.length ? `<section class="gl-friends"><h3>Friends playing now</h3>${friendsPlaying.map(([uid, f]) => {
            const p = who(uid, { name: f.name }); const a = S.presence[uid].act;
            return `<div class="gl-friend"><span class="av-wrap">${avatar(p, 32)}</span><div class="gl-friend-text"><b>${nameHtml(p)}</b><small>${esc(GAMES[a.g]?.name || 'Game')}, ${esc((STATUS_LABEL[a.st] || '').toLowerCase())}</small></div>${a.st === 'lobby' ? `<button class="btn btn-primary btn-sm" data-lib-joinf="${esc(a.c)}" data-g="${esc(a.g)}">Join</button>` : ''}</div>`;
        }).join('')}</section>` : ''}
    </div>`;
    host.onclick = async (e) => {
        const h = e.target.closest('[data-lib-host]');
        if (h) { openActivity(h.dataset.libHost, { host: true }); return; }
        const j = e.target.closest('[data-lib-join]');
        if (j) {
            const code = await promptBox({ title: `Join a ${GAMES[j.dataset.libJoin].name} room`, label: 'Room code', placeholder: 'ABCD', confirm: 'Join room', max: 12 });
            if (code) openActivity(j.dataset.libJoin, { join: code.toUpperCase() });
            return;
        }
        const jf = e.target.closest('[data-lib-joinf]');
        if (jf) openActivity(jf.dataset.g, { join: jf.dataset.libJoinf });
    };
}
on('activity', () => { if (S.ctx?.type === 'library') renderLibrary($('#viewEmpty')); });
