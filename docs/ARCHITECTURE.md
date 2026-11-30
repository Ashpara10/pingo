# Codebase architecture

Nearby has one browser application, one signaling server, and a shared validated wire protocol. File payloads stay on WebRTC data channels. The application server never stores them.

## Repository map

```text
src/
  main.tsx                 Browser entry point
  app/                     Application shell and focused UI sections
  session/                 Public Session interface, signaling, peers, lifecycle, view state
  sender/                  Source artifacts, explicit conversion, verified restoration
  receiver/                Downloads, full-preview reservations, authorized retries, original cache
  recovery/                Durable local records, IndexedDB artifacts, tab ownership
  transfer/                File framing/verification and STORE-only ZIP storage
  media/
    images/                Image rules, conversion worker, HEIC declarations
    video/                 Explicit MOV-to-MP4 encoded copies and worker
    previews/              Display-only thumbnails and optional channel exchange
    viewer/                Full media rendering and viewer interactions
server/                    Authoritative room membership, signaling, temporary ICE credentials
shared/                    Protocol schemas, limits, and thumbnail message validation
tests/                     Unit tests of domain behavior
tests/e2e/                 Real browser, transport, storage, and interface checks
```

## Module ownership

| Module | Owns | Interface used by callers |
|---|---|---|
| `Session` | Room messages, private credentials through local recovery, peer generations, WebSocket retries, sender transport | Existing room, file, preview, and save actions; attach/detach |
| `SessionLifecycle` | Browser listeners, StrictMode attachment, suspended restoration, stale restore/wake guards | `attach`, `activate`, `invalidate`, generation/suspension state |
| `SenderFiles` | Available originals/copies, conversion jobs, durable source writes, checksum restoration | Add, convert, make MP4 copy, lookup, restore, clear |
| `ReceiverDownloads` | One receiver operation slot, reception/verification, full-preview reservations, manual saves, ZIP lifetime, authorized retry snapshots | Download/preview/save/cancel actions; generation-bound control/chunk input and disconnect |
| `VerifiedOriginalCache` | Eligible manifest entries, participant identity, 100 MB RAM retention, disk checksum validation/promotion, invalidation | Set manifest, remember verified bytes, load selected bytes, clear |
| `PreviewExchange` | Optional thumbnail channels, request ordering, timeout fallback, checksum reconciliation, serialized thumbnail work | Bind/close channel, prepare thumbnail, set manifest, reset |
| `LocalRecovery` | Serialized durable writes, synchronous terminal/cancel markers, Web Lock ownership, participant-scoped artifacts | Accept/restore identity, update intent, store/read/prune artifacts, terminate/forget |
| `RecoveryStore` | IndexedDB schema, transactions, artifact limits, expiration | Validated record/artifact operations |
| `ReceiverBuffer` / `sendBlob` | Strict chunk sizes, byte limits, SHA-256, bounded sending/backpressure | Append/finish/clear and bounded Blob sending |
| `DownloadArchive` | Safe unique names, CRC, STORE headers, archive storage lifetime | Add verified file, finish, dispose |

`Session` remains the UI's public interface; UI modules do not reach into receiver transport state. Domain modules receive typed slices of the shared view state and explicit callbacks. They own their mutable operation state internally. This keeps policy locality without introducing a new state framework.

The receiver transport seam uses an opaque connection token, peer ID, and validated control-message sender. A late message or verification result from an obsolete operation cannot complete a replacement. The interface hides browser connection mechanics from receiver policy tests.

The original cache adds depth by hiding eligibility, retention, disk validation, and promotion together. RAM and IndexedDB are storage tiers, not interchangeable adapters. ZIP's memory and OPFS sinks are actual storage adapters; keep their existing browser checks. Avoid adding generic adapter interfaces where there is only one real implementation.

## Lifetime rules

- Closing or navigating a full preview releases its reservation and cancels only its own transfer. A prepared manual download retains its Save/Discard action.
- Fully verified preview originals can outlive a viewer. A changed/withdrawn manifest removes their eligibility. Terminal room exit clears RAM and revokes durable recovery through the existing termination/forget paths.
- Transport interruption preserves authorized single-file or ZIP snapshot intent. Explicit cancellation clears it synchronously before asynchronous storage cleanup. No new file is silently added to a recovered snapshot.
- Archive backing storage stays alive through Save ZIP until dismissal or room exit. An obsolete initialization result is disposed rather than attached to a replacement job.
- Browser suspension invalidates wake attempts and pauses transport. Suspended source verification must finish before a new restore starts. Server restarts remain outside recovery scope.

## Verification

Run short checks with `npm run check` and `npm test`. Module tests exercise cache/retry/lifecycle policy without constructing an entire signaling connection. Existing session tests still exercise integration through the public interface.

After source moves, browser-only imports and worker URLs require a real build and browser run. Run and monitor these commands in order:

```sh
npm run build
PORT=3109 VITE_PORT=5279 SIGNAL_UPGRADE_LIMIT=1000 E2E_BASE_URL=http://localhost:5279 npm run test:e2e
```

Use free isolated ports and stop any stale process on those ports before running. The bounded test upgrade budget avoids reconnect-heavy checks exhausting the normal shared development limit. The production default remains unchanged.

Then verify Android Chrome and iPhone Safari: preview reopening without another transfer, individual saves, Download all, reload, cancellation while offline, and sleep/wake. Refresh both clients after rebuilding the production assets used by the local phone setup. No physical-device or browser result is implied by passing TypeScript/unit checks.

Older room-recovery design documents retain their original flat source paths as historical context. This document describes the current module layout.


## All-participant sharing

All approved participants run both SenderFiles and ReceiverDownloads. The legacy sender role means room-owner authority for administration; it no longer restricts file publication. Each shared artifact has an authoritative sourceId. The server aggregates source publications, rejects cross-source ID/parent impersonation, and enforces room-wide limits across all sources.

Each approved pair has a generation-scoped duplex WebRTC connection, bounded to 15 pairs for six devices. The room owner offers its pairs; remaining pairs use stable participant-ID ordering. File requests, thumbnails, and preview retries resolve the actual source. Outgoing transfer state uses a separate direction key so receiving from a peer cannot overwrite sending progress or cancellation.

LocalRecovery loads artifacts for both legacy roles. Its recovery manifest records owned source files only; received preview caches never become advertised sources after reload. Received-cache pruning preserves owned artifacts. A completed source copy can remain shareable when its original is unavailable, while known foreign or converted parent references are rejected.

Download all excludes files already held as local sources and verifies remote sources sequentially. If any source required by its authorized snapshot disconnects, the batch preserves intent and cancels any current send over a different healthy source channel before restarting from zero. A peer outside the operation cannot cancel an unrelated receive.

All clients must refresh after this protocol update. Server restarts remain outside room recovery scope. Owner handover and discovery are separate roadmap items.
