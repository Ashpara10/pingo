import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('manual HEIC conversion keeps the original', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles('tests/fixtures/sample.heic');
  await expect(page.getByText('sample.heic', { exact: true })).toBeVisible();
  await page.getByLabel('Output format for sample.heic').selectOption('png');
  await page.getByRole('button', { name: 'Convert sample.heic' }).click();
  await page.getByRole('button', { name: 'Confirm conversion' }).click();
  await expect(page.getByText('sample.png', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('sample.heic', { exact: true })).toBeVisible();
});

test('HEIC worker preserves fixture dimensions', async ({ page }) => {
  await page.goto('/');
  const bytes = Array.from(await readFile('tests/fixtures/sample.heic'));
  const output = await page.evaluate(async bytes => {
    const moduleUrl = '/src/media/images/convert.ts';
    const { convertImage } = await import(/* @vite-ignore */ moduleUrl);
    const blob = await convertImage(new File([new Uint8Array(bytes)], 'sample.heic', { type: 'image/heic' }), 'png');
    const image = await createImageBitmap(blob);
    const dimensions = [image.width, image.height]; image.close();
    return { type: blob.type, dimensions };
  }, bytes);
  expect(output).toEqual({ type: 'image/png', dimensions: [96, 64] });
});

test('conversion preserves orientation, handles transparency, and checks output MIME', async ({ page }) => {
  await page.goto('/');
  const bytes = Array.from(await readFile('tests/fixtures/transparent.png'));
  const rotated = Array.from(await readFile('tests/fixtures/rotated.jpg'));
  const results = await page.evaluate(async ({ bytes, rotated }) => {
    const moduleUrl = '/src/media/images/convert.ts';
    const { convertImage } = await import(/* @vite-ignore */ moduleUrl);
    const png = new File([new Uint8Array(bytes)], 'alpha.png', { type: 'image/png' });
    const sample = async (blob: Blob) => {
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d')!; ctx.drawImage(bitmap, 0, 0);
      const pixel = Array.from(ctx.getImageData(80, 20, 1, 1).data);
      const dimensions = [bitmap.width, bitmap.height]; bitmap.close();
      return { type: blob.type, pixel, dimensions };
    };
    const lossless = await sample(await convertImage(png, 'png'));
    const jpeg = await sample(await convertImage(png, 'jpeg'));
    const probe = new OffscreenCanvas(1, 1); probe.getContext('2d')!.fillRect(0, 0, 1, 1);
    const webpSupported = (await probe.convertToBlob({ type: 'image/webp' })).type === 'image/webp';
    let webp: { type: string; pixel: number[]; dimensions: number[] } | null = null;
    let webpError = '';
    try { webp = await sample(await convertImage(png, 'webp')); }
    catch (error) { webpError = (error as Error).message; }
    const orientation = await convertImage(new File([new Uint8Array(rotated)], 'rotated.jpg', { type: 'image/jpeg' }), 'png');
    const bitmap = await createImageBitmap(orientation); const dimensions = [bitmap.width, bitmap.height]; bitmap.close();
    return { lossless, jpeg, webp, webpSupported, webpError, dimensions };
  }, { bytes, rotated });
  expect(results.lossless.type).toBe('image/png'); expect(results.lossless.pixel[3]).toBe(0);
  expect(results.jpeg.type).toBe('image/jpeg'); expect(results.jpeg.pixel).toEqual([255, 255, 255, 255]);
  if (results.webpSupported) { expect(results.webp!.type).toBe('image/webp'); expect(results.webp!.pixel[3]).toBe(0); }
  else { expect(results.webp).toBeNull(); expect(results.webpError).toMatch(/cannot encode.*choose PNG/i); }
  expect(results.dimensions).toEqual([64, 96]);
});

test('renamed animated images are rejected rather than flattened', async ({ page }) => {
  await page.goto('/');
  const bytes = Array.from(await readFile('tests/fixtures/transparent.png'));
  const result = await page.evaluate(async bytes => {
    const moduleUrl = '/src/media/images/convert.ts';
    const { convertImage } = await import(/* @vite-ignore */ moduleUrl);
    const source = new Uint8Array(bytes);
    const animationChunk = new Uint8Array(20); animationChunk[3] = 8; animationChunk.set(new TextEncoder().encode('acTL'), 4);
    const image = new File([source.slice(0, 33), animationChunk, source.slice(33)], 'renamed.jpg', { type: 'image/jpeg' });
    try { await convertImage(image, 'png'); return 'Unexpected success'; } catch (e) { return (e as Error).message; }
  }, bytes);
  expect(result).toMatch(/animated/i);
});
