// Shop catalog. Every item in a category costs the same (PRICES).
// Ids and prices must match firestore.rules (cosmeticType, cosmeticPrice).
//  - decoration: a painted ring around your avatar, shown everywhere your avatar is.
//  - name: a style for how your name is written (font, colour, effect).
//  - cardback: the back of your cards in Dutch. Other players see it too.
//  - dice: the dice you throw in DiceUp. Other players see them too.

export const PRICES = { decoration: 200, name: 120, cardback: 150, dice: 100 };
export const TYPE_LABEL = { decoration: 'Avatar decoration', name: 'Name style', cardback: 'Dutch card back', dice: 'DiceUp dice' };
export const TYPE_PLURAL = { decoration: 'Avatar decorations', name: 'Name styles', cardback: 'Dutch card backs', dice: 'DiceUp dice' };

export const DECORATIONS = [
    { id: 'orbiting-comets', colour: 'blue', theme: 'space', name: 'Orbiting Comets', blurb: 'Two teal comets circle your avatar with long glowing tails.' },
    { id: 'starlight-crown', colour: 'gold', theme: 'royal', name: 'Starlight Crown', blurb: 'A gold crown set with violet gems, with stars twinkling around it.' },
    { id: 'pixel-spark', colour: 'pink', theme: 'arcade', name: 'Pixel Spark', blurb: 'Crisp pixel sparks hop around your avatar in bright arcade colours.' },
    { id: 'golden-laurel', colour: 'gold', theme: 'royal', name: 'Golden Laurel', blurb: 'A winner\'s laurel wreath in gold leaf, with a light that runs along it.' },
    { id: 'ember-ring', colour: 'orange', theme: 'fire', name: 'Ember Ring', blurb: 'Flames lick around the bottom of your avatar and sparks float up.' },
    { id: 'dice-orbit', colour: 'white', theme: 'games', name: 'Dice Orbit', blurb: 'Two dice roll around your avatar, turning as they go.' },
    { id: 'card-fan', colour: 'red', theme: 'games', name: 'Card Fan', blurb: 'A fanned hand of cards tucked behind your avatar\'s shoulder.' }
];

// The look of each name style lives in cosmetics.css under [data-ns="<id>"].
export const NAME_STYLES = [
    { id: 'sunset-fade', colour: 'orange', theme: 'nature', name: 'Sunset Fade', blurb: 'Your name fades from rose pink into warm orange.' },
    { id: 'neon-sign', colour: 'blue', theme: 'arcade', name: 'Neon Sign', blurb: 'Bright cyan tubing with a soft glow, like a sign over a bar.' },
    { id: 'royal-seal', colour: 'gold', theme: 'royal', name: 'Royal Seal', blurb: 'Carved serif capitals in gold, with a light that passes over them.' },
    { id: 'arcade-cabinet', colour: 'pink', theme: 'arcade', name: 'Arcade Cabinet', blurb: 'Chunky arcade letters in hot pink with a yellow drop shadow.' },
    { id: 'frostbite', colour: 'white', theme: 'nature', name: 'Frostbite', blurb: 'Pale ice blue with a cold white edge.' },
    { id: 'firebrand', colour: 'red', theme: 'fire', name: 'Firebrand', blurb: 'Red-hot letters that flicker like a fire.' },
    { id: 'aurora-drift', colour: 'green', theme: 'space', name: 'Aurora Drift', blurb: 'Green and violet light slowly sliding through your name.' },
    { id: 'ink-script', colour: 'purple', theme: 'magic', name: 'Ink Script', blurb: 'Your name in a looping handwritten script, lilac ink.' }
];

// Dutch card backs: the same art Dutch unlocks by level, for sale here so you can have it early.
export const CARD_BACKS = [
    { id: 'emerald', colour: 'green', theme: 'games', name: 'Emerald Felt', level: 4, blurb: 'Deep green felt with a gold border.' },
    { id: 'azure', colour: 'blue', theme: 'games', name: 'Azure Frost', level: 7, blurb: 'Frosted blue with a snowflake rose.' },
    { id: 'crimson', colour: 'red', theme: 'games', name: 'Crimson Edge', level: 10, blurb: 'Dark red with sharp diamond lines.' },
    { id: 'jade', colour: 'green', theme: 'games', name: 'Jade Table', level: 14, blurb: 'Carved jade green with a spade crest.' },
    { id: 'violet', colour: 'purple', theme: 'games', name: 'Violet Dusk', level: 18, blurb: 'Delft tile pattern in violet.' },
    { id: 'rosegold', colour: 'pink', theme: 'royal', name: 'Rose Gold', level: 22, blurb: 'Blush and rose gold filigree.' },
    { id: 'onyx', colour: 'white', theme: 'royal', name: 'Onyx Black', level: 27, blurb: 'Black lacquer with a thin silver line.' },
    { id: 'inferno', colour: 'orange', theme: 'fire', name: 'Inferno', level: 32, blurb: 'Flames climbing up a black card.' },
    { id: 'gold', colour: 'gold', theme: 'royal', name: 'Royal Gold', level: 38, blurb: 'Gold leaf with a crown crest.' },
    { id: 'cosmic', colour: 'purple', theme: 'space', name: 'Cosmic Drift', level: 45, blurb: 'A nebula in violet and teal.' }
];

// DiceUp dice. The look lives in cosmetics.css and diceup.css under [data-dice="<id>"].
export const DICE_SKINS = [
    { id: 'obsidian', colour: 'gold', theme: 'royal', name: 'Obsidian', blurb: 'Polished black dice with gold pips.' },
    { id: 'ruby', colour: 'red', theme: 'games', name: 'Ruby', blurb: 'See-through red resin with white pips.' },
    { id: 'jade-stone', colour: 'green', theme: 'nature', name: 'Jade Stone', blurb: 'Green marbled stone with cream pips.' },
    { id: 'glacier', colour: 'blue', theme: 'nature', name: 'Glacier', blurb: 'Frosted ice blue with navy pips.' },
    { id: 'bullion', colour: 'orange', theme: 'royal', name: 'Bullion', blurb: 'Heavy gold dice with dark pips.' },
    { id: 'starlit', colour: 'purple', theme: 'space', name: 'Starlit', blurb: 'Midnight blue with a sprinkle of stars and silver pips.' }
];

export const DECORATION_IDS = DECORATIONS.map(d => d.id);
export const NAME_STYLE_IDS = NAME_STYLES.map(n => n.id);
export const CARD_BACK_IDS = CARD_BACKS.map(c => c.id);
export const DICE_SKIN_IDS = DICE_SKINS.map(d => d.id);

// Shop item id for a card back or a die (decorations and name styles use their own id).
export const itemIdFor = (type, id) => type === 'cardback' ? `cardback-${id}` : type === 'dice' ? `dice-${id}` : id;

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

// Card back art, the same files dutch.css uses.
const IMG = new URL('../img/', import.meta.url).href;
export const cardBackSrc = id => CARD_BACK_IDS.includes(id) ? `${IMG}dutch-skin-${id}.webp` : `${IMG}dutch-card-back.svg`;

// A die face (1 to 6) for shop cards and previews.
const PIPS = { 1: [[50, 50]], 2: [[27, 27], [73, 73]], 3: [[27, 27], [50, 50], [73, 73]], 4: [[27, 27], [73, 27], [27, 73], [73, 73]], 5: [[27, 27], [73, 27], [50, 50], [27, 73], [73, 73]], 6: [[27, 24], [73, 24], [27, 50], [73, 50], [27, 76], [73, 76]] };
export function dieFace(id, n) {
    return `<span class="shop-die" data-dice="${DICE_SKIN_IDS.includes(id) ? id : 'classic'}">${PIPS[n].map(([x, y]) => `<i style="left:${x}%;top:${y}%"></i>`).join('')}</span>`;
}
