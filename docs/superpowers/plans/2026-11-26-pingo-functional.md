# Pingo Functional Implementation Plan

> **For agentic workers:** Execute inline in independent slices. The user explicitly requested a checklist and immediate implementation; do not stop for another plan approval. Leave long builds, browser suites, and device checks for the user.

**Goal:** Implement the agreed functional behavior separately from visual styling, beginning with independently usable room-code admission.

**Architecture:** Retain the public Session interface, authoritative server permissions, and direct WebRTC payload transfers. Room codes identify a room for an admission request; they never replace approval or private resume credentials. Add a bounded server registry and reuse the existing pending/approved membership path.

**Tech Stack:** Existing TypeScript, Node.js, WebSocket, React, Vitest, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-11-26-pingo-functional-requirements.md`

## Global constraints

- Preserve approval, byte verification, local recovery, room limits, and private credential handling.
- Keep six devices total and at most 20 pending/approved join entries under the current server model.
- Use six-digit strings; client input accepts grouping spaces and leading zeroes.
- Rate-limit code requests at 10 per connection and 30 per trusted transport network address per minute. Reverse-proxy users share a budget unless a trusted edge is configured; never trust arbitrary forwarding headers.
- Codes survive offline recovery and disappear on room end or 24-hour expiry. Server restarts remain outside room recovery scope.
- No visual redesign, dependency installation, server payload storage, or long-running commands.
- Keep an isolated source copy because the current writable workspace differs from the live project; copy verified changes back only if their baseline files are unchanged.

## Review focus

- A short code must not reveal room metadata or ICE credentials before approval.
- Fresh socket connections must not reset the network attempt budget.
- Codes must remain unique, preserve zeroes, and revoke on both explicit end and expiry.
- Approval/reconnect must expose the same code and shareable invitation only to approved participants.
- Existing invitation URLs, conversion/transfer rules, cancellation, and recovery must keep working.

## Slice 1: Room codes, named joining, shareable invitations

### Task 1: Registry and protocol

Files: new `server/room-codes.ts`, modify `shared/protocol.ts`, `src/session/invitation.ts`; tests `tests/room-codes.test.ts`.

Interfaces: `RoomCodes.create(roomId: string): string`, `find(code: string): string | undefined`, `remove(roomId: string): void`; injectable code generator only to reproduce collisions. Protocol adds `join-code { code: string, name: string }` and optional `roomCode` on created/joined/resumed messages for compatibility with existing fixtures/legacy messages. Client parser normalizes spaces and accepts exactly six ASCII digits.

- [x] Write registry/parser/protocol tests; observe failure before implementation.
- [x] Implement random six-digit allocation with bounded collision retries and both lookup indexes.
- [x] Run the focused tests with a 25-second deadline.

### Task 2: Authoritative admission

Files: `server/rooms.ts`, `server/app.ts`; tests `tests/room-code-admission.test.ts` and existing room/recovery tests.

Interface: `RoomService.handle(socket: string, input: unknown, networkKey?: string): void`. The application supplies the actual transport address; unit callers default to socket identity. Code joins reuse the ordinary pending identity/approval branch. Approved recovery identities also receive the invitation token so members can share it.

- [x] Reproduce approval privacy, revocation, recovery, rate-limit, and capacity cases.
- [x] Implement code creation, resolution, retention, and removal.
- [x] Apply connection/network code budgets before resolving any room; include code joins in the existing room-request budget.
- [x] Send invitation/code data only to approved participants and preserve stable participant authority.
- [x] Run relevant unit checks.

### Task 3: Existing-interface integration

Files: `src/session/session.ts`, `src/session/state.ts`, `src/app/WelcomeScreen.tsx`, new `src/app/InvitationCard.tsx`, `src/app/RoomSidebar.tsx`; tests `tests/session.test.ts`, new `tests/e2e/room-code.spec.ts`.

Interface: `Session.joinCode(name: string, code: string): void`; state exposes `roomCode?: string`. Invite URLs preselect link entry; ordinary Receive preselects code entry. Both routes require a nonblank name. All approved participants get the same invitation card; approval controls remain owner-only.

- [x] Pin code normalization/name validation and approved invitation state through the public Session interface.
- [x] Add code/link entry and the shared invitation card using existing styling.
- [x] Add browser regressions for code joining and approved invitation sharing; do not run the long browser suite.
- [x] Run TypeScript and the short unit suite.

### Task 4: Apply and record

- [x] Review source changes and permission implications.
- [x] Copy only verified changes into the live project after checking baseline hashes.
- [x] Update checklist, decisions, and actual verification limits.
- [x] Provide the exact user-run build/browser commands.

## Later implementation slices

The functional checklist is the acceptance list for multi-source sharing, atomic ownership/handover, and discovery/pairing. Detailed protocol designs and task interfaces for those slices remain to be written before their code changes. Starting with room entry is a deliberate reordering: it delivers the requested PIN feature without first replacing all source/owner/recovery semantics.


## Slice 1 execution record

The first slice was implemented in an isolated copy because the live project is outside the current writable roots. TypeScript and all 113 Vitest cases pass. Fresh source review reports no material findings. Files are applied only after verifying unchanged baseline hashes. No Git repository or branch was created. Builds/browser suites remain user-run work; the newly added Playwright cases are not claimed as passing.

Later-slice design/code work remains pending as shown in the functional checklist. This plan's completed task boxes refer only to slice 1.
