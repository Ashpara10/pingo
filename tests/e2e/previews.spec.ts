import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('image and text previews reach approved receivers before downloading originals', async ({ page, browser }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles([
    { name: 'photo.png', mimeType: 'image/png', buffer: await readFile('tests/fixtures/transparent.png') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Recognizable text snippet') },
    { name: 'paper.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-test') },
  ]);
  await expect(page.getByRole('img', { name: 'Thumbnail for photo.png' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview photo.png', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Preview: photo.png' })).toBeVisible();
  await page.getByRole('button', { name: 'Close preview' }).click();
  const context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await receiver.goto(await page.getByLabel('Room invitation link').inputValue());
    await receiver.getByLabel('Your name').fill('Preview receiver');
    await receiver.getByRole('button', { name: 'Ask to join' }).click();
    await expect(receiver.getByRole('img', { name: 'Thumbnail for photo.png' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Approve Preview receiver' }).click();
    await expect(receiver.getByRole('img', { name: 'Thumbnail for photo.png' })).toBeVisible({ timeout: 20000 });
    await receiver.setViewportSize({ width: 390, height: 844 });
    expect(await receiver.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await receiver.screenshot({ path: 'work/receiver-previews-mobile.png', fullPage: true });
    await receiver.getByRole('button', { name: 'Preview notes.txt', exact: true }).click();
    await expect(receiver.getByRole('dialog').getByText('Recognizable text snippet', { exact: true })).toBeVisible();
    await receiver.getByRole('button', { name: 'Close preview' }).click();
    await receiver.getByRole('button', { name: 'Preview paper.pdf', exact: true }).click();
    await expect(receiver.getByRole('dialog').getByText(/PDF document/)).toBeVisible();
    await expect(receiver.getByRole('button', { name: 'Save photo.png' })).toHaveCount(0);
  } finally { await context.close(); }
});

test('HEIC thumbnails are small JPEG previews, not converted download artifacts', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles('tests/fixtures/sample.heic');
  await expect(page.getByRole('img', { name: 'Thumbnail for sample.heic' })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('sample.jpg', { exact: true })).toHaveCount(0);
  await expect(page.getByText('sample.heic', { exact: true })).toBeVisible();
});

test('thumbnail decoding fails closed when dimensions cannot be checked first', async ({ page }) => {
  await page.goto('/');
  const error = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 16; canvas.height = 16; canvas.getContext('2d')!.fillRect(0, 0, 16, 16);
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), 'image/webp'));
    const bytes = new Uint8Array(await blob.arrayBuffer()), junk = new Uint8Array(8); junk.set(new TextEncoder().encode('JUNK'));
    const modified = new Uint8Array(bytes.length + 8); modified.set(bytes.slice(0, 12)); modified.set(junk, 12); modified.set(bytes.slice(12), 20);
    new DataView(modified.buffer).setUint32(4, modified.length - 8, true);
    const moduleUrl = '/src/media/images/convert.ts'; const { createImageThumbnail } = await import(/* @vite-ignore */ moduleUrl);
    try { await createImageThumbnail(new File([modified], 'extended.webp', { type: 'image/webp' })); return 'Unexpected success'; }
    catch (error) { return (error as Error).message; }
  });
  expect(error).toMatch(/dimensions/i);
});

test('video previews validate metadata before requesting a decoded frame', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const moduleUrl = '/src/media/previews/previews.ts'; const { createPreview } = await import(/* @vite-ignore */ moduleUrl);
    const original = document.createElement.bind(document);
    let seeks = 0;
    const video = { readyState: 0, videoWidth: 8000, videoHeight: 6000, duration: 1, preload: '', muted: false, playsInline: false,
      onloadedmetadata: null as null | (() => void), onloadeddata: null as null | (() => void), onseeked: null, onerror: null,
      pause() {}, removeAttribute() {}, load() {},
      set src(_value: string) { queueMicrotask(() => this.onloadedmetadata?.()); },
      set currentTime(_value: number) { seeks++; this.readyState = 2; this.onloadeddata?.(); },
    };
    document.createElement = ((name: string) => name === 'video' ? video : original(name)) as typeof document.createElement;
    try { return { preview: await createPreview(new File(['test'], 'huge.mp4', { type: 'video/mp4' })), preload: video.preload, seeks }; }
    finally { document.createElement = original; }
  });
  expect(result).toEqual({ preview: { kind: 'none' }, preload: 'metadata', seeks: 0 });
});
