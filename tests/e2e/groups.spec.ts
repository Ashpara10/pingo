import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test('five receivers transfer independently; one cancellation does not stop the others', async ({ page, browser }) => {
  test.setTimeout(120000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles({ name: 'group.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(8_000_000, 42) });
  await expect(page.getByText('group.bin', { exact: true })).toBeVisible();
  const invitation = await page.getByLabel('Room invitation link').inputValue();
  const contexts: BrowserContext[] = [], receivers: Page[] = [];
  try {
    for (let i = 0; i < 5; i++) {
      const context = await browser.newContext(); contexts.push(context);
      const receiver = await context.newPage(); receivers.push(receiver);
      await receiver.goto(invitation);
      await receiver.getByLabel('Your name').fill(`Receiver ${i + 1}`);
      await receiver.getByRole('button', { name: 'Ask to join' }).click();
      await page.getByRole('button', { name: `Approve Receiver ${i + 1}` }).click();
      await expect(receiver.getByRole('button', { name: 'Download group.bin' })).toBeEnabled({ timeout: 20000 });
    }
    await expect(page.getByText('6 / 6', { exact: true })).toBeVisible();
    await receivers[4].getByRole('button', { name: 'Download group.bin' }).click();
    await receivers[4].getByRole('button', { name: 'Cancel transfer' }).click();
    await expect(receivers[4].getByText('Transfer cancelled.', { exact: true })).toBeVisible();
    await Promise.all(receivers.slice(0, 4).map(async receiver => {
      await receiver.getByRole('button', { name: 'Download group.bin' }).click();
      await expect(receiver.getByRole('button', { name: 'Save group.bin' })).toBeVisible({ timeout: 60000 });
    }));
    await receivers[4].getByRole('button', { name: 'Download group.bin' }).click();
    await expect(receivers[4].getByRole('button', { name: 'Save group.bin' })).toBeVisible({ timeout: 60000 });
  } finally { await Promise.allSettled(contexts.map(context => context.close())); }
});

test('a 100 MB file reaches a late joiner with its original checksum', async ({ page, browser }, testInfo) => {
  test.setTimeout(120000);
  const source = Buffer.alloc(100_000_000, 90);
  const expected = createHash('sha256').update(source).digest('hex');
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const sourcePath = testInfo.outputPath('large.bin');
  await writeFile(sourcePath, source);
  await page.getByLabel('Add files').setInputFiles(sourcePath);
  await expect(page.getByText('large.bin', { exact: true })).toBeVisible({ timeout: 30000 });
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    const receiver = await context.newPage();
    await receiver.goto(await page.getByLabel('Room invitation link').inputValue());
    await receiver.getByLabel('Your name').fill('Late receiver');
    await receiver.getByRole('button', { name: 'Ask to join' }).click();
    await page.getByRole('button', { name: 'Approve Late receiver' }).click();
    await expect(receiver.getByRole('button', { name: 'Download large.bin' })).toBeEnabled({ timeout: 20000 });
    await receiver.getByRole('button', { name: 'Download large.bin' }).click();
    await expect(receiver.getByRole('button', { name: 'Save large.bin' })).toBeVisible({ timeout: 90000 });
    const pending = receiver.waitForEvent('download');
    await receiver.getByRole('button', { name: 'Save large.bin' }).click();
    const result = await pending;
    expect(createHash('sha256').update(await readFile((await result.path())!)).digest('hex')).toBe(expected);
  } finally { await context.close(); }
});
