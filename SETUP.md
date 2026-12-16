# Free-tier setup for voice and GIF search

This site is hosted as static GitHub Pages files. The repository contains no deployed services or provider secrets. Do not enable billing, add a card, select a paid plan, or add paid add-ons while following these steps.

## Group voice calls

Each server has a built-in Voice Lounge plus up to 8 additional named voice channels. Each voice channel has its own audio-only call and participant list, capped at 8 people. A member can connect to one call from their browser at a time. Firestore stores call metadata and member presence only. WebRTC audio goes directly through LiveKit Cloud. The microphone starts muted; participants can mute, deafen their local audio, leave, or (the host) end the call. The call stage shows full-size member avatars, lets users open each member profile, and outlines active speakers using LiveKit speaker events. Full-screen is available; video and screen sharing stay disabled for these audio-only calls. Video publishing is denied by the token service.

### Free services and limits checked 6 December 2026

- LiveKit Cloud Build is $0, requires no card according to LiveKit support, and hard-caps WebRTC usage at 5,000 participant-minutes per month. It also lists 50 GB downstream data. New usage fails after the Build allowance is reached; it does not bill overage on Build. [Quotas](https://docs.livekit.io/deploy/admin/quotas-and-limits/) · [Build plan card requirement](https://community.livekit.io/t/trying-to-understand-how-cloud-limit-on-stt-and-tts-reset/1107/7)
- Cloudflare Workers Free is available without enabling its $5/month Workers Paid plan. Its free limit is 100,000 Worker requests/day (resetting at midnight UTC), 10 ms CPU per invocation, and 128 MB memory. When the daily cap is exceeded, Cloudflare rejects Worker requests. Cloudflare documents Free as the default plan but does not clearly say whether account signup ever asks for a payment method; proceed only if you can stay on Free without adding a card, and stop if the dashboard asks for one. Do not switch the account to Workers Paid. [Pricing and limits](https://developers.cloudflare.com/workers/platform/pricing/) · [Free-account setup](https://developers.cloudflare.com/changelog/product-group/core-platform/4/)
- Firebase Authentication and Firestore stay on the existing no-cost setup. Current Firestore free usage includes 50,000 reads/day, 20,000 writes/day, 20,000 deletes/day, and 1 GiB stored data. [Firestore pricing](https://firebase.google.com/docs/firestore/pricing)

### Setup

1. Create a LiveKit Cloud **Build** project. Keep it on Build and do not add a payment method. Copy its WebSocket URL, API key, and API secret.
2. Use a Cloudflare account that can remain on the **Free** plan without a payment method. If signup asks for a card or enabling billing, stop. From `voice-worker/`, run `npm install`, then `npx wrangler login`, set the Worker secrets below, and run `npx wrangler deploy`. After taking these source changes, deploy again so the Worker validates the selected voice channel. This is a manual deployment you control. The Worker source is in `voice-worker/src/index.js`.
3. Set these Worker secrets with Wrangler (each command prompts for its value; use the actual Firebase web API key already present in `assets/js/firebase.js`; it is a Firebase client identifier, not a service-account secret):

   - `FIREBASE_API_KEY`
   - `LIVEKIT_API_KEY`
   - `LIVEKIT_API_SECRET`
   - `LIVEKIT_URL`

   Run `npx wrangler secret put FIREBASE_API_KEY`, then repeat with each remaining name. Use the LiveKit URL beginning `wss://`.

   The API secret must only be a Worker secret. Never put it in JavaScript, HTML, Firebase data, or this file. `FIREBASE_PROJECT_ID` and the expected site origin are in `voice-worker/wrangler.toml`.
4. Put the deployed Worker HTTPS endpoint in `VOICE_TOKEN_URL` in `assets/js/config.js`. The GIPHY key can be added there too (see below). Redeploy the static site through your own normal process.
5. Paste the **full updated `firestore.rules` file** into Firebase Console → Firestore Database → Rules, review it, and click **Publish**. This is required for call presence records. These rules do not carry audio. No RTDB rules change is needed.

The Worker validates Firebase ID tokens with Identity Toolkit, reads server membership, the selected voice-channel document, and call state through Firestore using that same user token, and only mints short-lived LiveKit tokens for a current server member who has reserved a slot in an active call for that same channel. The token cannot create/delete rooms, publish video, or send LiveKit data. A room gets a LiveKit-side cap of 8 participants. The app also limits its participant map to 8. The first participant creates the new room with that server-side cap.

The 5,000 participant-minute monthly allowance is shared across all participants: one person can use about 83 hours, a 4-person room about 20.8 hours, and an 8-person room about 10.4 hours total per month. The app displays this estimate before joining. LiveKit shows actual project usage in its Usage and limits page. If the monthly cap is reached, LiveKit rejects new connections until the allowance resets; no paid fallback is used. If Cloudflare reaches 100,000 requests/day, it rejects requests with error 1027 until the UTC reset, and callers cannot get tokens. The UI recognizes 1027 and pauses calls for this browser session; if the endpoint is unreachable for another reason, calls also pause and the message may indicate a network or service issue. There is no paid fallback.

## GIF search

GIPHY's beta key is free and limited to 100 API calls/hour per key. A production key may involve pricing, so do not request or use one. GIPHY's docs describe beta keys as free but do not say whether signup asks for a payment method; stop if the dashboard requests a card. The API provider enforces the shared hourly quota; after a 429, GIPHY is paused for an hour and searches go to KLIPY instead. The picker debounces searches by 550 ms, counts searches, trending requests, and sticker requests together, limits each browser to 5 GIPHY and 20 KLIPY requests/hour, and returns 6 (GIPHY) or 8 (KLIPY) results per request. Favorites and Emoji use no GIPHY calls. That browser-side limit is not a global quota counter: several people can still exhaust the shared 100-call/hour beta key. Searches never fall back to paid usage.

The GIF tab uses the `GIPHY_API_KEY` setting in `assets/js/config.js`. This beta key is **visible in browser code and network requests** because the browser calls GIPHY directly; it is not a server secret and must not go into Firebase rules. Restrict it to this web app in GIPHY's dashboard if available. The Stickers tab uses a separate optional `GIPHY_STICKERS_API_KEY`, blank by default, because GIPHY requires a key for each API section; without it, stickers come from KLIPY. Emoji and favorites remain usable without that key. GIPHY's docs do not state whether account signup asks for a payment method, so stop if the dashboard asks for a card. Do not request or use a paid production key. The picker uses lazy previews, shows “Powered by GIPHY,” and sends GIPHY's returned load/click/send analytics URLs with the required timestamp and a random browser-scoped customer ID. It does not cache provider responses or media. GIF messages store only the GIF URL and ID in Firestore, never the media file. [GIPHY API, attribution, and integration requirements](https://developers.giphy.com/docs/api/) · [Beta key fee and rate limit](https://developers.giphy.com/faq)

If GIPHY is blocked, slow (over 6 seconds), failing or used up, GIF and sticker searches switch to KLIPY by themselves, and the other way round. The selector still lets you choose one by hand. To enable it, create a KLIPY test app key in the KLIPY Partner Panel and set `KLIPY_API_KEY` in `assets/js/config.js`. KLIPY documents test keys as limited to 100 requests/hour; a key is required, so KLIPY search stays unavailable until one is configured. The key is visible in browser code and requests. The integration uses KLIPY's direct browser API and media URLs, labels the results “Powered by KLIPY,” and keeps its result grid separate from GIPHY. Do not request production access or add a paid service. If the school network blocks KLIPY too, its documented API and media domains are `api.klipy.com`, `static.klipy.com`, `static1.klipy.com`, and `static2.klipy.com`; only the school network administrator can allow those domains. [KLIPY API quickstart](https://docs.klipy.com/) · [KLIPY terms](https://klipy.com/support/api-terms) · [Network requirements](https://docs.klipy.com/gif-api/gifs-search-api)

## Image uploads intentionally omitted

Cloudinary Free currently includes 25 credits/month and does not require a card, but its plan documentation describes base-credit overages as soft limits with upgrade prompts and eventual account disablement. Browser uploads via an unsigned preset are public: anyone who learns the preset can upload, and preset configuration does not give this app a trustworthy per-user upload authorization. That fails the requested hard-quota and safe-public-upload conditions, so this app does not upload images. The existing message renderer still supports links to externally hosted images. A safer free-only option is to let users paste an image URL; a future upload flow would need a server-side authenticated, rate-limited endpoint with a hard quota, which has not been provisioned here. [Cloudinary free credits and over-quota behavior](https://cloudinary.com/documentation/billing_and_plans) · [Unsigned upload security](https://cloudinary.com/documentation/upload_images)

## Longer message history

Messages are now read in 60-message pages. Older pages use a cursor (`endBefore`) and are fetched only as needed; the app does not expand a single live listener across the whole channel. Message search reads up to 100 documents per step and offers a “Search older messages” action, so older history can be searched progressively. The matching remains the current client-side substring and `from:` search; Firestore does not provide full-text search here.

`expireAt` is written as a timestamp 30 days after sending and is checked by the existing rules. It does **not** delete documents by itself. Firestore TTL deletes require billing, and there is no confirmed TTL policy in this repository. Do not enable TTL under the no-billing requirement. Older documents may remain and count toward Firestore storage. The new pagination/search adds reads only when someone browses/searches older messages; reads/search pause on a Firestore free-quota response, and the composer pauses sending on a write-quota response. The games and game data code are untouched.

## ChatLoop cosmetics and quests

The **Shop** and **Quests** pages are available from the home sidebar, above Direct Messages. The Settings → Cosmetics shop shortcut opens the same Shop page. Cosmetic tokens are separate from DiceUp host tokens. The current catalog has three profile effects and three avatar decorations. Purchased ownership is stored under users/{uid}/cosmetics/{itemId}; the wallet is users/{uid}/cosmetics/wallet. The Firestore rules in firestore.rules enforce the catalog prices, wallet cap, 24-hour reward cooldowns, and ownership checks when equipping.

After deploying the site files, paste the complete updated firestore.rules file into Firebase Console → Firestore Database → Rules, then Publish. Rules are not deployed by this project change. Without the updated rules, wallet creation, purchases, quest rewards, and equipping will show a permission error. No Firebase billing plan change is needed for these documents.

The two message quests count successfully sent ChatLoop messages in this browser’s local storage and reset at midnight UTC: 5 messages awards 5 tokens; 20 awards 15 tokens. Progress is device-local to avoid a Firebase read and write for every message. The Firestore rules enforce a separate 24-hour cooldown on each reward and a maximum wallet balance of 5,000 tokens, but cannot verify the browser’s message count. This is a low-stakes virtual-cosmetic currency; users can alter local browser storage to claim a quest early. Account-wide tamper-resistant progress would require a trusted server-side counter and additional infrastructure/database work.

Rewarded ads are shown as unavailable. There is no rewarded-ad provider script or ad unit wired into the current site, so the app does not grant tokens based on a fake or client-only ad completion. Google’s web rewarded-ad flow requires an Ad Manager rewarded inventory setup and a configured Google Publisher Tag; it also depends on ad fill, so an ad may not be available. Configure an approved rewarded-ad placement before enabling that button. [Google Ad Manager rewarded ads for web](https://support.google.com/admanager/answer/9116812?hl=en).

The app writes to Firestore only when a user opens the shop for the first time, claims a quest, buys an item, or changes equipped cosmetics; it does not add a Firestore operation to every sent message. Continue watching the project’s Spark-plan quotas. If Firestore reports resource-exhausted, saving cosmetic changes pauses until the free quota resets; there is no paid fallback.

## Effects visual handoff

See work/chatloop-cosmetics-effects-handoff.md for the visual-only implementation brief and the existing DOM hooks. It lists the six cosmetic IDs, opening-effect timing, avatar decoration hooks, accessibility requirements, and boundaries for the separate visual pass.

## Sidebar and loading improvements

Shop and Quests now have their own links in the home sidebar, above Direct Messages, and can be opened directly with `#/shop` and `#/quests`. The old Settings → Cosmetics shop entry sends you to the same Shop page.

The chat’s live window now starts with 40 messages instead of 60. Older pages and the existing step-by-step search still work. Unchanged message cards reuse their rendered markup when a new message arrives, while profile, reaction, and activity changes invalidate that cached markup. This reduces repeated markdown and card rendering; it cannot remove the time a slow connection or Firestore request takes to respond.

The Dutch game no longer requests the AdSense script when opened inside ChatLoop. It still loads it when opened as a standalone page. The hub and game pages preconnect to Firebase hosts so the browser can establish connections earlier; this may shorten connection setup but does not remove the Firebase sign-in, room read, or transaction round trips.

When a server is open, the sidebar watches at most 20 active voice-call documents for that server and shows their participant names/avatars below the matching voice channel. That listener is stopped when leaving the server. It reads the existing Firestore call roster only; it does not carry or expose audio. If a browser disappears before its leave update reaches Firestore, a name can remain until the call roster is cleaned up.
