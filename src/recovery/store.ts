import { z } from 'zod';
import { fileSchema, MAX_FILES, MAX_ROOM_BYTES, type SharedFile } from '../../shared/protocol';
import type { RecoveryIdentity } from '../../shared/protocol';

export type RecoveryIntent = { kind: 'single'; file: SharedFile } | { kind: 'batch'; files: SharedFile[] };
export type RecoveryRecord = {
  key: string;
  identity: RecoveryIdentity;
  expiresAt: number;
  intent?: RecoveryIntent;
  manifest?: SharedFile[];
  terminal?: boolean;
};

const namespace = 'nearby-room-recovery-v1';
const pointerName = `${namespace}:pointer`;
const identitySchema = z.object({
  roomId: z.string().min(1).max(100), participantId: z.string().min(1).max(100),
  token: z.string().min(1).max(256), role: z.enum(['sender', 'receiver']),
  name: z.string().min(1).max(40), invite: z.string().min(1).max(100).optional(),
});
const filesSchema = z.array(fileSchema).max(MAX_FILES).superRefine((files, context) => {
  if (files.reduce((total, file) => total + file.size, 0) > MAX_ROOM_BYTES)
    context.addIssue({ code: 'custom', message: 'Recovery files exceed the 500 MB room limit.' });
  if (new Set(files.map(file => file.id)).size !== files.length)
    context.addIssue({ code: 'custom', message: 'Recovery file IDs must be unique.' });
});
const recordSchema = z.object({
  key: z.string().min(1).max(201), identity: identitySchema, expiresAt: z.number().finite().nonnegative(),
  manifest: filesSchema.optional(), terminal: z.boolean().optional(),
  intent: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('single'), file: fileSchema }),
    z.object({ kind: z.literal('batch'), files: filesSchema }),
  ]).optional(),
}).superRefine((record, context) => {
  if (record.key !== recoveryKey(record.identity))
    context.addIssue({ code: 'custom', message: 'Recovery key does not match its participant.' });
  if (record.terminal && (record.intent || record.manifest))
    context.addIssue({ code: 'custom', message: 'Terminated recovery cannot retain download intent or manifest.' });
});

type StoredArtifact = { key: string; id: string; meta: SharedFile; blob: Blob; name: string; mime: string; lastModified: number };
export const recoveryKey = (identity: Pick<RecoveryIdentity, 'roomId' | 'participantId'>): string => `${identity.roomId}:${identity.participantId}`;

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error ?? new Error('Recovery storage request failed.'));
  });
}

async function openDatabase(): Promise<IDBDatabase> {
  if (!globalThis.indexedDB) throw new Error('Browser recovery storage is unavailable.');
  const operation = indexedDB.open(namespace, 1);
  operation.onupgradeneeded = () => {
    const database = operation.result;
    database.createObjectStore('records', { keyPath: 'key' });
    const artifacts = database.createObjectStore('artifacts', { keyPath: ['key', 'id'] });
    artifacts.createIndex('key', 'key');
  };
  return request(operation);
}

async function transaction<T>(mode: IDBTransactionMode, run: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const database = await openDatabase();
  try {
    const tx = database.transaction(['records', 'artifacts'], mode);
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Recovery storage transaction aborted.'));
      tx.onerror = () => { /* The abort event reports the transaction failure. */ };
    });
    // Attach immediately: request failures can abort before the caller reaches this await.
    void finished.catch(() => {});
    try {
      const result = await run(tx);
      await finished;
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* It may already have aborted or completed. */ }
      await finished.catch(() => {});
      throw error;
    }
  } finally { database.close(); }
}

function parseRecord(value: unknown): RecoveryRecord { return recordSchema.parse(value); }
function sameArtifact(left: SharedFile, right: SharedFile): boolean {
  return left.id === right.id && left.name === right.name && left.mime === right.mime && left.size === right.size
    && left.sha256 === right.sha256 && left.originalId === right.originalId;
}
async function deleteArtifacts(tx: IDBTransaction, key: string): Promise<void> {
  const store = tx.objectStore('artifacts');
  const keys = await request(store.index('key').getAllKeys(IDBKeyRange.only(key)));
  await Promise.all(keys.map(artifactKey => request(store.delete(artifactKey))));
}

export class RecoveryStore {
  async save(record: RecoveryRecord): Promise<void> {
    const valid = parseRecord(record);
    await transaction('readwrite', async tx => { await request(tx.objectStore('records').put(valid)); });
  }

  async load(key: string): Promise<RecoveryRecord | undefined> {
    return transaction('readonly', async tx => {
      const value: unknown = await request(tx.objectStore('records').get(key));
      return value === undefined ? undefined : parseRecord(value);
    });
  }

  async putArtifact(key: string, metadata: SharedFile, file: File): Promise<void> {
    const meta = fileSchema.parse(metadata);
    if (!(file instanceof File) || meta.size !== file.size || meta.name !== file.name || meta.mime !== file.type
      || !Number.isFinite(file.lastModified)) throw new Error('Recovery artifact does not match its file metadata.');
    await transaction('readwrite', async tx => {
      const record = parseRecord(await request(tx.objectStore('records').get(key)));
      if (record.terminal) throw new Error('Cannot cache files for a terminated recovery.');
      const store = tx.objectStore('artifacts');
      const existing = await request<StoredArtifact[]>(store.index('key').getAll(IDBKeyRange.only(key)));
      const previous = existing.find(artifact => artifact.id === meta.id);
      if (previous && !sameArtifact(fileSchema.parse(previous.meta), meta))
        throw new Error('Recovery artifact ID already belongs to different file contents.');
      const files = existing.filter(artifact => artifact.id !== meta.id).map(artifact => fileSchema.parse(artifact.meta));
      filesSchema.parse([...files, meta]);
      await request(store.put({ key, id: meta.id, meta, blob: file, name: file.name, mime: file.type, lastModified: file.lastModified } satisfies StoredArtifact));
    });
  }

  async loadArtifacts(key: string): Promise<{ meta: SharedFile; file: File }[]> {
    return transaction('readonly', async tx => {
      const artifacts = await request<StoredArtifact[]>(tx.objectStore('artifacts').index('key').getAll(IDBKeyRange.only(key)));
      filesSchema.parse(artifacts.map(artifact => artifact.meta));
      return artifacts.map(artifact => {
        const meta = fileSchema.parse(artifact.meta);
        if (!(artifact.blob instanceof Blob) || artifact.blob.size !== meta.size || artifact.blob.type !== meta.mime || artifact.name !== meta.name
          || artifact.mime !== meta.mime || !Number.isFinite(artifact.lastModified))
          throw new Error('Stored recovery artifact is invalid.');
        const file = new File([artifact.blob], artifact.name, { type: artifact.mime, lastModified: artifact.lastModified });
        return { meta, file };
      });
    });
  }

  async getArtifact(key: string, id: string): Promise<{ meta: SharedFile; file: File } | undefined> {
    return transaction('readonly', async tx => {
      const artifact = await request<StoredArtifact | undefined>(tx.objectStore('artifacts').get([key, id]));
      if (!artifact) return;
      const meta = fileSchema.parse(artifact.meta);
      if (!(artifact.blob instanceof Blob) || artifact.blob.size !== meta.size || artifact.blob.type !== meta.mime || artifact.name !== meta.name || artifact.mime !== meta.mime || !Number.isFinite(artifact.lastModified))
        throw new Error('Stored preview artifact is invalid.');
      return { meta, file: new File([artifact.blob], meta.name, { type: meta.mime, lastModified: artifact.lastModified }) };
    });
  }
  async pruneArtifacts(key: string, files: SharedFile[]): Promise<void> {
    const allowed = new Map(files.map(file => [file.id, file]));
    await transaction('readwrite', async tx => {
      const store = tx.objectStore('artifacts');
      const artifacts = await request<StoredArtifact[]>(store.index('key').getAll(IDBKeyRange.only(key)));
      for (const artifact of artifacts) {
        const current = allowed.get(artifact.id);
        if (!current || current.sha256 !== artifact.meta?.sha256 || current.size !== artifact.meta?.size) await request(store.delete([key, artifact.id]));
      }
    });
  }
  async removeArtifact(key: string, id: string): Promise<void> {
    await transaction('readwrite', tx => request(tx.objectStore('artifacts').delete([key, id])));
  }

  async clearArtifacts(key: string): Promise<void> {
    await transaction('readwrite', tx => deleteArtifacts(tx, key));
  }

  async remove(key: string): Promise<void> {
    await transaction('readwrite', async tx => {
      await request(tx.objectStore('records').delete(key));
      await deleteArtifacts(tx, key);
    });
  }

  async cleanup(now = Date.now()): Promise<void> {
    // Without locks, ownership cannot be established safely. Keep other tabs' data.
    if (!navigator.locks) return;
    const records = await transaction('readonly', tx => request<RecoveryRecord[]>(tx.objectStore('records').getAll()));
    for (const record of records) {
      if (!record || typeof record.key !== 'string' || !Number.isFinite(record.expiresAt) || record.expiresAt > now) continue;
      await navigator.locks.request(lockName(record.key), { mode: 'exclusive', ifAvailable: true }, async lock => {
        if (!lock) return;
        await transaction('readwrite', async tx => {
          const current = await request<RecoveryRecord | undefined>(tx.objectStore('records').get(record.key));
          if (!current || current.expiresAt > now) return;
          await request(tx.objectStore('records').delete(record.key));
          await deleteArtifacts(tx, record.key);
        });
      });
    }
  }
}

export function readRecoveryPointer(): string | null { return sessionStorage.getItem(pointerName); }
export function writeRecoveryPointer(key: string | null): void {
  if (key === null) sessionStorage.removeItem(pointerName);
  else sessionStorage.setItem(pointerName, key);
}
const lockName = (key: string): string => `${namespace}:participant:${key}`;
export async function claimRecovery(key: string): Promise<() => void> {
  if (!navigator.locks) throw new Error('Room recovery requires browser tab ownership support. Current sharing can continue.');
  return new Promise((resolve, reject) => {
    void navigator.locks.request(lockName(key), { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (!lock) { reject(new Error('This room is already open in another tab.')); return; }
      await new Promise<void>(release => {
        let released = false;
        resolve(() => { if (!released) { released = true; release(); } });
      });
    }).catch(reject);
  });
}
