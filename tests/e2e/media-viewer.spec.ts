import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('full image viewer supports zoom, rotation, gallery keys and releases object URLs', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles([
    { name: 'first.png', mimeType: 'image/png', buffer: await readFile('tests/fixtures/transparent.png') },
    { name: 'second.png', mimeType: 'image/png', buffer: await readFile('tests/fixtures/transparent.png') },
  ]);
  await page.evaluate(() => {
    const original = URL.revokeObjectURL.bind(URL);
    Object.assign(window, { viewerRevoked: [] as string[] });
    URL.revokeObjectURL = url => { (window as unknown as { viewerRevoked: string[] }).viewerRevoked.push(url); original(url); };
  });
  await page.getByRole('button', { name: 'Preview first.png', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview: first.png' });
  const image = dialog.getByRole('img', { name: 'Preview of first.png' });
  await expect(image).toBeVisible();
  const source = await image.getAttribute('src');
  expect(source).toMatch(/^blob:/);
  const initial = await image.getAttribute('style');
  await dialog.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(() => image.getAttribute('style')).not.toBe(initial);
  await dialog.getByRole('button', { name: 'Rotate right', exact: true }).click();
  await expect(image).toHaveAttribute('style', /rotate\(90deg\)/);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: 'Preview: second.png' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { viewerRevoked: string[] }).viewerRevoked.length)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(url => (window as unknown as { viewerRevoked: string[] }).viewerRevoked.includes(url!), source)).toBe(true);
});

test('receiver opens verified original without automatically saving it', async ({ page, browser }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const original = await readFile('tests/fixtures/transparent.png');
  await page.getByLabel('Add files').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: original });
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    const receiver = await context.newPage();
    await receiver.goto(await page.getByLabel('Room invitation link').inputValue());
    await receiver.getByLabel('Your name').fill('Viewer receiver'); await receiver.getByRole('button', { name: 'Ask to join' }).click();
    await page.getByRole('button', { name: 'Approve Viewer receiver' }).click();
    await expect(receiver.getByRole('button', { name: 'Download photo.png', exact: true })).toBeEnabled({ timeout: 20000 });
    let saves = 0; receiver.on('download', () => saves++);
    await receiver.getByRole('button', { name: 'Preview photo.png', exact: true }).click();
    const dialog = receiver.getByRole('dialog', { name: 'Preview: photo.png' });
    await expect(dialog.getByRole('img', { name: 'Preview of photo.png' })).toBeVisible({ timeout: 20000 });
    expect(saves).toBe(0);
    const download = receiver.waitForEvent('download');
    await dialog.getByRole('link', { name: 'Download original', exact: true }).click();
    expect(await readFile((await (await download).path())!)).toEqual(original);
    await dialog.getByRole('button', { name: 'Close preview', exact: true }).click();
    await expect(receiver.getByRole('button', { name: 'Save photo.png', exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});

test('video viewer plays real media, changes speed and releases playback on close', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90;
    const context = canvas.getContext('2d')!, stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' }), chunks: Blob[] = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const done = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
    recorder.start();
    for (let index = 0; index < 24; index++) {
      context.fillStyle = index % 2 ? '#25834f' : '#4878bd'; context.fillRect(0, 0, 160, 90);
      await new Promise(resolve => setTimeout(resolve, 65));
    }
    recorder.stop(); await done; stream.getTracks().forEach(track => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer()));
  });
  await page.getByLabel('Add files').setInputFiles({ name: 'playable.webm', mimeType: 'video/webm', buffer: Buffer.from(bytes) });
  await page.getByRole('button', { name: 'Preview playable.webm', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview: playable.webm' }), video = dialog.locator('video');
  await expect(video).toBeVisible();
  await video.evaluate(async element => { const video = element as HTMLVideoElement; video.muted = true; await video.play(); });
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0.15);
  await dialog.getByLabel('Playback speed').selectOption('1.5');
  expect(await video.evaluate(element => (element as HTMLVideoElement).playbackRate)).toBe(1.5);
  await video.evaluate(element => Object.assign(window, { closedViewerVideo: element }));
  await dialog.getByRole('button', { name: 'Close preview', exact: true }).click();
  expect(await page.evaluate(() => {
    const element = (window as unknown as { closedViewerVideo: HTMLVideoElement }).closedViewerVideo;
    return element.paused && !element.getAttribute('src');
  })).toBe(true);
});

test('unsupported MOV shows a playback error and still downloads the unchanged original', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const original = Buffer.from('unsupported MOV test payload');
  await page.getByLabel('Add files').setInputFiles({ name: 'unsupported.mov', mimeType: 'video/quicktime', buffer: original });
  await page.getByRole('button', { name: 'Preview unsupported.mov', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview: unsupported.mov' });
  await expect(dialog.getByRole('alert')).toContainText(/codec or container/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const saved = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Download original' }).click();
  expect(await readFile((await (await saved).path())!)).toEqual(original);
});

test('full image viewer fits a phone screen with reachable image controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles('tests/fixtures/transparent.png');
  await page.getByRole('button', { name: 'Preview transparent.png', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview: transparent.png' });
  await expect(dialog.getByRole('img')).toBeVisible();
  await dialog.getByRole('button', { name: 'Rotate right', exact: true }).click();
  await dialog.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const rect = await dialog.boundingBox();
  expect(rect!.width).toBeLessThanOrEqual(390); expect(rect!.height).toBeLessThanOrEqual(844);
  await expect(dialog.getByRole('button', { name: 'Close preview' })).toBeInViewport();
  await page.screenshot({ path: 'work/full-viewer-mobile.png' });
});

test('full HEIC viewer uses a display rendition and downloads exact HEIC bytes', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles('tests/fixtures/sample.heic');
  await page.getByRole('button', { name: 'Preview sample.heic', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview: sample.heic' });
  await expect(dialog.getByRole('img', { name: 'Preview of sample.heic' })).toBeVisible({ timeout: 20000 });
  await expect(dialog.getByText(/HEIC display rendition/)).toBeVisible();
  const saved = page.waitForEvent('download');
  await dialog.getByRole('link', { name: 'Download original' }).click();
  expect(await readFile((await (await saved).path())!)).toEqual(await readFile('tests/fixtures/sample.heic'));
});

test('receiver reuses verified previews on reopen, after reload, and while sender is offline', async ({ page, browser }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const original = await readFile('tests/fixtures/transparent.png');
  await page.getByLabel('Add files').setInputFiles({ name: 'cached.png', mimeType: 'image/png', buffer: original });
  const context = await browser.newContext({ acceptDownloads: true });
  await context.addInitScript(() => {
    const send = RTCDataChannel.prototype.send;
    Object.assign(window, { originalFileRequests: 0 });
    Object.defineProperty(RTCDataChannel.prototype, 'send', { configurable: true, value: function (this: RTCDataChannel, data: string | ArrayBuffer) {
      if (typeof data === 'string') {
        try {
          const message = JSON.parse(data);
          if (message.type === 'request' && message.transferId) (window as unknown as { originalFileRequests: number }).originalFileRequests++;
        } catch {}
      }
      return Reflect.apply(send, this, [data]);
    } });
  });
  try {
    const receiver = await context.newPage(); await receiver.goto(await page.getByLabel('Room invitation link').inputValue());
    await receiver.getByLabel('Your name').fill('Cached viewer'); await receiver.getByRole('button', { name: 'Ask to join' }).click();
    await page.getByRole('button', { name: 'Approve Cached viewer' }).click();
    await expect(receiver.getByRole('button', { name: 'Download cached.png', exact: true })).toBeEnabled({ timeout: 20000 });
    const open = async () => {
      await receiver.getByRole('button', { name: 'Preview cached.png', exact: true }).click();
      await expect(receiver.getByRole('img', { name: 'Preview of cached.png' })).toBeVisible();
    };
    await open(); await receiver.getByRole('button', { name: 'Close preview' }).click();
    await open();
    expect(await receiver.evaluate(() => (window as unknown as { originalFileRequests: number }).originalFileRequests)).toBe(1);
    await receiver.getByRole('button', { name: 'Close preview' }).click();
    await receiver.reload();
    await expect(receiver.getByRole('button', { name: 'Download cached.png', exact: true })).toBeEnabled({ timeout: 20000 });
    await page.context().setOffline(true); await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(receiver.getByRole('status')).toContainText('Waiting for sender');
    await open();
    expect(await receiver.evaluate(() => (window as unknown as { originalFileRequests: number }).originalFileRequests)).toBe(0);
    const saved = receiver.waitForEvent('download');
    await receiver.getByRole('link', { name: 'Download original', exact: true }).click();
    expect(await readFile((await (await saved).path())!)).toEqual(original);
  } finally { await page.context().setOffline(false); await context.close(); }
});
