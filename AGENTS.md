# Project instructions

## Communication

- Keep chat replies concise, simple, and free of fluff throughout the session.
- Caveman mode is the default. Follow `~/.codex/skills/caveman/SKILL.md` when available, until the user says "stop caveman" or "normal mode".
- Use clear, complete language in source code, documentation, and persisted artifacts.

## Project context

- Read `PLAN.md` before implementation. It records the version-one scope, architecture, defaults, and acceptance checks.
- Read `DECISIONS.md` before changing architecture or behavior; append crucial decisions, reasons, consequences, and verification limits as work progresses.
- Build a browser-first file-sharing app. Any supported device can send; one sender supports up to five receivers.
- Stack: React, TypeScript, Vite, Node.js, WebSockets, WebRTC Data Channels, coturn, libheif-js WebAssembly, and Mediabunny for optional MOV container copies.
- The initial implementation now lives in `src/`, `server/`, and `shared/`. Verify the current state and available scripts before making claims about behavior or checks.
- Follow subsequent explicit user instructions when they change the plan. Keep `PLAN.md` aligned with agreed changes.

## Product requirements

- Transfer originals byte-for-byte. Never silently compress, resize, or convert files.
- Default to Original. Image conversion requires explicit sender choice.
- Support manual HEIC/HEIF, JPEG, PNG, and static WebP conversion to PNG, JPEG, or WebP.
- Clearly distinguish original transfer, lossless PNG encoding, and lossy JPEG/WebP conversion.
- Keep conversion on the sender's device. Original videos and other files transfer unchanged. Sender-initiated MOV-to-MP4 copies are allowed after explicit user scope approval; use forced encoded-packet copying and reject any discarded media track. Never re-encode video. MP4 copies do not guarantee Android codec support or complete metadata retention.
- Keep originals available after conversion, including when conversion fails.
- Require sender approval before a receiver can access file metadata, signaling, or downloads.
- Receivers choose downloads. Do not automatically download every shared file.
- Full previews require explicit selection. Receivers verify original bytes before rendering, keep one full-file reservation, and abort/release on close or navigation. Pin selection to its checksum; never fetch replacement contents automatically. Keep native media controls and clear unsupported-codec messages.
- Reuse verified full-preview originals on the receiver instead of transferring them on every open. Keep preview reservation ownership for cached reads too. Scope caches by participant/file/checksum, reverify disk bytes, bound RAM to 100 MB and the disk pool to the room limit, invalidate changed/withdrawn files, and remove cached data on terminal room exit. Never cache partial/unverified transfers.
- Small display-only previews may be generated automatically and sent to approved receivers. They must never replace or change original download artifacts.
- The receiver's explicit Download all action authorizes a snapshot of currently listed files as one STORE-only ZIP. Download and verify originals sequentially; never silently skip failed files or overwrite duplicate archive names.
- Do not add accounts, server file storage, video re-encoding, native apps, or ZIP compression without a scope change.

## Architecture and safety

- Use WebSockets for room coordination and signaling, not file payloads.
- Use a separate WebRTC connection per receiver. Isolate progress, cancellation, and failures between receivers.
- Use bounded chunks, send-buffer backpressure, and explicit memory cleanup.
- Keep previews on a separate optional receiver-initiated data channel. Validate thumbnail size/dimensions, bind responses to current file checksums, and fall back to file details without breaking downloads.
- Retain completed ZIP backing storage until dismissal or room exit. Protect active archives with Web Locks and reclaim abandoned app-owned archives on startup; never delete other origin files.
- Verify received bytes using SHA-256 before presenting a completed download.
- Retain logical rooms and approved memberships for 24 hours of sender absence. Transport disconnect, sleep, and reload must not end a room or revoke approval. Explicit End/Leave/Remove revokes recovery. Server restarts remain outside this recovery scope.
- Use server-hashed participant resume credentials distinct from invitations, authoritative socket bindings, and generation-scoped signaling. Refresh TURN credentials when resuming signaling or rebuilding peers. Keep healthy file connections when only signaling drops.
- Store reload-recoverable sender files locally in IndexedDB, verify restored SHA-256, and coordinate tab ownership with Web Locks. Surface unavailable/quota/eviction failures; never claim missing files are available. Persist terminal/cancel intent synchronously before asynchronous cleanup.
- Restart only the receiver’s previously authorized unchanged single-file or ZIP snapshot after reconnect. Cancellation prevents automatic retry. Files restart from byte zero; do not silently include new files in recovered ZIPs.
- Keep sender credentials separate from shared invitation links. Validate message schemas and enforce role and room boundaries server-side.
- Issue short-lived TURN credentials. Never expose long-term TURN secrets in browser code or commit credentials.
- Serve the app through HTTPS/WSS in deployment. Configure coturn's transport and relay ports separately.
- Do not log file contents, filenames, invitation tokens, or credentials.
- Do not promise background transfers, automatic gallery saves, universal browser codec support, or HDR/metadata preservation.

## Verification

- Use Vitest for protocol, room permissions, transfer logic, and conversion rules; use Playwright for browser flows.
- Include real-device checks on Android Chrome and iPhone Safari before release.
- Verify multiple receivers, a slow receiver, forced TURN, late joins, cancellation, disconnects, corrupt data, and resource limits.
- Use image fixtures covering HEIC orientation, transparency, unsupported data, and conversion failures.
- Run checks relevant to each change. Report what actually passed and what remains unverified.
- Keep implementation within the agreed scope. Do not scaffold or build features merely because documentation was requested.
