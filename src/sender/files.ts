import { MAX_FILE_BYTES, MAX_FILES, MAX_ROOM_BYTES, type SharedFile } from '../../shared/protocol';
import type { LocalRecovery } from '../recovery/local-recovery';
import type { SessionState } from '../session/state';
import { hashBlob } from '../transfer/files';
import { convertImage } from '../media/images/convert';
import { createMp4Copy } from '../media/video/remux';
import { outputName, type OutputFormat } from '../media/images/images';

type Artifact = { file: File; meta: SharedFile };
type SenderState = Pick<SessionState,
  'selfId' | 'role' | 'phase' | 'busy' | 'files' | 'missingFiles' | 'storageWarning' | 'error' | 'mp4Copy' | 'recoveryStatus'>;
type Host = {
  state(): SenderState;
  generation(): number;
  emit(): void;
  publish(): void;
  error(error: unknown): void;
};

/** Owns source availability, explicit conversion jobs, and verified restoration. */
export class SenderFiles {
  private artifacts = new Map<string, Artifact>();
  private conversion?: AbortController;

  constructor(private host: Host, private recovery: LocalRecovery) {}
  private get state() { return this.host.state(); }
  private get generation() { return this.host.generation(); }

  async restore(expected: SharedFile[], artifacts: Artifact[], current: () => boolean) {
    this.state.busy = true; this.state.recoveryStatus = 'Restoring files…'; this.artifacts.clear(); this.host.emit();
    const cached = new Map(artifacts.map(artifact => [artifact.meta.id, artifact]));
    const missing: SharedFile[] = [];
    for (const meta of expected) {
      const artifact = cached.get(meta.id);
      const matches = artifact && artifact.file.size === meta.size && await hashBlob(artifact.file) === meta.sha256;
      if (!current()) return;
      if (matches && artifact) this.artifacts.set(meta.id, { file: artifact.file, meta });
      else missing.push(meta);
    }
    this.state.files = [...this.artifacts.values()].map(artifact => artifact.meta); this.state.missingFiles = missing;
    if (missing.length) this.state.storageWarning = 'Some recovery files are missing or damaged. Add the matching originals again to restore them.';
  }

  private cacheArtifact(meta: SharedFile, file: File) {
    const manifest = new Map([...this.manifest(), ...(this.state.missingFiles ?? []), meta].map(entry => [entry.id, entry]));
    return this.recovery.artifact(meta, new File([file], meta.name, { type: meta.mime, lastModified: file.lastModified }), [...manifest.values()]);
  }
  async addFiles(files: File[]) {
    if (this.state.role === 'none' || this.state.busy || this.state.phase !== 'active') return;
    const generation = this.generation;
    this.state.busy = true; this.state.error = ''; this.host.emit();
    try {
      for (const file of files) {
        if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name}: exceeds the 100 MB file limit.`);
        if (this.state.files.length >= MAX_FILES || this.state.files.reduce((n, f) => n + f.size, 0) + file.size > MAX_ROOM_BYTES) throw new Error('Room limit reached: 500 MB or 200 files.');
        const checksum = await hashBlob(file);
        const missing = this.state.missingFiles?.find(meta => meta.size === file.size && meta.sha256 === checksum);
        const meta: SharedFile = missing ?? { sourceId: this.state.selfId, id: crypto.randomUUID(), name: file.name.slice(0, 240) || 'file', size: file.size, mime: file.type.slice(0, 120), sha256: checksum };
        if (generation !== this.generation) return;
        await this.cacheArtifact(meta, file);
        if (generation !== this.generation) return;
        this.state.missingFiles = this.state.missingFiles?.filter(entry => entry.id !== meta.id);
        if (!this.state.missingFiles?.length && this.state.storageWarning?.includes('matching originals')) this.state.storageWarning = undefined;
        this.artifacts.set(meta.id, { file, meta }); this.state.files.push(meta); this.host.publish(); this.host.emit();
      }
    } catch (e) { if (generation === this.generation) this.host.error(e); }
    finally { if (generation === this.generation) { this.state.busy = false; this.host.emit(); } }
  }
  async convert(fileIds: string[], format: OutputFormat) {
    if (this.state.busy || this.state.role === 'none' || this.state.phase !== 'active') return;
    const generation = this.generation;
    this.state.busy = true; this.state.error = ''; this.conversion = new AbortController(); this.host.emit();
    try {
      for (const id of fileIds) {
        const artifact = this.artifacts.get(id); if (!artifact) continue;
        if (this.state.files.some(f => f.originalId === id && f.mime === `image/${format}`)) continue;
        const blob = await convertImage(artifact.file, format, this.conversion.signal);
        if (generation !== this.generation) return;
        if (this.state.files.length >= MAX_FILES || this.state.files.reduce((n, f) => n + f.size, 0) + blob.size > MAX_ROOM_BYTES) throw new Error('Converted image exceeds the room limit. Original is still available.');
        const file = new File([blob], outputName(artifact.file.name, format), { type: blob.type });
        const meta: SharedFile = { sourceId: this.state.selfId, id: crypto.randomUUID(), name: file.name, size: file.size, mime: file.type, sha256: await hashBlob(file), originalId: id };
        if (generation !== this.generation) return;
        await this.cacheArtifact(meta, file);
        if (generation !== this.generation) return;
        this.state.missingFiles = this.state.missingFiles?.filter(entry => entry.id !== meta.id);
        if (!this.state.missingFiles?.length && this.state.storageWarning?.includes('matching originals')) this.state.storageWarning = undefined;
        this.artifacts.set(meta.id, { file, meta }); this.state.files.push(meta); this.host.publish(); this.host.emit();
      }
    } catch (e) { if (generation === this.generation) this.host.error(e); }
    finally { if (generation === this.generation) { this.conversion = undefined; this.state.busy = false; this.host.emit(); } }
  }
  async makeMp4Copy(fileId: string) {
    if (this.state.busy || this.state.role === 'none' || this.state.phase !== 'active') return;
    const artifact = this.artifacts.get(fileId);
    if (!artifact || artifact.meta.originalId || !/\.mov$/i.test(artifact.file.name)) return;
    if (this.state.files.some(file => file.originalId === fileId && file.mime === 'video/mp4')) return;
    if (this.state.files.length >= MAX_FILES) return this.host.error('Room file limit reached. Original remains available.');
    const generation = this.generation, controller = new AbortController();
    this.conversion = controller; this.state.busy = true; this.state.error = '';
    this.state.mp4Copy = { fileId, progress: 0 }; this.host.emit();
    try {
      const blob = await createMp4Copy(artifact.file, controller.signal, progress => {
        if (generation === this.generation && this.state.mp4Copy && progress - this.state.mp4Copy.progress >= 0.01) {
          this.state.mp4Copy.progress = progress; this.host.emit();
        }
      });
      if (generation !== this.generation || controller.signal.aborted) return;
      if (blob.size > MAX_FILE_BYTES || this.state.files.reduce((sum, file) => sum + file.size, 0) + blob.size > MAX_ROOM_BYTES)
        throw new Error('MP4 copy exceeds the file or room limit. Original remains available.');
      const name = artifact.meta.name.replace(/\.mov$/i, '').slice(0, 236) + '.mp4';
      const file = new File([blob], name, { type: 'video/mp4' });
      const meta: SharedFile = { sourceId: this.state.selfId, id: crypto.randomUUID(), name, size: file.size, mime: file.type, sha256: await hashBlob(file), originalId: fileId };
      if (generation !== this.generation || controller.signal.aborted) return;
      await this.cacheArtifact(meta, file);
      if (generation !== this.generation || controller.signal.aborted) return;
      this.artifacts.set(meta.id, { file, meta }); this.state.files.push(meta);
      this.host.publish(); this.host.emit();
    } catch (error) { if (generation === this.generation) this.host.error(error); }
    finally {
      if (generation === this.generation) {
        this.conversion = undefined; this.state.busy = false; this.state.mp4Copy = undefined; this.host.emit();
      }
    }
  }
  cancelConversion() { this.conversion?.abort(); }
  manifest(): SharedFile[] { return this.state.files.filter(file => this.artifacts.has(file.id) && (!file.sourceId || file.sourceId === this.state.selfId)); }
  get(fileId: string) { return this.artifacts.get(fileId); }
  getFile(fileId: string): File | undefined { return this.artifacts.get(fileId)?.file; }
  clear() { this.conversion?.abort(); this.conversion = undefined; this.artifacts.clear(); }
}
