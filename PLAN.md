# Wireless File Sharing — Version One

## Approved next functional milestone — Pingo

Status: implementation started on 26 November 2026. Six-digit room-code admission, required join names, and approved-member invitation sharing are implemented in source. All approved participants can now share and receive files independently of room ownership. Ownership handover and nearby discovery remain pending; full-suite/production/device verification is still required. Legacy sender/receiver terms below refer to source/destination within a transfer, except where explicitly describing room administration or historical baseline behavior. Sharing capability is available to every approved participant.

The approved behavior includes automatic nearby-device visibility and device details; approval before pairing into a fresh room; all-participant sharing with room-wide file visibility and user-chosen downloads; invitation links/QR and six-digit room codes shared by approved participants; named joining with owner-only admission; and owner-selected or automatic ownership handover. Private sharing remains deferred. Existing original-byte, approval, storage, conversion, and recovery protections remain applicable.

See `docs/superpowers/specs/2026-11-26-pingo-functional-requirements.md` and decisions D068–D074 for the exact scope, unresolved engineering details, and implementation order. Functional work does not need to wait for a visual direction choice. Track implementation in `docs/PINGO-FUNCTIONAL-CHECKLIST.md` and the slice plan at `docs/superpowers/plans/2026-11-26-pingo-functional.md`.

---

## 1. User experience

- Any supported phone or computer can create a room.
- Sender shares a QR code or link and approves each receiver.
- Up to **six approved devices**, including the room owner, share files and choose downloads. The room owner alone manages admission/removal.
- Every approved participant can add files throughout the session. Source identity is independent of room ownership; files transfer directly from the device that added them.
- **Original** is always the default. Conversion requires an explicit choice.
- Show progress, cancel, retry, and clear connection errors per receiver.
- Late joiners can download while sender remains connected.
- Show small image/HEIC thumbnails, browser-supported video posters, text snippets, and a full viewer. Explicitly opening a file loads its verified original, with image zoom/rotation/pan/pinch, gallery navigation, and native supported video/audio playback. Unsupported codecs show a clear error; documents fall back to details. Other formats show type/details without executing file content.
- Cache fully received, verified previews on the receiving device, keyed by participant, file ID, checksum, and size. Reopening reuses local bytes, including after reload where browser storage is available. Keep at most 100 MB of cached file payload in RAM; disk cache stays within the existing 500 MB/200-artifact room limits. Invalidate changed/withdrawn entries and clear caches on room exit.
- Receivers can choose **Download all** to prepare one ZIP of the files currently listed, then save that ZIP once. Transfer and verify each file sequentially; preserve every file's bytes.

## 2. Technology and architecture

| Part | Technology |
|---|---|
| Browser interface | React + TypeScript + Vite |
| Rooms, approvals, connection setup | Node.js + WebSockets |
| Encrypted file transfers | WebRTC Data Channels |
| Connection fallback across networks | coturn for STUN/TURN |
| HEIC decoding | libheif-js WebAssembly, loaded when needed |
| Image encoding | Browser Canvas |
| Optional MOV to MP4 container copy | Mediabunny in a dedicated browser worker |
| File verification | SHA-256 |
| Tests | Vitest + Playwright, plus real-device checks |

Use direct transfers rather than server file storage. Approved participants use separate generation-scoped WebRTC connections per pair, at most 15 pairs for six devices. Slow destinations do not block other outgoing sends. Each device receives one full file at a time. Download all snapshots files shared by other participants; already-local source files remain available locally.

Client implementation is grouped by responsibility under `src/app`, `src/session`, `src/sender`, `src/receiver`, `src/recovery`, `src/transfer`, and `src/media`. `Session` retains the public application interface; receiver operations, verified-original caching, source preparation, thumbnail exchange, and browser lifecycle have separate module ownership. See `docs/ARCHITECTURE.md` for the current map and verification commands.

Deploy one Node.js instance and coturn using Docker, behind HTTPS/WSS. Server room state stays in memory; no server database. Device-local recovery records and artifacts use IndexedDB, with per-tab pointers and Web Locks. TURN uses its own network endpoints and relay ports, separate from the HTTPS/WSS application endpoint.

STUN discovers public connection addresses. TURN forwards encrypted traffic when direct connections fail. coturn provides both services. TURN does not decrypt or persist file contents.

## 3. Image conversion

- **Inputs:** HEIC/HEIF, JPEG, PNG, and static WebP.
- **Outputs:** PNG, JPEG, WebP; originals remain available.
- Sender chooses output per image or applies one choice to selected images.
- Decode HEIC in a worker; process conversions one at a time.
- Convert once per chosen setting; reuse the result across receivers.
- Preserve dimensions and displayed orientation. Output standard SDR images; disclose metadata and HDR limitations.
- PNG uses lossless encoding. JPEG/WebP use quality `0.92`, clearly labelled as lossy.
- Preserve transparency in PNG/WebP; JPEG uses a white background, shown before conversion.
- Export HEIC's primary still image; exclude auxiliary images and disclose this.
- Reject animated-image conversion. Original animation, videos, and other files transfer unchanged.
- Explicitly authorized exception: a sender can make an additional MP4 copy of a MOV file using Mediabunny. Copy encoded media only; never re-encode or silently drop a recognized track. Reject uncopyable media. Keep the MOV original. MP4 container changes do not guarantee Android codec support; ancillary metadata can change.
- Verify actual output format. Conversion failures keep the original available without silently changing formats.

Original-quality transfer means transferring the original bytes unchanged. Image conversion is a separate, optional operation; PNG encoding does not guarantee preservation of the original file's metadata, HDR, or auxiliary images.

## 4. Transfer rules and interfaces

- **Limits:** 100 MB per file, including converted output; 500 MB total shared originals plus conversions. Use decimal MB: 100 MB = 100,000,000 bytes.
- **Conversion safety default:** Maximum 24 megapixels. Larger images can still transfer unchanged.
- Send reliable, ordered 16 KiB chunks. Pause sending when queued data reaches 1 MiB; resume below 256 KiB.
- Each receiver downloads one file at a time. Release temporary buffers after saving or cancelling.
- Verify SHA-256 before offering the completed download.
- Interrupted transfers restart from the beginning; partial resume is deferred.
- Keep rooms and approvals recoverable for 24 hours after sender disconnect. Resume the same identity after reload, sleep, and network loss using private credentials; End/Leave/Remove are explicit terminal actions.
- Cache sender originals and completed copies locally in IndexedDB; verify checksums before restoring availability. Store explicitly authorized download intents and restart interrupted files from byte zero. A recovered ZIP retains its original snapshot.
- Keep healthy WebRTC channels during signaling-only drops; coordinate new connection generations and refresh TURN credentials for broken peers. Browser sleep pauses transfers. Server restarts remain outside this recovery scope.

Shared TypeScript interfaces cover:

- **Room events:** Create, join, approve, reject, leave, close.
- **File manifest:** File ID, name, MIME type, size, checksum, original/converted relationship.
- **Transfer events:** Request, accept, cancel, progress, complete, failure.
- **Connection events:** SDP and ICE, restricted to approved participants.
- **Preview channel:** Optional receiver-initiated WebRTC channel after file connection. Preview messages include file ID/checksum, bounded JPEG thumbnails or text; no previews go through signaling or reach unapproved clients.
- **Bulk save:** STORE-only ZIP packaging, without recompressing files. Use temporary browser disk storage with active-tab locks and abandoned-file cleanup; memory fallback is limited to 100 MB payload. Archive headers add bounded overhead beyond payload limits.

Use separate sender credentials, unguessable invitation links, join rate limits, and temporary TURN credentials. Servers never store file contents.

## 5. Build order and acceptance checks

1. **Rooms:** Create, join, approve, reject; enforce five receivers.
2. **Transfers:** Originals, chunking, checksums, progress, cancellation, retries.
3. **Conversion:** Manual choices, HEIC decoding, previews, reusable outputs.
4. **Release:** HTTPS, TURN, browser checks, clear failure messages.

Verify:

- Original downloads match source bytes.
- Five receivers transfer independently, including one slow receiver.
- Same-Wi-Fi, separate-network, and forced-TURN transfers work.
- HEIC orientation, transparency, unsupported images, and size limits behave correctly.
- Unauthorized users cannot receive files or connection details.
- Late joins, disconnects, cancellation, and checksum failures produce usable recovery steps.
- Test desktop Chrome/Edge, Firefox, Safari; Android Chrome and iPhone Safari.

**Version-one defaults:** No accounts, native apps, video re-encoding, ZIP compression, or background-transfer guarantee. Download-all ZIPs package unchanged files without compression; this addition was explicitly requested. Display-only thumbnails and HEIC viewer renditions do not create converted download artifacts. MOV playback remains dependent on device codec/container support; ZIP packaging does not convert videos. Keep both devices awake for active transfers and keep the receiving tab open until browser saves finish. Reload/wake can recover the logical room within the recovery window. Monitor connection failures and relay usage without logging filenames or contents.

Numeric quality, chunking, and resource limits are initial engineering defaults from the planning discussion, not measured browser guarantees. Validate them on real devices before release.

## References

- [WebRTC Data Channels](https://webrtc.org/getting-started/data-channels/)
- [coturn](https://github.com/coturn/coturn)
- [libheif-js](https://github.com/catdad-experiments/libheif-js)
- [Browser image encoding](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob)
