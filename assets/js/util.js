// Small helpers shared by the app shell.
import { glyph, glyphKey, AVATAR_GLYPHS } from './icons.js';
import { DECORATION_IDS, NAME_STYLE_IDS, decorationArt } from './cosmetic-art.js';

export function esc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
}

export function toMs(ts) {
    if (!ts) return 0;
    if (typeof ts === 'number') return ts;
    if (ts.toMillis) return ts.toMillis();
    if (ts.toDate) return ts.toDate().getTime();
    const d = new Date(ts);
    return isNaN(d) ? 0 : d.getTime();
}

export function fmtTime(ts) {
    const ms = toMs(ts) || Date.now();
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function fmtStamp(ts) {
    const ms = toMs(ts) || Date.now();
    const d = new Date(ms);
    const now = new Date();
    const y = new Date(); y.setDate(now.getDate() - 1);
    const t = fmtTime(ms);
    if (d.toDateString() === now.toDateString()) return `Today at ${t}`;
    if (d.toDateString() === y.toDateString()) return `Yesterday at ${t}`;
    return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })} ${t}`;
}

export function fmtDay(ts) {
    const d = new Date(toMs(ts) || Date.now());
    return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

export function fmtSince(ts) {
    const ms = toMs(ts);
    if (!ms) return null;
    return new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
}

export function fmtAgo(ms) {
    const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (s < 60) return 'just now';
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} h`;
    return `${Math.floor(h / 24)} d`;
}

export function genCode(len = 6) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const buf = new Uint32Array(len);
    crypto.getRandomValues(buf);
    let out = '';
    for (let i = 0; i < len; i++) out += chars[buf[i] % chars.length];
    return out;
}

export const dmIdFor = (a, b) => [a, b].sort().join('_');

export function colorCss(c) {
    if (!c || !c.c1) return null;
    if (c.type === 'gradient' && c.c2) {
        const a = Number.isFinite(c.angle) ? c.angle : 135;
        return `linear-gradient(${a}deg, ${c.c1}, ${c.c2})`;
    }
    return c.c1;
}

// Stable fallback colour per name so avatars without a custom colour still differ.
const FALLBACK = ['#7c6af5', '#3e9bd6', '#2fb17a', '#d4793a', '#c2508c', '#8a6ad8', '#3fa3a0', '#c9a23a'];
export function hashColor(str) {
    let h = 0;
    for (const ch of String(str || '?')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
    return FALLBACK[h % FALLBACK.length];
}

// Returns the avatar circle and, when equipped, its non-interactive decoration hook.
export function avatar(p = {}, size = 40) {
    const name = p.username || p.name || 'Player';
    const bg = colorCss(p.profileColor) || hashColor(name);
    const key = glyphKey(p.avatarEmoji);
    const fs = Math.round(size * 0.42);
    let face;
    if (key) {
        face = `<span class="av" style="width:${size}px;height:${size}px;background:${bg};color:#fff;--glyph-ink:rgba(20,22,28,.62)">${glyph(key, Math.round(size * .68))}</span>`;
    } else {
        const initial = (name.trim().charAt(0) || '?').toUpperCase();
        if (p.photoURL) {
            // Keep this as a real <img>; some photo hosts reject requests with referrers.
            face = `<span class="av" style="width:${size}px;height:${size}px;font-size:${fs}px;background:${bg}">${esc(initial)}<img src="${esc(p.photoURL)}" alt="" referrerpolicy="no-referrer" decoding="async" onerror="this.remove()"></span>`;
        } else face = `<span class="av" style="width:${size}px;height:${size}px;font-size:${fs}px;background:${bg}">${esc(initial)}</span>`;
    }
    const decoration = DECORATION_IDS.includes(p.avatarDecoration) ? p.avatarDecoration : '';
    if (!decoration) return face;
    // Small avatars (chat rows, member list) get the still art; animation starts at 40px.
    return `<span class="av-cosmetic${size < 40 ? ' still' : ''}" data-decoration="${decoration}" style="width:${size}px;height:${size}px">${face}<span class="av-decoration" aria-hidden="true">${decorationArt(decoration)}</span></span>`;
}

// A display name with its name style (font, colour, effect) from the shop.
export function nameHtml(p) {
    const name = esc(p?.username || p?.name || 'Player');
    const ns = NAME_STYLE_IDS.includes(p?.nameStyle) ? p.nameStyle : '';
    return ns ? `<span class="nm" data-ns="${ns}">${name}</span>` : name;
}

let toastHost = null;
export function toast(text, kind = 'info') {
    if (!toastHost) {
        toastHost = document.createElement('div');
        toastHost.className = 'toast-host';
        toastHost.setAttribute('role', 'status');
        toastHost.setAttribute('aria-live', 'polite');
        document.body.appendChild(toastHost);
    }
    const t = document.createElement('div');
    t.className = `toast toast-${kind}`;
    t.textContent = text;
    toastHost.appendChild(t);
    setTimeout(() => t.classList.add('out'), 2600);
    setTimeout(() => t.remove(), 3000);
}

// ── Message formatting ───────────────────────────────────────────
// Safe: everything is escaped first, then a small set of patterns is
// turned into markup. Mentions are stored as <@uid>.
const IMG_RE = /\.(png|jpe?g|gif|webp|avif)(\?\S*)?$/i;

export function renderMarkdown(raw, { nameFor, meUid } = {}) {
    let text = String(raw || '');
    const blocks = [];
    // Fenced code blocks
    text = text.replace(/```(?:[a-z0-9+-]*\n)?([\s\S]*?)```/gi, (_, code) => {
        blocks.push(`<pre class="md-pre"><code>${esc(code.replace(/^\n+|\n+$/g, ''))}</code></pre>`);
        return `\u0000B${blocks.length - 1}\u0000`;
    });
    const inlines = [];
    text = text.replace(/`([^`\n]+)`/g, (_, code) => {
        inlines.push(`<code class="md-code">${esc(code)}</code>`);
        return `\u0000I${inlines.length - 1}\u0000`;
    });

    let html = esc(text);
    const images = [];
    // Links (before other inline rules so underscores in URLs survive)
    const links = [];
    html = html.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, (url) => {
        const real = url.replace(/&amp;/g, '&');
        if (IMG_RE.test(real) && images.length < 4) images.push(real);
        links.push(`<a href="${esc(real)}" target="_blank" rel="noopener noreferrer">${url}</a>`);
        return `\u0000L${links.length - 1}\u0000`;
    });
    // Mentions
    let mentionsMe = false;
    html = html.replace(/&lt;@([A-Za-z0-9_-]{6,64})&gt;/g, (_, uid) => {
        if (uid === meUid) mentionsMe = true;
        const name = nameFor ? nameFor(uid) : 'user';
        return `<span class="mention${uid === meUid ? ' is-me' : ''}" data-uid="${uid}">@${esc(name)}</span>`;
    });
    html = html.replace(/(^|\s)@(everyone|here)\b/g, (_, pre, w) => {
        mentionsMe = true;
        return `${pre}<span class="mention is-me">@${w}</span>`;
    });
    // Block quotes ("> " at line start)
    html = html.replace(/(^|\n)&gt; ?([^\n]*)/g, '$1<span class="md-quote">$2</span>');
    // Spoilers, bold, underline, italic, strike
    html = html.replace(/\|\|([^|\n]+)\|\|/g, '<span class="md-spoiler" tabindex="0">$1</span>');
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/__([^_\n]+)__/g, '<u>$1</u>');
    html = html.replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, '$1<em>$2</em>');
    html = html.replace(/(^|[^_\w])_([^_\n]+)_(?![_\w])/g, '$1<em>$2</em>');
    html = html.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
    html = html.replace(/\n/g, '<br>');

    html = html.replace(/\u0000L(\d+)\u0000/g, (_, i) => links[i]);
    html = html.replace(/\u0000I(\d+)\u0000/g, (_, i) => inlines[i]);
    html = html.replace(/\u0000B(\d+)\u0000/g, (_, i) => blocks[i]);

    // Emoji-only messages render bigger
    const stripped = String(raw || '').replace(/\s/g, '');
    const jumbo = stripped.length > 0 && stripped.length <= 24 && /^(\p{Extended_Pictographic}|‍|️|\p{Emoji_Modifier})+$/u.test(stripped);

    return { html, images, mentionsMe, jumbo };
}

// ── Sounds (tiny synthesized blips, no audio files to load) ──────────
let audioCtx = null;
export function blip(kind = 'msg') {
    try {
        audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        const t = audioCtx.currentTime;
        const notes = kind === 'mention' ? [880, 1175] : kind === 'join' ? [523, 784] : kind === 'leave' ? [784, 523] : [740];
        notes.forEach((f, i) => {
            const o = audioCtx.createOscillator();
            const g = audioCtx.createGain();
            o.type = 'sine';
            o.frequency.value = f;
            g.gain.setValueAtTime(0.0001, t + i * 0.09);
            g.gain.exponentialRampToValueAtTime(0.12, t + i * 0.09 + 0.01);
            g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.16);
            o.connect(g).connect(audioCtx.destination);
            o.start(t + i * 0.09);
            o.stop(t + i * 0.09 + 0.18);
        });
    } catch {}
}

export function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function copyText(text) {
    return navigator.clipboard?.writeText(text).then(() => true).catch(() => false) ?? Promise.resolve(false);
}

// Dutch level maths, kept identical to the game's own stats modal.
export function xpForLevel(level) {
    if (level <= 1) return 0;
    let total = 0;
    for (let i = 2; i <= level; i++) total += Math.floor(200 * Math.pow(i, 1.5));
    return total;
}
export function levelFromXP(xp) {
    let level = 1;
    while (level < 50 && xp >= xpForLevel(level + 1)) level++;
    return level;
}

export const AVATARS = AVATAR_GLYPHS.map(k => `g:${k}`);
export const ACCENTS = ['#5865f2', '#4f7df0', '#2fb17a', '#e5484d', '#e8b04b', '#d94e9a', '#1ea7c9', '#f07a3c'];
export const QUICK_REACTIONS = ['👍', '😂', '❤️', '🔥', '😮', '😢', '🎉', '👀'];
export const EMOJI_SET = {
    'Smileys': '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😌 😔 😪 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖'.split(' '),
    'Gestures': '👍 👎 👊 ✊ 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✌️ 🤞 🤟 🤘 👌 🤌 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤙 💪 🫡 🫶'.split(' '),
    'Hearts': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 ✨ ⭐ 🌟 💫 🔥 💯 💢 💥 💤'.split(' '),
    'Games': '🎲 🃏 ♠️ ♥️ ♦️ ♣️ 🎮 🕹️ 🎯 🏆 🥇 🥈 🥉 🎰 🧩 ♟️ 🎳 🏁 🚩 🎉 🎊 🎁 💰 💸 🪙 🏠 🏨 🏦 🚂 ⛓️'.split(' '),
    'Food': '🍕 🍔 🍟 🌭 🍿 🧂 🥓 🥚 🧇 🥞 🍞 🥐 🧀 🍗 🍖 🌮 🌯 🥗 🍝 🍜 🍣 🍱 🍩 🍪 🎂 🍰 🧁 🍫 🍬 🍭 ☕ 🧋 🥤 🍺'.split(' '),
    'Animals': '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐢 🐍 🦖 🐙 🦑 🦀 🐬 🐳 🦈'.split(' ')
};
