import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('oversized image headers are rejected before rendering a full-resolution preview', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const bytes = Buffer.from(await readFile('tests/fixtures/transparent.png'));
  bytes.writeUInt32BE(8000, 16); bytes.writeUInt32BE(6000, 20);
  await page.getByLabel('Add files').setInputFiles({ name: '48mp.png', mimeType: 'image/png', buffer: bytes });
  await page.getByLabel('Output format for 48mp.png').selectOption('jpeg');
  await page.getByRole('button', { name: 'Convert 48mp.png' }).click();
  await expect(page.getByText('This image exceeds the 24 MP conversion limit. Share the original.')).toBeVisible();
  await expect(page.getByAltText('Source image preview')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Confirm conversion' })).toBeDisabled();
  await page.getByRole('button', { name: 'Keep originals' }).click();
  await expect(page.getByText('48mp.png', { exact: true })).toBeVisible();
});
