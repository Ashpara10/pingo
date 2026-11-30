import { MAX_PIXELS } from '../../../shared/protocol';
export type OutputFormat = 'png' | 'jpeg' | 'webp';
export type ImageKind = OutputFormat | 'heic';
const tagAt = (bytes: Uint8Array, offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
export function sniffImageKind(bytes: Uint8Array): ImageKind | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return 'png';
  if (tagAt(bytes, 0) === 'RIFF' && tagAt(bytes, 8) === 'WEBP') return 'webp';
  if (tagAt(bytes, 4) === 'ftyp') {
    const size = bytes.length >= 8 ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0) : 0;
    for (let offset = 8; offset + 4 <= Math.min(size, bytes.length); offset += 4)
      if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(tagAt(bytes, offset))) return 'heic';
  }
  return null;
}
export function imageDimensions(bytes: Uint8Array, kind: ImageKind): [number, number] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === 'png' && bytes.length >= 24) return [view.getUint32(16), view.getUint32(20)];
  if (kind === 'jpeg') {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) break;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9) break;
      if (offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7)
        return [view.getUint16(offset + 5), view.getUint16(offset + 3)];
      offset += length;
    }
  }
  if (kind === 'webp' && bytes.length >= 30) {
    const tag = tagAt(bytes, 12);
    const little24 = (offset: number) => bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
    if (tag === 'VP8X') return [little24(24) + 1, little24(27) + 1];
    if (tag === 'VP8 ') return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
    if (tag === 'VP8L') { const packed = view.getUint32(21, true); return [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1]; }
  }
  return null;
}
export function imageKind(name: string, mime: string): ImageKind | null {
  if (/\.(heic|heif)$/i.test(name) || /^image\/(heic|heif)$/.test(mime)) return 'heic';
  if (/\.jpe?g$/i.test(name) || mime === 'image/jpeg') return 'jpeg';
  if (/\.png$/i.test(name) || mime === 'image/png') return 'png';
  if (/\.webp$/i.test(name) || mime === 'image/webp') return 'webp';
  return null;
}
export function validateDimensions(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS)
    throw new Error('Conversion supports images up to 24 megapixels. Share the original instead.');
}
export function outputName(name: string, format: OutputFormat): string {
  const stem = name.replace(/\.[^.]+$/, '').slice(0, 230) || 'image';
  return `${stem}.${format === 'jpeg' ? 'jpg' : format}`;
}
export function detectAnimation(bytes: Uint8Array, kind: ImageKind): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (kind === 'png') {
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = view.getUint32(offset);
      if (tag(offset + 4) === 'acTL') return true;
      if (length > bytes.length - offset - 12) break;
      offset += length + 12;
    }
  }
  if (kind === 'webp') {
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const length = view.getUint32(offset + 4, true);
      if (tag(offset) === 'ANIM' || tag(offset) === 'ANMF') return true;
      if (tag(offset) === 'VP8X' && length > 0 && offset + 8 < bytes.length && (bytes[offset + 8] & 2)) return true;
      if (length > bytes.length - offset - 8) break;
      offset += 8 + length + (length % 2);
    }
  }
  return false;
}
