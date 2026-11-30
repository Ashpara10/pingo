# Pingo

Share original files between phones and computers. Up to six approved devices can share files in one room. Optional image conversion happens on the device holding the source file. The current interface still uses the earlier Nearby working name while the Pingo visual redesign is pending.

## Run locally

Requires Node.js 22.12+ or 24 and npm.

```sh
npm ci
npm run dev
```

Open **http://localhost:5173**. Create a room, add files, and open its invitation in another browser or private window. Approve the receiver, choose a download, then click **Save** after verification.

Rooms and approved participants recover automatically after reload or temporary network loss. The sender can remain offline for up to 24 hours. Explicit End room closes it; Leave room or sender removal revokes that receiver. Files stay on the sender’s device. Use a separate browser context when testing receiver behavior; no account is needed.

Phone testing requires an HTTPS address trusted by that phone. An ordinary `http://192.168…` LAN address is not a secure context and cannot run this app's cryptographic operations. A QR code for `localhost` only works on the sending machine; use a reachable HTTPS origin to share with other devices.

## What works

- Original-byte transfer over encrypted WebRTC connections; server file storage is not used.
- Link/QR invitations, sender approval, receiver-selected downloads, independent progress and cancellation.
- SHA-256 verification before saving. Failed downloads can restart from the beginning.
- Manual HEIC/HEIF, JPEG, PNG, and static WebP conversion to PNG, JPEG, or WebP.
- Converted copies are separate from originals. No automatic conversion or video re-encoding.
- For MOV originals, the sender can choose **Make MP4 copy**. Mediabunny copies encoded video/audio in a cancellable worker, without changing their quality. Reject unsupported track handlers (including captions/timecode), uncopyable tracks, or QuickTime playback edit lists, including trims. Compare source/output encoded packets before publishing; reject changed or missing packets and timing changes beyond 1 ms. Originals stay available. Copies count toward room limits and appear in Download all alongside originals.
- Image/HEIC thumbnails, supported video posters, and text snippets help identify files before downloading. Tap a gallery tile to open a full viewer with image zoom, rotation, pan, pinch, and previous/next navigation. Supported videos and audio play with native controls, speed selection, and available fullscreen/picture-in-picture actions. PDF and other unsupported types show file details without executing document content.
- **Download all** transfers and verifies the current file list, then offers one **Save all files (.zip)** action. ZIP packaging preserves file bytes, including visible converted copies; duplicate filenames receive safe suffixes.
- 100 MB/file, 500 MB/room including converted copies, 200 artifacts/room, 24 MP/conversion.

PNG encodes decoded pixels losslessly. Converted copies use standard SDR; metadata, HDR, and auxiliary HEIC images are not retained. JPEG and WebP output use lossy quality `0.92`. JPEG fills transparency with white. Unsupported/animated images can still transfer as originals.

WebP output depends on the browser's encoder. The tested WebKit build does not encode WebP; the app reports this and keeps the original. Choose PNG or JPEG there.

Only one receiver file is held for download at a time. Save or discard a verified file before requesting another. A browser save action is not proof that the user completed an operating-system save dialog.

For Download all, each verified file is appended to a ZIP before requesting the next. Supported browsers use temporary local disk storage with active-tab locks; finished archives stay available until **Dismiss ZIP** or room exit. Save completely before dismissing or closing the tab. Abandoned app-owned archives are reclaimed on a later app launch. If browser disk storage or locks are unavailable, ZIP preparation falls back to memory only for payloads up to 100 MB. ZIP headers add at most 120,422 bytes beyond the payload limit. Disk/quota failures stop the batch; no incomplete ZIP is offered.

Gallery thumbnails are small display-only copies sent over a separate approved WebRTC channel. The first full preview receives and verifies the original over the file channel. Later opens reuse the verified local cache, including after reload when browser storage is available. No operating-system download starts automatically. One full receiver preview occupies the file slot until closed, including cache reads. Cached payload in RAM is capped at 100 MB; remaining cached originals stay in the existing browser disk store within the room limits. Changed/withdrawn entries and terminal room exits clear the corresponding cache. Browser eviction or unavailable storage can require a fresh transfer. Image decoding follows the 24 MP safety limit; HEIC uses a display-only PNG rendition with a maximum 3072-pixel edge. Download original always saves the unchanged source. Unsupported images and documents fall back to details.

MOV is a video container; playback also depends on the encoded video/audio and device player. ZIP packaging does not make MOV compatible with Android. Unsupported playback shows a clear error while preserving original downloads. Video re-encoding remains outside scope. Making an MP4 copy can resolve container compatibility; it cannot fix an unsupported codec. Ancillary metadata can change in a copy. ZIP STORE entries include sizes and CRCs directly in local headers for sequential mobile extractors; extraction on physical Android still requires verification.

## Recovery behavior

- Sender originals and completed image/MP4 copies are cached locally in IndexedDB before being marked recoverable. Reload checks SHA-256 before restoring files. Missing or corrupt cache entries require matching originals to be added again.
- Each tab holds a private participant credential and an exclusive recovery lock. Invitations cannot impersonate a sender or approved receiver. A duplicate tab cannot take over the original tab’s identity.
- Network drops and wake events reconnect automatically with backoff. Healthy file connections survive signaling-only outages. Previously approved receivers do not need another approval.
- Sleeping devices pause transfers. Interrupted files restart from the beginning with checksum verification. Pending single/ZIP requests survive reload; Cancel prevents automatic retry. ZIP recovery keeps the originally selected snapshot, excluding files added later.
- End/Leave while offline stops locally and queues authenticated server termination. Keep the tab until confirmation when possible. A synchronous terminal marker prevents reload from reopening that session.
- Browser quota, private-mode restrictions, clearing site data, eviction, or changing the HTTPS/ngrok origin can prevent local recovery. Storage warnings are explicit. The server must remain running; server restart recovery is not included.
- File caches expire and are reclaimed during later app use. Explicit End/Leave removes the corresponding local recovery data. Actual Android/iPhone sleep and network switching still need physical-device verification.

## Checks

```sh
npm test
npm run check
npm run build
npx playwright install chromium
npm run test:e2e
```

To check the built app rather than the development server:

```sh
npm run build
E2E_PRODUCTION=1 E2E_BASE_URL=http://localhost:3001 npm run test:e2e -- --grep 'manual HEIC conversion|approved receivers|manual image conversion|welcome and room|oversized image headers'
```

New preview/ZIP production checks:

```sh
E2E_PRODUCTION=1 E2E_BASE_URL=http://localhost:3001 npm run test:e2e -- --grep 'Download all saves|image and text previews|HEIC thumbnails|video posters|full image viewer|receiver opens verified|video viewer|unsupported MOV|full HEIC viewer|MP4 copy|MOV copying'
```

The low-level storage probes and direct worker-module tests use the development server. Production verification uses the actual interface under production security headers.

For the full connection-heavy development suite, use a separate test server:

```sh
PORT=3109 VITE_PORT=5279 SIGNAL_UPGRADE_LIMIT=1000 E2E_BASE_URL=http://localhost:5279 npm run test:e2e
```

Default development ports remain 3001/5173. `SIGNAL_UPGRADE_LIMIT` defaults to 60 upgrades per minute per IP and accepts integers from 1 through 2000. The higher value above is a bounded test budget, not a changed production default.

Recovery checks against a separate built app:

```sh
npm run build
PORT=3110 SIGNAL_UPGRADE_LIMIT=1000 E2E_PRODUCTION=1 E2E_BASE_URL=http://localhost:3110 npm run test:e2e -- tests/e2e/recovery.spec.ts
```

Browser tests use synthetic images and real WebRTC connections. Physical Android/iPhone testing and a deployed separate-network TURN test remain release requirements. Desktop Chromium success does not imply every phone/browser combination is verified.

Representative original-transfer and conversion checks pass in Chromium and Firefox. WebKit conversion is checked, but its local original-transfer test has not yet passed. Do not treat WebKit/Safari transfer support as release-verified until tested with the intended HTTPS and public STUN/TURN deployment. Failed peer connections show a recovery message after 30 seconds.

Later Playwright WebKit UI runs also showed unresolved click interception on a visible button. Safari UI reliability needs a separate check; passing conversion-worker tests does not resolve that UI issue.

## Configure relay access

The app works without STUN/TURN for local direct connections. Reliable sharing across different networks needs a publicly reachable TURN server.

Copy `.env.example` to `.env`, then configure `STUN_URLS`, `TURN_URLS`, and `TURN_SECRET`. Restart the server. The app generates temporary HMAC-SHA1 TURN credentials; never put the shared secret in frontend variables.

For local development, launch with environment loading:

```sh
node --env-file=.env --import tsx server/index.ts
```

Run `npx vite --host 0.0.0.0` in another terminal. `npm run dev` itself uses the process environment; it does not load `.env` into the Node server automatically.

Temporary TURN credentials last one hour. Joining, authenticated resume, and every coordinated peer reconnect receive fresh credentials. Temporary interruptions retain approval and trigger automatic recovery.

## Docker deployment

Requires Docker with Compose 2.24+; no hosting service or domain has been provisioned.

```sh
docker compose up --build -d app
```

The app listens at `127.0.0.1:3001` on the Docker host. Use a TLS reverse proxy for other devices.

An optional Caddy configuration is included. Point an owned domain to your server and set `APP_DOMAIN` and `PUBLIC_ORIGIN` in `.env`:

```sh
docker compose --profile https up --build -d
```

For coturn on that server, also set `TURN_SECRET`, `TURN_PUBLIC_IP`, `TURN_REALM`, `STUN_URLS`, and `TURN_URLS`:

```sh
docker compose --profile https --profile relay up --build -d
```

The relay profile publishes TCP/UDP 3478 and UDP 49160–49200. Allow these through the host firewall and use matching public/private port mappings. If the Docker host sits behind another NAT, configure coturn's external/public and local relay addressing for that environment; the template assumes a public IPv4 host with Docker bridge port forwarding.

The included TURN template supports UDP and TCP transport on 3478. TURN/TLS on 5349 or 443 needs separate certificate/listener configuration and is not enabled by this template. WebRTC file payloads still use end-to-end DTLS encryption over TURN. Some restrictive networks require TURN/TLS and may fail with the default template.

Add `?relay=1` **before the fragment** on both sender and receiver URLs to force TURN during deployment tests. This is a diagnostic option, not a fallback when TURN is unconfigured.

`GET /health` reports application health and whether TURN credentials are configured. It does not test relay reachability. Monitor host bandwidth, process health, and connection failures during deployment. Do not enable logging of invitation secrets, file metadata, or payloads. Reverse proxies must preserve WebSocket upgrades and set timeouts above the 20-second heartbeat.

Application rate limits use the direct socket IP. Behind a reverse proxy, connection-attempt limits are shared by users of that proxy; configure per-client limits at the trusted edge before public traffic. Never trust arbitrary client-provided forwarding headers.

## Joining with a room code

Create a room to see its six-digit code beside the invitation link and QR code. On another device, choose Receive files, enter your name, and enter the code (grouping spaces and leading zeroes are supported). Ask to join, then wait for the owner to approve. Approved members can also share the invitation/code. A code alone grants no access to files.

Room codes survive normal reload/reconnect and expire when the room ends or its recovery window expires. Code attempts are limited per connection and transport network address. Sharing through a reverse proxy may share that network budget.

All approved room participants can now add files and receive files from others. The room owner alone controls admission and removal. Download all prepares a ZIP of files shared by other people, while your own source files stay local. Ownership handover and nearby discovery remain pending. See `docs/PINGO-FUNCTIONAL-CHECKLIST.md`.

## Commit hygiene

Local environment files, credentials, dependencies, builds, reports, logs, scratch work, and editor/agent state are ignored. Keep real deployment values in an ignored `.env` file; `.env.example` contains empty placeholders.

Enable the repository's local commit guard after cloning:

```sh
git config core.hooksPath .githooks
```

The guard scans exact staged content for common credential formats, hardcoded secret assignments, and local-only paths. It prints locations and categories, never secret values. Run `npm run check:secrets` before committing or `npm run check:secrets:all` to inspect the complete index. This is a defense against accidental disclosure, not a guarantee against every possible secret format; review staged changes too.

## Project references

- `docs/PINGO-FUNCTIONAL-CHECKLIST.md`: behavior implementation and pending user-run checks.
- `docs/ARCHITECTURE.md`: current module ownership, repository layout, and refactor verification commands.
- `PLAN.md`: version-one scope and acceptance checks.
- `DECISIONS.md`: implementation decisions, tradeoffs, and validation status.
- `AGENTS.md`: instructions for future coding agents.
- `public/notices/`: decoder and dependency license notices shipped with the browser assets.

Working name: **Nearby**. Product naming and public deployment have not been finalized.
