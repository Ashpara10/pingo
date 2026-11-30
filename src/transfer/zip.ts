/** A STORE-only ZIP preserves each verified input's bytes without recompression. */
export interface DownloadArchive {
  add(name: string, blob: Blob, signal?: AbortSignal): Promise<void>;
  finish(): Promise<Blob>;
  dispose(): Promise<void>;
}

/** Writes must resolve only after accepting the complete chunk. */
export interface ArchiveSink {
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  finish(): Promise<Blob>;
  dispose(): Promise<void>;
}

const MAX_BYTES = 500_000_000;
const MEMORY_BYTES = 100_000_000;
const MAX_FILES = 200;
const CHUNK_BYTES = 65_536;
const encoder = new TextEncoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function validateSize(expectedBytes: number) {
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 0 || expectedBytes > MAX_BYTES) {
    throw new Error('ZIP size exceeds the 500 MB limit or is invalid.');
  }
}
function header(size: number, fields: [number, number, number][]) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  for (const [offset, value, width] of fields) {
    if (width === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
  }
  return bytes;
}
function limitName(value: string, maxBytes: number) {
  let result = '';
  let length = 0;
  for (const character of value) {
    const size = encoder.encode(character).length;
    if (length + size > maxBytes) break;
    result += character;
    length += size;
  }
  return result;
}
function uniqueName(input: string, used: Set<string>) {
  const canonical = new TextDecoder().decode(encoder.encode(input));
  let leaf = (canonical.split(/[/\\]/).pop() ?? '').normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!leaf || /^\.+$/.test(leaf)) leaf = 'file';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(leaf)) leaf = `_${leaf}`;
  leaf = limitName(leaf, 255).replace(/[. ]+$/g, '') || 'file';
  const dot = leaf.lastIndexOf('.');
  const extension = dot > 0 ? leaf.slice(dot) : '';
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
  let candidate = leaf;
  let number = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${number++})`;
    const tail = limitName(extension, 100);
    candidate = `${limitName(stem, 255 - encoder.encode(suffix + tail).length)}${suffix}${tail}`;
  }
  used.add(candidate.toLowerCase());
  return encoder.encode(candidate);
}

/** Sequential interface: await add before adding another file or finishing. */
export function createZipArchive(sink: ArchiveSink, expectedBytes: number): DownloadArchive {
  validateSize(expectedBytes);
  const entries: { name: Uint8Array<ArrayBuffer>; size: number; crc: number; offset: number }[] = [];
  const names = new Set<string>();
  let position = 0;
  let totalBytes = 0;
  let disposed = false;
  let failed = false;
  let finished = false;
  let active: Promise<unknown> | undefined;
  let disposal: Promise<void> | undefined;

  function available() {
    if (disposed) throw new Error('ZIP archive is disposed.');
    if (failed) throw new Error('ZIP archive failed. Start a new download.');
    if (finished) throw new Error('ZIP archive is already finished.');
    if (active) throw new Error('Wait for the current ZIP operation to finish.');
  }
  function checkAbort(signal?: AbortSignal) {
    if (disposed || signal?.aborted) throw new DOMException('ZIP creation cancelled.', 'AbortError');
  }
  async function write(bytes: Uint8Array<ArrayBuffer>, signal?: AbortSignal) {
    checkAbort(signal);
    await sink.write(bytes);
    position += bytes.length;
    checkAbort(signal);
  }
  function run<T>(operation: () => Promise<T>): Promise<T> {
    const promise = operation().catch(error => { failed = true; throw error; });
    active = promise;
    // Both branches handle bookkeeping without creating an unhandled rejected promise.
    void promise.then(() => { active = undefined; }, () => { active = undefined; });
    return promise;
  }
  return {
    async add(input, blob, signal) {
      available();
      checkAbort(signal);
      if (entries.length >= MAX_FILES) throw new Error('ZIP limit is 200 files.');
      if (!Number.isSafeInteger(blob.size) || blob.size < 0 || totalBytes + blob.size > expectedBytes) {
        throw new Error('ZIP input exceeds the expected byte limit.');
      }
      const name = uniqueName(input, names);
      return run(async () => {
        // STORE readers on mobile may require sizes and CRC in the local header.
        // Read this immutable Blob twice rather than buffering the complete file.
        let crc = 0xffffffff;
        for (let start = 0; start < blob.size; start += CHUNK_BYTES) {
          checkAbort(signal);
          const chunk = new Uint8Array(await blob.slice(start, start + CHUNK_BYTES).arrayBuffer());
          checkAbort(signal);
          for (const value of chunk) crc = crcTable[(crc ^ value) & 255] ^ (crc >>> 8);
        }
        crc = (crc ^ 0xffffffff) >>> 0;
        const offset = position;
        await write(header(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [12, 33, 2],
          [14, crc, 4], [18, blob.size, 4], [22, blob.size, 4], [26, name.length, 2]]), signal);
        await write(name, signal);
        for (let start = 0; start < blob.size; start += CHUNK_BYTES) {
          checkAbort(signal);
          const chunk = new Uint8Array(await blob.slice(start, start + CHUNK_BYTES).arrayBuffer());
          await write(chunk, signal);
        }
        entries.push({ name, size: blob.size, crc, offset });
        totalBytes += blob.size;
      });
    },
    async finish() {
      available();
      return run(async () => {
        const directoryOffset = position;
        for (const entry of entries) {
          await write(header(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [14, 33, 2],
            [16, entry.crc, 4], [20, entry.size, 4], [24, entry.size, 4], [28, entry.name.length, 2], [42, entry.offset, 4]]));
          await write(entry.name);
        }
        const directorySize = position - directoryOffset;
        await write(header(22, [[0, 0x06054b50, 4], [8, entries.length, 2], [10, entries.length, 2],
          [12, directorySize, 4], [16, directoryOffset, 4]]));
        const blob = await sink.finish();
        checkAbort();
        finished = true;
        return blob;
      });
    },
    async dispose() {
      if (!disposal) {
        disposed = true;
        disposal = (async () => {
          await active?.catch(() => {});
          entries.length = 0;
          names.clear();
          await sink.dispose();
        })();
      }
      return disposal;
    },
  };
}

const archiveLockName = (name: string) => `nearby-archive:${name}`;

async function cleanupDirectory(directory: FileSystemDirectoryHandle): Promise<void> {
  const entries = directory as unknown as AsyncIterable<[string, FileSystemHandle]>;
  for await (const [name, handle] of entries) {
    if (handle.kind !== 'file' || !/^nearby-download-[a-f0-9-]+\.zip$/.test(name)) continue;
    await navigator.locks.request(archiveLockName(name), { ifAvailable: true }, async lock => {
      if (lock) await directory.removeEntry(name).catch(() => {});
    });
  }
}

/** Reclaim only abandoned app-owned archives; other tabs retain an exclusive lifetime lock. */
export async function cleanupAbandonedArchives(): Promise<void> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function' || typeof navigator.locks?.request !== 'function') return;
  try { await cleanupDirectory(await navigator.storage.getDirectory()); } catch { /* Storage can be disabled. */ }
}

function holdArchiveLock(name: string): Promise<() => void> {
  return new Promise((resolve, reject) => {
    let release!: () => void;
    const lifetime = new Promise<void>(done => { release = done; });
    void navigator.locks.request(archiveLockName(name), async () => { resolve(release); await lifetime; }).catch(reject);
  });
}

export async function createDownloadArchive(expectedBytes: number): Promise<DownloadArchive> {
  validateSize(expectedBytes);
  // Only initialization may fall back. A disk failure after the first write must fail the download.
  if (typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function' && typeof navigator.locks?.request === 'function') {
    let directory: FileSystemDirectoryHandle | undefined;
    let fileName: string | undefined;
    let releaseLock: (() => void) | undefined;
    try {
      directory = await navigator.storage.getDirectory();
      await cleanupDirectory(directory);
      fileName = `nearby-download-${crypto.randomUUID()}.zip`;
      releaseLock = await holdArchiveLock(fileName);
      const file = await directory.getFileHandle(fileName, { create: true });
      const writable = await file.createWritable();
      const backingDirectory = directory;
      const backingName = fileName;
      const release = releaseLock;
      let closed = false;
      return createZipArchive({
        async write(bytes) { await writable.write(bytes); },
        async finish() {
          await writable.close();
          closed = true;
          return file.getFile();
        },
        async dispose() {
          try { if (!closed) await writable.abort(); }
          finally { try { await backingDirectory.removeEntry(backingName); } finally { release(); } }
        },
      }, expectedBytes);
    } catch {
      if (directory && fileName) await directory.removeEntry(fileName).catch(() => {});
      releaseLock?.();
    }
  }
  if (expectedBytes > MEMORY_BYTES) {
    throw new Error('This browser cannot create a ZIP this large locally. Use individual downloads, or try a browser with local file storage.');
  }
  let parts: BlobPart[] = [];
  return createZipArchive({
    async write(bytes) { parts.push(bytes); },
    async finish() {
      const blob = new Blob(parts, { type: 'application/zip' });
      parts = [];
      return blob;
    },
    async dispose() { parts = []; },
  }, expectedBytes);
}
