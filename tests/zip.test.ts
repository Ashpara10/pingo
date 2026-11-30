import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDownloadArchive, createZipArchive, type ArchiveSink } from '../src/transfer/zip';

// Read the central directory independently; use its offsets to extract STORE entries.
async function extract(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const entries: { name: string; bytes: Uint8Array; crc: number }[] = [];
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(offset, true)).toBe(0x02014b50);
    expect(view.getUint16(offset + 8, true)).toBe(0x0800);
    expect(view.getUint16(offset + 10, true)).toBe(0);
    const size = view.getUint32(offset + 24, true);
    expect(view.getUint32(offset + 20, true)).toBe(size);
    const nameLength = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    const local = view.getUint32(offset + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    expect(view.getUint16(local + 6, true)).toBe(0x0800);
    expect(view.getUint32(local + 14, true)).toBe(view.getUint32(offset + 16, true));
    expect(view.getUint32(local + 18, true)).toBe(size);
    expect(view.getUint32(local + 22, true)).toBe(size);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const content = bytes.slice(start, start + size);
    entries.push({ name, bytes: content, crc: view.getUint32(offset + 16, true) });
    offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  expect(offset).toBe(end);
  return entries;
}
function memorySink(): ArchiveSink & { parts: Uint8Array[] } {
  const parts: Uint8Array[] = [];
  return {
    parts,
    async write(bytes) { parts.push(bytes.slice()); },
    async finish() { return new Blob(parts as BlobPart[], { type: 'application/zip' }); },
    async dispose() { parts.length = 0; },
  };
}
function testLocks() {
  return { request: async (_name: string, optionsOrCallback: unknown, callback?: (lock: unknown) => unknown) => {
    const handler = typeof optionsOrCallback === 'function' ? optionsOrCallback as (lock: unknown) => unknown : callback!;
    return handler({ name: _name, mode: 'exclusive' });
  } };
}
afterEach(() => vi.unstubAllGlobals());

describe('ZIP downloads', () => {
  it('deduplicates names after invalid Unicode is replaced during UTF-8 encoding', async () => {
    const archive = createZipArchive(memorySink(), 2);
    await archive.add('photo\ud800.txt', new Blob(['a']));
    await archive.add('photo\ud801.txt', new Blob(['b']));
    const files = await extract(await archive.finish());
    expect(files.map(file => file.name)).toEqual(['photo\ufffd.txt', 'photo\ufffd (2).txt']);
    await archive.dispose();
  });
  it('stores exact binary bytes, known CRC32, Unicode and empty entries', async () => {
    const archive = await createDownloadArchive(12);
    await archive.add('résumé.txt', new Blob(['123456789']));
    await archive.add('binary', new Blob([new Uint8Array([0, 128, 255])]));
    await archive.add('empty', new Blob([]));
    const entries = await extract(await archive.finish());
    expect(entries.map(e => e.name)).toEqual(['résumé.txt', 'binary', 'empty']);
    expect(entries[0].crc).toBe(0xcbf43926);
    expect(new TextDecoder().decode(entries[0].bytes)).toBe('123456789');
    expect(entries[1].crc).toBe(0xe9c0aed4);
    expect(entries[1].bytes).toEqual(new Uint8Array([0, 128, 255]));
    expect(entries[2].bytes.length).toBe(0);
    await archive.dispose();
  });
  it('writes a valid empty archive', async () => {
    const archive = await createDownloadArchive(0);
    expect(await extract(await archive.finish())).toEqual([]);
    await archive.dispose();
  });
  it('uses unique safe leaf names, including generated-name collisions', async () => {
    const archive = await createDownloadArchive(0);
    for (const name of ['../../a.txt', 'a (2).txt', 'C:\\folder\\a.txt', 'A.TXT', '..', 'CON', 'x\u0000.txt', 'é'.repeat(300)]) {
      await archive.add(name, new Blob([]));
    }
    const entries = await extract(await archive.finish());
    expect(entries.slice(0, 7).map(e => e.name)).toEqual(['a.txt', 'a (2).txt', 'a (3).txt', 'A (4).TXT', 'file', '_CON', 'x_.txt']);
    expect(new TextEncoder().encode(entries[7].name).length).toBeLessThanOrEqual(255);
    await archive.dispose();
  });
  it('enforces byte and metadata limits before writing', async () => {
    await expect(createDownloadArchive(500_000_001)).rejects.toThrow(/limit/i);
    await expect(createDownloadArchive(-1)).rejects.toThrow();
    const sink = memorySink();
    const archive = createZipArchive(sink, 2);
    await expect(archive.add('big', new Blob(['abc']))).rejects.toThrow(/limit|expected/i);
    expect(sink.parts.length).toBe(0);
    for (let i = 0; i < 200; i++) await archive.add('empty', new Blob([]));
    await expect(archive.add('extra', new Blob([]))).rejects.toThrow(/200|limit/i);
    await archive.dispose();
  });
  it('bounds chunks and waits for sink writes before reading further', async () => {
    const sink = memorySink();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    const originalWrite = sink.write;
    sink.write = async bytes => { if (first) { first = false; await gate; } await originalWrite(bytes); };
    const archive = createZipArchive(sink, 200_000);
    const adding = archive.add('large', new Blob([new Uint8Array(200_000)]));
    await Promise.resolve();
    expect(sink.parts).toEqual([]);
    release();
    await adding;
    expect(Math.max(...sink.parts.map(p => p.length))).toBeLessThanOrEqual(65_536);
    expect((await extract(await archive.finish()))[0].bytes.length).toBe(200_000);
    await archive.dispose();
  });
  it('rejects aborted input without writing and prevents reuse after disposal', async () => {
    const sink = memorySink();
    const archive = createZipArchive(sink, 1);
    const controller = new AbortController();
    controller.abort();
    await expect(archive.add('x', new Blob(['x']), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(sink.parts.length).toBe(0);
    await archive.dispose();
    await archive.dispose();
    await expect(archive.finish()).rejects.toThrow(/disposed/i);
    await expect(archive.add('x', new Blob([]))).rejects.toThrow(/disposed/i);
  });
  it('poisons a partial archive after write failure', async () => {
    const sink = memorySink();
    sink.write = async () => { throw new Error('disk full'); };
    const archive = createZipArchive(sink, 1);
    await expect(archive.add('x', new Blob(['x']))).rejects.toThrow('disk full');
    await expect(archive.finish()).rejects.toThrow(/failed/i);
    await archive.dispose();
  });
  it('cancels during a blocked write and waits before deleting its storage', async () => {
    const sink = memorySink();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let writing = false;
    let deleted = false;
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    sink.write = async () => { writing = true; started(); await gate; writing = false; };
    sink.dispose = async () => { expect(writing).toBe(false); deleted = true; };
    const archive = createZipArchive(sink, 1);
    const adding = archive.add('x', new Blob(['x']));
    const rejected = expect(adding).rejects.toMatchObject({ name: 'AbortError' });
    await ready;
    const disposing = archive.dispose();
    expect(deleted).toBe(false);
    release();
    await rejected;
    await disposing;
    expect(deleted).toBe(true);
  });
  it('poisons a partial archive when its AbortSignal fires', async () => {
    const sink = memorySink();
    const controller = new AbortController();
    const originalWrite = sink.write;
    sink.write = async bytes => { await originalWrite(bytes); controller.abort(); };
    const archive = createZipArchive(sink, 1);
    await expect(archive.add('x', new Blob(['x']), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(archive.finish()).rejects.toThrow(/failed/i);
    await archive.dispose();
  });
  it('rejects overlapping operations and reuse after finish', async () => {
    const sink = memorySink();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const originalWrite = sink.write;
    sink.write = async bytes => { await gate; await originalWrite(bytes); };
    const archive = createZipArchive(sink, 0);
    const adding = archive.add('one', new Blob([]));
    await expect(archive.add('two', new Blob([]))).rejects.toThrow(/wait/i);
    await expect(archive.finish()).rejects.toThrow(/wait/i);
    release();
    await adding;
    await archive.finish();
    await expect(archive.add('three', new Blob([]))).rejects.toThrow(/finished/i);
    await expect(archive.finish()).rejects.toThrow(/finished/i);
    await archive.dispose();
  });
  it('cancels a bounded CRC prepass before any header is written', async () => {
    const sink = memorySink();
    const controller = new AbortController();
    const input = new Blob([new Uint8Array(200_000)]);
    const originalSlice = input.slice.bind(input);
    const ranges: number[] = [];
    vi.spyOn(input, 'slice').mockImplementation((start, end, type) => {
      ranges.push((end ?? input.size) - (start ?? 0));
      controller.abort();
      return originalSlice(start, end, type);
    });
    const archive = createZipArchive(sink, input.size);
    await expect(archive.add('video.mov', input, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(ranges).toEqual([65_536]);
    expect(sink.parts).toEqual([]);
    await expect(archive.finish()).rejects.toThrow(/failed/i);
    await archive.dispose();
  });
  it('allows bounded memory fallback but explains large-archive recovery', async () => {
    vi.stubGlobal('navigator', { locks: testLocks(), storage: { getDirectory: async () => { throw new Error('denied'); } } });
    const small = await createDownloadArchive(1);
    await small.add('x', new Blob(['x']));
    expect((await extract(await small.finish()))[0].bytes).toEqual(new Uint8Array([120]));
    await small.dispose();
    await expect(createDownloadArchive(100_000_001)).rejects.toThrow(/individual downloads/i);
  });
  it('removes a temporary OPFS file when writable initialization fails', async () => {
    let removed = false;
    vi.stubGlobal('navigator', { locks: testLocks(), storage: { getDirectory: async () => ({
      async *[Symbol.asyncIterator]() {},
      getFileHandle: async () => ({ createWritable: async () => { throw new Error('unavailable'); } }),
      removeEntry: async () => { removed = true; },
    }) } });
    const archive = await createDownloadArchive(1);
    expect(removed).toBe(true);
    await archive.add('x', new Blob(['x']));
    expect((await extract(await archive.finish()))[0].bytes).toEqual(new Uint8Array([120]));
    await archive.dispose();
  });
  it('never falls back after an OPFS write fails and deletes the failed file', async () => {
    let removed = false;
    let aborted = false;
    vi.stubGlobal('navigator', { locks: testLocks(), storage: { getDirectory: async () => ({
      async *[Symbol.asyncIterator]() {},
      getFileHandle: async () => ({
        createWritable: async () => ({
          write: async () => { throw new Error('quota exceeded'); },
          close: async () => {},
          abort: async () => { aborted = true; },
        }),
        getFile: async () => { throw new Error('must not read failed archive'); },
      }),
      removeEntry: async () => { removed = true; },
    }) } });
    const archive = await createDownloadArchive(1);
    await expect(archive.add('x', new Blob(['x']))).rejects.toThrow('quota exceeded');
    await expect(archive.finish()).rejects.toThrow(/failed/i);
    await archive.dispose();
    expect(aborted).toBe(true);
    expect(removed).toBe(true);
  });
  it('closes disk storage before reading and retains the file until disposal', async () => {
    const sink = memorySink();
    let closed = false;
    let removed = false;
    vi.stubGlobal('navigator', { locks: testLocks(), storage: { getDirectory: async () => ({
      async *[Symbol.asyncIterator]() {},
      getFileHandle: async () => ({
        createWritable: async () => ({ write: sink.write, close: async () => { closed = true; }, abort: async () => {} }),
        getFile: async () => { expect(closed).toBe(true); return sink.finish(); },
      }),
      removeEntry: async () => { removed = true; },
    }) } });
    const archive = await createDownloadArchive(300_000_000);
    await archive.add('x', new Blob(['x']));
    expect((await extract(await archive.finish()))[0].name).toBe('x');
    expect(removed).toBe(false);
    await archive.dispose();
    expect(removed).toBe(true);
  });
});
