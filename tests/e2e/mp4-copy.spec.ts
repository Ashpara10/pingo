import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
async function packetSummary(bytes: Buffer) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(new Blob([new Uint8Array(bytes)])) });
  try {
    return await Promise.all((await input.getTracks()).map(async track => {
      const packets = [];
      for await (const packet of new EncodedPacketSink(track).packets()) packets.push({ data: Array.from(packet.data), timestamp: packet.timestamp, duration: packet.duration });
      return { codec: track.codec, packets };
    }));
  } finally { input.dispose(); }
}
test('optional MP4 copy preserves MOV original and encoded video/audio for receivers', async ({ page, browser }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles('tests/fixtures/playable.mov');
  await expect(page.getByText('playable.mp4', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Make MP4 copy of playable.mov', exact: true }).click();
  await expect(page.getByText('playable.mp4', { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(page.getByText('playable.mov', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make MP4 copy of playable.mov', exact: true })).toBeDisabled();
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    const receiver = await context.newPage(); await receiver.goto(await page.getByLabel('Room invitation link').inputValue());
    await receiver.getByLabel('Your name').fill('MP4 receiver'); await receiver.getByRole('button', { name: 'Ask to join' }).click();
    await page.getByRole('button', { name: 'Approve MP4 receiver' }).click();
    await expect(receiver.getByRole('button', { name: 'Download playable.mp4', exact: true })).toBeEnabled({ timeout: 20000 });
    await receiver.getByRole('button', { name: 'Preview playable.mp4', exact: true }).click();
    const dialog = receiver.getByRole('dialog', { name: 'Preview: playable.mp4' }), video = dialog.locator('video');
    await expect(video).toBeVisible();
    await video.evaluate(async element => { const video = element as HTMLVideoElement; video.muted = true; await video.play(); });
    await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
    const copySaved = receiver.waitForEvent('download');
    await dialog.getByRole('link', { name: 'Download file', exact: true }).click();
    const copy = await readFile((await (await copySaved).path())!);
    expect(await packetSummary(copy)).toEqual(await packetSummary(await readFile('tests/fixtures/playable.mov')));
    await dialog.getByRole('button', { name: 'Close preview' }).click();
    await receiver.getByRole('button', { name: 'Download playable.mov', exact: true }).click();
    await expect(receiver.getByRole('button', { name: 'Save playable.mov' })).toBeVisible();
    const originalSaved = receiver.waitForEvent('download');
    await receiver.getByRole('button', { name: 'Save playable.mov' }).click();
    expect(await readFile((await (await originalSaved).path())!)).toEqual(await readFile('tests/fixtures/playable.mov'));
  } finally { await context.close(); }
});

test('failed MOV copying leaves the original and creates no MP4', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles({ name: 'broken.mov', mimeType: 'video/quicktime', buffer: Buffer.from('not a MOV') });
  await page.getByRole('button', { name: 'Make MP4 copy of broken.mov', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('broken.mov', { exact: true })).toBeVisible();
  await expect(page.getByText('broken.mp4', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Make MP4 copy of broken.mov', exact: true })).toBeEnabled();
});
