import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

function captureConnectionDiagnostics() {
  const Original = window.RTCPeerConnection;
  const diagnostics: unknown[] = [];
  Object.assign(window, { connectionDiagnostics: diagnostics });
  window.RTCPeerConnection = class extends Original {
    constructor(configuration?: RTCConfiguration) {
      super(configuration);
      const record = { urls: configuration?.iceServers?.map(server => server.urls), policy: configuration?.iceTransportPolicy, candidates: [] as string[], errors: [] as string[], states: [] as string[] };
      diagnostics.push(record);
      this.addEventListener('icecandidate', event => { if (event.candidate) record.candidates.push(`${event.candidate.type}:${event.candidate.address}:${event.candidate.port}`); });
      this.addEventListener('icecandidateerror', event => record.errors.push(`${event.errorCode}: ${event.errorText}`));
      this.addEventListener('connectionstatechange', () => record.states.push(this.connectionState));
    }
  };
}

test('approved receivers choose files and receive exact original bytes', async ({ browser, page }) => {
  if (process.env.E2E_DIAGNOSTICS) await page.context().addInitScript(captureConnectionDiagnostics);
  await page.goto(process.env.E2E_FORCE_RELAY ? '/?relay=1' : '/');
  await page.getByLabel('Your name').fill('Ashwin');
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your sharing room' })).toBeVisible();
  await page.getByLabel('Add files').setInputFiles({ name: 'hello.txt', mimeType: 'text/plain', buffer: Buffer.from('Original bytes. No changes.\n') });
  await expect(page.getByText('hello.txt', { exact: true })).toBeVisible();
  const invitation = await page.getByLabel('Room invitation link').inputValue();
  const context = await browser.newContext({ acceptDownloads: true });
  if (process.env.E2E_DIAGNOSTICS) await context.addInitScript(captureConnectionDiagnostics);
  const receiver = await context.newPage();
  const receiverUrl = new URL(invitation);
  if (process.env.E2E_FORCE_RELAY) receiverUrl.search = '?relay=1';
  await receiver.goto(receiverUrl.href);
  await receiver.getByLabel('Your name').fill('Mom');
  await receiver.getByRole('button', { name: 'Ask to join' }).click();
  await expect(receiver.getByText('Waiting for approval')).toBeVisible();
  await expect(receiver.getByText('hello.txt')).toHaveCount(0);
  await page.getByRole('button', { name: 'Approve Mom' }).click();
  const downloadButton = receiver.getByRole('button', { name: 'Download hello.txt' });
  try { await expect(downloadButton).toBeEnabled({ timeout: 20000 }); }
  catch (error) {
    if (process.env.E2E_DIAGNOSTICS) console.log('Connection diagnostics:', JSON.stringify({
      sender: await page.evaluate(() => (window as unknown as { connectionDiagnostics: unknown }).connectionDiagnostics),
      receiver: await receiver.evaluate(() => (window as unknown as { connectionDiagnostics: unknown }).connectionDiagnostics),
    }));
    await context.close(); throw error;
  }
  await downloadButton.click();
  await expect(receiver.getByRole('button', { name: 'Save hello.txt' })).toBeVisible();
  const pending = receiver.waitForEvent('download');
  await receiver.getByRole('button', { name: 'Save hello.txt' }).click();
  const downloaded = await pending;
  expect(await readFile((await downloaded.path())!, 'utf8')).toBe('Original bytes. No changes.\n');
  await page.getByRole('button', { name: 'End room' }).click();
  await expect(receiver.getByText('The sender left. Ask for a new room link.')).toBeVisible();
  await context.close();
});

test('manual image conversion adds a separate artifact and keeps the original', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const png = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 12; canvas.height = 8;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = '#18a46c'; ctx.fillRect(0, 0, 12, 8);
    return Array.from(new Uint8Array(await (await new Promise<Blob>(r => canvas.toBlob(b => r(b!)))).arrayBuffer()));
  });
  await page.getByLabel('Add files').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await expect(page.getByText('sample.png', { exact: true })).toBeVisible();
  await expect(page.getByText('sample.jpg', { exact: true })).toHaveCount(0);
  await page.getByLabel('Output format for sample.png').selectOption('jpeg');
  await page.getByRole('button', { name: 'Convert sample.png' }).click();
  await expect(page.getByRole('heading', { name: 'Convert selected images?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm conversion' }).click();
  await expect(page.getByText('sample.jpg', { exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('sample.png', { exact: true })).toBeVisible();
});
