# Decision log

Record crucial decisions here as implementation progresses. Dates use the user's local date. `PLAN.md` remains the product specification.

## 2026-11-21 — Initial implementation

| ID | Decision | Reason and consequence |
|---|---|---|
| D001 | Work in the supplied folder; do not create a Git repository or another worktree automatically. | There is no existing repository or branch to isolate. All source remains in the requested location; commits are not available yet. |
| D002 | Implement and preview locally; provide Docker deployment configuration without publishing. | The agreed app uses a Node.js signaling server and coturn. No hosting account, domain, or production secrets have been supplied. Internet relay testing needs deployed TURN infrastructure. |
| D003 | One TypeScript project with a Vite/React client, Node.js server, and shared validated protocol. | Keeps the small v1 easy to run. Zod validates WebSocket inputs; file contents never pass through the application server. |
| D004 | Bind room ownership to the creating WebSocket; invitation links grant only permission to request entry. | A copied link cannot become a sender or bypass approval. A sender disconnect ends the room, including after refresh. |
| D005 | Use URL fragments for invitations, with independent random room and invitation identifiers. | Invitation secrets are not sent in HTTP URLs or Referer headers. Anyone with the link can request entry; the sender still approves. |
| D006 | Use original files by default; conversion only creates an additional artifact after an explicit sender action. | Originals remain available. Conversion never silently changes shared files. |
| D007 | Use decimal resource limits: 100,000,000 bytes/file, 500,000,000 bytes/room, 24,000,000 pixels/conversion. | Bounds memory on phones. Converted artifacts count toward room limits; oversized images can still transfer unchanged. These are initial engineering defaults to validate on hardware. |
| D008 | Avoid public STUN/TURN dependencies by default; configure coturn through server environment variables. | Local direct connections work without external service credentials. Cross-network reliability requires configured TURN. TURN credentials are temporary and issued only to participants with approved room access. |

## Progress

- Planning documents inspected. No existing implementation, tests, or Git history.
- Implementation started with dependency setup and tests for room access and transfer boundaries.

## 2026-11-22 — Transfer and conversion implementation

| ID | Decision | Reason and consequence |
|---|---|---|
| D009 | Use **Nearby** as a working product name and a responsive, green-and-white browser interface. | Gives the local implementation a coherent UI; branding is replaceable and does not limit sharing to nearby networks. |
| D010 | Limit rooms to 200 artifacts and 20 pending/approved join entries; approve at most five receivers. | Bounds metadata and join-request memory. Converted artifacts count toward the file count as well as byte limits. |
| D011 | Transfer one file per receiver at a time; keep a verified Blob until Save or Discard. | Bounds receiver memory. A save click hands the file to the browser; it cannot prove the user completed the OS save dialog. |
| D012 | Use transfer IDs, reliable ordered chunks, send-buffer backpressure, and separate state per receiver. | One slow or cancelled receiver does not stall another. Interrupted files restart instead of resuming partially. |
| D013 | Use a 30-second inactivity limit and a 60-second sender confirmation limit. | Prevents indefinitely retained partial files. Very slow/background-throttled sessions may need a retry; background transfer remains outside scope. |
| D014 | Identify image content from bytes, not just filenames or MIME labels. Check animation and dimensions before decoding where headers permit. | A renamed APNG/WebP must not silently lose frames. An automated browser regression reproduced and now covers this case. |
| D015 | Terminate each conversion worker after the job; decode the HEIC primary image and release image handles. | Releases WebAssembly decoder allocations and isolates conversion failures. Serial jobs trade throughput for bounded memory. |
| D016 | Use ES-module worker builds and pre-optimize the lazy HEIC dependency in development. | Vite's default worker format cannot code-split. On-demand development dependency optimization otherwise reloads the page and destroys the active room. Both issues were reproduced during verification. |
| D017 | Use system font fallbacks without external font requests. | Keeps the application self-contained and compatible with its production Content Security Policy. |
| D018 | Supply optional Caddy HTTPS and coturn Docker profiles; do not provision external services. | Domains, public addressing, TLS certificates, firewall access, and real-network relay verification remain deployment tasks. The included relay template supports UDP/TCP 3478; TURN/TLS requires extra configuration. |
| D019 | Issue TURN credentials for one hour; no automatic renewal in this version. | Keeps the credential interface small. Recreate long-running rooms before establishing new relay connections after expiry. Credentials alone do not verify relay reachability. |
| D020 | Keep the requested decision log permanently rather than deleting execution notes after the task. | Future work can recover architectural choices and validation limits without chat history. No Git history exists to act as an alternative record. |
| D021 | Ignore stale transfer IDs, accept completion only during verification, and isolate asynchronous verification results to the initiating transfer. | Review found cancellation/retry races and premature acknowledgements. Regression tests reproduced each issue before the fix. |
| D022 | Require exactly 16 KiB per binary chunk except for the exact final remainder; reject empty chunks. | A byte cap alone does not cap the memory used by arrays of tiny/empty messages. This tightens the receiving boundary to match the sender protocol. |
| D023 | Check source dimensions before displaying a full-resolution conversion preview. | Prevents an oversized photo from being decoded in the main tab before worker limits apply. HEIC preview decoding is omitted; conversion remains isolated in its worker. |
| D024 | Close terminal signaling sockets and terminate upgraded sockets before HTTP server shutdown. | Frees capacity after denial/invalid invitations and prevents Ctrl-C/container shutdown from hanging on active rooms. |
| D025 | Fail unopened peer connections after 30 seconds with actionable network/relay guidance. | WebKit testing exposed an indefinitely unhelpful connecting state. A failing timer regression now passes; rejoining creates fresh connection state. |
| D026 | Treat browser-native WebP encoding as a capability, not a cross-browser guarantee. | Chromium/Firefox encode WebP in checks; this WebKit build cannot. The worker rejects unsupported output rather than returning PNG bytes under a WebP name. PNG/JPEG remain available and originals stay intact. |
| D027 | Remove obsolete coturn `no-dtls` and deprecated `no-cli` flags for the pinned 4.19.2 image. | A real container startup rejected the removed command-line flag. The production configuration now starts successfully; the administrative CLI remains disabled by default. |
| D028 | Keep loopback allowances confined to a temporary, localhost-bound relay test container. | Production coturn continues denying private/loopback peer destinations. Successful local credential allocation is not proof of public-network file delivery; deployment addressing must be verified separately. |

## 2026-11-22 — File previews and Download all

| ID | Decision | Reason and consequence |
|---|---|---|
| D029 | Add display-only previews: image/HEIC thumbnails, supported video posters, plain text snippets, and details for other types. | Users can identify contents before selecting originals. Thumbnails may be resized/re-encoded for display, but are never download artifacts and do not change source bytes. PDF/unsupported formats show details, not an embedded active document. |
| D030 | Send previews over a separate optional WebRTC channel, initiated by the receiver after the file channel opens. | Keeps preview bytes out of signaling and away from unapproved clients; avoids a new preview channel being mistaken for the file channel by older receivers. Older senders may close it; details remain available. |
| D031 | Bound previews to JPEG data URLs <=12,000 characters with dimensions <=192 per axis, or <=2,048 text characters. | Validate content headers before rendering, reject active image URLs, check video metadata before seeking, and skip unreadable/oversized image thumbnails. Plain text is escaped, never interpreted as HTML. |
| D032 | Cache preview work, serialize image workers, and scope receiver caches/requests to file ID plus SHA-256. | Avoid repeated full-resolution decoding and stale content after replacement manifests. Slow requests do not cause subsequent requests to be dropped. Withdrawn entries and late obsolete results are discarded. |
| D033 | User explicitly chose one ZIP for Download all. Use ZIP STORE, preserving every file's exact bytes. | Avoids mobile browsers blocking multiple automatic downloads. Two stages: prepare/verify all files, then one Save ZIP action. No new compression dependency. |
| D034 | Download all snapshots the current file list, including visible converted copies. | Files added later require another batch. Receive, verify, then append each file sequentially; stop on error or cancellation instead of silently producing an incomplete archive. |
| D035 | Use OPFS browser disk storage with a Web Lock for each temporary archive; reclaim abandoned app-owned files on startup. | Up to 500 MB payload stays off the JS heap where supported. Active tabs are protected during cleanup. If disk storage/locks are unavailable, memory fallback is capped at 100 MB payload. ZIP overhead is bounded by 120,422 bytes for 200 entries. No server file storage is introduced. |
| D036 | Keep the finished archive and object URL until Dismiss ZIP or room exit. | Browser saves may continue after a click. Keep the tab open until saving finishes; immediate dismissal/exit during an OS save remains unverified. Private temporary storage is removed on normal disposal or reclaimed on a later launch after a crash. |
| D037 | Sanitize flat ZIP names and deduplicate after Unicode normalization/UTF-8 replacement. | Prevents path traversal and collisions from duplicate names or truncated surrogate pairs; suffixes preserve all contents instead of overwriting entries on extraction. Filenames can change for safety; file bytes do not. |
| D038 | Add only `media-src 'self' blob:` to the production security policy. | Enables video posters from local file URLs without allowing arbitrary remote media or relaxing script restrictions. Native storage probes use development-only blob modules; production checks use the application UI. |

## Preview and bulk-download verification

- A separate read-only reviewer checked preview privacy, decode limits, channel compatibility, batch cancellation, ZIP correctness, storage lifecycle, and memory bounds. Important findings were fixed with regression coverage.
- **52 unit tests pass**, including sequential ZIP queues, cancellation/checksum failure, Unicode name collisions, strict preview validation, checksum-based cache replacement, legacy-channel fallback, and overlapping preview requests.
- **21 Chromium browser tests pass**, including real sender/receiver previews before original downloads, HEIC thumbnails, video posters, one-ZIP exact contents and duplicate names, mobile preview layout, OPFS retention/disposal, abandoned-file recovery, five receivers, and a 100 MB original transfer.
- **4 production UI checks pass** on port 3001 with production CSP: ZIP download, receiver previews, HEIC thumbnails, and video posters. `npm run build` and `npm run check` pass. The built assets used by the ngrok/port 3001 setup have been updated.
- The system `unzip -t` independently accepts the produced STORE archive and checks both payloads without errors.
- **2 Firefox checks pass** for the new sender/receiver preview flow and one-ZIP download with exact contents.
- Storage probes that import a blob module are development-only. Production checks use the shipped UI rather than relaxing script CSP for a test harness.
- Prior physical-phone, Safari UI/transfer, public TURN, and save-after-immediate-dismissal limitations remain. Refresh both clients and create a new room to load the updated optional preview protocol.

## Initial implementation verification

- A separate read-only reviewer inspected application, transfer, conversion, and server code. Five important findings were reproduced with failing tests and fixed; transfer ordering had multiple distinct regressions.
- Unit suite after fixes: **26 passing tests**. Includes approval/room boundaries, checksums, strict chunks, backpressure, cancellation races, duplicate controls, terminal socket cleanup, peer connection timeout, and TURN credential generation.
- Full Chromium browser suite after fixes: **12 passing tests**. Includes actual HEIC worker conversion and dimensions, PNG/JPEG/WebP behavior, JPEG EXIF orientation, renamed animations, five receivers with cancellation/retry, 100 MB exact-byte download, mobile layout, oversized-preview rejection, active-WebSocket shutdown, and cross-origin upgrade rejection.
- Built production assets: **5 passing browser checks**, covering HEIC conversion, original transfer, manual conversion, mobile layout, and oversized-preview handling under the production security headers.
- `npm run check` and production asset build pass. Docker Compose configuration parses successfully. The production coturn configuration starts in the pinned image and exits cleanly on SIGTERM. The application Docker image has not been built or run.
- Firefox: four representative browser checks passed for original sharing, HEIC conversion, manual JPEG conversion, and image orientation/transparency.
- WebKit: **3 conversion-engine checks pass**, covering actual HEIC decoding/dimensions, PNG/JPEG behavior, orientation/transparency, unsupported WebP rejection, and animation rejection. Some UI runs passed earlier, but later UI runs hit unresolved click interception (`html` intercepted a visible button). Its original-sharing check has not passed in the local no-relay/loopback-relay setups. Neither Safari UI nor Safari transfer support is claimed release-verified.
- A temporary Docker loopback relay issued authenticated relay candidates to Chromium, but that candidate topology did not deliver files. Public relay routing and physical Safari/iPhone sharing remain release checks. Do not report these attempts as a passing end-to-end relay test.
- One Chromium rerun was interrupted by an approximately 885-second execution gap across every receiver context, which exceeded foreground-transfer/test timeouts. A rerun with macOS idle-sleep prevention passed all 12 tests in 24 seconds. Keep browser cleanup errors from replacing the original assertion failure; do not weaken production timeouts to hide host suspension.
- Deferred minor from review: a rotated HEIC fixture/pixel test is still needed. The synthetic HEIC fixture verifies real decoding and basic dimensions; JPEG rotation is covered separately. Real iPhone HEIC orientation remains a release check.

## Validation still required before release

- Physical Android/iPhone checks, especially memory, HEIC orientation, and 100 MB downloads.
- Real separate-network and forced-TURN tests with a reachable coturn deployment.
- Confirm codec license notices and HEVC patent obligations for intended distribution and jurisdictions; include dependency notices in the shipped artifact.


## 2026-11-22 — Full media viewer and mobile ZIP compatibility

| ID | Decision | Reason and consequence |
|---|---|---|
| D039 | Treat the reported Android failures as MOV playback failures of unconfirmed cause. | The user clarified that every affected file was a MOV video. File extension alone cannot determine encoded codec support. No supplied file or physical-device reproduction proves corruption or a specific codec issue. ZIP packaging never converts video. No video conversion or remux was authorized. |
| D040 | Write STORE CRCs and sizes directly into ZIP local headers; omit data descriptors. | Sequential Android extractors may not support STORE entries whose sizes are deferred to a descriptor. A bounded 64 KiB CRC prepass reads each immutable Blob before streaming its unchanged bytes. This fixes a separate compatibility weakness, without claiming it caused this user's MOV playback errors. |
| D041 | Replace the tiny preview dialog with a responsive gallery and full media viewer. | Image controls include zoom, fit, actual size, rotation, pan, pinch, wheel, keyboard shortcuts, and gallery navigation. Supported video/audio use real native playback, speed control, and available fullscreen/picture-in-picture. Unsupported codecs retain original download with a clear playback error. |
| D042 | Full receiver previews explicitly request and SHA-256-verify the original using the existing file channel. | No automatic save. Reserve one receiver file slot until close/navigation, reuse an already verified ready file only when checksum and size match, and abort only the viewer-owned transfer. Pin selected metadata/checksum and reject changed manifests before issuing requests. |
| D043 | Keep image rendering bounded and distinguish display URLs from download URLs. | Check raster dimensions before decoding; cap input at 24 MP. HEIC display uses a serial worker PNG rendition bounded to a 3072-pixel edge. Original download uses a binary MIME Blob URL with identical bytes; native media uses media-only typed URLs. Do not execute SVG, HTML, or PDF. Text display is escaped and capped at 64 KiB. |
| D044 | Restore native playback sources on every effect setup. | React development StrictMode replays setup/cleanup. Cleanup pauses, detaches sources, and revokes URLs; the next setup must restore the source. A real playback regression reproduced the stalled-video bug before the fix. |

The user subsequently confirmed that images already work as intended and never showed the unsupported-format error. The reported error is limited to MOV videos.

Verification for this increment:

- **61 unit tests pass**, including checksum-pinned full previews, cancellation ownership, ready-file reuse, active-document MIME isolation, and fixed ZIP local headers.
- **26 Chromium browser tests pass** in the full development suite. Native video playback advances currentTime, speed changes apply, and closing pauses/detaches media. Image controls, original-byte receiver downloads, phone layout, unsupported MOV fallback, ZIP queues, OPFS cleanup, five receivers, and 100 MB transfer pass.
- **8 production browser checks pass** against the rebuilt port 3001 app with production CSP. These include the subsequently added full HEIC viewer test, verifying the exact HEIC original is downloaded rather than the display rendition.
- **5 Firefox checks pass** for image controls, phone layout, receiver originals, full HEIC display/original download, and ZIP contents.
- `npm run check` and `npm run build` pass. Mobile gallery and full viewer screenshots were inspected.
- Independent review found and verified fixes for StrictMode source restoration, stale-file reuse, implicit replacement fetches, active MIME download/display URLs, and preview-only download labels. No material findings remained in the final recheck.
- Physical Android MOV playback and archive extraction remain unverified. Browser playback success used synthetic WebM; unsupported MOV coverage tests error recovery and exact original download, not a supplied real MOV codec. Existing Safari/public-TURN limitations remain.


## 2026-11-22 — Authorized optional MP4 copies

| ID | Decision | Reason and consequence |
|---|---|---|
| D045 | The user explicitly approved an optional “Make MP4 copy” action after clarifying that only MOV files fail on Android. | Supersedes D039's earlier lack of authorization for remuxing. Keep image behavior and MOV originals intact. Do not introduce video re-encoding or automatic conversion. |
| D046 | Use Mediabunny 1.66.2 with QTFF-only input, `copy: { mode: 'forced' }`, and all recognized media tracks. | The default preferred-copy mode may re-encode or discard tracks. Inspect actual MOV handlers before demuxing; reject non-audio/video tracks. Reject invalid conversions, discarded media tracks, library warnings about unsupported processing, or inconsistent actual/demuxed/used track counts. Container compatibility may improve; decoder support and full ancillary metadata preservation are not guaranteed. |
| D047 | Run MP4 copying in a dedicated, cancellable worker with a two-minute timeout and 100 MB output bound. | A seekable paged StreamTarget checks each output write before page-store allocation. This bounds output and retained pages, not total process memory; parser buffers, stream copies, packet verification, Blob construction, and hashing add temporary allocations. One sender job runs at a time. Cancellation terminates the worker; session-generation and abort checks prevent publication after room exit or cancellation. Copies get a separate ID/checksum and count toward 500 MB/200-artifact limits. |
| D048 | Expose the action on original MOV gallery cards on the sender. | One explicit click produces at most one MP4 copy per original. Disable duplicate actions, show progress/cancel, preserve originals on failure, and list both files for receivers. Existing Download all snapshots both originals and visible copies. |
| D049 | Ship the unmodified Mediabunny dependency with its MPL-2.0 license notice and pinned source-package link. | Third-party source is not modified; worker bundling does not replace the source availability notice. |
| D050 | Verify remuxed packets before publishing and coalesce worker progress by integer percentage. | Forced-copy mode can still omit packets or mishandle timeline edits. Reject all track edit lists, including rate-1 trims, before parsing. Reject library warnings, then compare source/output codecs using direct packet reads without iterator prefetch, packet counts, encoded bytes and alpha side data, and timestamps/durations within 1 ms. Do not publish a changed result. This verifies media packets, not complete ancillary metadata. Worker-side coalescing prevents a message flood on long clips. |

MP4-copy verification:

- **69 unit tests pass**. Regressions cover unsupported actual track handlers, uncopyable media, rate-1 trims, rate-2 edits, cancellation, late worker results, preview checksums, MIME safety, and ZIP headers.
- **29 Chromium browser tests pass** in the full development suite, including a real synthetic MOV with H.264 video/AAC audio. Its MP4 derivative plays on the receiver; encoded video/audio packets and their timestamps/durations match the fixture, and the MOV original downloads byte-for-byte unchanged.
- After the final edit-list guard and direct-packet verification adjustment, **9 production browser checks pass** against the rebuilt port 3001 assets. These repeat MP4 success/failure, original downloads, playback cleanup, gallery/image controls, full HEIC, unsupported MOV fallback, and ZIP saving.
- `npm run check` and `npm run build` pass. The remux library is a separately loaded worker bundle; image conversion remains unchanged.
- The independent reviewer confirmed the final edit-list rejection, direct packet reads, buffer release, and post-verification warning check. No reviewed material findings remain.
- Production dependency audit reports no known vulnerabilities at this check. No forced dependency upgrades were applied.
- Physical Android extraction/playback remains unverified. An MP4 container copy does not make every codec playable. MOVs with captions/timecode/timed metadata or QuickTime edit lists are conservatively rejected; originals remain available. Browser tests use synthetic SDR H.264/AAC and do not establish HDR, ProRes, metadata, or arbitrary-device support.

## 2026-11-23 — Approved room recovery

| ID | Decision | Reason and consequence |
|---|---|---|
| D051 | Retain logical rooms and participant approval for 24 hours of sender absence. | User approved the recovery design and selected 24 hours. Socket disconnect no longer ends rooms. Explicit End/Leave/Remove revokes recovery. Server process restarts remain outside scope because authoritative room state remains in memory. |
| D052 | Separate stable participant identities from current transport bindings; authenticate resume with 256-bit credentials whose hashes are stored server-side. | Invitations cannot impersonate participants. Old sockets cannot mutate or disconnect the replacement binding. Pending identities remain pending. Approval retains a bounded prior credential hash so losing the approval response does not strand recovery. All credentials revoke on removal, end, or expiry. |
| D053 | Cache sender originals/completed copies in browser IndexedDB, with tab-scoped pointers and exclusive Web Locks. | Restore SHA-256-verified bytes and stable file IDs/copy relationships. Missing/corrupt cache entries are withheld until matching source bytes are reselected. Quota, eviction, unavailable storage, and changed origins are explicit recovery limitations; file bytes still never enter the application server. |
| D054 | Supplement serialized IndexedDB writes with synchronous per-tab terminal/cancellation markers. | Immediate reload can beat an asynchronous disk write. End and Cancel must not revive a room or download. Ordinary same-intent sleep checkpoints must not be mistaken for cancellation; a browser regression reproduced and fixed this distinction. Offline termination stores only a minimal authenticated tombstone until server confirmation. |
| D055 | Keep healthy WebRTC links during signaling-only loss; coordinate fresh per-peer generations when links fail. | Presence-offline alone does not prove the data channel failed. Ignore late generation/socket/channel callbacks. A five-second sustained-disconnection grace allows brief network changes before rebuilding. Refresh TURN credentials for both participants on every coordinated reconnect as well as authenticated resume. |
| D056 | Persist only explicitly authorized download operations and restart interrupted files from byte zero. | A receiver's single-file or ZIP snapshot survives reload/reconnect; Cancel/Save/Discard clears the appropriate intent. Recovered ZIPs exclude later additions and fail rather than silently omitting changed/missing entries. A ready file stays available while its tab remains alive; reload regenerates the saved request. Open previews retry connection failures while still open and never reopen automatically after reload. |
| D057 | Use jittered signaling retry delays of about 1–30 seconds plus heartbeat, online, visibility, page, and freeze/resume events. | Restore logical sessions when browser execution returns; do not promise transfers while a device sleeps. Keep per-receiver recovery isolated. Repeated ZIP initialization attempts carry ownership tokens so an older attempt cannot stall a newer recovery. |
| D058 | Preserve the normal 60 signaling upgrades/minute/IP default and allow an explicitly bounded configurable upgrade limit. | Connection-heavy browser tests exceeded the shared development server's limit. Run them on dedicated local ports with a 1,000/minute test budget. Runtime configuration accepts integer limits 1–2,000; invalid values use 60. The regression verifies that a limit of two still rejects a third upgrade. |
| D059 | Isolate low-level storage probes from application bootstrap, while leaving actual browser storage APIs intact. | Fake identities in storage fixtures are deliberately invalid for the room server; automatic application resume correctly revokes them. Emptying only the test page's main application module keeps native IndexedDB/Web Locks tests independent. Production recovery checks use the real interface and server authorization. |
| D060 | Request persistent browser storage without awaiting its permission result in the serialized recovery-write queue. | Firefox can leave the permission promise unanswered. Blocking the queue stalled file preparation. A real-browser regression with an unresolved permission promise reproduced the issue; durable IndexedDB writes now proceed independently, and any later warning is scoped to the current nonterminal room. |
| D061 | Treat interrupted cached-file verification as unfinished restoration and guard both success and error continuations by session ownership. | Freeze/wake during SHA-256 restoration previously left an empty file view. Wake now waits for suspended verification to exit before restoring again; file mutation is disabled while restoring. Obsolete hash failures cannot reset a newer room, and shutdown invalidates queued wake callbacks. |

| D062 | Coalesce concurrent ownership claims and invalidate late claim results when ownership or room identity changes. | Browsers can emit resume, online, and pageshow together. Independent claims raced each other and left the latest wake unable to reconnect. A browser regression reproduced the stall; one pending claim now serves the same room, while stale results release their locks. |

Recovery verification:

- **84 unit tests pass**; `npm run check` and `npm run build` pass. Includes private credential boundaries, stale sockets, pending approval isolation, retained slots/removal, exact 24-hour expiry, fresh ICE, transfer ownership, and repeated ZIP initialization interruptions.
- **57 Chromium browser tests pass** in the full isolated development suite. Includes all existing conversion/preview/ZIP checks, five receivers, 100 MB exact transfer, seven real storage checks, and 20 room-recovery flows.
- **29 production Chromium checks pass** under the shipped CSP, covering all 20 recovery flows plus original transfers, conversion, ZIP saving, and full media viewing. Built assets for the ordinary port 3001 app are updated.
- **6 Firefox production checks pass** for sender/receiver reload, network interruption, offline cancellation, ZIP snapshot recovery, and overlapping wake events. The earlier persistent-storage prompt failure is fixed and covered by a separate unresolved-permission regression.
- Independent review identified and confirmed fixes for healthy-RTC teardown on signaling loss, expired TURN reuse, a repeated ZIP initialization race, and hidden cancellation during peer-only recovery. Subsequent targeted review and browser regressions covered stale restoration errors and queued wake ownership.
- Sleep tests simulate lifecycle events and controlled asynchronous hash completion; they are not physical Android/iPhone sleep tests. Physical-device sleep/wake, network switching, Safari recovery, and public TURN delivery remain unverified. Same-origin browser storage is required; server process restarts still invalidate rooms.


## 2026-11-23 — Reuse received preview files

| ID | Decision | Reason and consequence |
|---|---|---|
| D063 | Cache fully verified receiver preview originals rather than discarding them when the viewer closes. | The user reported repeated transfers on every preview. Key by participant/file ID/SHA-256/size; reuse a 100 MB RAM LRU and the existing per-participant browser artifact store (500 MB/200 artifacts maximum). Cache only complete verified bytes. Disk reads recheck SHA-256; changed or withdrawn files are pruned, and terminal room cleanup removes receiver caches. Storage failure falls back to bounded memory and may require later retransfers. |
| D064 | Reserve the receiver preview slot before both cache lookup and network lookup. | Independent review found that fast cache returns bypassed slot ownership. Reopening now blocks competing full-file operations until close/abort, while closing a preview of an already prepared manual download preserves that download. Loading text says Opening preview and describes local caching instead of implying a fresh download every time. |

Preview-cache verification:

- **86 unit tests pass**, including repeated-open request count, changed checksum invalidation, ready-download preservation, cancellation and reservation ownership. `npm run check` and `npm run build` pass.
- **58 Chromium browser tests pass** in the full suite. The cache regression counts original-file requests: one on the first preview, none on reopening; after receiver reload, opening while the sender is offline adds zero requests and saves bytes identical to the original.
- **7 production viewer checks pass** under the shipped CSP, including cached reopen/reload/offline viewing and original download. Built port 3001 assets are updated.
- **1 Firefox production cache check passes** with the same request-count, reload, offline, and original-byte assertions.
- Focused independent review found a reservation gap in cached fast paths; a failing regression reproduced it, the shared reservation was fixed, and the reviewer confirmed no further material findings. No physical-phone cache test was performed. Browser storage/eviction limits still apply.

## 2026-11-23 — Module ownership and repository refactor

| ID | Decision | Reason and consequence |
|---|---|---|
| D065 | Keep Session as the public application interface and extract receiver operations, verified-original caching, source preparation, thumbnail exchange, and browser lifecycle into focused modules. | The user authorized a cleaner, maintainable codebase after the architecture review. Each module owns the rules and mutable state that change together. Receiver interruption now explicitly preserves intent instead of relying on a temporary shared flag. Generation/operation guards and existing wire messages remain in place. No new dependencies or framework were added. |
| D066 | Group the browser source by responsibility and split the application UI into focused sections. | Related workers, media rules, previews, and rendering now live together. Static imports, browser harness paths, worker paths, and the entry point follow the new layout. The welcome screen remains mounted while a room is active so name/mode fields survive room exit. Historical design documents retain their original paths; `docs/ARCHITECTURE.md` describes the current structure. |
| D067 | Reserve the receiver slot while a requested download's authorization is being persisted, including against full-preview selection. | Extraction exposed a race: the existing download guard blocked competing downloads during persistence, but a full preview could enter the same slot. A regression failed without the preview guard and passes with it. Preview selection now reports the existing current-transfer message until authorization persistence finishes or is cancelled. |

Refactor verification and limits:

- Original source and tests were saved under `work/module-refactor` because this folder has no Git history. The snapshot can support comparison until the user finishes browser validation.
- Short, bounded TypeScript and unit checks were run. The user requested that long-running commands be left for them to run and monitor.
- Final `npm run check` passes. All **98 unit tests across 14 files pass**; the final Vitest run completed in 856 ms. A static check also confirms local source imports and worker URL targets exist. The 12 added tests cover cache identity/corruption/obsolete reads, receiver reservation/retry policy, and lifecycle ownership; existing session integration tests remain green.
- A focused independent source review found no material regressions in reservations, cache validation, ready-download retention, retry/cancel ownership, stale verification/archive results, and suspended restoration.
- Production build, full browser suite, served production assets, Android Chrome, iPhone Safari, physical sleep/wake, and public TURN have not been verified for this refactor. Existing previously built assets still represent the earlier source until the user rebuilds.


## 2026-11-26 — Approved Pingo functional direction (not implemented)

These requirements were agreed in chat after the module refactor. They are the next functional milestone and do not depend on selecting visual direction A or B. They have not yet changed the running room/transfer implementation. Full requirements and implementation sequence: `docs/superpowers/specs/2026-11-26-pingo-functional-requirements.md`.

| ID | Approved decision | Consequence and status |
|---|---|---|
| D068 | Home shows nearby devices, Create a room, and Join a room. Devices become discoverable automatically while Pingo is open, with device details displayed. | Discovery is new scope. Candidate grouping and expiry need a browser-compatible design; shared public IP does not prove shared Wi-Fi. Do not expose shared file metadata through discovery or promise precise hardware identification. Pending implementation. |
| D069 | Tapping a nearby device requests approval and, once accepted, creates a fresh room for the pair. | Do not silently join the target's existing room. Resolve active-room switching in the protocol design. Pending implementation. |
| D070 | Every approved participant can share their own files, and everyone can see all shared files. Downloads remain individually chosen; private sharing is deferred. | Supersedes the single-sender product scope for the next milestone. File source identity must be separate from room ownership. No server payload storage or automatic full-file downloads are authorized. Pending implementation. |
| D071 | Any approved participant can share the invitation link or QR code; the current owner approves admission. Joining requires a name and shows device details. | A shared invitation requests entry rather than bypassing approval. Pending implementation. |
| D072 | Limit rooms to six devices total, including the owner. | Preserve bounded admission; enforce concurrent approvals server-side. Pending implementation. |
| D073 | A departing owner may select a successor; otherwise Pingo chooses automatically. The successor handles future approvals. | Ownership must be independent of file-source capability. The proposed automatic fallback is the longest-standing connected approved participant; selection order and departure/reconnect edge cases remain implementation-design work. Pending implementation. |

Implementation order: functional protocol design; multi-source sharing, permissions, and handover; discovery and onboarding; redesigned-interface integration and verification. No calendar deadline has been agreed. The user runs and monitors long builds/browser/device checks. Mockup interactions are simulated and are not evidence of backend implementation. No application code or tests were changed for this documentation update.


## 2026-11-26 — Room-code admission (not implemented)

| ID | Approved decision | Consequence and status |
|---|---|---|
| D074 | Add a six-digit room code alongside QR and invitation links, with the room owner's approval still required. | The user requested a spoken four- or six-digit PIN to avoid sharing/scanning friction; six digits is the chosen default. Display grouped digits, preserve leading zeroes, and support paste. Generate unique valid codes server-side, revoke on room end/expiry, retain through handover/reconnect, and bound attempts and pending requests. The code requests admission; it is not a resume credential and grants no metadata, signaling, or download access before approval. Pending live implementation in the onboarding milestone. |

The functional requirements and mockup now include room-code entry and invitation display. Mockup acceptance is simulated; no live room-code backend or test result is claimed by this documentation/prototype update.


## 2026-11-26 — Functional checklist and first implementation slice

| ID | Decision | Reason, consequence, and verification |
|---|---|---|
| D075 | Start with independently usable six-digit room-code admission, required join names, and invitations shared by approved members, while keeping the remaining functional checklist explicit. | The user requested a checklist and immediate implementation, separate from visual design. This deliberately moves the PIN feature ahead of the larger source/owner/discovery protocol replacement. The current room remains single-sender until that later work; no mockup behavior is presented as implemented. |
| D076 | Allocate room codes with cryptographic randomness, preserve six-digit strings, bound allocation collisions to 64 retries, and maintain room/code lookup indexes. | All valid active/recoverable codes are unique; explicit room end and 24-hour owner-absence expiry revoke them. Normal resume preserves the room and its code. Codes request approval and never replace private participant resume tokens. |
| D077 | Limit code attempts to 10/connection/minute and 30/transport-address/minute, including malformed requests before lookup. | Fresh sockets cannot reset the shared network budget. The actual upgrade request supplies the transport address; arbitrary forwarding headers are ignored. Shared NAT/reverse-proxy users share a budget. Existing join-request and room-capacity limits still apply. These are initial engineering defaults. |
| D078 | Expose room codes and shareable invitation tokens to all approved participants, while pending identities receive neither. | Any approved participant can share a link, QR, or code, but only the current owner can approve admission. Invitation tokens remain distinct from resume credentials. Client entry defaults to code, while opening an invitation URL selects link entry. |

Verification: `npm run check` passes and all **113 unit tests across 16 files pass** in the isolated implementation copy. Added regression cases cover allocation collisions/zeroes, input/schema validation, approval privacy, code retention/revocation/expiry, connection and network budgets, six-device capacity, entered names, and shareable invitations. A fresh read-only reviewer found no material findings. Source changes are applied to the original project after baseline conflict checks. New Playwright code-entry cases and the adjusted six-device group check are written but not run. No long command, production build, browser suite, physical-phone check, or live TURN check was performed. Existing production assets require a user-run rebuild.


## 2026-11-26 — Invitation status regression fix

| ID | Decision | Reason, consequence, and verification |
|---|---|---|
| D079 | Keep static invitation guidance outside status announcements; announce only copy feedback through a separate persistent polite, atomic live region. | The user's full browser run had 57 passes and three failures: the invitation card added a second explicit status role, making existing recovery-status locators ambiguous. A rendered regression reproduced two status roles where one was expected. The source fix preserves screen-reader copy feedback without treating static instructions as a status. No recovery/transfer protocol or test selectors were weakened. |

Verification: TypeScript and **114 unit tests across 17 files pass** in the isolated implementation copy. The fix and regression were applied to the original project. All three reported failing browser tests were rerun against the original project on isolated ports with a 25-second cap and **passed in 3.3 seconds**: cached-preview reuse after reload/offline, offline sender reconnection, and overlapping wake events. The full 60-test suite was not rerun after this focused fix. Both new room-code browser tests had already passed in the user's supplied full run. Physical-device, public-TURN, and production-build verification limits remain unchanged.


## 2026-11-27 — All approved participants can share files

| ID | Decision | Reason, consequence, and verification |
|---|---|---|
| D080 | Separate file-source capability from legacy sender/receiver roles. Every active approved member can add files; room-owner authority still governs approval/removal/end. | Implements the user's explicit request. File manifests carry server-bound sourceId values; the server aggregates all source publications and rejects source/ID impersonation and known foreign conversion parents. Room-wide 500 MB/200-file limits remain authoritative. Ownership handover is separate and not implemented here. |
| D081 | Use one generation-scoped duplex WebRTC connection per approved pair, with deterministic offer ownership and a maximum of 15 pairs for six devices. | Supports direct member-to-member transfers without server payload forwarding. Peer lists, presence, source removal, reconnect generations, and fresh ICE remain approval-scoped. Incoming and outgoing transfer progress/cancellation have separate ownership. |
| D082 | Download all snapshots files shared by other participants, excluding already-local sources. | Avoids downloading a device's own files back to it; the interface states this. Source-local file/copy export remains available in its full preview. Verify sources sequentially and preserve the original authorized snapshot on reconnect. A later-source disconnect cancels any current healthy-source send before restarting the batch, preserving intent. |
| D083 | Persist owned sources and received preview caches for every participant without treating cached downloads as owned sources. | Recovery manifests contain owned artifacts only, source identity is pinned in selection/cache eligibility, and cache pruning retains owned originals. Missing original bytes do not withhold an already verified completed local copy; source-relative parent references can be unavailable but cannot identify a known foreign/converted parent. |

Verification: TypeScript passes and **125 unit tests across 18 files pass**. **15 distinct focused browser cases pass** across bounded runs (seven sharing/ZIP/conversion cases and eight selected recovery/cache/retry cases); the member image case additionally verifies a thumbnail served to the owner and byte-identical PNG transfer. New coverage includes owner/member/member transfers, simultaneous opposite-direction receiving, multi-source ZIPs, source reload without cache promotion, source withdrawal, and member-local conversion. Fresh review found one material ZIP-retry edge; its failing regression was fixed. A separate failing regression covers completed-copy availability when the original is missing. No full browser suite, six-device stress rerun, production build, real-phone check, or public TURN check was run. Those remain user-run work. Files are applied only after unchanged-baseline checks; refresh all clients and create a fresh room after rebuilding/restarting. No unrelated visual-design, discovery, or handover work was added.


## 2026-11-30 — Git and private GitHub repository

| ID | Decision | Reason and consequence |
|---|---|---|
| D084 | Initialize Git on main and publish Pingo to a private repository under the authenticated GitHub account. | Explicitly requested by the user; supersedes the earlier instruction not to initialize Git automatically. Use the GitHub noreply commit address. Repository publication does not deploy the application or publish it publicly. |
| D085 | Commit source, reproducible dependency lockfile, deployment templates, documentation, tests, and documented synthetic fixtures only. | Exclude environment/credential files, node_modules, builds, reports, logs, work/ backups/mockups, local agent/editor state, and private key containers. The fixture README confirms the small media samples are generated rather than personal photos/recordings. |
| D086 | Check exact indexed content for credential patterns and local-only paths, and enable a repository-local pre-commit guard. | Empty environment placeholders remain versioned. Checks report paths/categories without printing values. Common-pattern scanning plus manual review reduces accidental disclosure; it cannot certify the absence of every unknown secret format. Hooks must be enabled explicitly after a fresh clone. |

No application behavior changed for repository setup. Long browser suites and production builds were not run as part of publication. The initial upload follows staged-content review and secret/path checks; local ignored files remain on disk.
