import { MAX_FILE_BYTES } from '../../shared/protocol';
export const CHUNK_SIZE = 16 * 1024;

export async function hashBlob(blob: Blob): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function waitForDrain(channel: RTCDataChannel, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (channel.readyState !== 'open') return Promise.reject(new Error('Connection closed. Rejoin and retry.'));
  if (channel.bufferedAmount < 1024 * 1024) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      channel.removeEventListener('bufferedamountlow', ready);
      channel.removeEventListener('close', closed);
      channel.removeEventListener('error', closed);
      signal.removeEventListener('abort', aborted);
    };
    const ready = () => { cleanup(); resolve(); };
    const closed = () => { cleanup(); reject(new Error('Connection closed. Rejoin and retry.')); };
    const aborted = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('Transfer stalled. Please retry.')); }, 30_000);
    channel.addEventListener('bufferedamountlow', ready);
    channel.addEventListener('close', closed);
    channel.addEventListener('error', closed);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) aborted();
    else if (channel.bufferedAmount <= 256 * 1024) ready();
  });
}

export async function sendBlob(blob: Blob, channel: RTCDataChannel, signal: AbortSignal, progress: (sent: number) => void = () => {}): Promise<void> {
  signal.throwIfAborted();
  channel.bufferedAmountLowThreshold = 256 * 1024;
  for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
    await waitForDrain(channel, signal);
    const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK_SIZE).arrayBuffer());
    signal.throwIfAborted();
    if (channel.readyState !== 'open') throw new Error('Connection closed.');
    channel.send(bytes);
    progress(Math.min(blob.size, offset + bytes.byteLength));
  }
}

export class ReceiverBuffer {
  received = 0;
  private chunks: ArrayBuffer[] = [];
  constructor(private size: number, private digest: string) {
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES) throw new Error('Invalid file size.');
  }
  append(data: ArrayBuffer): void {
    if (data.byteLength === 0 || data.byteLength !== Math.min(CHUNK_SIZE, this.size - this.received)) throw new Error('Unexpected chunk size.');
    this.chunks.push(data); this.received += data.byteLength;
  }
  async finish(mime: string): Promise<Blob> {
    if (this.received !== this.size) { this.clear(); throw new Error('Incomplete file. Please retry.'); }
    const blob = new Blob(this.chunks, { type: mime });
    this.chunks = [];
    if (await hashBlob(blob) !== this.digest) { this.clear(); throw new Error('Checksum mismatch. Please retry.'); }
    return blob;
  }
  clear(): void { this.chunks = []; this.received = 0; }
}
