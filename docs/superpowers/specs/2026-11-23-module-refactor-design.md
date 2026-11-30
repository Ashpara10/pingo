# Module and repository refactor

The user authorized implementation of a cleaner, maintainable codebase after the architecture review. This is a structural refactor, not a product scope change. Existing protocol, approval, checksum, preview reservation, retry, conversion, and storage rules remain authoritative.

## Approach

Keep `Session` as the public application interface. Move receiver operation policy behind one module: it owns the exclusive full-file slot, preview reservation, verified completion routing, individual saves, ZIP lifetime, and authorized reconnect intent. A separate verified original cache owns eligibility, RAM retention, disk validation, invalidation, and promotion. The session retains room signaling, peer connections, and sender transfer coordination. Browser lifecycle coordination owns wake/restore sequencing and stale asynchronous work guards.

Organize client files by responsibility: `app`, `session`, `receiver`, `recovery`, `transfer`, and `media` (images, video, previews, viewer). Keep the already distinct `server` and `shared` directories. Split substantial UI sections without changing markup, labels, or interaction behavior. Do not introduce a framework, dependency container, transport abstraction hierarchy, or compatibility re-export files.

The alternatives were cosmetic file moves alone (little leverage because policy remains distributed), and a replacement state-machine architecture (unnecessary behavior risk). Focused ownership extraction plus feature folders offers better locality while preserving the existing test surface.

## Constraints and verification

- Originals remain byte-for-byte; conversions are explicit sender actions.
- Preview cache: participant/file/checksum/size identity, 100 MB RAM, existing 500 MB/200-artifact disk pool, disk revalidation, terminal cleanup.
- One receiver full-file reservation; no automatic replacement preview or unauthorized retry.
- Reconnect preserves unchanged authorized snapshots; cancellation and terminal intent remain durable.
- Keep current build tools and public session interface. Update all source paths, worker URLs, tests, and browser harness imports.
- Run only short, bounded checks with concise output. The user runs and monitors long browser suites, production builds, and device checks.
- No Git repository exists; retain an original source snapshot under `work/module-refactor` and record decisions in `DECISIONS.md`.
