ChatLoop normal-message update

First deploy the separate ChatLoop avatar Worker and copy its public HTTPS URL.

1. Download the current bot repository ZIP from GitHub.
2. Extract this updater ZIP.
3. Double-click "Build update.cmd".
4. Paste the path to your bot ZIP when asked. You can use Windows
   "Copy as path" on the ZIP in File Explorer.
5. Paste the public avatar Worker URL when asked.
6. Open "chatloop-message-update.zip" in the updater folder.
7. Extract it. Upload its three .py files to the root of your bot GitHub repo.
   Commit them to the branch your bot deploys from.
8. Wait for automatic deployment, then send a new ChatLoop message.

Python 3.9 or newer is needed to build the update. The updater preserves the
current bot's connection code and stops if it cannot recognize the bridge.
Never upload the original bot ZIP, .env files or keys.
