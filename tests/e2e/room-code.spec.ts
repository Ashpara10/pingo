import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('a room code requests approval before exposing files and shares invitations after approval', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const code = await page.getByLabel('Room code', { exact: true }).inputValue();
  expect(code).toMatch(/^[0-9]{3} [0-9]{3}$/);
  const invitation = await page.getByLabel('Room invitation link').inputValue();
  await page.getByLabel('Add files').setInputFiles({
    name: 'code-join.txt', mimeType: 'text/plain', buffer: Buffer.from('Exact original after code approval.'),
  });
  await expect(page.getByText('code-join.txt', { exact: true })).toBeVisible();
  const context = await browser.newContext({ acceptDownloads: true });
  try {
    const member = await context.newPage();
    await member.goto('/');
    await member.getByRole('button', { name: 'Receive files', exact: true }).click();
    await member.getByLabel('Your name').fill('Code guest');
    await member.getByLabel('Room code', { exact: true }).fill(code);
    await member.getByRole('button', { name: 'Ask to join', exact: true }).click();
    await expect(member.getByText('Waiting for approval', { exact: true })).toBeVisible();
    await expect(member.getByText('code-join.txt', { exact: true })).toHaveCount(0);
    await expect(member.getByLabel('Room invitation link')).toHaveCount(0);
    await page.getByRole('button', { name: 'Approve Code guest', exact: true }).click();
    await expect(member.getByLabel('Room code', { exact: true })).toHaveValue(code);
    await expect(member.getByLabel('Room invitation link')).toHaveValue(invitation);
    await expect(member.getByRole('img', { name: 'QR code for this room invitation' })).toBeVisible();
    const download = member.getByRole('button', { name: 'Download code-join.txt', exact: true });
    await expect(download).toBeEnabled({ timeout: 20_000 });
    await download.click();
    await expect(member.getByRole('button', { name: 'Save code-join.txt', exact: true })).toBeVisible();
    const saving = member.waitForEvent('download');
    await member.getByRole('button', { name: 'Save code-join.txt', exact: true }).click();
    expect(await readFile((await (await saving).path())!, 'utf8')).toBe('Exact original after code approval.');
    await member.reload();
    await expect(member.getByLabel('Room code', { exact: true })).toHaveValue(code);
    await expect(member.getByLabel('Room invitation link')).toHaveValue(invitation);
  } finally {
    await context.close();
    await page.getByRole('button', { name: 'End room', exact: true }).click();
  }
});

test('joining requires a name and supports retry after malformed or ended room codes', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const code = await page.getByLabel('Room code', { exact: true }).inputValue();
  await page.getByRole('button', { name: 'End room', exact: true }).click();
  const context = await browser.newContext();
  try {
    const member = await context.newPage();
    await member.goto('/');
    await member.getByRole('button', { name: 'Receive files', exact: true }).click();
    await expect(member.getByLabel('Your name')).toHaveAttribute('required', '');
    await member.getByLabel('Your name').fill('Maya');
    await member.getByLabel('Room code', { exact: true }).fill('1234');
    await member.getByRole('button', { name: 'Ask to join', exact: true }).click();
    await expect(member.getByRole('alert')).toContainText('six-digit room code');
    await member.getByLabel('Room code', { exact: true }).fill(code);
    await member.getByRole('button', { name: 'Ask to join', exact: true }).click();
    await expect(member.getByRole('alert')).toContainText('Room unavailable');
    await expect(member.getByRole('button', { name: 'Ask to join', exact: true })).toBeEnabled();
    await member.getByRole('button', { name: 'Invite link', exact: true }).click();
    await expect(member.getByLabel('Room invitation link')).toBeVisible();
  } finally { await context.close(); }
});
