import type { SharedFile, TransferControl } from '../../shared/protocol';
import type { LocalRecovery, RecoveryIntent } from '../recovery/local-recovery';
import type { SessionState, Transfer } from '../session/state';
import { ReceiverBuffer } from '../transfer/files';
import { createDownloadArchive, type DownloadArchive } from '../transfer/zip';
import { VerifiedOriginalCache } from './verified-originals';

/** A live file channel; token identifies the exact peer connection generation. */
export type ReceiverConnection = {
  peerId: string;
  token: object;
  send(message: TransferControl): void;
};

type ReceiverState = Pick<SessionState, 'selfId' | 'role' | 'files' | 'batch' | 'error' | 'pendingDownload'>;
type Host = {
  state(): ReceiverState;
  connection(file?: SharedFile): ReceiverConnection | undefined;
  emit(): void;
  publish(transfer: Transfer): void;
  progress(transfer: Transfer, bytes: number): void;
  stalled(peerId: string): void;
};
type ViewerWaiter = {
  token: string;
  resolve(file: File): void;
  reject(error: Error): void;
  release(): void;
};
type Receiving = {
  connection: ReceiverConnection;
  transfer: Transfer;
  file: SharedFile;
  viewer?: ViewerWaiter;
  buffer?: ReceiverBuffer;
  timer?: ReturnType<typeof setTimeout>;
};
type ReadyFile = { file: SharedFile; blob: Blob; transfer: Transfer };
type BatchJob = { files: SharedFile[]; archive?: DownloadArchive; controller: AbortController };

/** Owns the receiver's exclusive file slot, authorized retries, and completed saves. */
export class ReceiverDownloads {
  private receiving?: Receiving;
  private readyFile?: ReadyFile;
  private batchJob?: BatchJob;
  private viewerReservation?: { token: string; release(): void };
  private pendingStart = false;
  private retryingIntent?: object;
  private authorized?: RecoveryIntent;
  private revision = 0;
  private cache: VerifiedOriginalCache;

  constructor(private host: Host, private recovery: LocalRecovery) {
    this.cache = new VerifiedOriginalCache(recovery);
  }

  private get state() { return this.host.state(); }
  get intent() { return this.authorized; }

  restoreIntent(intent?: RecoveryIntent) {
    this.authorized = intent;
    this.state.pendingDownload = Boolean(intent);
  }

  setManifest(files: SharedFile[]) { this.cache.setManifest(files); }

  private remoteFiles() { return this.state.files.filter(file => !this.state.selfId || file.sourceId !== this.state.selfId); }

  canDownload(file?: SharedFile) {
    const connected = file ? this.host.connection(file) : this.remoteFiles().some(file => this.host.connection(file));
    return Boolean(connected) && !this.receiving && !this.readyFile &&
      !this.pendingStart && !this.viewerReservation &&
      !['preparing', 'ready'].includes(this.state.batch?.phase ?? '');
  }

  canDownloadAll() {
    return this.remoteFiles().length > 0 && this.canDownload() && this.remoteFiles().every(file => this.host.connection(file));
  }

  async loadViewerFile(fileId: string, signal: AbortSignal, expectedSha: string, expectedSource?: string): Promise<File> {
    signal.throwIfAborted();
    const file = this.state.files.find(file => file.id === fileId);
    if (!file || file.sha256 !== expectedSha || (expectedSource !== undefined && file.sourceId !== expectedSource)) throw new Error('File changed. Close this preview and open the file again.');
    if (this.viewerReservation) throw new Error('Close the current preview before loading another file.');
    if (this.state.batch?.phase === 'preparing') throw new Error('Wait for Download all to finish, or cancel it before loading a full preview.');
    const ready = this.readyFile;
    const reuseReady = ready?.file.id === fileId && ready.file.sha256 === expectedSha && ready.file.size === file.size;
    if (this.receiving || this.pendingStart || (ready && !reuseReady)) throw new Error('Finish or cancel the current file transfer before loading this preview.');

    const token = crypto.randomUUID(), revision = this.revision;
    const release = () => {
      signal.removeEventListener('abort', abort);
      if (this.viewerReservation?.token === token) this.viewerReservation = undefined;
    };
    const abort = () => {
      if (this.viewerReservation?.token !== token) return;
      release();
      if (this.receiving?.viewer?.token === token) this.fail('Preview cancelled.');
      this.host.emit();
    };
    const current = () => {
      signal.throwIfAborted();
      if (revision !== this.revision || !this.matches(file))
        throw new Error('File changed. Close this preview and open the file again.');
    };
    this.viewerReservation = { token, release };
    signal.addEventListener('abort', abort, { once: true });
    this.host.emit();
    try {
      current();
      // A prepared manual download remains owned by its Save/Discard action.
      if (reuseReady && ready) {
        const cached = new File([ready.blob], file.name, { type: file.mime });
        await this.cache.remember(file, cached);
        current();
        return cached;
      }
      const result = this.cache.load(file, current);
      const cached = result instanceof Promise ? await result : result;
      current();
      if (cached) return cached;
      if (!this.host.connection(file)) throw new Error('Connect to the sender before loading this preview.');
      return await new Promise<File>((resolve, reject) => this.requestFile(file, { token, resolve, reject, release }));
    } catch (error) {
      release(); this.host.emit(); throw error;
    }
  }

  download(fileId: string) {
    const file = this.state.files.find(file => file.id === fileId);
    if (!file || !this.canDownload(file)) return;
    const intent: RecoveryIntent = { kind: 'single', file: { ...file } };
    if (!this.recovery.record) { this.authorized = intent; this.requestFile(file); return; }
    const revision = this.revision;
    this.pendingStart = true; this.host.emit();
    void this.rememberIntent(intent).then(() => {
      if (revision !== this.revision || this.authorized !== intent) return;
      this.pendingStart = false;
      if (this.canDownload()) this.requestFile(file);
      this.host.emit();
    });
  }

  async downloadAll() {
    if (!this.canDownloadAll()) return;
    const intent: RecoveryIntent = { kind: 'batch', files: this.remoteFiles().map(file => ({ ...file })) };
    const revision = this.revision;
    this.pendingStart = true;
    await this.rememberIntent(intent);
    if (revision !== this.revision || this.authorized !== intent) return;
    this.pendingStart = false;
    if (this.canDownload()) await this.prepareBatch(intent.files);
  }

  async retry() {
    const intent = this.authorized;
    if (!intent || this.retryingIntent || !this.canDownload()) return;
    const files = intent.kind === 'single' ? [intent.file] : intent.files;
    if (!files.every(file => this.host.connection(file))) return;
    if (files.some(file => !this.matches(file))) {
      await this.rememberIntent();
      this.state.error = 'A requested file is missing or changed. Choose downloads again.';
      this.host.emit(); return;
    }
    const attempt = {};
    this.retryingIntent = attempt;
    try {
      if (intent.kind === 'single') this.requestFile(intent.file);
      else await this.prepareBatch(intent.files);
    } catch (error) {
      this.state.error = error instanceof Error ? error.message : String(error);
      this.host.emit();
    } finally {
      if (this.retryingIntent === attempt) this.retryingIntent = undefined;
    }
  }

  receiveChunk(token: object, bytes: ArrayBuffer) {
    const receiving = this.receiving;
    if (receiving?.connection.token !== token || !receiving.buffer) return;
    receiving.buffer.append(bytes);
    this.touch(receiving);
    this.host.progress(receiving.transfer, receiving.buffer.received);
  }

  async onControl(token: object, message: TransferControl) {
    const receiving = this.receiving;
    if (!receiving || receiving.connection.token !== token || receiving.transfer.id !== message.transferId) return;
    if (message.type === 'begin') {
      if (receiving.transfer.phase !== 'requesting') return;
      if (receiving.file.id !== message.fileId) throw new Error('Unexpected file response.');
      receiving.buffer = new ReceiverBuffer(receiving.file.size, receiving.file.sha256);
      receiving.transfer.phase = 'receiving';
      this.touch(receiving); this.host.publish(receiving.transfer); return;
    }
    if (message.type === 'end') {
      if (receiving.transfer.phase !== 'receiving' || !receiving.buffer) return;
      clearTimeout(receiving.timer);
      receiving.transfer.phase = 'verifying'; this.host.publish(receiving.transfer);
      const buffer = receiving.buffer;
      receiving.buffer = undefined;
      const blob = await buffer.finish(receiving.file.mime);
      if (this.receiving !== receiving) return;
      buffer.clear();
      if (receiving.viewer) {
        const viewer = receiving.viewer, file = receiving.file;
        if (this.viewerReservation?.token !== viewer.token) return;
        const verified = new File([blob], file.name, { type: file.mime });
        await this.cache.remember(file, verified);
        if (this.receiving !== receiving || this.viewerReservation?.token !== viewer.token) return;
        this.receiving = undefined; receiving.transfer.phase = 'complete';
        receiving.connection.send({ type: 'complete', transferId: message.transferId });
        viewer.resolve(verified); this.host.publish(receiving.transfer); return;
      }
      if (this.batchJob && this.state.batch?.phase === 'preparing') {
        receiving.connection.send({ type: 'complete', transferId: message.transferId });
        await this.appendBatchFile(this.batchJob, receiving, blob); return;
      }
      receiving.transfer.phase = 'ready'; receiving.transfer.url = URL.createObjectURL(blob);
      this.readyFile = { file: receiving.file, blob, transfer: receiving.transfer };
      this.receiving = undefined;
      receiving.connection.send({ type: 'complete', transferId: message.transferId });
      this.host.publish(receiving.transfer); return;
    }
    if (message.type === 'cancel' || message.type === 'failure')
      this.fail(message.type === 'cancel' ? 'Transfer cancelled.' : message.message, false);
  }

  failCurrent(token: object, transferId: string, message: string) {
    if (this.receiving?.connection.token === token && this.receiving.transfer.id === transferId) this.fail(message);
  }

  save(peerId: string, discard = false) {
    const ready = this.readyFile;
    if (ready?.transfer.peerId !== peerId || !ready.transfer.url) return;
    const url = ready.transfer.url;
    if (!discard) this.saveUrl(url, ready.file.name);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ready.transfer.url = undefined;
    ready.transfer.phase = discard ? 'cancelled' : 'complete';
    this.readyFile = undefined;
    void this.rememberIntent(); this.host.publish(ready.transfer);
  }

  saveDownloadAll() {
    const batch = this.state.batch;
    if (batch?.phase !== 'ready' || !batch.url) return;
    this.saveUrl(batch.url, 'nearby-files.zip');
    batch.saved = true; void this.rememberIntent(); this.host.emit();
  }

  cancelDownloadAll() { this.stopBatch('Download all cancelled.', false); }
  dismissDownloadAll() {
    this.stopBatch('Download all cancelled.', false);
    this.state.batch = undefined; this.host.emit();
  }

  cancelPendingDownload() {
    if (this.readyFile) this.save(this.readyFile.transfer.peerId, true);
    else if (this.batchJob) this.cancelDownloadAll();
    else this.cancel();
  }

  cancel() {
    void this.rememberIntent(); this.pendingStart = false;
    this.fail('Transfer cancelled.');
  }

  /** An interrupted transport preserves authorization; explicit failures clear it. */
  failFrom(token: object, message: string, notify = true) {
    if (this.receiving?.connection.token === token) this.fail(message, notify);
  }

  disconnect(token: object, recoverable: boolean, peerId?: string) {
    const affectsBatch = this.batchJob?.files.some(file => !file.sourceId || file.sourceId === peerId);
    if (this.receiving && this.receiving.connection.token !== token && !affectsBatch) return;
    if (!this.receiving && !this.batchJob) return;
    if (!this.receiving && peerId && !affectsBatch) return;
    this.retryingIntent = undefined;
    // A different source may still be sending this ZIP's current file. Cancel it
    // over its healthy channel before restarting the authorized snapshot.
    const notifyCurrentSource = Boolean(this.receiving && this.receiving.connection.token !== token);
    this.fail('Connection closed.', notifyCurrentSource, recoverable);
  }

  fail(message: string, notify = true, preserveIntent = false) {
    if (this.batchJob && this.state.batch?.phase === 'preparing') {
      this.stopBatch(message, message !== 'Transfer cancelled.', notify, preserveIntent); return;
    }
    const receiving = this.receiving;
    if (!receiving) return;
    if (!preserveIntent && !receiving.viewer) void this.rememberIntent();
    if (notify) receiving.connection.send({ type: 'cancel', transferId: receiving.transfer.id });
    clearTimeout(receiving.timer); receiving.buffer?.clear();
    if (receiving.viewer) {
      receiving.viewer.release(); receiving.viewer.reject(new Error(message));
    }
    receiving.transfer.phase = message === 'Transfer cancelled.' ? 'cancelled' : 'error';
    receiving.transfer.message = message;
    this.receiving = undefined; this.host.publish(receiving.transfer);
  }

  shutdown() {
    this.revision++;
    if (this.batchJob) this.stopBatch('Room closed.', true, false);
    this.state.batch = undefined;
    this.viewerReservation?.release();
    this.fail('Connection closed.', false);
    if (this.readyFile?.transfer.url) URL.revokeObjectURL(this.readyFile.transfer.url);
    this.readyFile = undefined; this.pendingStart = false; this.retryingIntent = undefined;
    this.authorized = undefined; this.cache.clear();
  }

  private matches(file: SharedFile) {
    return this.state.files.some(current => current.id === file.id && current.sourceId === file.sourceId && current.sha256 === file.sha256 && current.size === file.size);
  }

  private rememberIntent(intent?: RecoveryIntent) {
    this.authorized = intent; this.state.pendingDownload = Boolean(intent); this.host.emit();
    return this.recovery.update(intent);
  }

  private requestFile(file: SharedFile, viewer?: ViewerWaiter) {
    const connection = this.host.connection(file);
    if (!connection || this.receiving) throw new Error('Connection unavailable. Rejoin and retry.');
    const transfer: Transfer = {
      id: crypto.randomUUID(), peerId: connection.peerId, fileId: file.id,
      bytes: 0, total: file.size, direction: 'receive', phase: 'requesting', ...(viewer ? { purpose: 'preview' as const } : {}),
    };
    const receiving: Receiving = { connection, transfer, file: { ...file }, viewer };
    this.receiving = receiving; this.touch(receiving);
    connection.send({ type: 'request', fileId: file.id, transferId: transfer.id });
    this.host.publish(transfer);
  }

  private touch(receiving: Receiving) {
    clearTimeout(receiving.timer);
    receiving.timer = setTimeout(() => {
      if (this.receiving !== receiving) return;
      if (this.recovery.record) this.host.stalled(receiving.connection.peerId);
      else this.fail('Transfer stalled. Please retry.');
    }, 30_000);
  }

  private async prepareBatch(files: SharedFile[]) {
    const job: BatchJob = { files, controller: new AbortController() };
    this.batchJob = job;
    this.state.batch = {
      phase: 'preparing', total: files.length, completed: 0, bytes: 0,
      totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    };
    this.state.error = ''; this.host.emit();
    try {
      const archive = await createDownloadArchive(this.state.batch.totalBytes);
      if (this.batchJob !== job || job.controller.signal.aborted) { await archive.dispose(); return; }
      job.archive = archive; this.requestFile(job.files[0]);
    } catch (error) {
      if (this.batchJob === job) this.stopBatch(error instanceof Error ? error.message : 'Could not prepare ZIP.', true);
    }
  }

  private async appendBatchFile(job: BatchJob, receiving: Receiving, blob: Blob) {
    try {
      if (!job.archive || job.files[this.state.batch!.completed]?.id !== receiving.file.id)
        throw new Error('Unexpected file in ZIP download.');
      await job.archive.add(receiving.file.name, blob, job.controller.signal);
      if (this.batchJob !== job || this.receiving !== receiving || job.controller.signal.aborted) return;
      receiving.transfer.phase = 'complete'; this.receiving = undefined;
      const batch = this.state.batch!;
      batch.completed++; batch.bytes += receiving.file.size; this.host.publish(receiving.transfer);
      if (batch.completed < job.files.length) this.requestFile(job.files[batch.completed]);
      else {
        const archive = await job.archive.finish();
        if (this.batchJob !== job || job.controller.signal.aborted) return;
        batch.url = URL.createObjectURL(archive); batch.phase = 'ready'; this.host.emit();
      }
    } catch (error) {
      if (this.batchJob === job) this.stopBatch(error instanceof Error ? error.message : 'ZIP preparation failed.', true);
    }
  }

  private stopBatch(message: string, error: boolean, notify = true, preserveIntent = false) {
    if (!preserveIntent) void this.rememberIntent();
    const job = this.batchJob; this.batchJob = undefined;
    job?.controller.abort();
    if (this.state.batch?.url) URL.revokeObjectURL(this.state.batch.url);
    if (this.state.batch) this.state.batch = {
      ...this.state.batch, phase: error ? 'error' : 'cancelled', url: undefined, message,
    };
    if (job) this.fail(error ? message : 'Transfer cancelled.', notify, preserveIntent);
    if (job?.archive) void job.archive.dispose().catch(() => {});
    this.host.emit();
  }

  private saveUrl(url: string, name: string) {
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = name;
    document.body.append(anchor); anchor.click(); anchor.remove();
  }
}
