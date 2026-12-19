# ChatLoop and Discord

The bridge links one ChatLoop text channel with one Discord text channel.
ChatLoop messages are sent through a channel webhook with the sender's name,
avatar and a `· ChatLoop` label. The text is a normal Discord message. Uploaded
images are file attachments. GIF links can show Discord's automatic preview.
Discord's own app label remains visible.

Discord messages retain the existing ChatLoop message structure. New imports
include the Discord avatar for display beside the name. Older messages keep
their existing appearance. Replies, images and GIFs continue to be forwarded.
Edits, deletions and reactions are not synchronized.

Cross-platform ping delivery and account-pair settings have been removed.
Mentions are forwarded as readable names without notifications. ChatLoop's
ordinary mentions within ChatLoop continue to work.

## Updating the bot

1. Deploy the separate `avatar-worker` and copy its public HTTPS address.
2. Download a fresh ZIP of the bot's current GitHub repository.
3. Extract the ChatLoop message updater and double-click **Build update.cmd**.
   Paste the bot ZIP path and the avatar Worker address when prompted.
   The updater needs Python 3.9 or newer.
4. Open the resulting `chatloop-message-update.zip` and extract its three
   Python files.
5. Upload those three files to the root of the bot's GitHub repository,
   replacing their matching files. Commit to the branch your bot deploys from.
6. Wait for your existing automatic deployment, then send a new message in
   each direction.

The updater keeps the current bot's connection code. It stops if it cannot
recognize the expected bridge structure. Do not upload the original bot ZIP
or any environment file to GitHub.

The bot creates or reuses one webhook named **ChatLoop Bridge** in the linked
Discord channel. Its Discord access must allow managing that channel's
webhooks. If the bot cannot create or use the webhook, forwarding to Discord
will retry and the service log will show the error.

## Avatars

The `avatar-worker` renders ChatLoop's selected glyph or initial with the
sender's solid colour or gradient. A Google photo is passed directly to
Discord when the sender has no selected glyph. If Discord cannot load the
photo, the bridge tries the matching initial. A failed Worker request can
leave the webhook's default avatar visible.

The updater stores the public Worker address in the generated bridge.
`CHATLOOP_AVATAR_BASE_URL` can override it. Avatar decorations and animation
are not rendered. See `avatar-worker/README.md` for deployment steps.

## Gift notifications

The website gift dialog includes an optional personal note. After a successful
gift, ChatLoop sends the recipient a DM naming the item. If the DM fails,
the dialog offers a retry without purchasing the item again.

## Existing settings and limits

The existing channel IDs and Firebase connection remain in use. An old
`CHATLOOP_DISCORD_MENTIONS` setting is no longer read. The optional
`CHATLOOP_DATABASE_URL` still supplies the channel unread marker.

Discord image imports remain limited to three per rolling hour for the
running bridge. Image processing requires Pillow in the bot environment.
ChatLoop's browser image allowance is separate. Existing free quotas still
apply.

## Local tests

```sh
python -B -m unittest discover -s integrations/discord/tests
node --test tests/*.test.mjs
```

The tests use simulated Discord calls. Live delivery, gift purchases and
avatar fetching should be checked after publishing.
