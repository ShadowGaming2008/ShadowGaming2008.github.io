// The emoji list: every standard emoji, search by name, skin tones and recently used ones.
// The data file is only loaded when a list opens or someone types ":name".
import { esc, el } from './util.js';
import { ic } from './icons.js';
import { popover, closePopover, togglePopover } from './ui.js';

const RECENT_KEY = 'hub.recentEmoji', TONE_KEY = 'hub.emojiTone';
const TONES = ['', '🏻', '🏼', '🏽', '🏾', '🏿'], TONE_NAMES = ['Default', 'Light', 'Medium light', 'Medium', 'Medium dark', 'Dark'];
let data = null, loading = null, tone = 0;
try { tone = Math.min(5, Math.max(0, +localStorage.getItem(TONE_KEY) || 0)); } catch {}
export const loadEmoji = () => loading ||= import('./emoji-data.js').then(d => data = d).catch(e => { loading = null; throw e; });
export const toned = (e) => !e.tones || !tone ? e.c : e.c.replace(/(\p{Emoji_Modifier_Base})\uFE0F?/gu, `$1${TONES[tone]}`);
const readRecent = () => { try { const r = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(r) ? r.filter(x => typeof x === 'string').slice(0, 24) : []; } catch { return []; } };
export function usedEmoji(c) { try { localStorage.setItem(RECENT_KEY, JSON.stringify([c, ...readRecent().filter(x => x !== c)].slice(0, 24))); } catch {} }

// Names that start with the word come first, then words inside a name.
export function findEmoji(term, max = 120) {
    const q = term.trim().toLowerCase().replace(/[_:]+/g, ' ').trim();
    if (!data || !q) return [];
    const parts = q.split(' '), hits = [];
    for (const e of data.ALL) {
        if (e.c === term.trim()) { hits.push([-1, e]); continue; }
        const w = ` ${e.words.toLowerCase().replace(/,/g, ' , ')}`;
        if (parts.every(p => w.includes(` ${p}`))) hits.push([`${w} `.includes(` , ${q} `) || w.startsWith(` ${q} ,`) || w === ` ${q}` ? 0 : w.startsWith(` ${q}`) ? 1 : 2, e]);
        else if (q.length > 2 && parts.every(p => w.includes(p))) hits.push([3, e]);
    }
    return hits.sort((a, b) => a[0] - b[0]).slice(0, max).map(h => h[1]);
}
export const emojiByName = (name) => {
    const q = name.toLowerCase().replace(/_/g, ' ');
    return data?.ALL.find(e => e.name.toLowerCase() === q) || data?.ALL.find(e => e.words.toLowerCase().split(',').includes(q)) || null;
};

// The category buttons and the list. `node.search(text)` filters it.
export function emojiBrowser(onPick) {
    const node = el(`<div class="emo"><div class="pk-cats"></div><div class="pk-grid" tabindex="-1"><p class="sp-empty">Loading emoji…</p></div>
        <div class="emo-foot"><span class="emo-big" aria-hidden="true"></span><span class="emo-name">Pick an emoji</span><button type="button" class="emo-tone" aria-haspopup="true" aria-expanded="false"></button><div class="emo-tones" hidden>${TONES.map((t, i) => `<button type="button" data-tone="${i}" aria-label="${TONE_NAMES[i]} skin tone">👋${t}</button>`).join('')}</div></div></div>`);
    const $ = (s) => node.querySelector(s), grid = $('.pk-grid'), cats = $('.pk-cats'), tones = $('.emo-tones'), toneBtn = $('.emo-tone');
    let term = '';
    const button = (c, name) => `<button type="button" data-e="${esc(c)}" data-n="${esc(name)}" aria-label="${esc(name)}">${c}</button>`;
    const row = (list) => `<div class="row">${list.map(e => button(toned(e), e.name)).join('')}</div>`;
    const draw = () => {
        if (!data) return;
        toneBtn.textContent = `👋${TONES[tone]}`;
        toneBtn.setAttribute('aria-label', `Skin tone: ${TONE_NAMES[tone]}`);
        cats.hidden = !!term;
        if (term) { const list = findEmoji(term); grid.innerHTML = list.length ? row(list) : `<p class="sp-empty">No emoji called “${esc(term)}”.</p>`; grid.scrollTop = 0; return; }
        const recent = readRecent();
        const groups = [...(recent.length ? [{ name: 'Recent', icon: 'clock' }] : []), ...data.GROUPS];
        cats.innerHTML = groups.map((g, i) => `<button type="button" data-cat="${g.name}" class="${i ? '' : 'on'}" data-tip="${g.name}" aria-label="${g.name}">${ic(g.icon, 18)}</button>`).join('');
        // Off-screen groups keep their place but are not painted, so nearly two thousand buttons open quickly.
        grid.innerHTML = groups.map(g => g.list
            ? `<section data-g="${g.name}" style="--rows:${Math.ceil(g.list.length / 8)}"><h6>${g.name}</h6>${row(g.list)}</section>`
            : `<section data-g="Recent" style="--rows:${Math.ceil(recent.length / 8)}"><h6>Recent</h6><div class="row">${recent.map(c => button(c, 'recently used')).join('')}</div></section>`).join('');
    };
    const name = (b) => {
        if (!b) return;
        const e = data?.ALL.find(x => toned(x) === b.dataset.e || x.c === b.dataset.e);
        $('.emo-big').textContent = b.dataset.e; $('.emo-name').textContent = e ? `:${e.name.replace(/ /g, '_')}:` : b.dataset.n;
    };
    grid.addEventListener('pointerover', e => name(e.target.closest('[data-e]')));
    grid.addEventListener('focusin', e => name(e.target.closest('[data-e]')));
    grid.addEventListener('click', e => { const b = e.target.closest('[data-e]'); if (b) { usedEmoji(b.dataset.e); onPick(b.dataset.e); } });
    let waiting = false;
    grid.addEventListener('scroll', () => {
        if (waiting || term) return;
        waiting = true;
        requestAnimationFrame(() => {
            waiting = false;
            const top = grid.getBoundingClientRect().top + 30, now = [...grid.querySelectorAll('section')].filter(s => s.getBoundingClientRect().top <= top).pop();
            cats.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.cat === now?.dataset.g));
        });
    }, { passive: true });
    cats.addEventListener('click', e => {
        const b = e.target.closest('[data-cat]'), s = b && grid.querySelector(`[data-g="${b.dataset.cat}"]`);
        if (s) grid.scrollTop += s.getBoundingClientRect().top - grid.getBoundingClientRect().top;
    });
    const showTones = (on) => { tones.hidden = !on; toneBtn.setAttribute('aria-expanded', String(on)); };
    toneBtn.onclick = () => showTones(tones.hidden);
    tones.onclick = (e) => {
        const b = e.target.closest('[data-tone]');
        if (!b) return;
        tone = +b.dataset.tone;
        try { localStorage.setItem(TONE_KEY, tone); } catch {}
        const at = grid.scrollTop;
        showTones(false); draw(); grid.scrollTop = at; toneBtn.focus();
    };
    node.search = (t) => { term = t.trim(); draw(); };
    node.first = () => grid.querySelector('[data-e]');
    loadEmoji().then(draw, () => { grid.innerHTML = '<p class="sp-empty">The emoji list did not load. Check your connection and open it again.</p>'; });
    return node;
}

export function emojiPicker(anchor, onPick, opts = {}) {
    if (togglePopover(anchor)) return null;
    const node = el('<div class="picker"><input class="input" type="search" placeholder="Search emoji" aria-label="Search emoji" autocomplete="off" spellcheck="false"></div>');
    const list = emojiBrowser((c) => { onPick(c); if (!opts.keepOpen) closePopover(); }), input = node.querySelector('input');
    node.append(list);
    input.addEventListener('input', () => list.search(input.value));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value.trim()) { e.preventDefault(); list.first()?.click(); } });
    popover(node, anchor, { side: opts.side || 'top', align: opts.align || 'end' });
    setTimeout(() => input.focus(), 20);
}
