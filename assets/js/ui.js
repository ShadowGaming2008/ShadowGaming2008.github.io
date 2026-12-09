// Modals, popovers, menus and tooltips.
import { esc, el, EMOJI_SET } from './util.js';
import { ic, glyph, glyphKey } from './icons.js';

const layer = () => document.getElementById('layer');
let openPop = null;
const modalStack = [];

export function closePopover() {
    if (openPop) {
        const p = openPop;
        openPop = null;
        p.onClose?.();
        p.node.remove();
    }
}

// Places a popover next to an anchor element (or a point) and keeps it on screen.
export function togglePopover(anchor) {
    if (openPop?.anchor === anchor) { closePopover(); return true; }
    return false;
}

function placePopover(p) {
    if (!p || openPop !== p) return;
    const { node, anchor, side, align, gap } = p;
    if (node.classList.contains('side-panel')) {
        node.style.position = 'fixed';
        node.style.left = 'auto';
        node.style.right = '0';
        node.style.top = 'var(--header)';
        node.style.bottom = '0';
        node.style.maxHeight = 'none';
        return;
    }
    if (anchor instanceof Element && !anchor.isConnected) { closePopover(); return; }

    const vw = Math.max(document.documentElement.clientWidth, innerWidth);
    const vh = Math.max(document.documentElement.clientHeight, innerHeight);
    node.style.position = 'fixed';
    node.style.maxWidth = 'calc(100vw - 16px)';
    node.style.maxHeight = node.classList.contains('gif-picker') ? 'min(620px, calc(100dvh - 16px))' : 'calc(100dvh - 16px)';
    node.style.minWidth = '';
    if (node.classList.contains('gif-picker')) node.style.overflowY = 'hidden';
    else if (!node.classList.contains('emoji-pop')) node.style.overflowY = 'auto';
    if (parseFloat(getComputedStyle(node).minWidth) > vw - 16) node.style.minWidth = (vw - 16) + 'px';

    const r = anchor instanceof Element ? anchor.getBoundingClientRect()
        : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
    const w = Math.min(node.offsetWidth, vw - 16);
    const h = Math.min(node.offsetHeight, vh - 16);
    const free = {
        right: vw - r.right - gap - 8,
        left: r.left - gap - 8,
        bottom: vh - r.bottom - gap - 8,
        top: r.top - gap - 8
    };
    let place = side;
    if (side === 'right' && w > free.right && free.left > free.right) place = 'left';
    else if (side === 'left' && w > free.left && free.right > free.left) place = 'right';
    else if (side === 'bottom' && h > free.bottom && free.top > free.bottom) place = 'top';
    else if (side === 'top' && h > free.top && free.bottom > free.top) place = 'bottom';

    let x, y;
    if (place === 'right') { x = r.right + gap; y = align === 'end' ? r.bottom - h : r.top; }
    else if (place === 'left') { x = r.left - w - gap; y = align === 'end' ? r.bottom - h : r.top; }
    else if (place === 'top') { x = align === 'end' ? r.right - w : r.left; y = r.top - h - gap; }
    else { x = align === 'end' ? r.right - w : r.left; y = r.bottom + gap; }
    x = Math.max(8, Math.min(x, vw - w - 8));
    y = Math.max(8, Math.min(y, vh - h - 8));
    node.style.left = x + 'px';
    node.style.top = y + 'px';
}

export function popover(node, anchor, { side = 'right', align = 'start', gap = 8, onClose } = {}) {
    if (togglePopover(anchor)) return null;
    closePopover();
    node.classList.add('popover');
    layer().appendChild(node);
    const p = { node, anchor, side, align, gap, onClose };
    openPop = p;
    placePopover(p);
    return node;
}
document.addEventListener('mousedown', (e) => {
    if (!openPop || openPop.node.contains(e.target) || e.target.closest('[data-keep-pop]')) return;
    if (openPop.anchor instanceof Element && openPop.anchor.contains(e.target)) return;
    closePopover();
}, true);

document.addEventListener('scroll', () => { if (openPop) placePopover(openPop); }, true);
window.addEventListener('resize', () => { if (openPop) placePopover(openPop); });

// items: [{label, icon, danger, sub, onClick} | 'sep']
export function menu(anchor, items, opts = {}) {
    if (togglePopover(anchor)) return null;
    const node = el(`<div class="menu" role="menu" aria-label="${esc(opts.label || 'Actions')}"></div>`);
    items.filter(Boolean).forEach(it => {
        if (it === 'sep') { node.appendChild(el('<hr>')); return; }
        const label = String(it.label || '').toLowerCase();
        const iconName = it.icon || (label.includes('move server up') || label.includes('move server down') ? 'chevron-down' : label.includes('mark as read') ? 'check' : label.includes('mark unread') ? 'eye' : label.includes('edit') ? 'edit' : label.includes('profile') || label.includes('friend') ? 'user' : label.includes('invite') ? 'user-plus' : label.includes('copy') ? 'copy' : label.includes('pin') ? 'pin' : label.includes('mute') ? 'sound-off' : label.includes('leave') || label.includes('sign out') ? 'leave' : label.includes('delete') || label.includes('remove') || it.danger ? 'trash' : label.includes('setting') ? 'gear' : label.includes('search') ? 'search' : label.includes('reply') || label.includes('message') ? 'chat' : 'dots');
        const itemIcon = glyphKey(iconName) ? glyph(iconName, 16) : ic(/^[a-z-]+$/.test(iconName) ? iconName : 'dots', 16);
        const b = el(`<button role="menuitem" class="menu-action${it.danger ? ' danger' : ''}${label.includes('move server up') ? ' menu-action--up' : ''}"${it.disabled ? ' disabled aria-disabled="true"' : ''}><span class="menu-icon" aria-hidden="true">${itemIcon}</span><span class="menu-copy"><span class="menu-label">${esc(it.label)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span></button>`);
        if (it.disabled) { node.appendChild(b); return; }
        b.addEventListener('click', () => { closePopover(); it.onClick?.(); });
        node.appendChild(b);
    });
    popover(node, anchor, { side: opts.side || 'bottom', align: opts.align || 'start' });
    const actions = () => [...node.querySelectorAll('button:not([aria-disabled="true"])')];
    node.addEventListener('keydown', e => {
        const list = actions(), index = list.indexOf(document.activeElement);
        if (e.key === 'Escape') { e.preventDefault(); closePopover(); anchor instanceof HTMLElement && anchor.focus(); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list[(index + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus(); }
        else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); }
        else if (e.key === 'End') { e.preventDefault(); list.at(-1)?.focus(); }
    });
    actions()[0]?.focus();
    return node;
}

export function modal({ title, sub, body = '', foot = '', wide = false, left = false, onClose } = {}) {
    closePopover();
    const back = el(`<div class="modal-back" role="dialog" aria-modal="true">
        <div class="modal${wide ? ' wide' : ''}">
            <div class="modal-head${left ? ' left' : ''}">
                ${title ? `<h2>${esc(title)}</h2>` : ''}
                ${sub ? `<p>${sub}</p>` : ''}
                <button class="icon-btn modal-x" aria-label="Close">${ic('x', 18)}</button>
            </div>
            <div class="modal-body"></div>
            ${foot ? `<div class="modal-foot"></div>` : ''}
        </div>
    </div>`);
    const bodyEl = back.querySelector('.modal-body');
    if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.appendChild(body);
    const footEl = back.querySelector('.modal-foot');
    if (footEl) { if (typeof foot === 'string') footEl.innerHTML = foot; else footEl.appendChild(foot); }
    const api = {
        node: back, body: bodyEl, foot: footEl,
        close() {
            const i = modalStack.indexOf(api);
            if (i >= 0) modalStack.splice(i, 1);
            back.remove();
            onClose?.();
        }
    };
    back.querySelector('.modal-x').addEventListener('click', api.close);
    back.addEventListener('mousedown', (e) => { if (e.target === back) api.close(); });
    layer().appendChild(back);
    modalStack.push(api);
    setTimeout(() => back.querySelector('input, textarea, .btn-primary, .btn-brass')?.focus(), 30);
    return api;
}

export function closeTopModal() {
    const top = modalStack[modalStack.length - 1];
    if (top) { top.close(); return true; }
    return false;
}

export function confirmBox({ title, text, confirm = 'Confirm', danger = false }) {
    return new Promise(resolve => {
        let done = false;
        const m = modal({
            title, sub: esc(text), left: true,
            foot: `<button class="btn btn-ghost" data-a="no">Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-a="yes">${esc(confirm)}</button>`,
            onClose: () => { if (!done) resolve(false); }
        });
        m.node.querySelector('.modal-body').remove();
        m.foot.querySelector('[data-a="no"]').addEventListener('click', () => m.close());
        m.foot.querySelector('[data-a="yes"]').addEventListener('click', () => { done = true; m.close(); resolve(true); });
    });
}

export function promptBox({ title, sub, label, value = '', placeholder = '', confirm = 'Save', max = 100 }) {
    return new Promise(resolve => {
        let done = false;
        const m = modal({
            title, sub, left: true,
            body: `<label class="field"><span>${esc(label)}</span><input maxlength="${max}" value="${esc(value)}" placeholder="${esc(placeholder)}"></label>`,
            foot: `<button class="btn btn-ghost" data-a="no">Cancel</button><button class="btn btn-primary" data-a="yes">${esc(confirm)}</button>`,
            onClose: () => { if (!done) resolve(null); }
        });
        const input = m.body.querySelector('input');
        const ok = () => { done = true; const v = input.value.trim(); m.close(); resolve(v); };
        m.foot.querySelector('[data-a="no"]').addEventListener('click', () => m.close());
        m.foot.querySelector('[data-a="yes"]').addEventListener('click', ok);
        input.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
        setTimeout(() => { input.focus(); input.select(); }, 40);
    });
}

// Emoji picker popover
const RECENT_KEY = 'hub.recentEmoji';
export function emojiPicker(anchor, onPick, opts = {}) {
    if (togglePopover(anchor)) return null;
    let recent = [];
    try { recent = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch {}
    const cats = { ...(recent.length ? { 'Recent': recent } : {}), ...EMOJI_SET };
    const catIcons = { Recent: 'clock', Smileys: 'smile', Gestures: 'thumb', Hearts: 'heart', Games: 'gamepad', Food: 'cup', Animals: 'paw' };
    const node = el(`<div class="picker">
        <input class="input" placeholder="Find an emoji" aria-label="Find an emoji">
        <div class="pk-cats">${Object.keys(cats).map(c => `<button data-cat="${c}" data-tip="${c}">${ic(catIcons[c] || 'dots', 18)}</button>`).join('')}</div>
        <div class="pk-grid"></div>
    </div>`);
    const grid = node.querySelector('.pk-grid');
    const draw = (filter = '') => {
        grid.innerHTML = Object.entries(cats).map(([cat, list]) => {
            const items = filter ? list.filter(e => e.includes(filter)) : list;
            if (!items.length) return '';
            return `<h6 id="pk-${cat}">${cat}</h6><div class="row">${items.map(e => `<button data-e="${e}">${e}</button>`).join('')}</div>`;
        }).join('') || `<p class="sp-empty">Type an emoji character to find it, or pick from the list.</p>`;
    };
    draw();
    grid.addEventListener('click', e => {
        const b = e.target.closest('[data-e]');
        if (!b) return;
        const em = b.dataset.e;
        recent = [em, ...recent.filter(x => x !== em)].slice(0, 16);
        try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch {}
        onPick(em);
        if (!opts.keepOpen) closePopover();
    });
    node.querySelector('.pk-cats').addEventListener('click', e => {
        const b = e.target.closest('[data-cat]');
        if (b) grid.querySelector(`#pk-${b.dataset.cat}`)?.scrollIntoView({ block: 'start' });
    });
    node.querySelector('input').addEventListener('input', e => draw(e.target.value.trim()));
    popover(node, anchor, { side: opts.side || 'top', align: opts.align || 'end' });
    setTimeout(() => node.querySelector('input').focus(), 20);
}

// Tooltips from data-tip attributes
const tip = () => document.getElementById('tip');
let tipTarget = null;
let tipTimer = null;
document.addEventListener('mouseover', (e) => {
    const t = e.target.closest('[data-tip]');
    if (t === tipTarget) return;
    tipTarget = t;
    const tp = tip();
    clearTimeout(tipTimer);
    if (tp) tp.hidden = true;
    if (!t || !tp) return;
    tipTimer = setTimeout(() => {
    if (tipTarget !== t) return;
    tp.textContent = t.dataset.tip;
    tp.hidden = false;
    const r = t.getBoundingClientRect();
    const inRail = t.closest('.rail');
    if (inRail) {
        tp.style.left = `${r.right + 12}px`;
        tp.style.top = `${r.top + r.height / 2 - tp.offsetHeight / 2}px`;
    } else {
        let x = r.left + r.width / 2 - tp.offsetWidth / 2;
        x = Math.max(6, Math.min(innerWidth - tp.offsetWidth - 6, x));
        let y = r.top - tp.offsetHeight - 8;
        if (y < 4) y = r.bottom + 8;
        tp.style.left = `${x}px`;
        tp.style.top = `${y}px`;
    }
    }, 350);
});
document.addEventListener('mousedown', () => { clearTimeout(tipTimer); const tp = tip(); if (tp) tp.hidden = true; tipTarget = null; });
document.addEventListener('click', () => { clearTimeout(tipTimer); const tp = tip(); if (tp) tp.hidden = true; tipTarget = null; }, true);
