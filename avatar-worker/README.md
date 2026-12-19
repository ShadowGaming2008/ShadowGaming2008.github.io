# ChatLoop avatar Worker

This Worker renders the avatar choices already stored with ChatLoop messages.
It draws the selected glyph or initial over the user's solid colour or gradient.
Google profile photos are sent directly to Discord by the bridge. The Worker
provides a matching initial if Discord cannot load a photo.

The Worker receives only the colour, glyph or initial needed to draw an image.
It uses no Firebase connection or stored user database. Decorative frames and
animated effects are not included in the rendered image.

## Deploy on Windows

1. Install a current Node.js LTS release if Node.js is not already installed.
2. Extract the avatar Worker ZIP and open its folder.
3. Double-click **Deploy avatar worker.cmd**.
4. Choose a new Worker name. If **chatloop-avatar** is unused, press Enter.
5. Complete the Cloudflare sign-in prompt if it appears.
6. Copy the public `https://…workers.dev` address printed after deployment.
7. Use that address when the ChatLoop bot updater asks for the avatar Worker URL.

The Worker uses Cloudflare Workers' free allowance when the account is on the
Free plan. Requests and CPU time count against the plan's limits.

## Local tests

```sh
node --test tests/*.test.mjs
```
