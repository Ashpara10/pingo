# Pingo functional implementation checklist

Updated: 27 November 2026. Requirements: decisions D068–D074 and `docs/superpowers/specs/2026-11-26-pingo-functional-requirements.md`.

This checklist tracks real behavior, independently of visual directions A/B. A checked implementation item does not imply a passing browser or physical-device check. All approved participants can now share their own files. Legacy sender/receiver role values remain for room administration and recovery compatibility, not file-sharing capability.

## 1. Room entry and invitations — source implemented; browser checks pending

- [x] Generate a unique six-digit room code on the server, preserving leading zeroes.
- [x] Show the code alongside the existing invitation link and QR code.
- [x] Join using a code or link, with a required name.
- [x] Keep code/link joiners pending until the room owner approves; reveal no file metadata, signaling, or ICE credentials beforehand.
- [x] Let approved members share the invitation link, QR code, and room code.
- [x] Retain codes through ordinary disconnect/reload; revoke them when a room ends or expires.
- [x] Bound room-code attempts per connection and network, including attempts made through fresh connections.
- [x] Preserve the six-device total capacity and bounded pending requests.
- [x] Verify protocol/server/client behavior with short unit checks.
- [x] User-run browser check: actual code joining, approval, original-file download, invitation sharing, reload, and invalid-code recovery.

## 2. Sharing from every participant

- [x] Separate room-owner authority from each participant's ability to publish files.
- [x] Bind each manifest artifact to its source participant and reject source impersonation.
- [x] Aggregate all approved participants' files into one room-wide view.
- [x] Establish generation-scoped peer connections between approved participants as needed.
- [x] Request and verify each selected file from its actual source.
- [x] Preserve independent sending, progress, cancellation, and failure per destination.
- [x] Route full previews and display-only thumbnails to the correct source; retain verified-original caching.
- [x] Prepare Download all snapshots sequentially across sources; fail visibly if an authorized file becomes unavailable.
- [x] Keep explicit conversion/copy actions on the device holding the original.
- [x] Enforce the existing room-wide file count and byte limits across all sources.
- [x] Withdraw departed sources' availability without pretending their bytes moved to the owner.
- [x] Keep all room files visible to all approved members; do not add private recipients.

## 3. Ownership and recovery

- [ ] The current owner alone approves, declines, and removes participants.
- [ ] Offer a successor selection on explicit owner departure.
- [ ] Automatically choose the longest-standing connected approved member when no successor is selected.
- [ ] Transfer authority atomically; reject stale owner actions after handover.
- [ ] Retain the same room, invitation, code, and remaining approvals through handover.
- [ ] Preserve private participant credentials and local files independently of owner status.
- [ ] Keep transport loss/sleep distinct from explicit departure.
- [ ] Define and test the no-eligible-successor and simultaneous departure/reconnect cases.
- [ ] Maintain reload/reconnect intent, cancellation, checksum validation, and the 24-hour absence recovery baseline.

## 4. Nearby discovery and fresh pairing

- [ ] Automatically announce bounded presence while Pingo is open.
- [ ] Show editable display names and approximate device class, OS, browser, and availability.
- [ ] Scope discovery candidates through the server without creating a global device directory.
- [ ] Describe shared-network discovery honestly: matching public IPs do not prove shared Wi-Fi.
- [ ] Expire stale presence and remove disconnected listings.
- [ ] Send a connection request on selecting a device; support decline, cancel, expiry, and disconnect.
- [ ] Require target approval before creating an approved pair room or exposing shared metadata.
- [ ] Create a fresh room for the pair; do not silently enter the target's existing room.
- [ ] Confirm any required departure from an existing room before switching rooms.
- [ ] Preserve the six-device maximum when other people later join by invitation.

## 5. Integration and release checks

- [ ] Run short TypeScript and unit checks after each implementation slice.
- [ ] Add browser regressions for new behavior; leave long suites for the user to run and monitor.
- [ ] User-run six-device checks, including simultaneous approvals and two-way transfers.
- [ ] User-run Android Chrome and iPhone Safari tests for joining, downloads, previews, reload, and physical sleep/wake.
- [ ] User-run forced TURN and separate-network checks.
- [ ] Rebuild and refresh served production assets before phone validation.

## Separate visual/native-feel work — deferred

Logo/name rollout, palette, Source Serif 4/Inter, shadcn/ui, typography/accessibility styling, light/dark themes, visual direction selection, motion, and web-haptics are outside this functional checklist. Functional controls may use the existing interface while the behavior is built.


## Verification record — slice 1

- TypeScript check passes in the isolated implementation copy.
- All 114 unit tests across 17 files pass; 15 new unit cases cover room-code allocation, protocol/input validation, approval, private credentials/invitations, revocation, recovery, attempts, capacity, and client entry.
- Both new browser regressions in `tests/e2e/room-code.spec.ts` passed in the user-run 60-test suite. The six-device group check also passed. The run had 57 passes and three ambiguous-status failures; all three failed cases passed on a focused rerun after D079 (3.3 seconds). The complete suite has not been rerun after that fix.
- A fresh read-only review found no material issues in the initial slice. The implementer ran only short checks and the bounded three-case regression rerun. The full browser run was performed by the user; physical-device and public TURN checks remain pending.
- Source changes do not update already built production assets. The user must build and refresh both clients before testing a production-served setup.
- Ownership handover and nearby discovery remain unchecked. All-participant sharing is implemented; source files still remain on the device that added them.


## Verification record — all-participant sharing

- TypeScript and **125 unit tests across 18 files pass**. This includes source authority/global room limits, approved mesh signaling, owner/member sends and receives, independent opposite-direction cancellation, and a cross-source ZIP interruption regression.
- **15 distinct focused browser cases pass** across bounded runs: four multi-source scenarios, existing ZIP/original/conversion flows, and eight selected reload/retry/cache recovery checks. The member conversion case also verifies that the owner receives its thumbnail and unchanged PNG source.
- New browser checks cover owner/member/member originals, simultaneous opposite-direction downloading, cross-source ZIPs excluding already-local files, receiver-role source restoration without promoting cached received files, source withdrawal on leave, and source-local conversion.
- Fresh source review found a later-source ZIP interruption could lose retry intent. A failing regression reproduced it; the fix cancels the current healthy source transfer and preserves the authorized batch for restart. The complete unit suite passes afterward.
- Another failing regression pinned availability of a completed copy when its original cannot be restored. Source-relative parent validation now rejects known foreign/converted parents without requiring a missing original to be republished.
- The full browser suite, six-device performance run, production build, real-device sleep/wake, and public TURN remain user-run verification. No result for those is claimed here.
- After rebuilding/restarting, refresh every device and create a new room. All participating clients need the updated source-routing protocol.
