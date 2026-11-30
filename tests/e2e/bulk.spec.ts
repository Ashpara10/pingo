import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

function extract(zip: Buffer): Map<string, Buffer> {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const count = zip.readUInt16LE(end + 10), entries = new Map<string, Buffer>();
  let offset = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    expect(zip.readUInt32LE(offset)).toBe(0x02014b50); expect(zip.readUInt16LE(offset + 10)).toBe(0);
    const length = zip.readUInt32LE(offset + 24), nameLength = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    const local = zip.readUInt32LE(offset + 42), start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    entries.set(name, zip.subarray(start, start + length));
    offset += 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  return entries;
}

test('Download all saves one ZIP with exact files and safe duplicate names', async ({ page, browser }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const image = await readFile('tests/fixtures/transparent.png');
  await page.getByLabel('Add files').setInputFiles([
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('First original') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Second original') },
    { name: 'photo.png', mimeType: 'image/png', buffer: image },
  ]);
  await expect(page.getByText('photo.png', { exact: true })).toBeVisible();
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    const receiver = await context.newPage(); await receiver.goto(await page.getByLabel('Room invitation link').inputValue());
    await receiver.getByLabel('Your name').fill('Bulk receiver'); await receiver.getByRole('button', { name: 'Ask to join' }).click();
    await page.getByRole('button', { name: 'Approve Bulk receiver' }).click();
    const all = receiver.getByRole('button', { name: 'Download all files', exact: true });
    await expect(all).toBeEnabled({ timeout: 20000 }); await all.click();
    const save = receiver.getByRole('button', { name: 'Save all files (.zip)', exact: true });
    await expect(save).toBeVisible({ timeout: 30000 });
    await expect(receiver.getByText('3 of 3 files verified', { exact: true })).toBeVisible();
    const pending = receiver.waitForEvent('download'); await save.click();
    const downloaded = await pending;
    expect(downloaded.suggestedFilename()).toBe('nearby-files.zip');
    const entries = extract(await readFile((await downloaded.path())!));
    expect([...entries.keys()]).toEqual(['notes.txt', 'notes (2).txt', 'photo.png']);
    expect(entries.get('notes.txt')!.toString()).toBe('First original'); expect(entries.get('notes (2).txt')!.toString()).toBe('Second original');
    expect(entries.get('photo.png')).toEqual(image);
    await receiver.getByRole('button', { name: 'Dismiss ZIP' }).click();
    await expect(receiver.getByRole('button', { name: 'Download photo.png', exact: true })).toBeEnabled();
  } finally { await context.close(); }
});
