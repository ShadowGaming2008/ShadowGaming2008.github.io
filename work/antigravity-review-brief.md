# Review and polish brief: ChatLoop (hub, Dutch, DiceUp)

Paste this into Antigravity's agent with the folder `C:\Users\shado\Music\ShadowGaming2008.github.io` open.

## What the site is
A static GitHub Pages site. Friends chat in a Discord-style hub and play two browser games together.
- Hub: `index.html`, `assets/js/*.js`, `assets/css/app.css`, `assets/css/cosmetics.css`
- Dutch (memory card game): `dutch.html`, `app.js`, `assets/css/dutch.css`
- DiceUp (property board game): `games/diceup/index.html`, `game.js`, `engine.js`, `dice3d.js`, `diceup.css`
- Firebase (Auth, Firestore, Realtime Database). Rules: `firestore.rules`, `database.rules.json`

## How to run it without signing in
1. In the repo folder run `python -m http.server 5510`.
2. Open the offline previews, which use fake Firebase and seeded players:
   - Hub: http://localhost:5510/_preview/hub.html (try `#/games`, `#/shop`, `#/quests`, `#/friends`)
   - Dutch: http://localhost:5510/_preview/dutch.html
   - DiceUp: http://localhost:5510/_preview/diceup.html
3. Check each page at 1440x900, 1366x768 (Chromebook), 1024x768 and a sideways phone (844x390).

## Your job
1. **Review first.** Go through every screen: hub chat, DMs, friends, member list, profile popout, settings, game library, shop, quests, the Dutch table (lobby and play with 2 to 6 players) and the DiceUp board (lobby, rolls, buying, auctions, trades, debt, game over). List every problem as one line with the file and what is wrong: layout bugs, overlap, cut-off text, misaligned spacing, inconsistent sizes, broken states, confusing copy, missing feedback for an action, animations that stutter.
2. **Then fix** in this order: spacing on a 4px grid, colour, icons, copy, type, layout, details, motion. Keep each game's own style: the hub is a dark Discord-like chat app, Dutch and DiceUp each have their own look.
3. **Report** what you changed per file and anything you left for the owner to decide.

## Rules
- Do not rename the product, add Discord branding or copy Discord, Rich Up or any other game's names, art or look.
- No emoji in the interface. Icons come from the SVG sprite in `assets/js/icons.js`.
- No AI-slop tells: no gradient text on chrome, no glows on buttons, no uppercase tracked labels, no exclamation marks, no em dashes in copy, no "✨ New" badges, no pulsing for no reason.
- Do not change game rules (Dutch: one snap per discard, draw when your hand is empty, a full final turn after Dutch is called, then a snap window).
- Do not touch `firestore.rules` or `database.rules.json`, do not deploy anything and do not commit. The owner reviews and pushes.
- Do not add npm packages or a build step. The site is plain HTML, CSS and ES modules.
- Test every change in the preview pages above, and with 6 players in both games.
