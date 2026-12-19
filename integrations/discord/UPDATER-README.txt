ChatLoop Discord webhook update

1. Download the current bot repository ZIP from GitHub.
2. Extract this updater ZIP.
3. Drag the bot ZIP onto "Build update.cmd".
   If Windows asks for Python, install Python 3 first.
4. Open "chatloop-webhook-update.zip" in the updater folder.
5. Extract it. Upload its three .py files to the root of your bot GitHub repo.
   Commit them to your usual deployment branch.
6. Publish the website changes, including assets/img/chatloop-avatars.
7. Wait for the bot deployment. Send a new message in each direction.

The bot will create or reuse a "ChatLoop Bridge" webhook in the linked
Discord channel. Its Discord access must allow managing channel webhooks.

The updater stops if it does not recognize the current bridge. In that case,
send the bridge Python file for a manual merge. Never share .env files or keys.

The optional CHATLOOP_PUBLIC_SITE_URL setting changes the public site address
used for built-in avatar pictures. The default is
https://shadowgaming2008.github.io.
