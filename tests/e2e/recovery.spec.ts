import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function create(page: Page) {
  await page.goto('/'); await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  await page.getByLabel('Add files').setInputFiles({ name: 'recover.txt', mimeType: 'text/plain', buffer: Buffer.from('Original bytes survive recovery') });
  await expect(page.getByText('recover.txt', { exact: true })).toBeVisible();
  return page.getByLabel('Room invitation link').inputValue();
}
async function join(sender: Page, receiver: Page, invitation: string) {
  await receiver.goto(invitation); await receiver.getByLabel('Your name').fill('Recovery receiver');
  await receiver.getByRole('button', { name: 'Ask to join' }).click();
  await sender.getByRole('button', { name: 'Approve Recovery receiver' }).click();
  await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 20000 });
}
async function verifyDownload(receiver: Page) {
  await receiver.getByRole('button', { name: 'Download recover.txt', exact: true }).click();
  const save = receiver.getByRole('button', { name: 'Save recover.txt', exact: true }); await expect(save).toBeVisible();
  const pending = receiver.waitForEvent('download'); await save.click();
  expect(await readFile((await (await pending).path())!, 'utf8')).toBe('Original bytes survive recovery');
}

test('sender reload restores the same invitation and original files', async ({ page, browser }) => {
  const invitation = await create(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Your sharing room' })).toBeVisible({ timeout: 20000 });
    await expect(page.getByLabel('Room invitation link')).toHaveValue(invitation);
    await expect(page.getByText('recover.txt', { exact: true })).toBeVisible();
    await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 25000 });
    await expect(page.getByRole('button', { name: 'Approve Recovery receiver' })).toHaveCount(0);
    await verifyDownload(receiver);
  } finally { await context.close(); }
});

test('receiver reload retains approval without another join request', async ({ page, browser }) => {
  const invitation = await create(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation); await receiver.reload();
    await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 25000 });
    await expect(receiver.getByRole('button', { name: 'Ask to join' })).toHaveCount(0);
    await verifyDownload(receiver);
  } finally { await context.close(); }
});

test('network loss retains the room and recovers without reapproval', async ({ page, browser }) => {
  const invitation = await create(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await context.setOffline(true); await receiver.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(receiver.getByText('recover.txt', { exact: true })).toBeVisible();
    await context.setOffline(false); await receiver.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 25000 });
    await verifyDownload(receiver);
  } finally { await context.close(); }
});

test('simultaneous reload preserves room, copies, and original download bytes', async ({ page, browser }) => {
  const invitation = await create(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await Promise.all([page.reload(), receiver.reload()]);
    await expect(page.getByLabel('Room invitation link')).toHaveValue(invitation, { timeout: 20000 });
    await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 25000 });
    await verifyDownload(receiver);
  } finally { await context.close(); }
});

test('offline sender stays in the room and reconnects when it returns', async ({ page, browser }) => {
  const invitation = await create(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await page.context().setOffline(true); await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(receiver.getByRole('status')).toContainText('Waiting for sender');
    await page.context().setOffline(false); await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 25000 });
    await verifyDownload(receiver);
  } finally { await page.context().setOffline(false); await context.close(); }
});

test('freeze and wake recover without losing shared originals', async ({ page, browser }) => {
  const invitation = await create(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await page.evaluate(() => document.dispatchEvent(new Event('freeze')));
    await expect(page.getByText('recover.txt', { exact: true })).toBeVisible();
    await page.evaluate(() => document.dispatchEvent(new Event('resume')));
    await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 25000 });
    await verifyDownload(receiver);
  } finally { await context.close(); }
});

test('ending a room prevents reload from recovering it', async ({ page }) => {
  await create(page); await page.getByRole('button', { name: 'End room', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Create a room', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.reload(); await expect(page.getByRole('button', { name: 'Create a room', exact: true })).toBeEnabled();
  await expect(page.getByText('recover.txt', { exact: true })).toHaveCount(0);
});

function captureTransports() {
  const state = { sockets: [] as WebSocket[], peers: [] as RTCPeerConnection[] };
  Object.assign(window, { recoveryTransports: state });
  const Socket = window.WebSocket, Peer = window.RTCPeerConnection;
  window.WebSocket = class extends Socket { constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); state.sockets.push(this); } };
  window.RTCPeerConnection = class extends Peer { constructor(configuration?: RTCConfiguration) { super(configuration); state.peers.push(this); } };
}
test('signaling-only interruption keeps healthy peer connections alive', async ({ page, browser }) => {
  await page.addInitScript(captureTransports);
  const invitation = await create(page), context = await browser.newContext(); await context.addInitScript(captureTransports);
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    const counts = await Promise.all([page, receiver].map(tab => tab.evaluate(() => (window as unknown as { recoveryTransports: { peers: RTCPeerConnection[] } }).recoveryTransports.peers.length)));
    await receiver.evaluate(() => (window as unknown as { recoveryTransports: { sockets: WebSocket[] } }).recoveryTransports.sockets.at(-1)!.close());
    await expect.poll(() => receiver.evaluate(() => (window as unknown as { recoveryTransports: { sockets: WebSocket[] } }).recoveryTransports.sockets.length)).toBeGreaterThan(1);
    await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 20000 });
    const after = await Promise.all([page, receiver].map(tab => tab.evaluate(() => (window as unknown as { recoveryTransports: { peers: RTCPeerConnection[] } }).recoveryTransports.peers.length)));
    expect(after).toEqual(counts);
    await verifyDownload(receiver);
  } finally { await context.close(); }
});

function slowChunks() {
  const read = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = async function () {
    const bytes = await read.call(this);
    if (this.size <= 16_384) await new Promise(resolve => setTimeout(resolve, 3));
    return bytes;
  };
}
async function addLarge(page: Page) {
  const bytes = Buffer.alloc(6_000_000, 7);
  await page.getByLabel('Add files').setInputFiles({ name: 'large.bin', mimeType: 'application/octet-stream', buffer: bytes });
  await expect(page.getByText('large.bin', { exact: true })).toBeVisible(); return bytes;
}

test('receiver reload restarts its authorized interrupted file and verifies original bytes', async ({ page, browser }) => {
  await page.addInitScript(slowChunks);
  const invitation = await create(page), original = await addLarge(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await receiver.getByRole('button', { name: 'Download large.bin', exact: true }).click();
    await expect.poll(async () => Number(await receiver.getByLabel('Transfer progress for large.bin').getAttribute('value'))).toBeGreaterThan(0);
    await receiver.reload();
    const save = receiver.getByRole('button', { name: 'Save large.bin', exact: true }); await expect(save).toBeVisible({ timeout: 25000 });
    const pending = receiver.waitForEvent('download'); await save.click();
    expect(await readFile((await (await pending).path())!)).toEqual(original);
  } finally { await context.close(); }
});

test('cancelling an offline download prevents retries after reload and reconnect', async ({ page, browser }) => {
  await page.addInitScript(slowChunks);
  const invitation = await create(page); await addLarge(page); const context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await receiver.getByRole('button', { name: 'Download large.bin', exact: true }).click();
    await expect.poll(async () => Number(await receiver.getByLabel('Transfer progress for large.bin').getAttribute('value'))).toBeGreaterThan(0);
    await context.setOffline(true); await receiver.evaluate(() => window.dispatchEvent(new Event('offline')));
    await receiver.getByRole('button', { name: 'Cancel pending download', exact: true }).click();
    await context.setOffline(false); await receiver.reload();
    await expect(receiver.getByRole('button', { name: 'Download large.bin', exact: true })).toBeEnabled({ timeout: 20000 });
    await expect(receiver.getByLabel('Transfer progress for large.bin')).toHaveCount(0);
    await expect(receiver.getByRole('button', { name: 'Save large.bin', exact: true })).toHaveCount(0);
  } finally { await context.setOffline(false); await context.close(); }
});

test('ZIP recovery preserves the authorized snapshot and excludes later shared files', async ({ page, browser }) => {
  await page.addInitScript(slowChunks);
  const invitation = await create(page); await addLarge(page); const context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await receiver.getByRole('button', { name: 'Download all files', exact: true }).click();
    await expect.poll(async () => Number(await receiver.getByLabel('Transfer progress for large.bin').getAttribute('value'))).toBeGreaterThan(0);
    await context.setOffline(true); await receiver.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.getByLabel('Add files').setInputFiles({ name: 'later.txt', mimeType: 'text/plain', buffer: Buffer.from('Not in the authorized snapshot') });
    await expect(page.getByText('later.txt', { exact: true })).toBeVisible();
    await context.setOffline(false); await receiver.evaluate(() => window.dispatchEvent(new Event('online')));
    const save = receiver.getByRole('button', { name: 'Save all files (.zip)', exact: true }); await expect(save).toBeVisible({ timeout: 25000 });
    const pending = receiver.waitForEvent('download'); await save.click(); const zip = await readFile((await (await pending).path())!);
    expect(zip.readUInt16LE(zip.length - 12)).toBe(2);
    expect(zip.includes(Buffer.from('recover.txt'))).toBe(true); expect(zip.includes(Buffer.from('large.bin'))).toBe(true);
    expect(zip.includes(Buffer.from('later.txt'))).toBe(false);
  } finally { await context.setOffline(false); await context.close(); }
});

test('duplicate tab cannot take over an existing room identity', async ({ page }) => {
  const invitation = await create(page);
  const popup = page.waitForEvent('popup'); await page.evaluate(() => window.open(location.href, '_blank'));
  const duplicate = await popup;
  try {
    await expect(duplicate.getByRole('alert')).toContainText('already open in another tab');
    await expect(page.getByLabel('Room invitation link')).toHaveValue(invitation);
    await expect(page.getByText('recover.txt', { exact: true })).toBeVisible();
  } finally { await duplicate.close(); }
});

test('corrupt cached bytes require matching originals before files return', async ({ page }) => {
  const invitation = await create(page);
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('nearby-room-recovery-v1'); open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, tx = db.transaction('artifacts', 'readwrite'), store = tx.objectStore('artifacts');
        const all = store.getAll(); all.onsuccess = () => {
          const item = all.result[0]; item.blob = new Blob([new Uint8Array(item.meta.size)], { type: item.meta.mime }); store.put(item);
        };
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error);
      };
    });
  });
  await page.reload(); await expect(page.getByLabel('Room invitation link')).toHaveValue(invitation);
  await expect(page.getByText('recover.txt', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/matching originals again to restore/)).toBeVisible();
  await page.getByLabel('Add files').setInputFiles({ name: 'recover.txt', mimeType: 'text/plain', buffer: Buffer.from('Original bytes survive recovery') });
  await expect(page.getByText('recover.txt', { exact: true })).toBeVisible();
  await page.reload(); await expect(page.getByText('recover.txt', { exact: true })).toBeVisible();
});

test('completed MP4 copies and their MOV originals survive sender reload', async ({ page }) => {
  const invitation = await create(page);
  await page.getByLabel('Add files').setInputFiles('tests/fixtures/playable.mov');
  await page.getByRole('button', { name: 'Make MP4 copy of playable.mov', exact: true }).click();
  await expect(page.getByText('playable.mp4', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.reload(); await expect(page.getByLabel('Room invitation link')).toHaveValue(invitation);
  await expect(page.getByText('playable.mov', { exact: true })).toBeVisible();
  await expect(page.getByText('playable.mp4', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make MP4 copy of playable.mov', exact: true })).toBeDisabled();
});

test('an offline End room remains terminal through reload', async ({ page, browser }) => {
  const invitation = await create(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await page.context().setOffline(true); await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.getByRole('button', { name: 'End room', exact: true }).click();
    await page.context().setOffline(false); await page.reload();
    await expect(page.getByRole('button', { name: 'Create a room', exact: true })).toBeEnabled({ timeout: 20000 });
    await expect(receiver.getByText('The sender left. Ask for a new room link.')).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('recover.txt', { exact: true })).toHaveCount(0);
  } finally { await page.context().setOffline(false); await context.close(); }
});

test('a full preview retries after a connection interruption while it remains open', async ({ page, browser }) => {
  await page.addInitScript(slowChunks);
  const invitation = await create(page); await addLarge(page); const context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await receiver.getByRole('button', { name: 'Preview large.bin', exact: true }).click();
    const dialog = receiver.getByRole('dialog', { name: 'Preview: large.bin' });
    await expect.poll(async () => Number(await dialog.getByRole('progressbar').getAttribute('value'))).toBeGreaterThan(0);
    await context.setOffline(true); await receiver.evaluate(() => window.dispatchEvent(new Event('offline')));
    await context.setOffline(false); await receiver.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(dialog.getByText(/Content preview unavailable/)).toBeVisible({ timeout: 20000 });
  } finally { await context.setOffline(false); await context.close(); }
});

test('peer-only recovery keeps a cancel control for its pending download', async ({ page, browser }) => {
  await page.addInitScript(slowChunks); await page.addInitScript(captureTransports);
  const invitation = await create(page); await addLarge(page); const context = await browser.newContext(); await context.addInitScript(captureTransports);
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await receiver.getByRole('button', { name: 'Download large.bin', exact: true }).click();
    await expect.poll(async () => Number(await receiver.getByLabel('Transfer progress for large.bin').getAttribute('value'))).toBeGreaterThan(0);
    await page.evaluate(() => { Object.defineProperty(RTCPeerConnection.prototype, 'createOffer', { configurable: true, value: () => new Promise<RTCSessionDescriptionInit>(() => {}) }); });
    await receiver.evaluate(() => (window as unknown as { recoveryTransports: { peers: RTCPeerConnection[] } }).recoveryTransports.peers.at(-1)!.close());
    await receiver.getByRole('button', { name: 'Cancel pending download', exact: true }).click({ timeout: 6000 });
    await Promise.all([page.reload(), receiver.reload()]);
    await expect(receiver.getByRole('button', { name: 'Download large.bin', exact: true })).toBeEnabled({ timeout: 20000 });
    await expect(receiver.getByLabel('Transfer progress for large.bin')).toHaveCount(0);
    await expect(receiver.getByRole('button', { name: 'Save large.bin', exact: true })).toHaveCount(0);
  } finally { await context.close(); }
});

test('sleep during cached-file verification completes restoration after waking', async ({ page }) => {
  await page.addInitScript(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    Object.defineProperty(crypto.subtle, 'digest', { configurable: true, value: async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
      if (sessionStorage.getItem('hold-recovery-hash') === 'yes' && data.byteLength > 1_000_000) {
        await new Promise<void>(resolve => Object.assign(window, { releaseRecoveryHash: () => { sessionStorage.removeItem('hold-recovery-hash'); resolve(); } }));
        const result = await digest(algorithm, data); Object.assign(window, { recoveryHashFinished: true }); return result;
      }
      return digest(algorithm, data);
    } });
  });
  const invitation = await create(page); await addLarge(page);
  await page.evaluate(() => sessionStorage.setItem('hold-recovery-hash', 'yes')); await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { releaseRecoveryHash?: () => void }).releaseRecoveryHash))).toBe(true);
  await page.evaluate(() => { document.dispatchEvent(new Event('freeze')); (window as unknown as { releaseRecoveryHash: () => void }).releaseRecoveryHash(); });
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { recoveryHashFinished?: boolean }).recoveryHashFinished))).toBe(true);
  await page.evaluate(() => document.dispatchEvent(new Event('resume')));
  await expect(page.getByLabel('Room invitation link')).toHaveValue(invitation, { timeout: 15000 });
  await expect(page.getByText('large.bin', { exact: true })).toBeVisible();
  await expect(page.getByText('recover.txt', { exact: true })).toBeVisible();
});

test('an obsolete restore failure cannot reset a newly created room', async ({ page }) => {
  await page.addInitScript(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    Object.defineProperty(crypto.subtle, 'digest', { configurable: true, value: (algorithm: AlgorithmIdentifier, data: BufferSource) => {
      if (sessionStorage.getItem('reject-old-restore') === 'yes' && data.byteLength > 1_000_000)
        return new Promise<ArrayBuffer>((_resolve, reject) => Object.assign(window, { rejectOldRestore: () => { sessionStorage.removeItem('reject-old-restore'); reject(new Error('Obsolete hash failed')); } }));
      return digest(algorithm, data);
    } });
  });
  const originalInvitation = await create(page); await addLarge(page);
  await page.evaluate(() => sessionStorage.setItem('reject-old-restore', 'yes')); await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { rejectOldRestore?: () => void }).rejectOldRestore))).toBe(true);
  await page.getByRole('button', { name: 'End room', exact: true }).click();
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.getByRole('button', { name: 'Create a room', exact: true }).click();
  const newInvitation = await page.getByLabel('Room invitation link').inputValue(); expect(newInvitation).not.toBe(originalInvitation);
  await page.evaluate(async () => { (window as unknown as { rejectOldRestore: () => void }).rejectOldRestore(); await new Promise(resolve => setTimeout(resolve, 0)); });
  await expect(page.getByLabel('Room invitation link')).toHaveValue(newInvitation);
});

test('overlapping wake events reclaim the tab once and reconnect normally', async ({ page, browser }) => {
  const invitation = await create(page), context = await browser.newContext();
  try {
    const receiver = await context.newPage(); await join(page, receiver, invitation);
    await page.evaluate(() => document.dispatchEvent(new Event('freeze')));
    await expect(receiver.getByRole('status')).toContainText('Waiting for sender');
    await page.evaluate(() => { document.dispatchEvent(new Event('resume')); window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('pageshow')); });
    await expect(receiver.getByRole('button', { name: 'Download recover.txt', exact: true })).toBeEnabled({ timeout: 12000 });
    await verifyDownload(receiver);
  } finally { await context.close(); }
});
