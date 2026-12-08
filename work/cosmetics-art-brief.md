# ChatLoop cosmetics: art brief for image generation

Paste the **style anchor** into a new GPT chat first, then send the item prompts one at a time in the same chat so every image matches.

GPT makes still images. The motion (sweeps, drifting, flicker, the intro and loop timing) is added in code, so each prompt asks for clean, separate pieces I can move.

## Where to put the files

Save each file into `assets/img/cosmetics/src/` with exactly the file name given in the item's prompt (PNG is fine; I convert them to WebP). Tell me when a batch is in and I'll cut, animate and wire them up.

You don't need all of them at once. A good first batch: **Moonlit Surge, Card Storm, Dice Rain, Starlight Crown**.

---

## 1. Style anchor (send this first)

```
You are making cosmetic art for a game chat app's profile cards and avatars. Every image in this chat must share one style:

STYLE: polished 2D game cosmetic illustration. Painterly but clean: crisp silhouettes, soft cel shading with gentle airbrushed glow, strong rim light, rich saturated colour. Light comes from the top left. Fine detail that still reads when small. Subtle hand-painted texture, no noise or grain.

ALWAYS: transparent background (PNG with alpha). Every element fully inside the image with clear empty space around it. No text, letters, numbers, logos, watermarks, UI, frames, borders or signatures. No people or faces. No lightning bolts.

If a transparent background is impossible: use a flat pure #FF00FF magenta background for solid objects, and a flat pure #000000 black background for glows, light and sparks. Never put a shadow or gradient on the background.

Reply "ready" and wait for the first item.
```

---

## 2. How the pieces are used

**Profile effects** play over the whole profile card (portrait, about 2:3).
1. **Hero frame**: the big intro moment across the whole card. Fades out after about 3 seconds.
2. **Parts sheet**: separate pieces I animate. It includes the small **loop piece** that stays on the card afterwards, in a corner or along an edge, and keeps moving gently.

Card layout for reference, measured from the real card (320 px wide) and scaled to the 1024 × 1536 hero frame:
- Banner: from the top down to y = 205 px.
- Avatar: a circle centred at x = 192, y = 230, 294 px wide.
- Name and text: y = 330 to about 920, left-aligned, starting at x = 40.

I anchor every hero frame to the card's top edge, so these points line up exactly in the app. GPT won't hit them to the pixel; I nudge each image in code until it does.

**Avatar decorations** frame a round avatar (1024 × 1024 images).
- The avatar is a circle in the exact centre, **732 px wide** (71.5% of the image).
- The decoration lives in the ring outside that circle. It may overlap the circle's edge by up to 40 px, and never covers the middle.

---

## 3. Profile effects (7)

Each effect needs **two images**.

### Moonlit Surge (violet, night sea)

Palette: deep indigo #1a0f3d, violet #6b4fd8, lavender #b59cff, moon white #f4efff.

```
Item: "Moonlit Surge" profile effect. Two images.

Image 1, file moonlit-surge-hero.png, 1024x1536 portrait, transparent background:
A towering violet ink-and-watercolour ocean wave sweeps diagonally up across the whole frame from the bottom left, cresting near the top with curling lavender-white foam and spray. A large glowing crescent moon sits in the top right with a soft halo. Small four-point stars glint between the spray. The wave covers about 70% of the frame; the top left stays mostly open sky.

Image 2, file moonlit-surge-parts.png, 1024x1024, transparent background, a 3x3 grid of separate pieces, each centred in its cell with at least 24px of empty space around it, nothing touching or overlapping:
1 crescent moon with soft halo
2 long horizontal wave crest with foam (fills the cell width)
3 foam spray burst
4 small curling wave, sized to sit in the top right corner of a card banner (this one loops)
5 large four-point star sparkle
6 medium four-point star sparkle
7 tiny star cluster
8 violet mist cloud puff
9 diagonal moonbeam ray, soft
```

### Starfall (gold comets, night sky)

Palette: midnight navy #0b1033, gold #ffd36b, warm white #fff6dc.

```
Item: "Starfall" profile effect. Two images.

Image 1, file starfall-hero.png, 1024x1536 portrait, transparent background:
A huge golden comet streaks from the top right to the bottom left across the whole frame. Its long glowing tail breaks apart into dozens of smaller falling stars and gold star dust that rain down the frame. Two smaller shooting stars cross in the background.

Image 2, file starfall-parts.png, 1024x1024, transparent background, 3x3 grid of separate pieces with 24px empty space around each:
1 comet head with a long tail, horizontal, pointing left (fills the cell width)
2 small shooting star, horizontal
3 large gold four-point sparkle
4 medium gold four-point sparkle
5 small gold four-point sparkle
6 cluster of star dust
7 short constellation of five connected stars
8 soft golden glow orb
9 small cluster of three stars with one tiny shooting star, sized for the top right corner of a card banner (this one loops)
```

### Prism Bloom (crystal, rainbow light)

Palette: clear crystal with rainbow refraction (pink #ff6b9a, amber #ffb84d, mint #5ef2b4, sky #55c7ff, violet #9b7bff) on white light.

```
Item: "Prism Bloom" profile effect. Two images.

Image 1, file prism-bloom-hero.png, 1024x1536 portrait, transparent background:
Clear crystal prism shards burst outward from a point at 19% from the left and 15% from the top, flying across the whole frame. Rainbow light beams fan out from the same point, refracting through the glass. Bright glints sit on the shard edges.

Image 2, file prism-bloom-parts.png, 1024x1024, transparent background, 3x3 grid of separate pieces with 24px empty space around each:
1 to 5 five different clear crystal shards (triangle, long sliver, broken diamond, chunky wedge, small chip), each with rainbow edge refraction
6 single rainbow light beam, diagonal, soft
7 thin glowing rainbow ring, a perfect circle with a transparent centre (this one loops around the avatar)
8 white glass glint
9 small rainbow sparkle
```

### Aurora Veil (northern lights)

Palette: teal #3de0b4, violet #7b6cf6, deep night #071226, snow white.

```
Item: "Aurora Veil" profile effect. Two images.

Image 1, file aurora-veil-hero.png, 1024x1536 portrait, transparent background:
Tall curtains of green and violet aurora drape from the top of the frame to the bottom in soft folds, glowing and translucent. A faint snowy mountain ridge silhouette runs along the bottom edge. Small stars glint between the curtains.

Image 2, file aurora-veil-parts.png, 1024x1024, transparent background, 3x3 grid of separate pieces with 24px empty space around each:
1 wide horizontal aurora ribbon (fills the cell width)
2 tall vertical aurora curtain
3 second, thinner aurora ribbon in violet
4 snowy mountain ridge strip, wide and short
5 star cluster
6 single bright star
7 soft teal glow cloud
8 soft violet glow cloud
9 short, wavy aurora band sized to sit across the top of a card banner (this one loops)
```

### Ember Drift (fire)

Palette: deep red #8a1a0a, orange #ff6a1f, amber #ffb347, ember yellow #ffe680.

```
Item: "Ember Drift" profile effect. Two images.

Image 1, file ember-drift-hero.png, 1024x1536 portrait, transparent background:
A wall of painterly flames rises from the bottom of the frame, reaching about two thirds of the way up, with heat shimmer and hundreds of glowing embers flying upward and outward. The flame tips curl and break into sparks. The top third stays clear apart from floating embers.

Image 2, file ember-drift-parts.png, 1024x1024, transparent background, 3x3 grid of separate pieces with 24px empty space around each:
1 tall flame tongue
2 second tall flame tongue, different shape
3 short wide flame
4 cluster of embers
5 single large glowing ember
6 smoke wisp, dark grey and soft
7 burst of sparks
8 heat glow, soft orange
9 low strip of small flames, wide and short, meant to run along the bottom edge of a card (this one loops)
```

### Card Storm (playing cards, for Dutch)

Palette: ivory cards #fffdf8, red suits #e0475b, charcoal suits #24203a, gold edging #e3b341, magic violet trails #8f6bff.

```
Item: "Card Storm" profile effect. Two images.

Image 1, file card-storm-hero.png, 1024x1536 portrait, transparent background:
A whirlwind of about twenty playing cards spirals through the whole frame, some face up (hearts, spades, diamonds, clubs; corner symbols only, no letters or numbers), some showing an original violet-and-gold card back pattern. The cards are tilted at many angles with soft violet motion trails behind them. Not a real card brand.

Image 2, file card-storm-parts.png, 1024x1024, transparent background, 3x3 grid of separate pieces with 24px empty space around each:
1 card face up with a large heart symbol, flat front view
2 card face up with a large spade symbol, flat front view
3 card face up with a large diamond symbol, tilted in 3D
4 card back (violet and gold pattern), flat front view
5 card back, tilted in 3D
6 card seen edge-on, mid flip
7 violet motion swoosh trail
8 small gold sparkle
9 a fan of three cards (heart, spade, card back) peeking in from the top right corner, sized for a card banner corner (this one loops)
```

### Dice Rain (dice, for DiceUp)

Palette: glossy ivory dice #f7f2e6, navy pips #2a2440, gold trim #e3b341, felt green #1f6b4f.

```
Item: "Dice Rain" profile effect. Two images.

Image 1, file dice-rain-hero.png, 1024x1536 portrait, transparent background:
Ten chunky glossy dice with rounded corners tumble down through the whole frame at different angles and depths. Three of them bounce on the bottom edge with small dust puffs and impact sparkles. Motion streaks trail behind the falling dice.

Image 2, file dice-rain-parts.png, 1024x1024, transparent background, 3x3 grid of separate pieces with 24px empty space around each:
1 die showing 6 on top, three-quarter view
2 die showing 5 on top, three-quarter view
3 die showing 3, tilted on one corner
4 die showing 1, flat front view
5 die mid tumble with a slight motion blur
6 dust puff from an impact
7 vertical motion streak
8 small gold sparkle
9 two dice resting together, one showing 6 and one showing 3, sized for the top right corner of a card banner (this one loops)
```

---

## 4. Avatar decorations (7)

One image each: 1024 × 1024, transparent, with an empty centre circle 732 px wide. Add this line to every decoration prompt (it's already included below):

`The centre of the image is an empty circle 732px wide where a round avatar photo will go; keep it clear. The decoration wraps around that circle and may overlap its edge by at most 40px.`

```
File orbiting-comets.png, 1024x1024, transparent background. Avatar decoration "Orbiting Comets": two teal-white comets with long glowing tails following a circular orbit around the avatar, one at the top right and one at the bottom left, with faint star dust along the orbit path. Palette teal #5ff2e0, ice white #effffc, deep blue glow. The centre of the image is an empty circle 732px wide where a round avatar photo will go; keep it clear. The decoration wraps around that circle and may overlap its edge by at most 40px.
```

```
File starlight-crown.png, 1024x1024, transparent background. Avatar decoration "Starlight Crown": an ornate gold crown set with violet gems, sitting tilted on the top left of the avatar circle, with four small twinkling stars around the ring. Palette gold #f2b941 to #b9761c, violet gems #8f6bff, star cream #fff1bd. The centre of the image is an empty circle 732px wide where a round avatar photo will go; keep it clear. The decoration wraps around that circle and may overlap its edge by at most 40px.
```

```
File pixel-spark.png, 1024x1024, transparent background. Avatar decoration "Pixel Spark": crisp pixel-art (chunky square pixels, no anti-aliasing) ring of arcade sparks, tiny pixel stars and hearts spaced evenly around the avatar circle. Palette hot pink #ff5f8f, yellow #ffd447, cyan #5ff2e0, violet #9b7bff. The centre of the image is an empty circle 732px wide where a round avatar photo will go; keep it clear. The decoration wraps around that circle and may overlap its edge by at most 40px.
```

```
File golden-laurel.png, 1024x1024, transparent background. Avatar decoration "Golden Laurel": a winner's laurel wreath of gold leaves wrapping the left, right and bottom of the avatar circle, the two branches meeting at the bottom with a small gold medal and red ribbon. Polished metal leaves with highlights. The centre of the image is an empty circle 732px wide where a round avatar photo will go; keep it clear. The decoration wraps around that circle and may overlap its edge by at most 40px.
```

```
File ember-ring.png, 1024x1024, transparent background. Avatar decoration "Ember Ring": painterly flames licking up around the bottom half of the avatar circle, with glowing embers and sparks floating up the sides. Palette deep red #c2240e, orange #ff6a1f, amber #ffb347, yellow tips #ffe680. The centre of the image is an empty circle 732px wide where a round avatar photo will go; keep it clear. The decoration wraps around that circle and may overlap its edge by at most 40px.
```

```
File dice-orbit.png, 1024x1024, transparent background. Avatar decoration "Dice Orbit": two chunky glossy ivory dice with navy pips on a thin gold dust orbit ring around the avatar, one die at the top right (showing 5) and one at the bottom left (showing 3). The centre of the image is an empty circle 732px wide where a round avatar photo will go; keep it clear. The decoration wraps around that circle and may overlap its edge by at most 40px.
```

```
File card-fan.png, 1024x1024, transparent background. Avatar decoration "Card Fan": a fanned hand of three playing cards (heart, spade, and a violet-and-gold card back; suit symbols only, no letters or numbers) tucked behind the top right of the avatar circle, as if held over a shoulder, with one small gold sparkle. The centre of the image is an empty circle 732px wide where a round avatar photo will go; keep it clear. The decoration wraps around that circle and may overlap its edge by at most 40px.
```

---

## 5. Optional: shop banner

```
File shop-banner-table-legends.png, 1536x1024 landscape. A game table seen from slightly above: green felt, scattered playing cards with an original violet-and-gold card back, glossy ivory dice mid-roll, gold coins, warm lamp light from the top left, deep shadows at the edges. Leave the left 45% calmer and darker so white text can sit there. No text, no logos, no people.
```
