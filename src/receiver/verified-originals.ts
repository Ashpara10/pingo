import { MAX_FILE_BYTES, type SharedFile } from '../../shared/protocol';
import type { LocalRecovery } from '../recovery/local-recovery';
import { hashBlob } from '../transfer/files';

type Storage = Pick<LocalRecovery, 'record' | 'receivedFile' | 'cacheReceived' | 'dropReceived' | 'pruneReceived'>;
const keyOf = (file: SharedFile) => JSON.stringify([file.sourceId ?? '', file.id, file.sha256, file.size]);

/** Stores only complete, verified originals. Disk reads are always reverified. */
export class VerifiedOriginalCache {
  private memory = new Map<string, File>();
  private bytes = 0;
  private manifest = new Set<string>();
  private participant?: string;
  private revision = 0;

  constructor(private storage: Storage) {}

  setManifest(files: SharedFile[]) {
    this.syncParticipant();
    this.manifest = new Set(files.map(keyOf));
    for (const [key, file] of this.memory) {
      if (!this.manifest.has(key)) {
        this.memory.delete(key);
        this.bytes -= file.size;
      }
    }
    this.storage.pruneReceived(files);
  }

  /** The caller must have verified these bytes before handing them to the cache. */
  async remember(meta: SharedFile, file: File) {
    this.syncParticipant();
    if (!this.eligible(meta) || file.size !== meta.size || file.size > MAX_FILE_BYTES) return;
    this.retain(meta, file);
    await this.storage.cacheReceived(meta, file);
  }

  load(meta: SharedFile, assertCurrent: () => void): File | undefined | Promise<File | undefined> {
    this.syncParticipant();
    const revision = this.revision;
    const current = () => {
      assertCurrent();
      this.syncParticipant();
      return revision === this.revision && this.eligible(meta);
    };
    if (!current()) return;
    const key = keyOf(meta), memory = this.memory.get(key);
    if (memory) {
      this.memory.delete(key);
      this.memory.set(key, memory);
      return this.named(meta, memory);
    }
    if (!this.storage.record) return;
    return this.loadDisk(meta, current);
  }

  private async loadDisk(meta: SharedFile, current: () => boolean): Promise<File | undefined> {
    const cached = await this.storage.receivedFile(meta);
    if (!current() || !cached) return;
    const checksum = await hashBlob(cached);
    if (!current()) return;
    if (cached.size !== meta.size || checksum !== meta.sha256) {
      await this.storage.dropReceived(meta.id);
      current();
      return;
    }
    this.retain(meta, cached);
    return this.named(meta, cached);
  }

  clear() {
    this.memory.clear();
    this.bytes = 0;
    this.manifest.clear();
    this.revision++;
  }

  private eligible(meta: SharedFile) {
    return !this.storage.record?.terminal && this.manifest.has(keyOf(meta));
  }

  private syncParticipant() {
    const participant = this.storage.record?.key;
    if (participant === this.participant) return;
    this.participant = participant;
    this.memory.clear();
    this.bytes = 0;
    this.revision++;
  }

  private retain(meta: SharedFile, file: File) {
    const key = keyOf(meta), previous = this.memory.get(key);
    if (previous) { this.memory.delete(key); this.bytes -= previous.size; }
    // Keep at most one file limit in RAM; the room's remaining cache stays on disk.
    while (this.bytes + file.size > MAX_FILE_BYTES && this.memory.size) {
      const [oldest, bytes] = this.memory.entries().next().value!;
      this.memory.delete(oldest);
      this.bytes -= bytes.size;
    }
    this.memory.set(key, file);
    this.bytes += file.size;
  }

  private named(meta: SharedFile, file: File) {
    return new File([file], meta.name, { type: meta.mime, lastModified: file.lastModified });
  }
}
