# Synthetic media fixtures

- `transparent.png`: generated 96 × 64 RGBA image; green left half, transparent right half.
- `sample.heic`: macOS `sips` HEIC encoding of that synthetic image. Tests exercise the actual WebAssembly decoder, not a mock.
- `rotated.jpg`: JPEG encoding of the same image with an EXIF orientation value of 6. Browser conversion must display it as 64 × 96.

These images contain no user photos or location data. Synthetic fixtures do not replace real iPhone, HDR, and multi-image HEIC compatibility checks.

- `playable.mov`: 160 × 96 alternating-color canvas animation with a generated 220 Hz tone, recorded in Chromium as H.264/AAC and container-copied to MOV using Mediabunny. No camera, microphone, or user media. Used to verify real playback and identical encoded video/audio packets after MP4 copying.
