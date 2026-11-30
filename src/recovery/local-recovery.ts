import type { RecoveryIdentity, SharedFile } from '../../shared/protocol';
import { RecoveryStore, claimRecovery, readRecoveryPointer, recoveryKey, writeRecoveryPointer, type RecoveryIntent, type RecoveryRecord } from './store';

const terminalMarker = (key: string) => `nearby:ended:${key}`;
const cancelMarker = (key: string) => `nearby:cancelled:${key}`;
const RETENTION = 24 * 60 * 60 * 1000;
/** Serializes local recovery writes so terminal intent cannot be overtaken by old work. */
export class LocalRecovery {
  record?: RecoveryRecord;
  private store = new RecoveryStore();
  private writes: Promise<void> = Promise.resolve();
  private release?: () => void;
  private persistence?: Promise<boolean>;
  private ownershipEpoch = 0;
  private claiming?: { key: string; epoch: number; promise: Promise<void> };
  constructor(private warn: (message: string) => void) {}
  private enqueue(work: () => Promise<void>) {
    const job = this.writes.then(work);
    this.writes = job.catch(error => { this.warn(`Reload recovery unavailable: ${error instanceof Error ? error.message : 'browser storage failed'}`); });
    return this.writes;
  }
  async restore(): Promise<{ record: RecoveryRecord; artifacts: { meta: SharedFile; file: File }[] } | undefined> {
    const key = readRecoveryPointer();
    if (!key) { void this.store.cleanup().catch(() => {}); return; }
    const release = await claimRecovery(key);
    try {
      const ended = sessionStorage.getItem(terminalMarker(key));
      let record = ended ? JSON.parse(ended) as RecoveryRecord : await this.store.load(key);
      if (ended && (record?.key !== key || !record.terminal || !record.identity?.token)) throw new Error('Invalid local termination record.');
      if (record && sessionStorage.getItem(cancelMarker(key))) record = { ...record, intent: undefined };
      if (!record) { release(); writeRecoveryPointer(null); return; }
      this.release = release; this.record = record;
      let artifacts: { meta: SharedFile; file: File }[] = [];
      if (!record.terminal) {
        try { artifacts = await this.store.loadArtifacts(key); }
        catch { this.warn('Some cached files are unreadable. Add matching originals again after the room reconnects.'); }
      }
      return { record, artifacts };
    } catch (error) { release(); throw error; }
  }
  async claim(): Promise<void> {
    const key = this.record?.key;
    if (!key || this.release) return;
    const previous = this.claiming;
    if (previous) {
      try { await previous.promise; }
      catch (error) { if (previous.epoch === this.ownershipEpoch && previous.key === key) throw error; }
      if (this.record?.key === key) await this.claim();
      return;
    }
    const attempt = { key, epoch: this.ownershipEpoch, promise: Promise.resolve() };
    attempt.promise = claimRecovery(key).then(release => {
      if (this.record?.key === key && attempt.epoch === this.ownershipEpoch && !this.release) this.release = release;
      else release();
    }).finally(() => { if (this.claiming === attempt) this.claiming = undefined; });
    this.claiming = attempt;
    await attempt.promise;
  }
  releaseClaim() { this.ownershipEpoch++; this.release?.(); this.release = undefined; }
  accept(identity: RecoveryIdentity, manifest: SharedFile[]) {
    const key = recoveryKey(identity), previous = this.record?.key === key ? this.record : undefined;
    this.record = { ...previous, key, identity, manifest, expiresAt: Date.now() + RETENTION };
    const snapshot = structuredClone(this.record);
    return this.enqueue(async () => {
      await this.claim();
      await this.store.save(snapshot); writeRecoveryPointer(key);
      if (navigator.storage?.persist) {
        // Permission UI may remain unanswered indefinitely; it must not block IDB writes.
        this.persistence ??= Promise.resolve().then(() => navigator.storage.persist()).catch(() => false);
        void this.persistence.then(granted => {
          if (!granted && this.record?.key === key && !this.record.terminal) this.warn('Recovery files are stored on this device. The browser may clear them when storage is low.');
        });
      }
    });
  }
  update(intent: RecoveryIntent | undefined, manifest?: SharedFile[]) {
    if (!this.record || this.record.terminal) return Promise.resolve();
    const intentChanged = this.record.intent !== intent;
    this.record = { ...this.record, intent, manifest: manifest ?? this.record.manifest, expiresAt: Date.now() + RETENTION };
    const snapshot = structuredClone(this.record);
    try { if (intentChanged || !intent) sessionStorage.setItem(cancelMarker(snapshot.key), '1'); } catch { this.warn('Cannot preserve cancellation across a reload in this browser.'); }
    return this.enqueue(async () => {
      await this.store.save(snapshot);
      if (snapshot.intent && this.record?.intent === intent && !this.record?.terminal) sessionStorage.removeItem(cancelMarker(snapshot.key));
    });
  }
  artifact(meta: SharedFile, file: File, manifest: SharedFile[]) {
    if (!this.record || this.record.terminal) return Promise.resolve();
    const key = this.record.key;
    this.record = { ...this.record, manifest, expiresAt: Date.now() + RETENTION };
    const snapshot = structuredClone(this.record);
    return this.enqueue(async () => { await this.store.save(snapshot); await this.store.putArtifact(key, meta, file); });
  }
  async receivedFile(meta: SharedFile): Promise<File | undefined> {
    await this.writes;
    const record = this.record;
    if (!record || record.terminal) return;
    try {
      const cached = await this.store.getArtifact(record.key, meta.id);
      if (this.record?.key !== record.key || this.record.terminal || !cached || cached.meta.sha256 !== meta.sha256 || cached.meta.size !== meta.size) return;
      return new File([cached.file], meta.name, { type: meta.mime, lastModified: cached.file.lastModified });
    } catch { await this.dropReceived(meta.id); return; }
  }
  cacheReceived(meta: SharedFile, file: File) {
    const record = this.record;
    if (!record || record.terminal) return Promise.resolve();
    return this.enqueue(async () => {
      if (this.record?.key !== record.key || this.record.terminal) return;
      await this.claim();
      if (this.record?.key !== record.key || this.record.terminal) return;
      await this.store.putArtifact(record.key, meta, new File([file], meta.name, { type: meta.mime, lastModified: file.lastModified }));
    });
  }
  pruneReceived(files: SharedFile[]) {
    const record = this.record;
    if (!record || record.terminal) return;
    void this.enqueue(async () => { if (this.record?.key === record.key && !this.record.terminal) await this.store.pruneArtifacts(record.key, [...files, ...(this.record.manifest ?? [])]); });
  }
  dropReceived(id: string) {
    const record = this.record;
    if (!record) return Promise.resolve();
    return this.enqueue(async () => { if (this.record?.key === record.key && !this.record.terminal) await this.store.removeArtifact(record.key, id); });
  }
  terminate() {
    if (!this.record) return Promise.resolve();
    this.record = { ...this.record, terminal: true, intent: undefined, manifest: undefined, expiresAt: Date.now() + RETENTION };
    const snapshot = structuredClone(this.record);
    try {
      sessionStorage.setItem(terminalMarker(snapshot.key), JSON.stringify(snapshot)); writeRecoveryPointer(snapshot.key);
    } catch {
      try { writeRecoveryPointer(null); } catch {}
      this.warn('Room ended locally. Keep this tab open until server confirmation; local recovery storage is unavailable.');
    }
    return this.enqueue(async () => { await this.store.save(snapshot); await this.store.clearArtifacts(snapshot.key); });
  }
  async forget() {
    const record = this.record, release = this.release; this.ownershipEpoch++; this.record = undefined; this.release = undefined;
    await this.enqueue(async () => { if (record) await this.store.remove(record.key); });
    try {
      if (record) { sessionStorage.removeItem(terminalMarker(record.key)); sessionStorage.removeItem(cancelMarker(record.key)); }
      if (readRecoveryPointer() === record?.key) writeRecoveryPointer(null);
    } catch { /* The room credential has already been revoked. */ }
    release?.();
  }
}
export type { RecoveryIntent } from './store';
