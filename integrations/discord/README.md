# ChatLoop Discord bridge

This cog runs inside the existing Python Discord bot. It uses the existing
Discord session. ChatLoop members do not need Discord accounts. One ChatLoop
text channel is linked to one Discord text channel.

The connected project was checked on 18 December 2026. Its default Firestore
database is Standard edition, is eligible for the free tier, and has real-time
updates enabled. The site's existing server, channel and message paths were
also found. The bot host's live connection and image uploads still need testing.

Messages are copied in both directions. ChatLoop messages appear as Discord
embeds with the sender's name, message and a ChatLoop footer. The bot's
Discord header remains visible. It ignores bot and webhook messages on Discord and its own
ChatLoop messages to prevent loops. Edits, deletions, reactions and games are
not synchronized. Images and GIFs can be forwarded with the limits below.

## Images and GIFs

The website accepts PNG, JPEG, WebP and GIF uploads. Still images are resized
in the browser. Uploaded GIFs retain their animation and must be at most
96 KiB. The GIF picker continues to use its provider's links.

The bot displays ChatLoop uploads inside Discord embeds. It can import up to four
Discord image attachments per message, with three imports per rolling hour shared
by this running bridge. Still images are converted to WebP. Animations are
converted to GIF when needed. Each stored attachment is limited to 96 KiB.
Sources over 15 MB, unsupported animations, spoilers and items that cannot be
reduced are skipped with an attachment notice. The hourly count resets when
the bot restarts. It does not guarantee the project stays within free quotas.

Direct GIF links from Discord embeds are forwarded when Discord supplies one.
Provider links still depend on that provider being reachable. The bridge does
not proxy external GIFs. GIF picker messages are displayed as embed images
when Discord can load their links.

Install the free Pillow package in the bot environment for Discord image
conversion. Add `Pillow>=10` to the bot repository's existing requirements.
Keep `chatloop_bridge_media.py` alongside the other bridge modules.

## Updating the running bot

The running bot may contain Firebase connection changes absent from this
website copy. Obtain its current `chatloop_bridge.py` and
`chatloop_bridge_text.py` from the bot repository for a merge. Preserve the
live connection code and environment settings. The media update also needs
`chatloop_bridge_media.py` and Pillow. Publish the merged files through the
existing bot deployment process, then test both directions with a small image
and GIF.

## Optional linked mentions and reply previews

The bridge can match a ChatLoop user ID to a Discord user ID. No Discord login
is needed on ChatLoop. Add the optional `CHATLOOP_DISCORD_MENTIONS` setting to
the bot's existing environment file. Use a JSON object with both IDs as strings.
The following example contains fictional IDs.

```ini
CHATLOOP_DISCORD_MENTIONS='{"chatloopUser123":"123456789012345678"}'
```

Use one unique pair per person. In ChatLoop, select the person from the
`@` autocomplete list. Discord can notify the linked user when that mention
is forwarded. Discord user mentions for linked accounts become ChatLoop mentions.
Unlinked mentions are displayed as text. Role and channel mentions and custom
emoji are shown as readable text. The bridge does not send mass or role pings.

ChatLoop's mention inbox also requires the existing optional
`CHATLOOP_DATABASE_URL` to point to the website's Realtime Database URL.
Without it, linked mentions can appear in the channel but the bridge cannot
create inbox entries or update the unread marker.

Replies are shown as previews in both directions. Discord receives a quoted
preview in the forwarded message, and ChatLoop displays its reply preview.
Edits, deletions, and reactions remain unsynchronized.

Keep `chatloop_bridge_text.py`, `chatloop_bridge_media.py` and
`chatloop_bridge.py` paired when updating the bot.

## Before installing

The bot and ChatLoop can use different Firebase projects. If they match, the
bridge reuses `firebase_store._get_db()`. Otherwise it opens a separate named
Firebase app for ChatLoop. The default ChatLoop project ID is
`dutch-card-game-60d1c`. Set `CHATLOOP_FIREBASE_PROJECT_ID` if the website moves.

For separate projects, the named app uses the host's default application
identity. That identity must already be configured to access the ChatLoop
project. The website's public Firebase configuration does not supply a
server-side connection. Have the project administrator arrange that connection
on the bot host before starting the bridge. Keep credentials out of the website
and source repository. The bridge does not change Firebase access settings.

### Updating an installed bridge

For the current update, follow the merge instructions above. Keep the bot's
existing `firebase_store.py` and `bot.py`. After deployment, look for
`ChatLoop bridge started` in the logs.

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
3. Select a PNG, JPEG, WebP or small GIF in the chat composer and send it to a
   test conversation.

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

The installer copies the bridge modules, adds the startup hook, and saves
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

The bridge uses the bot's existing host. It adds no hosting subscription.
It consumes Firestore reads and writes, including one
checkpoint write per forwarded message. Keep the Firebase project on Spark and
the existing host on its current plan to avoid new paid services. If the free
quotas are exhausted, synchronization can pause or fail until capacity returns.

ChatLoop's image picker accepts PNG, JPEG and WebP files up to 15 MB before
resizing. The browser prefers WebP, resizes to at most 1280 pixels on the longest
side, and targets 64 KiB with a 96 KiB maximum. Browsers without WebP encoding
may use PNG. Images are stored with the message in Firestore and use its storage
and download allowance. Older attachments up to 200 KiB remain readable.

The app offers three image sends per rolling hour for each account in each browser.
This local allowance resets if browser data is cleared and is independent across
devices. It cannot guarantee that the whole project stays within its free quota.
GIF uploads must already be at most 96 KiB. The bridge still uses the channel IDs in the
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
