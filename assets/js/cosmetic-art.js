// Art for shop cosmetics: profile effects (a layer over the profile card) and avatar
// decorations (a ring around the avatar). Both use painted art from assets/img/cosmetics.
// The ids, names and prices must match firestore.rules (cosmeticPrice, isProfileEffect, isAvatarDecoration).

export const EFFECTS = [
    { id: 'moonlit-surge', colour: 'purple', theme: 'space', name: 'Moonlit Surge', price: 60, blurb: 'A crescent moon rises over your banner while violet light rolls past.' },
    { id: 'starfall', colour: 'gold', theme: 'space', name: 'Starfall', price: 90, blurb: 'Shooting stars streak across your banner and leave gold sparks behind.' },
    { id: 'prism-bloom', colour: 'pink', theme: 'magic', name: 'Prism Bloom', price: 130, blurb: 'A turning ring of prism light behind your avatar, with rainbow edges.' },
    { id: 'aurora-veil', colour: 'green', theme: 'nature', name: 'Aurora Veil', price: 110, blurb: 'Green and violet aurora ribbons drift slowly through your banner.' },
    { id: 'ember-drift', colour: 'orange', theme: 'fire', name: 'Ember Drift', price: 75, blurb: 'Warm embers float up the sides of your card like a campfire.' },
    { id: 'card-storm', colour: 'red', theme: 'games', name: 'Card Storm', price: 95, blurb: 'Playing cards flutter down around your profile. For Dutch players.' },
    { id: 'dice-rain', colour: 'white', theme: 'games', name: 'Dice Rain', price: 95, blurb: 'A handful of dice tumble in and bounce on your banner. For DiceUp players.' }
];

export const DECORATIONS = [
    { id: 'orbiting-comets', colour: 'blue', theme: 'space', name: 'Orbiting Comets', price: 55, blurb: 'Two teal comets circle your avatar with long glowing tails.' },
    { id: 'starlight-crown', colour: 'gold', theme: 'royal', name: 'Starlight Crown', price: 85, blurb: 'A gold crown set with violet gems, with stars twinkling around it.' },
    { id: 'pixel-spark', colour: 'pink', theme: 'arcade', name: 'Pixel Spark', price: 110, blurb: 'Crisp pixel sparks hop around your avatar in bright arcade colours.' },
    { id: 'golden-laurel', colour: 'gold', theme: 'royal', name: 'Golden Laurel', price: 70, blurb: 'A winner\'s laurel wreath in gold leaf, with a light that runs along it.' },
    { id: 'ember-ring', colour: 'orange', theme: 'fire', name: 'Ember Ring', price: 80, blurb: 'Flames lick around the bottom of your avatar and sparks float up.' },
    { id: 'dice-orbit', colour: 'white', theme: 'games', name: 'Dice Orbit', price: 65, blurb: 'Two dice roll around your avatar, turning as they go.' },
    { id: 'card-fan', colour: 'red', theme: 'games', name: 'Card Fan', price: 65, blurb: 'A fanned hand of cards tucked behind your avatar\'s shoulder.' }
];

export const EFFECT_IDS = EFFECTS.map(e => e.id);
export const DECORATION_IDS = DECORATIONS.map(d => d.id);

// ── Profile effects ───────────────────────────────────────────────
// Painted art cut from the sheets in assets/img/cosmetics/src by tools/fx-cut.py.
// Units: cqw is 1% of the card's width, so the art keeps its place at every card size;
// --avx/--avy are the avatar centre and --ring its radius (set in cosmetics.css).
const ART = new URL('../img/cosmetics/fx/', import.meta.url).href;
const art = (fx, file, cls, style) => `<img class="fxa ${cls}" src="${ART}${fx}/${file}.webp" alt="" draggable="false" decoding="async" style="${style}">`;
// A piece that flies out from the avatar centre to (tx, ty).
const fly = (fx, file, w, tx, ty, rot, d) => art(fx, file, 'fx-fly', `left:calc(var(--avx) - ${w / 2}cqw);top:calc(var(--avy) - ${w / 2}cqw);width:${w}cqw;--tx:${tx}cqw;--ty:${ty}cqw;--rot:${rot}deg;--d:${d}s`);
const at = (x, y, w, extra = '') => `left:${x}cqw;top:${y}cqw;width:${w}cqw;${extra}`;

// Intro: one big moment across the whole card. It fades out fully, then the loop fades in.
const INTRO = {
    'moonlit-surge': (m) => art(m, 'hero', 'fx-surge', 'left:-4cqw;bottom:-2cqw;width:114cqw')
        + art(m, 'p8', 'fx-puff', 'right:-8cqw;bottom:6cqw;width:52cqw;--o:.7;--d:.5s')
        + art(m, 'p9', 'fx-beam', 'right:-4cqw;top:-4cqw;width:58cqw;--d:.6s')
        + art(m, 'p5', 'fx-tw', at(70, 6, 16, '--d:.7s')) + art(m, 'p6', 'fx-tw', at(36, 3, 10, '--d:1.1s'))
        + art(m, 'p6', 'fx-tw', at(84, 44, 9, '--d:1.5s')) + art(m, 'p5', 'fx-tw', at(6, 34, 12, '--d:1.9s')),
    starfall: (s) => art(s, 'p8', 'fx-pop', 'left:calc(var(--avx) - 22cqw);top:calc(var(--avy) - 18cqw);width:44cqw;--d:.2s')
        + art(s, 'hero', 'fx-streak', 'left:5cqw;top:7cqw;width:95cqw')
        + art(s, 'p6', 'fx-puff', at(46, 64, 44, '--d:.9s'))
        + art(s, 'p3', 'fx-tw', at(70, 48, 18, '--d:.7s')) + art(s, 'p4', 'fx-tw', at(18, 60, 14, '--d:1.1s'))
        + art(s, 'p5', 'fx-tw', at(80, 16, 9, '--d:.9s')) + art(s, 'p5', 'fx-tw', at(40, 92, 10, '--d:1.5s'))
        + art(s, 'p3', 'fx-tw', at(8, 108, 12, '--d:1.9s')),
    // The burst point of the painting (17.1%, 17.2% of the crop) sits on the avatar.
    'prism-bloom': (p) => art(p, 'hero', 'fx-bloom', 'left:calc(var(--avx) - 16.2cqw);top:calc(var(--avy) - 25.6cqw);width:95cqw;transform-origin:17.1% 17.2%')
        + art(p, 'p8', 'fx-pop', 'left:calc(var(--avx) - 15cqw);top:calc(var(--avy) - 16cqw);width:30cqw;--d:.05s')
        + fly(p, 'p1', 14, 60, 70, 220, .15) + fly(p, 'p2', 16, 75, 8, -160, .2) + fly(p, 'p4', 18, 55, 40, 120, .25)
        + fly(p, 'p3', 12, 18, 110, 300, .3) + fly(p, 'p5', 10, 85, 95, -260, .35),
    'aurora-veil': (a) => art(a, 'hero', 'fx-drape', 'left:0;top:0;width:100%;height:100%;object-fit:cover;object-position:50% 100%')
        + art(a, 'p5', 'fx-tw', at(36, 18, 30, '--d:.6s')) + art(a, 'p6', 'fx-tw', at(68, 12, 14, '--d:.9s'))
        + art(a, 'p6', 'fx-tw', at(14, 44, 10, '--d:1.4s')) + art(a, 'p6', 'fx-tw', at(76, 70, 11, '--d:1.8s')),
    'ember-drift': (e) => art(e, 'hero', 'fx-rise', 'left:-1cqw;bottom:-2cqw;width:102cqw')
        + art(e, 'p7', 'fx-pop', 'left:calc(var(--avx) - 18cqw);top:calc(var(--avy) - 18cqw);width:36cqw;--d:.5s')
        + art(e, 'p4', 'fx-up', 'left:8cqw;bottom:30cqw;width:30cqw;--d:.6s;--x:-6cqw')
        + art(e, 'p4', 'fx-up', 'left:58cqw;bottom:42cqw;width:34cqw;--d:1s;--x:8cqw')
        + art(e, 'p6', 'fx-up', 'left:64cqw;bottom:70cqw;width:26cqw;--d:1.2s;--o:.6'),
    'card-storm': (c) => art(c, 'hero', 'fx-twister', 'left:5cqw;top:4cqw;width:92cqw')
        + art(c, 'p7', 'fx-puff', at(22, 40, 52, '--d:.3s'))
        + fly(c, 'p1', 16, 70, 30, 200, .2) + fly(c, 'p4', 15, 40, 90, -180, .35) + fly(c, 'p3', 14, 80, 70, 300, .5)
        + fly(c, 'p5', 15, 20, 115, 160, .6) + fly(c, 'p2', 13, 60, 120, -240, .75)
        + art(c, 'p8', 'fx-tw', at(74, 14, 10, '--d:1s')) + art(c, 'p8', 'fx-tw', at(12, 70, 8, '--d:1.5s')),
    'dice-rain': (d) => art(d, 'hero', 'fx-fall', 'left:-2cqw;top:0;width:48cqw')
        + art(d, 'p1', 'fx-drop', 'left:52cqw;bottom:3cqw;width:20cqw;--d:.3s;--r0:-240deg')
        + art(d, 'p2', 'fx-drop', 'left:76cqw;bottom:2cqw;width:18cqw;--d:.55s;--r0:200deg')
        + art(d, 'p3', 'fx-drop', 'left:62cqw;bottom:20cqw;width:15cqw;--d:.85s;--r0:-160deg')
        + art(d, 'p6', 'fx-puff', 'left:50cqw;bottom:-2cqw;width:26cqw;--d:1.05s')
        + art(d, 'p6', 'fx-puff', 'left:73cqw;bottom:-2cqw;width:24cqw;--d:1.3s')
        + art(d, 'p8', 'fx-tw', 'left:88cqw;bottom:24cqw;width:9cqw;--d:1.4s'),
};

// Loop: small pieces in the banner (or along an edge) that keep moving until the card is reopened.
const LOOP = {
    // The moon hangs over the banner while a wave crest swells on the banner's lower edge and throws spray.
    'moonlit-surge': (m) => art(m, 'moon', 'fx-moon', at(48, 1.5, 17))
        + art(m, 'p2', 'fx-swell', 'left:70cqw;top:calc(var(--bnr) - 18.4cqw);width:34cqw')
        + art(m, 'p3', 'fx-spray', 'left:84cqw;top:calc(var(--bnr) - 27cqw);width:15cqw')
        + art(m, 'p6', 'fx-glow', at(38, 4, 5, '--d:-.5s')) + art(m, 'p6', 'fx-glow', at(66, 13, 4, '--d:-1.8s;--t:2.6s'))
        + art(m, 'p6', 'fx-glow', at(92, 2, 4, '--d:-1s;--t:3.4s')),
    starfall: (s) => art(s, 'p9', 'fx-glow', at(72, 2, 26, '--t:3.4s'))
        + art(s, 'p2', 'fx-shoot', at(44, 4, 28, '--d:1s'))
        + art(s, 'p5', 'fx-glow', at(46, 12, 6, '--d:-.5s')) + art(s, 'p5', 'fx-glow', at(62, 15, 5, '--d:-1.6s')),
    'prism-bloom': (p) => art(p, 'p7', 'fx-spin', 'left:calc(var(--avx) - var(--ring) * 1.1);top:calc(var(--avy) - var(--ring) * 1.1);width:calc(var(--ring) * 2.2);height:calc(var(--ring) * 2.2)')
        + art(p, 'p9', 'fx-glow', 'left:calc(var(--avx) + var(--ring) * .45);top:calc(var(--avy) - var(--ring) * 1.2);width:9cqw;--t:2.6s')
        + art(p, 'p8', 'fx-glow', 'left:calc(var(--avx) - var(--ring) * 1.3);top:calc(var(--avy) + var(--ring) * .2);width:7cqw;--t:3.1s;--d:-1.2s')
        + art(p, 'p5', 'fx-bob', at(86, 4, 7, '--t:5s')) + art(p, 'p2', 'fx-bob', at(70, 8, 6, '--t:6s;--d:-2s')),
    'aurora-veil': (a) => art(a, 'p3', 'fx-sway', at(46, 5, 50, '--t:8s;--o:.6'))
        + art(a, 'p9', 'fx-sway', at(34, 1, 62, '--t:6s'))
        + art(a, 'p6', 'fx-glow', at(40, 13, 5, '--t:2.8s')) + art(a, 'p6', 'fx-glow', at(88, 15, 4, '--t:3.3s;--d:-1s')),
    'ember-drift': (e) => art(e, 'p9', 'fx-flick', 'left:-4cqw;bottom:-3cqw;width:40cqw;--t:.8s')
        + art(e, 'p9', 'fx-flick', 'left:30cqw;bottom:-4cqw;width:40cqw;--t:.65s;--d:-.3s')
        + art(e, 'p9', 'fx-flick', 'left:64cqw;bottom:-3cqw;width:40cqw;--t:.75s;--d:-.5s')
        + art(e, 'p4', 'fx-drift', 'left:2cqw;bottom:8cqw;width:18cqw')
        + art(e, 'p4', 'fx-drift', 'right:2cqw;bottom:12cqw;width:16cqw;--d:-2.5s;--x:-4cqw'),
    'card-storm': (c) => art(c, 'p9', 'fx-fan', at(70, 2, 28)) + art(c, 'p8', 'fx-glow', at(64, 4, 6, '--t:2.6s')),
    'dice-rain': (d) => art(d, 'p9', 'fx-hop', at(77, 3, 20)) + art(d, 'p8', 'fx-glow', at(70, 3, 6, '--d:-1s')),
};

export function effectLayer(id) {
    if (!INTRO[id]) return '';
    return `<div class="pfx" data-fx="${id}" aria-hidden="true"><div class="pfx-intro">${INTRO[id](id)}</div><div class="pfx-loop">${LOOP[id](id)}</div></div>`;
}

// Replays an effect from the start (shop cards on hover).
export function replayEffect(host) {
    const layer = host?.querySelector('.pfx');
    if (!layer) return;
    const fresh = layer.cloneNode(true);
    layer.replaceWith(fresh);
}

// ── Avatar decorations ──
// Painted rings lined up by tools/deco-cut.py: the hole is centred and sized to the avatar.
// Gold pieces get a second copy that a band of light runs across.
const DECO_ART = new URL('../img/cosmetics/deco/', import.meta.url).href;
const SHINE = new Set(['starlight-crown', 'golden-laurel', 'dice-orbit', 'card-fan']);

export function decorationArt(id) {
    if (!DECORATION_IDS.includes(id)) return '';
    const src = `${DECO_ART}${id}.webp`;
    return `<span class="av-decoration-art" data-deco="${id}"><img src="${src}" alt="" draggable="false" decoding="async">${SHINE.has(id) ? `<img class="deco-shine" src="${src}" alt="" draggable="false" decoding="async">` : ''}</span>`;
}
