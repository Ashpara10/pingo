# Room Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Restore the same room, approved identity, sender files, and authorized transfer intent after reload, sleep, or network loss within 24 hours of sender disconnection.

**Architecture:** Retain logical server membership independently of sockets. Cache artifacts/recovery records locally in IndexedDB. Recover signaling with resume credentials and coordinate fresh per-peer generations when WebRTC must be rebuilt.

**Tech Stack:** Existing TypeScript/React/Node/WebSocket/WebRTC, browser IndexedDB/Web Locks/sessionStorage. No server file storage or new runtime dependency.

**Spec:** `docs/superpowers/specs/2026-11-23-room-recovery-design.md` (approved).

## Global Constraints

- 24 continuous hours of sender absence; receiver activity does not extend expiry.
- Preserve 100 MB/file, 500 MB/room, 200 artifacts, five retained approvals.
- Sender remains the offerer. Validate credentials and generation-scoped signaling.
- Explicit terminal actions revoke recovery; offline termination is queued until acknowledged.
- Interrupted files restart from byte zero; verify SHA-256 before saving.
- Server process restarts and actual transfers during sleep remain outside scope.
- Existing folder has no Git repository (D001): work in place, no commits/worktree creation.

## Review Focus

- Stale socket/negotiation callbacks must not change resumed identity or transfers (Task 1/3).
- Cancellation while offline must clear saved authorization before retry (Task 3).
- Cached files missing, corrupt, or blocked by quota must not masquerade as recoverable (Task 2/3).
- Duplicated tabs must not steal a restored identity or delete another tab's cache (Task 2/3).
- Sender returns while receivers retry: coalesce generations and preserve healthy links (Task 1/3).

### Task 1: Server membership and protocol

Files: `shared/protocol.ts`, `server/rooms.ts`, `server/app.ts`, `tests/rooms.test.ts`, new `tests/recovery-rooms.test.ts`.

Interfaces: protocol exports `RecoveryIdentity`; created/waiting/joined carry recovery credentials. `resume` authenticates room/participant/token and yields `resumed`; `terminate` authenticates a queued terminal intent and yields `terminated`; `reconnect` coordinates `reconnect-peer` with monotonically increasing generation; `presence` reports online state; `ping`/`pong` checks signaling health. `remove` explicitly revokes a receiver. Signal messages carry generation (legacy initial generation defaults to zero).

- [x] Write and run failing tests for owner/receiver/pending resume, token boundaries, stale socket removal/messages, explicit revoke, 24-hour expiry, retained five approvals, reconnect generation coalescing and stale signals.
- [x] Implement stable participant membership with hashed credentials and authoritative socket bindings. Separate disconnect from explicit leave, issue fresh ICE credentials on authenticated recovery, scope all signaling to current generation.
- [x] Run `npm test -- tests/rooms.test.ts tests/recovery-rooms.test.ts`; inspect all failures and preserve existing permission boundaries. Update old disconnect expectations to explicit-leave semantics.

### Task 2: Device-local recovery store

Files: new `src/recovery-store.ts`, `tests/e2e/recovery-store.spec.ts`.

Interfaces: exports `RecoveryRecord` (identity, expiry, optional single/batch intent, terminal marker), `RecoveryStore` with `save/load/putArtifact/loadArtifacts/remove/cleanup`, pointer helpers, and `claimRecovery(key): Promise<() => void>`. Artifacts use existing SharedFile plus File bytes. Key is roomId + participantId.

- [x] Author real-browser failing tests for IndexedDB byte preservation, reload, validation/quota failure, expiry, unrelated data safety, and competing tab locks.
- [x] Implement versioned IDB transactions and app-owned cleanup. Persist changes before advertising recovery, never rely on unload writes. Locks are nonblocking and released on suspension/disposal.
- [x] Run the isolated store tests in Chromium and typecheck. All browser suites remain sequential.

### Task 3: Session recovery and interface integration

Files: `src/session.ts`, `src/App.tsx`, `src/MediaViewer.tsx`, new `tests/e2e/recovery.spec.ts`, `tests/session.test.ts`.

Consumes Task 1 recovery protocol and Task 2 local store. Root owns this integration; server and store domains may be implemented independently under the parallel-domain skill.

- [x] Write failing reload/offline browser flows and unit state-machine regressions, then run them against old behavior.
- [x] Add explicit attach/dispose lifecycle, restore same-tab identity and verified cached artifacts, maintain a serialized persistence queue, save originals/completed copies, restore missing bytes only through exact matching reselection.
- [x] Add heartbeat/backoff/lifecycle health checks. Resume identity before reconnecting peers; keep healthy links when signaling alone drops. Guard every async callback by socket/link/generation ownership.
- [x] Save single/batch snapshot intent before requesting bytes. Transient failures retain intent; explicit cancel/terminal actions clear it. Retry only unchanged authorized artifacts on channel open. Preserve ready artifacts while tab remains alive; regenerate ZIP snapshots after reload.
- [x] Render restoring/reconnecting/owner-offline/storage states and receiver removal without dropping the room UI. Offline terminal tombstones retry only termination. Prevent StrictMode teardown from revoking rooms.
- [x] Run targeted session and recovery browser tests, then current transfer/viewer/ZIP suites. Cover simultaneous reload, sender offline, both network roles, peer-only break, ready download reuse, duplicate tab, cancelled offline intent, and ended room rejection.

### Task 4: Verification and documentation

Files: `PLAN.md`, `AGENTS.md`, `DECISIONS.md`, `README.md`, this plan and ledger.

- [x] Run full unit suite, TypeScript, full Chromium browser suite, build, and production recovery/transfer checks.
- [x] Dispatch a fresh read-only reviewer focused on auth/recovery/late callbacks/data safety. Fix material findings with regressions and rerun relevant checks.
- [x] Record chosen defaults, actual results and physical-device limitations. Update stale room-closure documentation and browser-storage retention disclosures.

Completed 2026-11-23. Verification: 84 unit, 57 Chromium development, 29 Chromium production, and 6 Firefox production checks pass. Physical-device and server-restart limits are recorded in DECISIONS.md.
