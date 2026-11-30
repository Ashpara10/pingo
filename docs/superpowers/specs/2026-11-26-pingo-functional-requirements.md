# Pingo: agreed functional decisions and implementation sequence

Recorded: 26 November 2026. Source: the product discussion in this chat.

This document records behavior independently of branding, typography, colors, component styling, and the choice between visual directions A and B. The following requirements are approved product direction. The Current status section distinguishes implemented source from planned behavior. The interactive mockups simulate these behaviors; they are not connected to the real room protocol.

## Agreed behavior

| Area | Decision |
|---|---|
| Home | Show nearby devices, plus clear Create a room and Join a room actions. |
| Visibility | Devices become discoverable automatically while Pingo is open. Show device details alongside their names. |
| Connection approval | Tapping a nearby device sends a request. The other person must approve before shared files become visible. |
| Pairing | An accepted nearby connection creates a fresh room for the pair, rather than joining the target's existing room. |
| Sharing | All approved participants can add and send their own files. This replaces the current single-sender product model. |
| File access | Everyone in the room can see all shared files. Each participant chooses which files to download. No automatic full-file downloads. |
| Private sharing | Per-file private recipients are deferred. |
| Invitations | Either person, and subsequently other approved participants, can share the room invitation link or QR code. |
| Spoken room code | Add a six-digit room code alongside invitation links and QR codes. Entering the code requests admission; the current owner must still approve. Six digits is the selected default within the user's requested four-or-six-digit range. |
| Joining | A person joining enters a name. Their device details are shown as well. |
| Admission | The current room owner approves new join requests. After ownership changes, the new owner takes over this responsibility. |
| Room size | Maximum six devices total, including the owner. |
| Ownership | A departing owner can select the next owner. If they do not select one, Pingo chooses automatically. |

## Room-code flow

1. The room invitation view displays a six-digit code, grouped for readability, for example `042 781`, alongside the QR code and invitation link.
2. Join a room defaults to a Room code entry method, with Invite link also available. The person enters their name and the code, then chooses Ask to join.
3. The current owner receives the same approval request used by other invitation methods, including the person's name and available device details.
4. Only approval grants room access. Knowing a code does not reveal shared file metadata, permit file transfers, or grant owner/resume authority.

Codes are strings so leading zeroes survive. Accept typing or pasting all six digits, with optional grouping spaces. Generate codes randomly on the server and ensure uniqueness across rooms whose codes remain valid. Preserve the room's code through ownership handover and ordinary reconnects; revoke it when the room ends or expires. Apply server-side attempt and pending-request limits to prevent guessing and approval spam. Invalid or expired codes produce a clear retry state; room capacity and approval rules still apply. Exact rate-limit budgets belong in the implementation design and tests.

## Constraints retained from the existing app

- Approval still protects file metadata, file access, and peer signaling. Discovery must expose only the intended discovery identity/details, not shared file metadata or private resume credentials.
- Original files remain unchanged. Optional image conversion and MOV container copies remain explicit actions performed on the device holding the source file.
- The application server coordinates rooms and connections; it does not store or forward file payloads through WebSockets.
- Preserve checksum verification, bounded transfers, preview caching, user-selected downloads, ZIP snapshot rules, and cancellation protections.
- Preserve recovery through reload, sleep, and temporary connection loss. An explicit departure is different from a dropped transport. Ownership handover must not accidentally revoke the room or surviving participants.
- Existing numeric file/storage limits remain the baseline unless the implementation design explicitly changes them.
- Long-running builds, browser suites, and real-device checks are left for the user to run and monitor.

## Implementation choices still to settle

These are engineering details or proposed defaults, not additional user decisions already approved:

1. **Discovery scope:** Ordinary browser discovery requires a server-assisted design. A shared public IP can suggest a common network but cannot prove the same Wi-Fi. Do not promise discovery of arbitrary Wi-Fi devices or expose a global device directory. Resolve candidate grouping, proxy/VPN behavior, and expiry before shipping discovery.
2. **Device details:** Browser/OS/device class can be approximate. Do not claim access to a verified hardware model, network name, or owner identity.
3. **Automatic successor:** The proposed default is the longest-standing connected, approved participant. Explicit handover should be authoritative and atomic. Resolve the no-eligible-successor case and races with simultaneous departure/reconnect.
4. **Pair creator:** The proposed default is that the person initiating the fresh room is its first owner; the target's acceptance is still required.
5. **Multiple sources:** Bind each artifact to its source participant. A room owner is not necessarily a file's source. Owner handover cannot move locally stored file bytes or keep an absent source's files available by itself.

## Implementation sequence

Behavior implementation has started independently of visual direction. The first usable slice adds room-code admission, required join names, and invitations shared by approved members. The remaining sequence below still applies to multi-source sharing, ownership, and discovery. See `docs/PINGO-FUNCTIONAL-CHECKLIST.md` for status. No calendar deadline has been agreed.

### 1. Finalize the functional protocol design

Define stable room ownership separately from participants' ability to share. Specify artifact-source identity, six-device admission, handover, reconnect, discovery scope, and room-code uniqueness/expiry/rate limits. Update the implementation plan and permission tests before changing the wire protocol.

### 2. Implement the room and sharing foundation

Allow all approved participants to publish their own files. Aggregate the room manifest, authorize downloads against each file's actual source, and retain independent progress/cancellation. Download all includes the snapshot of files shared by other participants, excluding already-local sources; individual own-file export remains available through the full preview. Implement owner-only admission and explicit/manual/automatic handover. Verify stale-owner messages cannot approve or remove participants after a handover.

### 3. Implement discovery and onboarding

Add bounded, automatically expiring device presence and device details. Support nearby requests, target approval, fresh pair-room creation, named joining, six-digit room codes, and invitations shared by any approved participant. Enforce the six-device limit on the server, including concurrent approvals.

### 4. Integrate the redesigned interface and verify

Connect the selected visual direction to the real behavior. Exercise two-way transfers, all-member file visibility, denied/unapproved access, source departure, owner handover, reload, cancellation, sleep/wake, and six-device limits. Include code joining, leading-zero/paste handling, invalid/expired codes, attempt limits, unique active codes, code retention after handover, and rejection before approval. The user runs the long browser/build/device checks. Styling and haptics can be developed alongside this integration but must not substitute for functional verification.

## Current status

- Existing implementation and module refactor: already present; their historical verification remains recorded in the repository decision log.
- Room codes, required join names, and approved-member invitation sharing: source implemented; TypeScript and 113 unit tests pass. Production assets, browser tests, and physical-device validation remain pending.
- All-participant sharing: source implemented, with source-bound direct transfers, approved mesh signaling, one incoming operation slot, independent outgoing progress/cancellation, source-local conversion, multi-source ZIPs, and owned-file recovery. TypeScript, 125 unit tests, and 15 focused browser cases pass. Full suite/build/device verification remains pending.
- Ownership handover, automatic discovery, device details, and fresh pair-room creation: not implemented yet.
- Visual directions A/B: available for review; not selected yet.
- This document: saved now to close the documentation gap. It is a requirements record and milestone sequence, not the detailed implementation plan.
