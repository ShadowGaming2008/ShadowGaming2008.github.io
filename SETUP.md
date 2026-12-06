# Free-tier setup for voice and GIF search

This site is hosted as static GitHub Pages files. The repository contains no deployed services or provider secrets. Do not enable billing, add a card, select a paid plan, or add paid add-ons while following these steps.

## Group voice calls

The app shows a built-in Voice Lounge channel in each server, with a persistent connection card and controls. It supports one active, audio-only group call per server at a time, with an 8 person maximum. Firestore stores call state and member presence only. WebRTC audio goes directly through LiveKit Cloud. The call starts muted; participants can mute, unmute, leave, or (the host) end the call. Video publishing is denied by the token service.

### Free services and limits checked 6 December 2026

- LiveKit Cloud Build is $0, requires no card according to LiveKit support, and hard-caps WebRTC usage at 5,000 participant-minutes per month. It also lists 50 GB downstream data. New usage fails after the Build allowance is reached; it does not bill overage on Build. [Quotas](https://docs.livekit.io/deploy/admin/quotas-and-limits/) · [Build plan card requirement](https://community.livekit.io/t/trying-to-understand-how-cloud-limit-on-stt-and-tts-reset/1107/7)
- Cloudflare Workers Free is available without enabling its $5/month Workers Paid plan. The free limit is 100,000 Worker requests/day (resetting at midnight UTC), 10 ms CPU per invocation, and 128 MB memory. When the daily cap is exceeded, Cloudflare rejects Worker requests (1027). Do not switch the account to Workers Paid. [Pricing and limits](https://developers.cloudflare.com/workers/platform/pricing/) · [Free-account setup](https://developers.cloudflare.com/changelog/product-group/core-platform/4/)
- Firebase Authentication and Firestore stay on the existing no-cost setup. Current Firestore free usage includes 50,000 reads/day, 20,000 writes/day, 20,000 deletes/day, and 1 GiB stored data. [Firestore pricing](https://firebase.google.com/docs/firestore/pricing)

### Setup

1. Create a LiveKit Cloud **Build** project. Keep it on Build and do not add a payment method. Copy its WebSocket URL, API key, and API secret.
2. Create a Cloudflare account on the **Free** plan, without adding a payment method. From `voice-worker/`, run `npm install`, then `npx wrangler login`, set the Worker secrets below, and run `npx wrangler deploy`. This is a manual deployment you control. The Worker source is in `voice-worker/src/index.js`.
3. Set these Worker secrets with Wrangler (each command prompts for its value; use the actual Firebase web API key already present in `assets/js/firebase.js`; it is a Firebase client identifier, not a service-account secret):

   - `FIREBASE_API_KEY`
   - `LIVEKIT_API_KEY`
   - `LIVEKIT_API_SECRET`
   - `LIVEKIT_URL`

   Run `npx wrangler secret put FIREBASE_API_KEY`, then repeat with each remaining name. Use the LiveKit URL beginning `wss://`.

   The API secret must only be a Worker secret. Never put it in JavaScript, HTML, Firebase data, or this file. `FIREBASE_PROJECT_ID` and the expected site origin are in `voice-worker/wrangler.toml`.
4. Put the deployed Worker HTTPS endpoint in `VOICE_TOKEN_URL` in `assets/js/config.js`. The GIPHY key can be added there too (see below). Redeploy the static site through your own normal process.
5. Paste the **full updated `firestore.rules` file** into Firebase Console → Firestore Database → Rules, review it, and click **Publish**. This is required for call presence records. These rules do not carry audio. No RTDB rules change is needed.

The Worker validates Firebase ID tokens with Identity Toolkit, reads server membership and call state through Firestore using that same user token, and only mints short-lived LiveKit tokens for a current server member who has reserved a slot in an active call. The token cannot create/delete rooms, publish video, or send LiveKit data. A room gets a LiveKit-side cap of 8 participants. The app also limits its participant map to 8. The first participant creates the new room with that server-side cap.

The 5,000 participant-minute monthly allowance is shared across all participants: one person can use about 83 hours, a 4-person room about 20.8 hours, and an 8-person room about 10.4 hours total per month. The app displays this estimate before joining. LiveKit shows actual project usage in its Usage and limits page. If the monthly cap is reached, LiveKit rejects new connections until the allowance resets; no paid fallback is used. If Cloudflare reaches 100,000 requests/day, the Worker becomes unavailable until reset and callers cannot get tokens. The UI pauses voice calls for the current browser session after a quota rejection or an unreachable Worker; Cloudflare's platform-level 1027 response may not include a custom quota message, so that state can also be caused by a network outage. There is no paid fallback.

## GIF search

GIPHY's beta key is free and limited to 100 API calls/hour per key. A production key may involve pricing, so do not request or use one. GIPHY's docs require a GIPHY account and describe the beta as free, but do not state whether signup asks for a payment method; stop if the dashboard requests a card. The API provider enforces the shared hourly quota; after a 429 the picker disables itself for an hour. The app debounces searches by 550 ms, limits each browser to 5 search requests/hour, and returns 6 results per search to reduce repeated calls and preview bandwidth. That browser-side limit is not a global quota counter: several people can still exhaust the shared 100-call/hour beta key. If GIPHY returns HTTP 429, search stays disabled for up to an hour and never falls back to paid usage.

Create a GIPHY developer account and beta web key, then set `GIPHY_API_KEY` in `assets/js/config.js`. This beta key is **visible in browser code and network requests**; GIPHY's browser API requires it. Restrict the key to the web app in GIPHY's dashboard if that control is available. Do not put it in Firebase rules or any server-secret store. Search requests go directly from the browser to GIPHY, are debounced, and use lazy preview loading. The key is currently blank in `assets/js/config.js`, so the picker stays disabled until you add a beta web key and republish the site. The key is visible in browser code and network requests; a browser-only integration cannot enforce a shared global request counter. The picker shows “Powered by GIPHY” and sends GIPHY's returned load/click/send analytics URLs with the required timestamp and a random browser-scoped customer ID. It does not cache API responses or media. GIF messages store only the GIF URL and ID in Firestore, never the media file. [GIPHY API, attribution, and integration requirements](https://developers.giphy.com/docs/api/) · [Beta key fee and rate limit](https://developers.giphy.com/faq)

## Image uploads intentionally omitted

Cloudinary Free currently includes 25 credits/month and does not require a card, but its plan documentation describes base-credit overages as soft limits with upgrade prompts and eventual account disablement. Browser uploads via an unsigned preset are public: anyone who learns the preset can upload, and preset configuration does not give this app a trustworthy per-user upload authorization. That fails the requested hard-quota and safe-public-upload conditions, so this app does not upload images. The existing message renderer still supports links to externally hosted images. A safer free-only option is to let users paste an image URL; a future upload flow would need a server-side authenticated, rate-limited endpoint with a hard quota, which has not been provisioned here. [Cloudinary free credits and over-quota behavior](https://cloudinary.com/documentation/billing_and_plans) · [Unsigned upload security](https://cloudinary.com/documentation/upload_images)

## Longer message history

Messages are now read in 60-message pages. Older pages use a cursor (`endBefore`) and are fetched only as needed; the app does not expand a single live listener across the whole channel. Message search reads up to 100 documents per step and offers a “Search older messages” action, so older history can be searched progressively. The matching remains the current client-side substring and `from:` search; Firestore does not provide full-text search here.

`expireAt` is written as a timestamp 30 days after sending and is checked by the existing rules. It does **not** delete documents by itself. Firestore TTL deletes require billing, and there is no confirmed TTL policy in this repository. Do not enable TTL under the no-billing requirement. Older documents may remain and count toward Firestore storage. The new pagination/search adds reads only when someone browses/searches older messages; reads/search pause on a Firestore free-quota response, and the composer pauses sending on a write-quota response. The games and game data code are untouched.
