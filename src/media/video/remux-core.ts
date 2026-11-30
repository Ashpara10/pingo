import { BlobSource, Conversion, Input, QTFF, MP4, EncodedPacketSink, Logging, Mp4OutputFormat, Output, StreamTarget } from 'mediabunny';
import { inspectMovTracks } from './mov-tracks';
import { MAX_FILE_BYTES } from '../../../shared/protocol';

/** Copy encoded media only. A changed container does not guarantee decoder support. */
export async function remuxMov(file: File, onProgress?: (progress: number) => void): Promise<Blob> {
  if (!/\.mov$/i.test(file.name) || file.size > MAX_FILE_BYTES) throw new Error('Choose a MOV file up to 100 MB.');
  let warned = false;
  const stopWarnings = Logging.on('warn', () => { warned = true; });
  const input = new Input({ formats: [QTFF], source: new BlobSource(file) });
  // A seekable paged target bounds allocation before accepting any output write.
  const pageSize = 1_048_576, pages: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const target = new StreamTarget(new WritableStream({
    write({ position, data }) {
      const end = position + data.length;
      if (!Number.isSafeInteger(end) || position < 0 || end > MAX_FILE_BYTES) throw new Error('MP4 copy exceeds 100 MB. Original remains available.');
      let offset = 0;
      while (offset < data.length) {
        const index = Math.floor((position + offset) / pageSize), within = (position + offset) % pageSize;
        const count = Math.min(data.length - offset, pageSize - within);
        pages[index] ??= new Uint8Array(Math.min(pageSize, MAX_FILE_BYTES - index * pageSize));
        pages[index].set(data.subarray(offset, offset + count), within); offset += count;
      }
      length = Math.max(length, end);
    },
  }));
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  try {
    const expectedTracks = await inspectMovTracks(file);
    await input.getFormat();
    const tracks = await input.getTracks();
    const conversion = await Conversion.init({ input, output, tracks: 'all', copy: { mode: 'forced' }, video: { alpha: 'keep' }, showWarnings: false });
    if (warned || tracks.length !== expectedTracks || !conversion.isValid || conversion.discardedTracks.length || !tracks.length || conversion.utilizedTracks.length !== tracks.length) {
      await conversion.cancel();
      throw new Error('Cannot make an MP4 copy without re-encoding or dropping unsupported media tracks. Share the MOV original instead.');
    }
    if (onProgress) conversion.onProgress = onProgress;
    await conversion.execute();
    if (!length) throw new Error('The MOV contains no copyable media. Original remains available.');
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (let start = 0; start < length; start += pageSize) {
      const index = Math.floor(start / pageSize), size = Math.min(pageSize, length - start);
      parts.push((pages[index] ?? new Uint8Array(size)).subarray(0, size));
    }
    const result = new Blob(parts, { type: 'video/mp4' });
    if (warned) throw new Error('Cannot copy this MOV without changing media or timing. Share the original instead.');
    pages.length = 0; parts.length = 0;
    await verifyPackets(input, result);
    if (warned) throw new Error('MP4 verification reported unsupported media. Share the MOV original instead.');
    return result;
  } finally {
    stopWarnings(); input.dispose(); pages.length = 0;
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
  }
}


/** Reject silent packet loss and meaningful timing changes before publishing a copy. */
async function verifyPackets(source: Input, result: Blob) {
  const copy = new Input({ formats: [MP4], source: new BlobSource(result) });
  const changed = () => new Error('MP4 copying changed encoded media or timing. Share the MOV original instead.');
  try {
    const originals = await source.getTracks(), copies = await copy.getTracks();
    if (originals.length !== copies.length) throw changed();
    for (let index = 0; index < originals.length; index++) {
      if (originals[index].codec !== copies[index].codec) throw changed();
      const left = new EncodedPacketSink(originals[index]), right = new EncodedPacketSink(copies[index]);
      let a = await left.getFirstPacket(), b = await right.getFirstPacket();
      while (a || b) {
        if (!a || !b || a.data.length !== b.data.length || Math.abs(a.timestamp - b.timestamp) > 0.001 || Math.abs(a.duration - b.duration) > 0.001) throw changed();
        for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) throw changed();
        const aa = a.sideData.alpha, ba = b.sideData.alpha;
        if (Boolean(aa) !== Boolean(ba) || aa?.length !== ba?.length) throw changed();
        if (aa && ba) for (let i = 0; i < aa.length; i++) if (aa[i] !== ba[i]) throw changed();
        a = await left.getNextPacket(a); b = await right.getNextPacket(b);
      }
    }
  } finally { copy.dispose(); }
}
