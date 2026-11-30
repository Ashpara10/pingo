import type { SharedFile } from '../../../shared/protocol';
import { previewMessageSchema, type Preview } from '../../../shared/previews';
import type { SessionState } from '../../session/state';
import { createPreview, validateImagePreview } from './previews';

type PreviewLink = { peerId?: string; channel: RTCDataChannel; pending?: string; timer?: ReturnType<typeof setTimeout>; seen: Set<string> };
type PreviewState = Pick<SessionState, 'role' | 'files' | 'previews'>;
type Host = {
  state(): PreviewState;
  generation(): number;
  artifact(fileId: string): { file: File; meta: SharedFile } | undefined;
  emit(): void;
};
const previewKey = (file: Pick<SharedFile, 'id' | 'sha256'>) => JSON.stringify([file.id, file.sha256]);

/** Owns the optional thumbnail channel, checksum reconciliation, and bounded preparation queue. */
export class PreviewExchange {
  private links = new Map<object, PreviewLink>();
  private previewPromises = new Map<string, Promise<Preview>>();
  private previewWork: Promise<void> = Promise.resolve();
  private previewAbort = new AbortController();

  constructor(private host: Host) {}
  private get state() { return this.host.state(); }
  private get generation() { return this.host.generation(); }
  has(token: object) { return this.links.has(token); }
  unavailable(peerId?: string) { this.previewsUnavailable(undefined, peerId); }

  close(token: object) {
    const link = this.links.get(token);
    if (!link) return;
    this.links.delete(token); clearTimeout(link.timer);
    link.channel.onopen = null; link.channel.onmessage = null;
    link.channel.onclose = null; link.channel.onerror = null; link.channel.close();
  }

  reset() {
    for (const token of this.links.keys()) this.close(token);
    this.previewAbort.abort(); this.previewAbort = new AbortController();
    this.previewPromises.clear(); this.previewWork = Promise.resolve(); this.state.previews = {};
  }

  setManifest(files: SharedFile[]) {
    const old = new Map(this.state.files.map(file => [file.id, file.sha256]));
    const current = new Map(files.map(file => [file.id, file.sha256]));
    const allowed = new Set(files.map(previewKey));
    this.state.previews = Object.fromEntries(Object.entries(this.state.previews).filter(([id]) => current.has(id) && old.get(id) === current.get(id)));
    this.state.files = files;
    for (const link of this.links.values()) {
      link.seen = new Set([...link.seen].filter(key => allowed.has(key)));
      if (link.pending && !allowed.has(link.pending)) { clearTimeout(link.timer); link.pending = undefined; }
      if (link.channel?.readyState === 'closed') this.previewsUnavailable(link);
      else this.requestNextPreview(link);
    }
  }
  private previewsUnavailable(link?: PreviewLink, peerId = link?.peerId) {
    if (link) { clearTimeout(link.timer); link.pending = undefined; }
    if (this.state.role !== 'none') {
      for (const file of this.state.files) if (!this.host.artifact(file.id) && (!file.sourceId || file.sourceId === peerId) && !this.state.previews[file.id]) this.state.previews[file.id] = { kind: 'none' };
      this.host.emit();
    }
  }
  bind(token: object, channel: RTCDataChannel, peerId?: string) {
    if (this.links.has(token)) { channel.close(); return; }
    const link: PreviewLink = { peerId, channel, seen: new Set() };
    this.links.set(token, link);
    channel.onopen = () => this.requestNextPreview(link);
    channel.onclose = () => this.previewsUnavailable(link);
    channel.onerror = () => { this.previewsUnavailable(link); channel.close(); };
    channel.onmessage = event => {
      if (typeof event.data !== 'string' || event.data.length > 16_000) return;
      let input: unknown;
      try { input = JSON.parse(event.data); } catch { return; }
      const result = previewMessageSchema.safeParse(input); if (!result.success) return;
      const message = result.data;
      const key = previewKey({ id: message.fileId, sha256: message.sha256 });
      if (message.type === 'request') {
        if (link.seen.has(key) || this.host.artifact(message.fileId)?.meta.sha256 !== message.sha256) return;
        link.seen.add(key);
        const generation = this.generation;
        void this.prepare(message.fileId).then(preview => {
          if (generation === this.generation && channel.readyState === 'open') channel.send(JSON.stringify({ type: 'result', fileId: message.fileId, sha256: message.sha256, preview }));
        }).catch(() => {});
      } else if (message.type === 'result' && link.seen.has(key) && this.state.files.some(file => file.id === message.fileId && file.sha256 === message.sha256 && (!file.sourceId || file.sourceId === link.peerId))) {
        if (link.pending === key) { clearTimeout(link.timer); link.pending = undefined; }
        this.state.previews[message.fileId] = message.preview.kind === 'image' && !validateImagePreview(message.preview.dataUrl) ? { kind: 'none' } : message.preview;
        this.host.emit(); this.requestNextPreview(link);
      }
    };
    if (channel.readyState === 'open') this.requestNextPreview(link);
  }
  private requestNextPreview(link: PreviewLink) {
    if (this.state.role === 'none' || link.channel?.readyState !== 'open' || link.pending) return;
    const file = this.state.files.find(file => !this.host.artifact(file.id) && (!file.sourceId || file.sourceId === link.peerId) && !link.seen.has(previewKey(file)));
    if (!file) return;
    const key = previewKey(file);
    link.seen.add(key); link.pending = key;
    link.channel.send(JSON.stringify({ type: 'request', fileId: file.id, sha256: file.sha256 }));
    link.timer = setTimeout(() => {
      if (link.pending !== key) return;
      link.pending = undefined; this.state.previews[file.id] = { kind: 'none' }; this.host.emit(); this.requestNextPreview(link);
    }, 30_000);
  }
  prepare(fileId: string): Promise<Preview> {
    if (this.previewPromises.has(fileId)) return this.previewPromises.get(fileId)!;
    const artifact = this.host.artifact(fileId); if (!artifact) return Promise.resolve(this.state.previews[fileId] ?? { kind: 'none' });
    const generation = this.generation, signal = this.previewAbort.signal;
    const job = this.previewWork.then(async (): Promise<Preview> => {
      if (generation !== this.generation || signal.aborted) return { kind: 'none' };
      const preview = await createPreview(artifact.file, signal);
      if (generation === this.generation && !signal.aborted) { this.state.previews[fileId] = preview; this.host.emit(); }
      return preview;
    });
    this.previewWork = job.then(() => {}, () => {}); this.previewPromises.set(fileId, job);
    return job;
  }
}
