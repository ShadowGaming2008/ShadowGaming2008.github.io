// Activities: the game panel docked beside the chat, game lounges and
// the game library.
import { rtdb, ref, remove, onValue } from './firebase.js';
import { keepLive, refreshLive, dropLive, isFresh, watchLive } from './live.js';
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
    fitDock();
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
    fitDock();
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
    appEl().classList.remove('dock-open', 'dock-focus', 'dock-tight', 'dock-over', 'side-open');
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
        if (a.status === 'playing') { a.questGameStarted = true; a.questGameRecorded = false; }
        if (a.game !== 'dutch' && a.status === 'finished' && wasPlaying && !a.questGameRecorded) {
            a.questGameRecorded = true; a.questGameStarted = false;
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

// How wide the game is beside the chat. The chat always keeps MIN_CHAT. When the
// game needs more than that leaves, the channel list folds into a drawer
// (dock-tight), and on very narrow windows the game lies over the chat (dock-over).
const MIN_GAME = 520, MIN_CHAT = 340, RAIL = 72, SIDE = 240;
let wantedW = 0;        // what the player dragged it to, 0 = let the hub decide
const roomFor = (withSide) => innerWidth - RAIL - (withSide ? SIDE : 0) - MIN_CHAT;
function fitDock() {
    const widest = roomFor(false);
    const over = widest < MIN_GAME;
    const natural = Math.max(MIN_GAME, Math.min(innerWidth * 0.56, roomFor(true)));
    const w = Math.round(over ? Math.min(innerWidth - RAIL, 680) : Math.max(MIN_GAME, Math.min(wantedW || natural, widest)));
    document.documentElement.style.setProperty('--dock-w', `${w}px`);
    const beside = appEl().classList.contains('dock-open') && !appEl().classList.contains('dock-focus');
    const tight = beside && (over || w > roomFor(true));
    appEl().classList.toggle('dock-tight', tight);
    appEl().classList.toggle('dock-over', beside && over);
    if (!tight && innerWidth > 760) appEl().classList.remove('side-open');
    const grip = $('#dockGrip');
    grip.setAttribute('aria-valuemin', MIN_GAME);
    grip.setAttribute('aria-valuemax', Math.max(MIN_GAME, widest));
    grip.setAttribute('aria-valuenow', w);
    return w;
}
function rememberW(w) {
    wantedW = w;
    try { if (w) localStorage.setItem('hub.gameW', String(w)); else localStorage.removeItem('hub.gameW'); } catch {}
}

function initGrip() {
    const grip = $('#dockGrip');
    let from = null;    // { x, w, id } while dragging
    const end = () => {
        if (!from) return;
        from = null;
        appEl().classList.remove('dragging-dock');
        rememberW($('#dock').offsetWidth);
    };
    grip.addEventListener('pointerdown', (e) => {
        if (from || e.button) return;
        e.preventDefault();
        from = { x: e.clientX, w: $('#dock').offsetWidth, id: e.pointerId };
        // Capture keeps the drag alive over the game, which is its own page.
        grip.setPointerCapture(e.pointerId);
        appEl().classList.add('dragging-dock');
    });
    grip.addEventListener('pointermove', (e) => {
        if (!from || e.pointerId !== from.id) return;
        wantedW = Math.max(MIN_GAME, from.w + from.x - e.clientX);
        fitDock();
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => grip.addEventListener(n, end));
    grip.addEventListener('dblclick', () => { rememberW(0); fitDock(); });
    grip.addEventListener('keydown', (e) => {
        const step = { ArrowLeft: 40, ArrowRight: -40 }[e.key];
        if (!step) return;
        e.preventDefault();
        wantedW = Math.max(MIN_GAME, $('#dock').offsetWidth + step);
        rememberW(fitDock());
    });
    try { wantedW = Math.max(0, parseInt(localStorage.getItem('hub.gameW'), 10) || 0); localStorage.removeItem('hub.dockW'); } catch {}
    addEventListener('resize', fitDock);
    fitDock();
}

// ─────────────────────────────────────────────────────────────────
// Lounges: lounges/{sid}/{cid}/{uid}, loungeAct/{sid}/{cid}
// ─────────────────────────────────────────────────────────────────
// Voice channels use the same list, under lounges/{sid}/v_{channelId}.
const loungeUnsubs = {};
const rawLounges = {}, rawActs = {};
const withoutTime = (o) => JSON.stringify(o, (k, v) => (k === 't' ? undefined : v));

// Only people whose tab is still beating count. Returns true when that changed.
function sweep(sid) {
    const people = {}, acts = {};
    for (const [cid, all] of Object.entries(rawLounges[sid] || {})) {
        const here = Object.entries(all || {}).filter(([uid, p]) => isFresh(p) || (uid === S.user?.uid && S.lounge?.serverId === sid && S.lounge.channelId === cid));
        if (here.length) people[cid] = Object.fromEntries(here);
    }
    for (const [cid, act] of Object.entries(rawActs[sid] || {})) if (isFresh(act) && act.c) acts[cid] = act;
    const changed = withoutTime([people, acts]) !== withoutTime([S.lounges[sid] || {}, S.loungeActs[sid] || {}]);
    S.lounges[sid] = people;
    S.loungeActs[sid] = acts;
    return changed;
}
setInterval(() => { if (Object.keys(loungeUnsubs).map(sweep).some(Boolean)) emit('lounges'); }, 20_000);

export function watchServerLounges(sid) {
    if (loungeUnsubs[sid]) return;
    watchLive();
    let first = true;
    const u1 = onValue(ref(rtdb, `lounges/${sid}`), (s) => {
        const prev = S.lounges[sid] || {};
        rawLounges[sid] = s.val() || {};
        // An entry of mine that stopped beating was left behind by a closed tab.
        if (first) {
            first = false;
            for (const [cid, all] of Object.entries(rawLounges[sid])) {
                const mine = all?.[S.user.uid];
                if (mine && !isFresh(mine)) remove(ref(rtdb, `lounges/${sid}/${cid}/${S.user.uid}`)).catch(() => {});
            }
        }
        if (!sweep(sid)) return;
        if (S.lounge?.serverId === sid && S.prefs.sound) {
            const cid = S.lounge.channelId;
            const a = Object.keys(prev[cid] || {}), b = Object.keys(S.lounges[sid][cid] || {});
            if (b.length > a.length && a.length) blip('join');
            else if (b.length < a.length && b.includes(S.user.uid)) blip('leave');
        }
        emit('lounges');
    }, () => {});
    const u2 = onValue(ref(rtdb, `loungeAct/${sid}`), (s) => {
        const before = rawActs[sid] && S.loungeActs[sid];   // nothing to compare with the first time
        rawActs[sid] = s.val() || {};
        if (!sweep(sid)) return;
        if (before) for (const [cid, act] of Object.entries(S.loungeActs[sid])) {
            if (act.c !== before[cid]?.c && act.host !== S.user.uid) emit('lounge-game', { sid, cid, act });
        }
        emit('lounges');
    }, () => {});
    loungeUnsubs[sid] = () => { u1(); u2(); };
}
export function unwatchServerLounges(sid) {
    loungeUnsubs[sid]?.();
    for (const o of [loungeUnsubs, rawLounges, rawActs, S.lounges, S.loungeActs]) delete o[sid];
}

function personPayload() {
    const me = S.me;
    return {
        name: me.username || 'Player', avatarEmoji: me.avatarEmoji || null,
        profileColor: me.profileColor || null, photoURL: me.photoURL || null,
        ...(S.activity?.code ? { g: S.activity.game } : {})
    };
}
const loungePath = (l) => `lounges/${l.serverId}/${l.channelId}/${S.user.uid}`;
function setLoungePerson() {
    if (S.lounge) refreshLive(loungePath(S.lounge)).catch(() => {});
}

export function enterLounge(sid, cid) {
    if (S.lounge?.serverId === sid && S.lounge?.channelId === cid) return;
    leaveLounge(true);
    S.lounge = { serverId: sid, channelId: cid };
    keepLive(loungePath(S.lounge), personPayload).catch(err => {
        console.warn('lounge', err);
        toast('Could not join the lounge. Check your connection and try again.', 'error');
    });
    renderLoungeBar();
    if (S.prefs.sound) blip('join');
}

export function leaveLounge(quiet) {
    if (!S.lounge) return;
    dropLive(loungePath(S.lounge));
    S.lounge = null;
    renderLoungeBar();
    if (!quiet && S.prefs.sound) blip('leave');
    emit('lounges');
}

const actPath = (l) => `loungeAct/${l.serverId}/${l.channelId}`;
function syncLoungeAct() {
    const a = S.activity;
    if (a?.lounge && a.code && a.host) {
        keepLive(actPath(a.lounge), () => ({ g: a.game, c: a.code, st: a.status || 'lobby', host: S.user.uid, hostName: S.me.username || 'Player', n: a.players || 1 })).catch(() => {});
    }
    setLoungePerson();
}
function clearLoungeAct() {
    const a = S.activity;
    if (a?.lounge && a.host) dropLive(actPath(a.lounge));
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

// The lounge is a row of seats: whoever is here, then an empty one for you.
let seatsBefore = { key: '', ids: [] };
export function renderLoungeView(host, sid, cid) {
    const people = S.lounges[sid]?.[cid] || {};
    const act = S.loungeActs[sid]?.[cid];
    const inside = S.lounge?.serverId === sid && S.lounge?.channelId === cid;
    const ids = Object.keys(people).sort((a, b) => (b === S.user.uid) - (a === S.user.uid));
    const g = act ? GAMES[act.g] : null;
    const mineAct = act && S.activity?.code === act.c;
    const key = `${sid}/${cid}`;
    const isNew = (uid) => seatsBefore.key === key && !seatsBefore.ids.includes(uid);
    const others = ids.filter(id => id !== S.user.uid).length;
    const line = inside ? (others ? `You and ${others} other${others === 1 ? '' : 's'}` : 'Only you so far')
        : ids.length ? `${ids.length} ${ids.length === 1 ? 'person' : 'people'} here` : 'Nobody is here yet';
    host.innerHTML = `<div class="lounge-page"><div class="lounge-in">
        <section class="lg-room">
            <div class="lg-seats">
                ${ids.map(uid => {
                    const p = who(uid, people[uid]), playing = GAMES[people[uid].g]?.name;
                    return `<button class="lg-seat${isNew(uid) ? ' is-new' : ''}" data-lp="${esc(uid)}" aria-label="${esc(p.username)}${playing ? `, playing ${esc(playing)}` : ''}. Open profile"><span class="lg-face">${avatar(p, 60)}</span><b>${esc(p.username)}</b><small>${playing ? `Playing ${esc(playing)}` : 'Hanging out'}</small></button>`;
                }).join('')}
                ${inside ? '' : `<button class="lg-seat lg-free" data-l-enter><span class="lg-face">${ic('plus', 24)}</span><b>Take a seat</b></button>`}
            </div>
            <div class="lg-foot"><span>${line}</span>${inside ? `<button class="btn btn-ghost btn-sm" data-l-voice>${ic('sound', 16)} Talk</button><button class="btn btn-ghost btn-sm" data-l-leave>${ic('leave', 16)} Leave</button>` : '<button class="btn btn-primary btn-sm" data-l-enter>Join lounge</button>'}</div>
        </section>
        ${act && g ? `<section class="lg-now">
            <div class="lg-now-art" style="background-image:url('${g.art}')"></div>
            <div class="lg-now-text"><h3>${esc(g.name)}</h3><p>${esc(act.hostName)} is hosting. ${act.st === 'lobby' ? 'Waiting for players.' : esc(STATUS_LABEL[act.st] || '') + '.'}</p><p class="lg-code">Room <b>${esc(act.c)}</b>${act.n > 1 ? `, ${act.n} players` : ''}</p></div>
            ${act.st === 'lobby' ? '<span class="lg-radar" aria-hidden="true"></span>' : ''}${mineAct ? '<button class="btn btn-ghost" data-l-open>Open game</button>' : `<button class="btn btn-ok" data-l-join>${act.st === 'lobby' ? 'Join game' : 'Try to join'}</button>`}
        </section>` : ''}
        <section class="lg-games"><h3>${act ? 'Start something else' : 'Start a game'}</h3>
            <div class="lg-grid">${Object.values(GAMES).map(gg => `<button class="lg-game" data-l-start="${gg.id}" aria-label="Start ${esc(gg.name)}"><span class="lg-art"><img src="${gg.art}" alt="" loading="lazy"></span><span class="lg-cap"><b>${esc(gg.name)}</b><small>${esc(gg.players)}</small></span></button>`).join('')}</div>
        </section>
    </div></div>`;
    seatsBefore = { key, ids };
    host.onclick = (e) => {
        if (e.target.closest('[data-l-enter]')) { enterLounge(sid, cid); emit('lounges'); return; }
        if (e.target.closest('[data-l-leave]')) { leaveLounge(); return; }
        if (e.target.closest('[data-l-voice]')) { go({ type: 'server', id: sid, channelId: '__voice__' }); return; }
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
let shownGame = 0;
const CF_ARROW = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
export function renderLibrary(host) {
    const friendsPlaying = Object.entries(S.friends).filter(([uid, f]) => f.state === 'friends' && S.presence[uid]?.act);
    const SHOP_LINK = { dutch: 'Card backs for Dutch', diceup: 'Dice for DiceUp' };
    const games = Object.values(GAMES);
    const info = (g) => {
        const here = friendsPlaying.filter(([uid]) => S.presence[uid].act.g === g.id);
        return `<div class="gl-title"><img src="${g.icon}" alt=""><h3>${esc(g.name)}</h3></div>
            <p>${esc(g.blurb)}</p>
            <dl class="gl-facts"><div><dt>Players</dt><dd>${esc(g.players.replace(/ players?/, ''))}</dd></div><div><dt>Game length</dt><dd>${esc(g.length)}</dd></div></dl>
            ${here.slice(0, 3).map(([uid, f]) => { const p = who(uid, { name: f.name }), act = S.presence[uid].act, open = act.st === 'lobby'; return `<div class="gl-live">${avatar(p, 24)}<span>${esc(p.username)} is ${open ? 'waiting in a lobby' : 'playing'}</span>${open ? `<button class="btn btn-ok btn-sm" data-lib-joinf="${esc(act.c)}" data-g="${esc(act.g)}">Join</button>` : ''}</div>`; }).join('')}
            <div class="gl-acts"><button class="btn btn-primary" data-lib-host="${g.id}">Host a game</button><button class="btn btn-ghost" data-lib-join="${g.id}">Join with code</button>${SHOP_LINK[g.id] ? `<a class="gl-shop" href="#/shop">${SHOP_LINK[g.id]}</a>` : ''}</div>`;
    };
    host.innerHTML = `<div class="lib gl">
        <h2 class="sr-only">Game library</h2>
        <div class="cf" role="group" aria-label="Games">
            <div class="cf-stage">${games.map((g, i) => `<button class="cf-card" data-cf="${i}" aria-label="${esc(g.name)}" style="background-image:url('${g.art}')"><span class="cf-faces">${friendsPlaying.filter(([uid]) => S.presence[uid].act.g === g.id).slice(0, 4).map(([uid, f]) => avatar(who(uid, { name: f.name }), 26)).join('')}</span></button>`).join('')}
                <button class="cf-nav cf-prev" data-cf-step="-1" aria-label="Previous game">${CF_ARROW}</button><button class="cf-nav cf-next" data-cf-step="1" aria-label="Next game">${CF_ARROW}</button></div>
            <div class="cf-info" aria-live="polite"></div>
        </div>
    </div>`;
    // Covers sit in a row in depth. The one in the middle is the one you read about.
    const turn = (to, fresh) => {
        shownGame = Math.max(0, Math.min(games.length - 1, to));
        host.querySelectorAll('[data-cf]').forEach((c, i) => {
            const off = i - shownGame, side = Math.sign(off);
            c.classList.toggle('is-mid', !off); c.classList.remove('fx-tilt');
            c.style.zIndex = 10 - Math.abs(off); c.tabIndex = off ? -1 : 0;
            c.style.transform = off ? `translateX(${side * (46 + Math.abs(off) * 17)}%) translateZ(${-120 - Math.abs(off) * 60}px) rotateY(${side * -48}deg)` : 'translateX(0%)';
            c._fxRest = c.style.transform;
        });
        host.querySelector('[data-cf-step="-1"]').disabled = !shownGame;
        host.querySelector('[data-cf-step="1"]').disabled = shownGame === games.length - 1;
        const box = host.querySelector('.cf-info');
        box.innerHTML = info(games[shownGame]); box.classList.toggle('is-new', !!fresh);
    };
    turn(shownGame, false);
    const stage = host.querySelector('.cf-stage');
    stage.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); turn(shownGame + d, true); host.querySelector('.cf-card.is-mid').focus(); } };
    let dragX = null;
    stage.onpointerdown = (e) => { dragX = e.clientX; };
    stage.onpointerup = (e) => { const d = dragX === null ? 0 : e.clientX - dragX; dragX = null; if (Math.abs(d) > 40) { stage._dragged = true; turn(shownGame - Math.sign(d), true); setTimeout(() => { stage._dragged = false; }, 0); } };
    host.onclick = async (e) => {
        const arrow = e.target.closest('[data-cf-step]');
        if (arrow) { turn(shownGame + Number(arrow.dataset.cfStep), true); return; }
        const cover = e.target.closest('[data-cf]');
        if (cover) { if (!stage._dragged && Number(cover.dataset.cf) !== shownGame) turn(Number(cover.dataset.cf), true); return; }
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
