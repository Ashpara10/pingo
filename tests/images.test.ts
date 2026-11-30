import { expect, it } from 'vitest';
import { imageKind, validateDimensions, outputName, detectAnimation, sniffImageKind, imageDimensions } from '../src/media/images/images';
import { readFileSync } from 'node:fs';

it('uses actual image signatures and dimensions before decoding', () => {
  const png = new Uint8Array(readFileSync('tests/fixtures/transparent.png'));
  expect(sniffImageKind(png)).toBe('png');
  expect(imageDimensions(png, 'png')).toEqual([96, 64]);
  const jpeg = new Uint8Array(readFileSync('tests/fixtures/rotated.jpg'));
  expect(sniffImageKind(jpeg)).toBe('jpeg');
  expect(imageDimensions(jpeg, 'jpeg')).toEqual([96, 64]);
  expect(sniffImageKind(new TextEncoder().encode('not an image'))).toBe(null);
});

it('recognizes convertible images while leaving other files as originals', () => {
  expect(imageKind('photo.HEIC', '')).toBe('heic');
  expect(imageKind('photo.heif', 'application/octet-stream')).toBe('heic');
  expect(imageKind('picture', 'image/jpeg')).toBe('jpeg');
  expect(imageKind('movie.mov', 'video/quicktime')).toBe(null);
  expect(imageKind('animation.gif', 'image/gif')).toBe(null);
});
it('rejects oversized decoded dimensions without resizing', () => {
  expect(() => validateDimensions(6000, 4000)).not.toThrow();
  expect(() => validateDimensions(8000, 6000)).toThrow(/24 megapixels/);
  expect(() => validateDimensions(0, 20)).toThrow();
});
it('keeps filenames accurate when creating converted artifacts', () => {
  expect(outputName('holiday.HEIC', 'png')).toBe('holiday.png');
  expect(outputName('holiday', 'jpeg')).toBe('holiday.jpg');
});
it('detects animated WebP and APNG instead of silently discarding frames', () => {
  const webp = new Uint8Array(30);
  webp.set(new TextEncoder().encode('RIFF'), 0); webp.set(new TextEncoder().encode('WEBP'), 8);
  webp.set(new TextEncoder().encode('VP8X'), 12); webp[16] = 10; webp[20] = 2;
  expect(detectAnimation(webp, 'webp')).toBe(true);
  const png = new Uint8Array(28);
  png.set([137, 80, 78, 71, 13, 10, 26, 10]); png[11] = 8;
  png.set(new TextEncoder().encode('acTL'), 12);
  expect(detectAnimation(png, 'png')).toBe(true);
});
