You are reviewing and polishing a website by using it in a browser. Look at every screen, click everything, and judge what a player actually sees.

## The site
Folder: C:\Users\shado\Music\ShadowGaming2008.github.io (a static GitHub Pages site, plain HTML, CSS and ES modules, no build step).
- Chat hub (a Discord-style friends app): index.html, assets/js/*.js, assets/css/app.css, assets/css/cosmetics.css
- Dutch (a memory card game): dutch.html, app.js, assets/css/dutch.css
- DiceUp (a property board game): games/diceup/game.js, engine.js, dice3d.js, diceup.css

## Run it without signing in
1. In the site folder run: python -m http.server 5510
2. These preview pages use a fake Firebase with seeded players, so no account is needed:
   - Hub: http://localhost:5510/_preview/hub.html  (also open #/games, #/shop, #/quests, #/friends, and click members, DMs, profiles, settings)
   - Dutch table with 6 players: http://localhost:5510/_preview/dutch.html  (add ?n=2 up to ?n=6 for player counts, ?view=home for the home screen)
   - DiceUp game with 4 players: http://localhost:5510/_preview/diceup.html  (add ?view=lobby for the lobby)
3. Check every screen at 1440x900, 1366x768, 1024x768 and a sideways phone (844x390).
4. The previews cache scripts. After editing a file, hard-reload (Ctrl+Shift+R).

## What to do
1. Review first. Play through every screen: roll the dice, buy, build houses, open player and tile popouts, start a trade, place a bid; in Dutch play turns, snap, call Dutch; in the hub send messages, open the shop and library. Write a numbered list of every problem with a screenshot or the exact screen and size: layout breaks, overlap, cut-off text, uneven spacing, mismatched sizes, broken or stuck states, actions with no visible feedback, choppy animation, confusing wording, console errors.
2. Then fix them, in this order: spacing (4px grid), colour, icons, wording, type, layout, details, motion. Re-check each fix in the browser at all four sizes.
3. Finish with a short report: what you changed in which file, and anything you left for the owner to decide.

## Rules
- Keep each part's own look. The hub is a dark chat app; Dutch and DiceUp have their own styles. DiceUp keeps its own names and art.
- In-game windows are popouts that float over the game next to what was clicked (like a right-click menu, no dark backdrop). Do not turn them back into full-screen pop-ups.
- DiceUp dice are WebGL 3D rounded dice (dice3d.js loads three.js from a CDN, so you need internet). Keep them 3D.
- No emoji in the interface; icons come from the SVG set in assets/js/icons.js.
- No AI-slop tells: no gradient text, no glowing buttons, no uppercase tracked labels, no exclamation marks, no em dashes in copy, no "New" sparkle badges, no pulsing for no reason.
- No Discord branding and no copying other games' names, art or look.
- Do not change game rules. Dutch: one snap per discard, draw when your hand is empty, a full final turn after Dutch is called, then a snap window.
- Do not touch firestore.rules or database.rules.json, do not deploy, do not commit or push. The owner reviews and pushes.
- Do not add npm packages or a build step.
- Do not sign in to anything or create accounts.
