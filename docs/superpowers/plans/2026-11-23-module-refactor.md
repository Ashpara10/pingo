# Module Refactor Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans inline. The user authorized implementation and requested that long-running commands be left for them to run and monitor.

**Goal:** Improve module ownership and repository navigation while preserving existing sharing behavior.

**Architecture:** Retain the public Session interface. Receiver downloads own operation policy, verified originals own cache policy, and browser lifecycle owns wake/restore sequencing. Group related implementation files together.

**Tech Stack:** Existing React, TypeScript, Vite, WebRTC, WebSocket, IndexedDB, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-23-module-refactor-design.md`

## Global constraints

Preserve every product and safety invariant in `PLAN.md` and `AGENTS.md`. Add no dependencies. Do not run browser suites, production builds, or device checks; provide commands to the user. Keep native browser checks in the existing browser suite.

## Review focus

- Cached preview reads retain their reservation and reject obsolete manifest or room results.
- Closing a preview preserves an already prepared manual download.
- Disconnect preserves authorized retry; explicit cancellation clears it before asynchronous cleanup.
- Late verification/archive initialization cannot mutate a replacement operation.
- Freeze during sender restore and overlapping wake events cannot reclaim ownership with stale work.

## Tasks

- [x] Preserve the original source and pin cache behavior with focused module tests.
- [x] Group files by responsibility; update static imports, worker paths, browser harness paths, and documentation references.
- [x] Extract verified-original cache policy, keeping participant identity and storage serialization in LocalRecovery.
- [x] Extract receiver operations and transfer reception behind a narrow transport interface; retain Session's public methods.
- [x] Extract browser lifecycle sequencing and substantive UI sections; avoid generic forwarding modules.
- [x] Run bounded TypeScript and unit checks, review changed ownership paths, and record actual results and remaining user-run checks.

## Execution results

Implementation completed inline in the existing folder, as authorized. There is no Git repository, so no commits or branch were created. Original source/tests remain in `work/module-refactor` for comparison. Sender source preparation and optional thumbnail exchange were also extracted so Session concentrates on orchestration and transport. Domain modules receive typed view-state slices rather than unrestricted Session internals.

Final checks: TypeScript passes; all 98 Vitest tests across 14 files pass; local import/worker path targets exist. One fresh read-only review found no material ownership regressions. A regression for full-preview selection during pending authorization persistence was observed failing without the guard and passing with it. The public Session integration checks remain green.

User-run validation remains pending: production build, full browser suite, served production refresh, Android Chrome/iPhone Safari, physical sleep/wake, and public TURN. Do not treat implementation completion or unit checks as those results.

## Verification commands

Short checks for the implementer: `npm run check`; focused Vitest files; complete Vitest only if it finishes within a short enforced deadline. Bound output and stop any unexpectedly slow command.

User-run checks after refactoring: `npm run build`, `npm run test:e2e`, then Android Chrome/iPhone Safari reload, preview reopening, disconnect, sleep/wake, and Download all checks. Refresh both devices after rebuilding served production assets.
