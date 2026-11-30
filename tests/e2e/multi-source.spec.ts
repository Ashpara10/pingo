import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function room(owner: Page, browser: Browser) {
  await owner.goto('/');
  await owner.getByLabel('Your name').fill('Owner');
  await owner.getByRole('button', { name: 'Create a room', exact: true }).click();
  const invitation = await owner.getByLabel('Room invitation link').inputValue();
  const contexts = [await browser.newContext({ acceptDownloads: true }), await browser.newContext({ acceptDownloads: true })];
  const members: Page[] = [];
  for (const [index, context] of contexts.entries()) {
    const member = await context.newPage(); members.push(member);
    await member.goto(invitation);
    await member.getByLabel('Your name').fill('Member ' + index);
    await member.getByRole('button', { name: 'Ask to join', exact: true }).click();
    await owner.getByRole('button', { name: 'Approve Member ' + index, exact: true }).click();
    await expect(member.getByLabel('Add files')).toBeVisible();
  }
  return { a: members[0], b: members[1], async close() { await Promise.all(contexts.map(context => context.close())); } };
}
async function add(page: Page, name: string, text: string) {
  await page.getByLabel('Add files').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}
async function download(page: Page, name: string, text: string) {
  const button = page.getByRole('button', { name: 'Download ' + name, exact: true });
  await expect(button).toBeEnabled({ timeout: 12_000 }); await button.click();
  const save = page.getByRole('button', { name: 'Save ' + name, exact: true });
  await expect(save).toBeVisible();
  const saving = page.waitForEvent('download'); await save.click();
  expect(await readFile((await (await saving).path())!, 'utf8')).toBe(text);
}
function entries(zip: Buffer) {
  const result = new Map<string, string>(); let offset = zip.readUInt32LE(zip.length - 6);
  const count = zip.readUInt16LE(zip.length - 12);
  for (let i = 0; i < count; i++) {
    const length = zip.readUInt32LE(offset + 24), names = zip.readUInt16LE(offset + 28), local = zip.readUInt32LE(offset + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    result.set(zip.subarray(offset + 46, offset + 46 + names).toString(), zip.subarray(start, start + length).toString());
    offset += 46 + names + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  return result;
}

test('every approved person shares originals with the owner and other members', async ({ page, browser }) => {
  const group = await room(page, browser);
  try {
    await add(page, 'owner.txt', 'From the owner');
    await add(group.a, 'a.txt', 'From member A');
    await add(group.b, 'b.txt', 'From member B');
    await Promise.all([download(page, 'a.txt', 'From member A'), download(group.a, 'owner.txt', 'From the owner')]);
    await download(group.a, 'b.txt', 'From member B');
    await download(group.b, 'owner.txt', 'From the owner');
    await expect(group.a.getByRole('button', { name: 'Approve Member 1', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download owner.txt', exact: true })).toHaveCount(0);
  } finally { await group.close(); }
});

test('Download all receives a verified ZIP across sources without downloading own files', async ({ page, browser }) => {
  const group = await room(page, browser);
  try {
    await add(page, 'mine.txt', 'Already on this device');
    await add(group.a, 'a.txt', 'From A'); await add(group.b, 'b.txt', 'From B');
    const all = page.getByRole('button', { name: 'Download all files', exact: true });
    await expect(all).toBeEnabled({ timeout: 12_000 }); await all.click();
    const save = page.getByRole('button', { name: 'Save all files (.zip)', exact: true });
    await expect(save).toBeVisible();
    await expect(page.getByText('2 of 2 files verified', { exact: true })).toBeVisible();
    const saving = page.waitForEvent('download'); await save.click();
    const values = entries(await readFile((await (await saving).path())!));
    expect(values).toEqual(new Map([['a.txt', 'From A'], ['b.txt', 'From B']]));
  } finally { await group.close(); }
});

test('member source reload retains owned files without promoting cached received previews', async ({ page, browser }) => {
  const group = await room(page, browser);
  try {
    await add(page, 'remote.txt', 'From owner');
    await add(group.a, 'member.txt', 'Source survives reload');
    await expect(group.a.getByRole('button', { name: 'Download remote.txt', exact: true })).toBeEnabled({ timeout: 12_000 });
    await group.a.getByRole('button', { name: 'Preview remote.txt', exact: true }).click();
    await expect(group.a.getByRole('link', { name: 'Download original', exact: true })).toBeVisible();
    await group.a.getByRole('button', { name: 'Close preview', exact: true }).click();
    await group.a.reload();
    await expect(group.a.getByRole('button', { name: 'Download remote.txt', exact: true })).toBeEnabled({ timeout: 12_000 });
    await expect(group.a.getByRole('button', { name: 'Download member.txt', exact: true })).toHaveCount(0);
    await download(group.b, 'member.txt', 'Source survives reload');
    await group.a.getByRole('button', { name: 'Leave room', exact: true }).click();
    await expect(group.b.getByText('member.txt', { exact: true })).toHaveCount(0);
    await expect(group.b.getByText('remote.txt', { exact: true })).toBeVisible();
  } finally { await group.close(); }
});


test('an approved member converts only its own images and shares the original unchanged', async ({ page, browser }) => {
  const group = await room(page, browser);
  try {
    const png = await readFile('tests/fixtures/transparent.png');
    await group.a.getByLabel('Add files').setInputFiles({ name: 'member.png', mimeType: 'image/png', buffer: png });
    await expect(page.getByText('member.png', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Preview member.png', exact: true }).locator('img')).toBeVisible();
    await expect(page.getByLabel('Output format for member.png', { exact: true })).toHaveCount(0);
    await group.a.getByLabel('Output format for member.png', { exact: true }).selectOption('jpeg');
    await group.a.getByRole('button', { name: 'Convert member.png', exact: true }).click();
    await group.a.getByRole('button', { name: 'Confirm conversion', exact: true }).click();
    await expect(group.b.getByText('member.jpg', { exact: true })).toBeVisible();
    const get = page.getByRole('button', { name: 'Download member.png', exact: true });
    await expect(get).toBeEnabled({ timeout: 12000 }); await get.click();
    const save = page.getByRole('button', { name: 'Save member.png', exact: true });
    await expect(save).toBeVisible();
    const saving = page.waitForEvent('download'); await save.click();
    expect(await readFile((await (await saving).path())!)).toEqual(png);
  } finally { await group.close(); }
});
