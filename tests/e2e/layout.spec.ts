import { test, expect } from '@playwright/test';

test('welcome and room stay usable at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create a room', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'work/welcome-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your sharing room' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'work/room-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'work/room-desktop.png', fullPage: true });
});
