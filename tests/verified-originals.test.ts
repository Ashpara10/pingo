import { describe, expect, it } from 'vitest';
import { VerifiedOriginalCache } from '../src/receiver/verified-originals';
import type { LocalRecovery } from '../src/recovery/local-recovery';
import type { SharedFile } from '../shared/protocol';

const meta: SharedFile = { id: 'file', name: 'hello.txt', mime: 'text/plain', size: 5, sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824' };
const original = () => new File(['hello'], meta.name, { type: meta.mime });

function storage() {
  const disk = new Map<string, File>();
  const recovery: Pick<LocalRecovery, 'record' | 'receivedFile' | 'cacheReceived' | 'dropReceived' | 'pruneReceived'> = {
    record: { key: 'room:receiver', identity: { roomId: 'room', participantId: 'receiver', token: 'secret', role: 'receiver', name: 'Receiver' }, expiresAt: Date.now() + 1000 },
    async receivedFile(file) { return disk.get(file.id); },
    async cacheReceived(file, bytes) { disk.set(file.id, bytes); },
    async dropReceived(id) { disk.delete(id); },
    pruneReceived(files) { for (const id of disk.keys()) if (!files.some(file => file.id === id)) disk.delete(id); },
  };
  const cache = new VerifiedOriginalCache(recovery);
  cache.setManifest([meta]);
  return { cache, recovery, disk };
}

describe('verified original cache', () => {
  it('reuses verified bytes with current display metadata', async () => {
    const { cache } = storage();
    await cache.remember(meta, original());
    const renamed = { ...meta, name: 'renamed.txt' };
    cache.setManifest([renamed]);
    const loaded = await cache.load(renamed, () => {});
    expect(await loaded?.text()).toBe('hello');
    expect(loaded?.name).toBe('renamed.txt');
  });

  it('revalidates disk bytes and evicts corruption before returning a miss', async () => {
    const { cache, disk } = storage();
    disk.set(meta.id, new File(['wrong'], meta.name));
    expect(await cache.load(meta, () => {})).toBeUndefined();
    expect(disk.has(meta.id)).toBe(false);
  });

  it('invalidates RAM bytes when participant identity changes', async () => {
    const { cache, recovery, disk } = storage();
    await cache.remember(meta, original());
    disk.clear(); recovery.record = { ...recovery.record!, key: 'room:other' };
    expect(await cache.load(meta, () => {})).toBeUndefined();
  });

  it('does not promote disk bytes after the selected file is withdrawn', async () => {
    const { cache, recovery, disk } = storage();
    let finish!: (file: File) => void;
    recovery.receivedFile = () => new Promise(resolve => { finish = resolve; });
    const loading = cache.load(meta, () => {});
    cache.setManifest([]); finish(original());
    expect(await loading).toBeUndefined();
    cache.setManifest([meta]); disk.clear();
    recovery.receivedFile = async () => undefined;
    expect(await cache.load(meta, () => {})).toBeUndefined();
  });

  it('propagates cancelled disk reads without promoting their bytes', async () => {
    const { cache, disk } = storage();
    disk.set(meta.id, original());
    let checks = 0;
    await expect(cache.load(meta, () => {
      if (++checks > 1) throw new DOMException('Cancelled', 'AbortError');
    })).rejects.toThrow('Cancelled');
    disk.clear();
    expect(await cache.load(meta, () => {})).toBeUndefined();
  });
});
