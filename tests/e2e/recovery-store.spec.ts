import { test, expect } from '@playwright/test';

// Development-only probes exercise real IndexedDB and Web Locks on the app origin.
test.beforeEach(async ({ page }) => {
  // Exercise the real store independently of the app's automatic resume consumer.
  // Fake unit identities must not be sent to the room server on this harness reload.
  await page.context().route('**/src/main.tsx*', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.goto('/');
});

test('recovery artifacts survive reload with exact bytes and File properties', async ({ page }) => {
  await page.evaluate(async () => {
    const path = '/src/recovery/store.ts';
    const { RecoveryStore, writeRecoveryPointer } = await import(path);
    const store = new RecoveryStore();
    const identity = { roomId: 'room', participantId: 'sender', token: 'a'.repeat(64), role: 'sender', name: 'Sender', invite: 'secret' };
    const meta = { id: 'original', name: 'sample.txt', mime: 'text/plain', size: 3, sha256: '0'.repeat(64) };
    await store.save({ key: 'room:sender', identity, expiresAt: Date.now() + 10000, manifest: [meta] });
    await store.putArtifact('room:sender', meta, new File(['abc'], 'sample.txt', { type: 'text/plain', lastModified: 1234 }));
    await store.save({ key: 'room:sender', identity, expiresAt: Date.now() + 10000, manifest: [meta] });
    writeRecoveryPointer('room:sender');
  });
  await page.reload();
  const result = await page.evaluate(async () => {
    const path = '/src/recovery/store.ts';
    const { RecoveryStore, readRecoveryPointer } = await import(path);
    const store = new RecoveryStore();
    const [{ meta, file }] = await store.loadArtifacts('room:sender');
    return { pointer: readRecoveryPointer(), record: Boolean(await store.load('room:sender')), id: meta.id,
      text: await file.text(), name: file.name, type: file.type, modified: file.lastModified };
  });
  expect(result).toEqual({ pointer: 'room:sender', record: true, id: 'original', text: 'abc', name: 'sample.txt', type: 'text/plain', modified: 1234 });
});

test('recovery rejects inconsistent artifacts and preserves prior cache on failed replacement', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/src/recovery/store.ts'; const { RecoveryStore } = await import(path);
    const store = new RecoveryStore();
    const identity = { roomId: 'room', participantId: 'sender', token: 'a'.repeat(64), role: 'sender', name: 'Sender' };
    const meta = { id: 'file', name: 'test.txt', mime: 'text/plain', size: 3, sha256: '0'.repeat(64) };
    const file = new File(['abc'], 'test.txt', { type: 'text/plain' });
    const fails = async (run: () => Promise<unknown>) => { try { await run(); return false; } catch { return true; } };
    const missing = await fails(() => store.putArtifact('room:sender', meta, file));
    await store.save({ key: 'room:sender', identity, expiresAt: Date.now() + 10000 });
    await store.putArtifact('room:sender', meta, file);
    const size = await fails(() => store.putArtifact('room:sender', { ...meta, size: 4 }, file));
    const name = await fails(() => store.putArtifact('room:sender', { ...meta, name: 'other' }, file));
    const mime = await fails(() => store.putArtifact('room:sender', { ...meta, mime: 'image/png' }, file));
    const checksum = await fails(() => store.putArtifact('room:sender', { ...meta, sha256: '1'.repeat(64) }, file));
    const invalid = await fails(() => store.save({ key: 'wrong', identity, expiresAt: Date.now() + 10000 }));
    const badManifest = await fails(() => store.save({ key: 'room:sender', identity, expiresAt: Date.now() + 10000, manifest: [{ ...meta, size: 100_000_001 }] }));
    const tooMany = await fails(() => store.save({ key: 'room:sender', identity, expiresAt: Date.now() + 10000, intent: { kind: 'batch', files: Array.from({ length: 201 }, (_, index) => ({ ...meta, id: String(index) })) } }));
    const tooLarge = await fails(() => store.save({ key: 'room:sender', identity, expiresAt: Date.now() + 10000, manifest: Array.from({ length: 6 }, (_, index) => ({ ...meta, id: String(index), size: 100_000_000 })) }));
    return { missing, size, name, mime, checksum, invalid, badManifest, tooMany, tooLarge, retained: await (await store.loadArtifacts('room:sender'))[0].file.text() };
  });
  expect(result).toEqual({ missing: true, size: true, name: true, mime: true, checksum: true, invalid: true, badManifest: true, tooMany: true, tooLarge: true, retained: 'abc' });
});

test('termination tombstones clear artifacts and intents without losing authenticated termination', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/src/recovery/store.ts'; const { RecoveryStore, writeRecoveryPointer, readRecoveryPointer } = await import(path);
    const store = new RecoveryStore();
    const identity = { roomId: 'room', participantId: 'receiver', token: 'b'.repeat(64), role: 'receiver', name: 'Receiver' };
    const meta = { id: 'file', name: 'a', mime: '', size: 1, sha256: '0'.repeat(64) };
    await store.save({ key: 'room:receiver', identity, expiresAt: Date.now() + 10000, intent: { kind: 'batch', files: [meta] } });
    await store.putArtifact('room:receiver', meta, new File(['a'], 'a'));
    await store.save({ key: 'room:receiver', identity, expiresAt: Date.now() + 10000, terminal: true });
    await store.clearArtifacts('room:receiver');
    const terminal = await store.load('room:receiver');
    const count = (await store.loadArtifacts('room:receiver')).length;
    writeRecoveryPointer('room:receiver'); writeRecoveryPointer(null);
    await store.remove('room:receiver');
    return { terminal: terminal.terminal, intent: terminal.intent ?? null, token: terminal.identity.token, count,
      removed: (await store.load('room:receiver')) === undefined, pointer: readRecoveryPointer() };
  });
  expect(result).toEqual({ terminal: true, intent: null, token: 'b'.repeat(64), count: 0, removed: true, pointer: null });
});

test('ownership rejects duplicate tabs and cleanup skips active expired records', async ({ page, context }) => {
  await page.evaluate(async () => {
    const path = '/src/recovery/store.ts'; const { RecoveryStore, claimRecovery } = await import(path);
    const store = new RecoveryStore();
    const identity = { roomId: 'room', participantId: 'sender', token: 'c'.repeat(64), role: 'sender', name: 'Sender' };
    await store.save({ key: 'room:sender', identity, expiresAt: 1 });
    Object.assign(window, { releaseRecoveryForTest: await claimRecovery('room:sender') });
  });
  const second = await context.newPage(); await second.goto('/');
  const held = await second.evaluate(async () => {
    const path = '/src/recovery/store.ts'; const { RecoveryStore, claimRecovery } = await import(path);
    let duplicate = false; try { await claimRecovery('room:sender'); } catch { duplicate = true; }
    const store = new RecoveryStore(); await store.cleanup();
    return { duplicate, retained: Boolean(await store.load('room:sender')) };
  });
  expect(held).toEqual({ duplicate: true, retained: true });
  await page.close();
  const removed = await second.evaluate(async () => {
    const path = '/src/recovery/store.ts'; const { RecoveryStore, claimRecovery } = await import(path);
    const release = await claimRecovery('room:sender'); release();
    const store = new RecoveryStore(); await store.cleanup();
    return (await store.load('room:sender')) === undefined;
  });
  expect(removed).toBe(true);
});

test('corrupt stored Blob types never restore as valid artifacts', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/src/recovery/store.ts'; const { RecoveryStore } = await import(path);
    const store = new RecoveryStore();
    const identity = { roomId: 'room', participantId: 'sender', token: 'a'.repeat(43), role: 'sender', name: 'Sender' };
    const meta = { id: 'file', name: 'a', mime: 'text/plain', size: 1, sha256: '0'.repeat(64) };
    await store.save({ key: 'room:sender', identity, expiresAt: Date.now() + 10000 });
    await store.putArtifact('room:sender', meta, new File(['a'], 'a', { type: 'text/plain' }));
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('nearby-room-recovery-v1');
      open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('artifacts', 'readwrite');
      const artifacts = tx.objectStore('artifacts');
      const read = artifacts.get(['room:sender', 'file']);
      read.onsuccess = () => artifacts.put({ ...read.result, blob: new Blob(['a'], { type: 'image/png' }) });
      tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error);
    });
    database.close();
    try { await store.loadArtifacts('room:sender'); return false; } catch { return true; }
  });
  expect(result).toBe(true);
});

test('unavailable storage and tab locks report errors without breaking current browser operation', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = '/src/recovery/store.ts'; const { RecoveryStore, claimRecovery, writeRecoveryPointer } = await import(path);
    const fails = async (run: () => unknown) => { try { await run(); return false; } catch { return true; } };
    const originalOpen = IDBFactory.prototype.open;
    IDBFactory.prototype.open = () => { throw new DOMException('Storage denied', 'SecurityError'); };
    const unavailable = await fails(() => new RecoveryStore().load('room:sender'));
    IDBFactory.prototype.open = originalOpen;
    const originalSet = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };
    const pointer = await fails(() => writeRecoveryPointer('room:sender'));
    Storage.prototype.setItem = originalSet;
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    const ownership = await fails(() => claimRecovery('room:sender'));
    await new RecoveryStore().cleanup();
    return { unavailable, pointer, ownership };
  });
  expect(result).toEqual({ unavailable: true, pointer: true, ownership: true });
});

test('an unanswered persistent-storage prompt never blocks artifact caching', async ({ page }) => {
  const completed = await page.evaluate(async () => {
    const path = '/src/recovery/local-recovery.ts'; const { LocalRecovery } = await import(path);
    Object.defineProperty(navigator.storage, 'persist', { configurable: true, value: () => new Promise<boolean>(() => {}) });
    const recovery = new LocalRecovery(() => {});
    const identity = { roomId: 'permission-room', participantId: 'owner', token: 'a'.repeat(43), role: 'sender', name: 'Sender', invite: 'invite' };
    const meta = { id: 'sample', name: 'sample.txt', mime: 'text/plain', size: 3, sha256: '0'.repeat(64) };
    const operation = recovery.accept(identity, []).then(() => recovery.artifact(meta, new File(['abc'], 'sample.txt', { type: 'text/plain' }), [meta]));
    const done = await Promise.race([operation.then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 1000))]);
    if (done) await recovery.forget();
    return done;
  });
  expect(completed).toBe(true);
});
