# ChatLoop and Discord

The bridge links one ChatLoop text channel with one Discord text channel.
ChatLoop messages are sent through a channel webhook with the sender's name,
avatar and a `· ChatLoop` label. The message is an embed with an accent colour
from the sender's profile. Discord's own app label remains visible.

Discord messages retain the existing ChatLoop message structure. New imports
include the Discord avatar for display beside the name. Older messages keep
their existing appearance. Replies, images and GIFs continue to be forwarded.
Edits, deletions and reactions are not synchronized.

Cross-platform ping delivery and account-pair settings have been removed.
Mentions are forwarded as readable names without notifications. ChatLoop's
ordinary mentions within ChatLoop continue to work.

## Updating the bot

1. Download a fresh ZIP of the bot's current GitHub repository.
2. Extract the ChatLoop webhook updater and open its folder.
3. Drag the bot ZIP onto **Build update.cmd**. The updater needs Python 3.
4. Open the resulting `chatloop-webhook-update.zip` and extract its three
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

## Publishing the website

Publish the changed website files and the `assets/img/chatloop-avatars`
folder through your usual GitHub Pages deployment. The folder contains the
public images for ChatLoop's built-in avatar pictures. The bot uses
`https://shadowgaming2008.github.io` as the public site address by default.
If ChatLoop uses another address, set `CHATLOOP_PUBLIC_SITE_URL` to its
public HTTPS base address in the bot's existing environment settings.

Photo URLs must be reachable by Discord. If Discord rejects a photo URL,
the bridge retries with the webhook's default avatar. Built-in avatar
pictures use a fixed purple background. The embed uses the profile's first
colour for solid and gradient profiles.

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

The tests use simulated Discord calls. Live delivery and avatar fetching
should be checked after publishing.
