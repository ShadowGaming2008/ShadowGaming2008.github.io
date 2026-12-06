# ChatLoop cosmetics effects: visual handoff

## Goal

Build the visual layer for the existing ChatLoop cosmetic system. Keep the visuals original and polished, matching the app’s purple/teal palette and dark Discord-like interface. The shop, token economy, quest progress, Firebase data, and game rules are already owned by the main implementation and must stay untouched.

## Existing integration hooks

### Profile effects

When a user opens a profile card, the root element is:

    <div class="pcard pc-profile-fx profile-fx-intro profile-fx-loop" data-profile-effect="moonlit-surge">

The data-profile-effect value is one of:

- moonlit-surge
- starfall
- prism-bloom

profile-fx-intro is removed after **4.6 seconds**. Use it for the one-time, more dramatic reveal. profile-fx-loop remains while the card is open; use it for a smaller, quiet loop after the intro. When there is no equipped effect, the special class and data attribute are absent.

Create the effect as decorative layers around the profile card/banner, not over the user’s text or controls. Keep the intro within the card bounds, avoid shifting layout, and make the looping state substantially calmer than the intro. The profile card can be opened from chat, members, DMs, and friend views, and is responsive to narrow screens.

### Avatar decorations

Every shared avatar rendered by avatar() can be wrapped as:

    <span class="av-cosmetic" data-decoration="orbiting-comets">
      <span class="av">…the unchanged player photo/emoji/initial…</span>
      <span class="av-decoration" aria-hidden="true"></span>
    </span>

Available IDs:

- orbiting-comets
- starlight-crown
- pixel-spark

The wrapper uses the avatar’s actual rendered width and height. Avatars range from about 16 px in reply previews to 112 px in voice/member surfaces. Decorations must scale cleanly, stay outside the face area, never block clicks, and remain legible in the small 24/32 px cases. The existing avatar() photo, emoji and initial output is intentionally unchanged inside the wrapper.

## Visual direction

- moonlit-surge: a short violet/indigo crescent-like energy sweep with a few crisp particles, resolving into a subtle, low-contrast orbit.
- starfall: a compact, warm-gold constellation burst with a clear beginning and gentle lingering star drift.
- prism-bloom: a clean teal/violet glassy bloom that expands once, then settles to a faint iridescent edge.
- orbiting-comets: two distinct teal comet strokes with restrained glow and no dense particle spray.
- starlight-crown: a small, readable crown arc made from a few violet/gold stars; keep the avatar itself visible.
- pixel-spark: a handful of crisp square sparks on a simple orbit; avoid blur that makes the pixels look muddy.

Use CSS and small inline SVG layers where helpful. Do not add remote images, external animation packages, audio, flashing, or large canvas loops. Keep the text and avatar readable in both dark and light themes. Use prefers-reduced-motion: reduce to provide a calm static treatment and avoid long-running expensive animations. Decorative elements must be pointer-events:none and aria-hidden.

## Scope boundaries

- Change only the effects/decorations visuals and, if needed, the handoff-consistent preview art.
- Do not change cosmetic IDs, shop prices, token rewards, cooldowns, Firestore paths/rules, or profile field names (profileEffect, avatarDecoration).
- Do not modify games/diceup/game.js, games/diceup/engine.js, Dutch game logic, or DiceUp player token icons.
- Do not change the 4.6 second intro timer or remove the persistent loop class; the main app owns this behavior.
- Keep all effects CSS-only or repo-local, free-tier, and easy to remove by unequipping.

## Review checklist

- Check each of the six items in the profile-card preview and at 24, 32, 40, 80, and 112 px avatar sizes.
- Check dark and light themes, narrow phone layout, and reduced-motion mode.
- Verify the one-time profile effect is visibly distinct from its quieter loop.
- Verify avatar decorations never cover eyes/faces, status dots, or click targets.