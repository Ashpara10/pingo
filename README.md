<img src="public/brand/pingo-logo.png" alt="Pingo penguin logo" width="88" height="88" />

# Pingo

**Your files. Full quality. Across devices.**

- Move photos, videos, and documents between phones and computers without losing quality.
- Share together in one room. Everyone can contribute; each person chooses what to download.
- Keep control of who joins. The room owner approves access, with no accounts required.
- Share without server file storage. Transfers use encrypted connections between approved devices.

## Share in a few steps

- Create a room and add your files.
- Invite others with a link, QR code, or six-digit room code.
- Approve joining devices, then preview and download what you need.
- Save files individually or collect files shared by others into one ZIP.

## Keep the original

- Originals arrive unchanged, with their bytes verified before download.
- Create an image copy when another format works better. Conversion is optional; the original stays available.
- Reconnect after a reload or brief connection loss. Sleeping devices pause transfers; interrupted files restart from the beginning.

## Try it locally

- Install Node.js 22.12+ or 24, then run:

```sh
npm ci
npm run dev
```

- Open [localhost:5173](http://localhost:5173) on your computer.
- Use a reachable, trusted HTTPS address when testing on a phone.

## Current status

- In development. Real-device Android and iPhone verification is still pending.
- Rooms support up to six approved devices, with limits of 100 MB per file and 500 MB per room.
- Video playback depends on your device's supported codecs; original files remain downloadable.
- Nearby discovery, ownership handover, and the Pingo visual redesign are planned.

## For contributors

- [Development guide](docs/DEVELOPMENT.md): setup, testing, deployment, recovery, and commit safety.
- [Functional checklist](docs/PINGO-FUNCTIONAL-CHECKLIST.md): completed work and next steps.
- [Architecture](docs/ARCHITECTURE.md): modules and responsibilities.
- [Plan](PLAN.md) and [decisions](DECISIONS.md): scope and reasoning.
