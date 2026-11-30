# Room recovery after reload, sleep, and connection loss

Status: Approved by the user on 2026-11-23, including a 24-hour offline recovery window. Independent builder review found no important unanswered planning questions.

## Intent

Keep the same sharing room, invitation, files, and approved participants after a page reload or temporary device/network interruption. Rebuild network connections automatically when both endpoints become available. Explicit End room and Leave room remain intentional terminal actions.

Browsers can freeze or discard background pages. Recovery restores the logical session; it does not keep a socket or file transfer running while the device is asleep. The sender must return online before receivers can obtain uncached file bytes.

## Approach and scope

Use server-side room membership retention plus device-local recovery records and file caching. This extends the existing WebSocket/WebRTC architecture and keeps file payloads on participant devices. Cloud file hosting would change the current direct-transfer storage model and is outside this change. Keeping only a room identifier would not restore the sender's files after reload, so local file caching is part of recovery.

The user selected a 24-hour recovery window while the sender is offline. Implementation choices below are proposed engineering defaults. Server process restarts remain outside this increment: the current single-process in-memory room service remains authoritative. Browser storage deletion, eviction, private-mode restrictions, and changed origins can invalidate local recovery.

## Required behavior

- Reload either endpoint and automatically restore its role and room without another invitation or approval for a previously approved participant.
- Retain the exact invitation, file IDs, filenames, sizes, checksums, original/copy relationships, and sender-held bytes.
- Recover from Wi-Fi changes, temporary offline state, WebSocket failure, WebRTC failure, page freeze/discard, and waking from sleep.
- Keep pending participants pending. A resume credential does not grant approval.
- Display Reconnecting, Waiting for sender, Restoring files, and unavailable/expired states. Preserve the room view during recovery.
- End room and Leave room immediately stop local sharing/recovery. Once acknowledged by the server, End revokes the room for everyone; Leave revokes that receiver and frees its slot. If offline, persist a terminal intent and retry only that authenticated termination request after connectivity returns. Never resume transfers from a terminated local session. Show pending server confirmation rather than claiming immediate remote revocation.
- Retained offline approved participants count toward the five-receiver limit. The sender can remove them explicitly to free slots.
- New participants may request entry while the sender is offline; they receive no file metadata until approved after the sender returns.
- After 24 continuous hours without the sender, expire the room. A successful authenticated sender return cancels that deadline. Receiver traffic cannot extend it.

## Server identity and authorization

Separate stable participant IDs from WebSocket connection IDs. Each participant receives a cryptographically random 256-bit resume credential. Store only credential hashes on the server; keep credentials out of invitations, logs, and file manifests. Scope credentials to one room and participant. A copied invitation can request entry but cannot resume the sender or another receiver.

Add validated resume/presence/reconnect messages to the shared protocol. A successful resume returns current room state, participant status, and fresh short-lived TURN credentials. Invalid, ended, or expired credentials receive a terminal resume-rejected result, which stops automatic retries.

A participant has one authoritative active connection. Resuming replaces the old connection binding. Old-socket close events and messages cannot detach or operate as the new binding. Server checks the binding for every mutation/signaling message. A monotonically increasing connection/negotiation generation prevents delayed offers, answers, candidates, and callbacks from changing a newer connection.

Transport disconnect marks presence offline instead of deleting membership. An explicit leave is a separate operation. Periodic cleanup expires rooms and releases credential/membership records. Bound rooms and pending entries as today; add rate limits for resume/reconnect attempts.

## Browser recovery storage

Use IndexedDB for sender artifacts and versioned recovery metadata. Use sessionStorage for the current tab's participant/recovery pointer. Credentials remain device-local and never enter share URLs. A single-tab ownership lock prevents duplicate tabs from fighting over the same participant identity.

Cache each original and explicit converted/remuxed artifact transactionally before advertising it as reload-recoverable. Reuse the existing 100 MB/file, 500 MB/room, and 200-artifact limits. Persist recovery state as changes happen; do not depend on an unload-time asynchronous write. Request persistent browser storage where available and disclose if the browser cannot grant it.

Before restoring an advertised artifact, validate the stored metadata and verify its bytes against the expected SHA-256. Missing/corrupt files must never be advertised as available. Show a recovery error and allow exact matching source files to be reselected. Storage/quota failures produce an explicit warning that affected files cannot survive reload; current in-memory sharing may continue.

Explicit end/leave clears the normal recovery record and sender cache. Retain only the minimal authenticated termination tombstone until server acknowledgment or room expiry; it can request termination but must never trigger ordinary resume. Expiration cleanup removes only app-owned expired recovery data. Another active tab's data must not be removed. Clearing site storage or changing the HTTPS/ngrok origin prevents automatic restoration.

## Reconnect state machine

Separate recoverable transport teardown from terminal room shutdown. A transient error must not clear artifacts, membership, or recovery credentials. Pause network operations while offline; retry with jittered exponential delays from approximately 1 to 30 seconds. Wake, pageshow, visibility restoration, and online events trigger an immediate health check/retry. Use an application heartbeat to detect an apparently open but dead connection after sleep.

Resume signaling identity first. Preserve a healthy existing WebRTC connection when only signaling drops. If a peer connection has failed or a page was reloaded, coordinate one fresh connection generation through the server. The sender remains the offerer; receivers request recovery rather than generating competing offers. Close superseded links and ignore their late callbacks/messages. Refresh ICE/TURN configuration during authenticated recovery.

Keep per-receiver failures isolated. Show actionable status while waiting rather than repeatedly closing the room or requiring reapproval.

## Transfer recovery and consent

Save the receiver's explicitly authorized pending operation, including file IDs and checksums. Reconnect may retry that operation; it must not begin downloading every shared file. Cancellation, Discard, Leave, and End room clear the corresponding pending intent before any asynchronous cleanup.

The first recovery implementation restarts an interrupted file from byte zero and verifies SHA-256 again. Partial byte-range resume remains deferred. Make this visible rather than presenting the old progress as preserved.

For Download all, retain the original authorized snapshot and restart archive preparation after reload or connection loss. Do not silently include newly added files or omit unavailable/changed entries. Stop with a clear error if any snapshot entry no longer matches. Never offer an incomplete archive. A completed ZIP remains usable while its tab is alive; after reload, reprepare the saved snapshot instead of trusting expired object URLs or partially written archives.

A full preview retries only while that preview is still open. Reload does not automatically reopen or download a full preview. Conversion/remux work interrupted by reload is not restarted automatically; completed cached copies are restored.

## Files and interfaces affected

- `shared/protocol.ts`: resume credentials, stable identity, presence, generation-scoped signaling, typed recovery results.
- `server/rooms.ts`: durable logical membership across socket loss, explicit termination, recovery authorization, offline expiry, stale binding checks.
- `server/app.ts`: connection binding lifecycle, cleanup, resume/reconnect limits and heartbeat coordination.
- New client recovery-store module: IndexedDB transactions, schema versioning, quota failures, exact artifact restore, cleanup, and tab ownership.
- `src/session.ts`: attach/restore/dispose lifecycle, retry scheduler, signaling/peer recovery, persisted transfer intents, separate transient teardown and terminal cleanup.
- `src/App.tsx`: restoration on mount, teardown without implicit leave, connection status, storage warning, and explicit participant removal. Preserve React StrictMode safety.
- `src/zip.ts`: coordinate abandoned-archive cleanup with reprepare behavior; never treat a stale Blob URL as recovered data.
- `PLAN.md`, `AGENTS.md`, `DECISIONS.md`, and `README.md`: supersede the old disconnect-closes-room rule and record guarantees/limits.

## Acceptance and verification

Unit tests cover credential scope, pending versus approved resume, wrong/revoked/expired tokens, stale socket close/messages, generation ordering, 24-hour fake-clock expiry, five retained approvals, explicit removal, reconnect backoff, cancellation ownership, storage failure, corrupt/missing cache, and retry intents/checksum snapshots.

Browser tests cover sender reload with originals/copies, receiver reload without reapproval, simultaneous reload, offline/online on each endpoint, signaling-only failure, peer-only failure, unchanged file downloads after reconnect, interrupted single/ZIP downloads, cancelling while offline, sender absence, duplicate tabs, repeated React mounts, and explicit end/leave preventing recovery. Inspect connection status on phone-sized layouts and test production CSP with the built recovery code.

Physical Android and iPhone sleep/wake and network switching remain required release checks. Automated lifecycle/offline simulations must be reported separately from actual device sleep. No claim that file transfers run during device sleep.

## Primary references

- Browser lifecycle and freezing: https://developer.chrome.com/docs/web-platform/page-lifecycle-api
- Storage eviction/quota: https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
- Persistent storage requests: https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist
- WebRTC connection recovery: https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/restartIce
