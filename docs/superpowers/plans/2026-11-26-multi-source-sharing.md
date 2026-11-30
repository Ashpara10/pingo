# All-participant file sharing

**Goal:** Every approved participant can share local files and download from other participants, independently of room ownership. User authorized immediate implementation. Visual redesign, discovery, and ownership handover remain separate.

**Architecture:** Keep legacy sender/receiver role values for room administration and stored credentials. Add source identity to shared artifacts and self identity to client state. The server owns an aggregated manifest and approved pair generations; WebRTC forms a bounded mesh of at most six devices. Local artifacts and received caches share the existing bounded participant store, while recovery manifests describe only owned source artifacts.

**Constraints:** Preserve owner-only admission/removal, six-device capacity, original bytes, explicit source-local conversion, global room byte/count limits, verified previews, one incoming full-file reservation, per-destination sends, retry/cancel semantics, and private recovery credentials. No server payload storage or new dependencies. Long builds/full browser suites remain user-run.

## Tasks

- [x] Server: test and implement source-bound publication by every approved member, room-wide limits/IDs, approved mesh signaling, peer lists, source removal, and resume generations. Files: `shared/protocol.ts`, `server/rooms.ts`, `tests/multi-source-rooms.test.ts`, existing permission/recovery tests.
- [x] Client: route each requested file to its source; handle incoming and outgoing traffic independently; use deterministic offer ownership. Files: `src/session/session.ts`, `src/session/state.ts`, `src/receiver/downloads.ts`.
- [x] Local files/cache: allow any active member to prepare sources and copies; restore owned artifacts for both legacy roles; never prune owned originals as received-cache garbage. Files: `src/sender/files.ts`, `src/recovery/local-recovery.ts`, `src/receiver/verified-originals.ts`.
- [x] Previews: both directions may serve thumbnails; only request/accept results from the artifact's actual source. Files: `src/media/previews/exchange.ts`, viewer connection checks.
- [x] UI: Add files and remote downloads for everyone; conversion only for local artifacts; show independent send/receive progress. Keep owner-only admission controls. Files: `src/app/FilePanel.tsx`, `RoomSidebar.tsx`, `DownloadStatus.tsx`.
- [x] Verify: short TypeScript/unit checks, bounded targeted browser checks, fresh source review, conflict-checked application to the original project. Record actual results and update the functional checklist.

## Review focus

- Pending/cross-room participants must not publish, signal, or access metadata.
- A participant must not replace another source's ID, checksum, or conversion parent.
- Opposite-direction traffic with the same peer must not share cancellation or progress ownership.
- Source reload must restore owned files without advertising received previews as sources.
- A different peer dropping must not cancel an unrelated incoming file; ZIP retry snapshots must keep source identity.

## Implementation rulings

- Ruling: Download all includes files shared by other participants. Files already held as local sources remain available locally and are not downloaded back to their source. The interface will state this explicitly. This avoids self-transfer and duplicate local payloads.
- Ruling: Room ownership still uses legacy sender role for admission/end-room behavior. This change removes that role from sharing capability; ownership handover is not implemented here.
- Ruling: Keep a single aggregate room manifest and one incoming operation slot. Up to five independent outgoing sends remain possible. Source metadata stays visible during a transient disconnect, but requests require that source's live channel or an existing verified preview cache.


## Execution and verification

Implemented in an isolated copy with unchanged-baseline checks before application to the original project. No dependencies, Git repository, branch, discovery, ownership handover, or visual redesign were added.

TypeScript and 125 unit tests pass. Fifteen distinct targeted browser cases pass, including four new multi-source flows. One source review found an authorized ZIP retry could be lost when a later source disconnected; its failing regression was fixed and the unit suite rerun. A separate source-parent regression preserves completed copies when their original is locally missing. Full suite, six-device stress, production build, hardware, and TURN checks remain deferred to the user as requested.

All task boxes describe source implementation and focused verification, not completion of the remaining broader Pingo roadmap.
