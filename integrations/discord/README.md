# ChatLoop Discord bridge

This cog runs inside the existing Python Discord bot. It uses the bot's existing
Firestore connection and Discord session. ChatLoop members do not need Discord
accounts. One ChatLoop text channel is linked to one Discord text channel.

The connected project was checked on 18 December 2026. Its default Firestore
database is Standard edition, is eligible for the free tier, and has real-time
updates enabled. The site's existing server, channel and message paths were
also found. The bot host's live connection and image uploads still need testing.

Messages are copied in both directions. The bridge preserves the author's name
in the message text. It ignores bot and webhook messages on Discord and its own
ChatLoop messages to prevent loops. Edits, deletions, reactions, games, GIFs and
image files are not synchronized. Image captions are forwarded as text, and
image-only messages get an attachment label. The bridge never downloads remote media.

## Before installing

The bot must already be connected to the same Firestore project as ChatLoop.
The supplied bot uses `firebase_store._get_db()`. The bridge checks its project
ID against `dutch-card-game-60d1c` before starting. If ChatLoop moves projects,
set `CHATLOOP_FIREBASE_PROJECT_ID` to the new site project ID.

The bridge uses an internal sender label for imported messages. It does not
require a separate ChatLoop account. Existing installations can remove the old
`CHATLOOP_BRIDGE_UID` setting when updating the cog.

Open the ChatLoop channel and copy the two IDs from
`#/s/<server-id>/<channel-id>`. Get the Discord channel ID from Discord's
Copy Channel ID option. The existing bot needs to be able to read that channel's
message history and send messages there.

## Publish the website changes

1. In the website repository, include `index.html`, `assets/css/app.css`,
   `assets/js/chat.js`, `assets/js/image-attachments.js` and
   `assets/js/image-budget.js` in your commit.
   The `integrations/discord` folder contains the bot integration source and
   these instructions.
2. Push the changes to the branch used by GitHub Pages. Wait for its deployment
   to finish, then reload ChatLoop.
3. The image button should appear in the chat composer. Select a PNG, JPEG or
   WebP and send it to a test conversation.

## Get the channel IDs

1. Open the target ChatLoop text channel. Its URL ends in
   `#/s/<server-id>/<channel-id>`. Copy the two values separately.
2. In Discord desktop, open User Settings, then Advanced and enable Developer
   Mode. Right-click the target text channel and select Copy Channel ID.

## Install

The GitHub update archive contains a patched `bot.py`,
`chatloop_bridge.py` and `chatloop_bridge_text.py`. Upload those three files
to the root of the bot repository, replacing its matching `bot.py`. Keep the
other repository files. The updated `bot.py` was made from the supplied archive.
If the repository has changed since then, use the installer below to preserve
those changes.

On GitHub, open the bot repository, choose Add file > Upload files, and upload
only the three Python files listed above to the repository root. Commit them
to the branch your bot deploys from. Keep `firebase_store.py` and the rest of
the repository in place.

Alternatively, install directly on the host as described below.

Upload and extract this package somewhere on the bot host. Find the bot's
working directory with

```sh
systemctl show discord-bot.service --property=WorkingDirectory --value
```

Run the installer with the extracted package path and the directory containing
`bot.py` and `firebase_store.py`. For example

```sh
python3 /path/to/package/install_bridge.py /home/ubuntu/bot --check
python3 /path/to/package/install_bridge.py /home/ubuntu/bot
```

The installer copies the two cog files, adds the startup hook, and saves
`bot.py.chatloop-backup`. It stops if a different cog or backup would be
overwritten. The included `bot.py.patch` is an alternative for applying the
startup change in the bot's Git repository. Keep the cog files and startup
change in that repository if its deployment replaces local files.

Add these variables to the environment of `discord-bot.service` using its
existing service configuration. If it has no environment file, a systemd
drop-in can contain the following, with your own IDs

```ini
[Service]
Environment="CHATLOOP_SERVER_ID=your-server-id"
Environment="CHATLOOP_CHANNEL_ID=your-channel-id"
Environment="DISCORD_CHANNEL_ID=your-discord-channel-id"
Environment="CHATLOOP_DATABASE_URL=https://dutch-card-game-60d1c-default-rtdb.europe-west1.firebasedatabase.app"
```

The database URL enables ChatLoop's unread indicator. It is optional. A shell
`export` alone does not update an already-running systemd service. To edit the
drop-in and restart the bot

```sh
sudo systemctl edit discord-bot.service
sudo systemctl daemon-reload
sudo systemctl restart discord-bot.service
journalctl -u discord-bot.service -n 50 --no-pager
```

Look for `ChatLoop bridge started`. Send a test message in each channel.
Check the website's image button separately. If either direction fails, look
for the bridge error in the service log. The bot must use the same Firebase
project as the website.
The first start begins with new messages. Later starts resume from saved
checkpoints, including Discord messages sent while the bot was offline.
Firestore checkpoints live in `chatloopBridgeState`, one document per mapping.
Only run one bot instance for a given mapping. A crash after sending to Discord
but before saving its checkpoint can produce a duplicate.

## Cost and limits

The bridge uses the bot's existing host and Firestore connection. It adds no
hosting subscription. It consumes Firestore reads and writes, including one
checkpoint write per forwarded message. Keep the Firebase project on Spark and
the existing host on its current plan to avoid new paid services. If the free
quotas are exhausted, synchronization can pause or fail until capacity returns.

ChatLoop's image picker accepts PNG, JPEG and WebP files up to 15 MB before
resizing. The browser prefers WebP, resizes to at most 1280 pixels on the longest
side, and targets 64 KiB with a 96 KiB maximum. Browsers without WebP encoding
may use PNG. Images are stored with the message in Firestore and use its storage
and download allowance. Older attachments up to 200 KiB remain readable.

The app offers six image sends per rolling hour for each account in each browser.
This local allowance resets if browser data is cleared and is independent across
devices. It cannot guarantee that the whole project stays within its free quota.
Animated uploads are not supported. The bridge still uses the channel IDs in the
service configuration. The requested owner-only channel-link toggle is not yet
implemented.

The free Firestore allowance includes 1 GiB stored data, 50,000 reads and
20,000 writes per day, and 10 GiB monthly outbound transfer. Limits are shared
with the rest of the site. See
https://firebase.google.com/docs/firestore/quotas for current figures.

## Verification

Run the local tests from the website repository with
`python3 -B -m unittest discover -s integrations/discord/tests -v` and
`node --test tests/image-attachments.test.mjs tests/image-budget.test.mjs`.
These use simulated services.
The live Discord and Firebase connections still need a test after installation.
