import { expect, it } from 'vitest';
import { BlobSource, BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, Input, ALL_FORMATS, MovOutputFormat, Output } from 'mediabunny';
import { remuxMov } from '../src/media/video/remux-core';

// Synthetic encoded packets exercise container copying without a decoder or encoder.
async function mov(withUncopyableAudio = false, withSupportedAudio = false) {
  const output = new Output({ format: new MovOutputFormat(), target: new BufferTarget() });
  const video = new EncodedVideoPacketSource('vp8'); output.addVideoTrack(video);
  const audio = withUncopyableAudio || withSupportedAudio ? new EncodedAudioPacketSource(withUncopyableAudio ? 'pcm-u8' : 'aac') : undefined;
  if (audio) output.addAudioTrack(audio);
  await output.start();
  await video.add(new EncodedPacket(new Uint8Array([0x10, 0, 0, 0x9d, 1, 0x2a, 16, 0, 16, 0, 0]), 'key', 0, 1), { decoderConfig: { codec: 'vp8', codedWidth: 16, codedHeight: 16 } });
  if (audio) await audio.add(new EncodedPacket(new Uint8Array([128, 128, 128, 128]), 'key', 0, 1), { decoderConfig: { codec: withUncopyableAudio ? 'pcm-u8' : 'mp4a.40.2', sampleRate: withUncopyableAudio ? 4 : 44100, numberOfChannels: withUncopyableAudio ? 1 : 2, ...(withSupportedAudio ? { description: new Uint8Array([0x12, 0x10]) } : {}) } });
  await output.finalize();
  return new File([output.target.buffer!], 'clip.mov', { type: 'video/quicktime' });
}
async function packets(file: Blob) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    return await Promise.all((await input.getTracks()).map(async track => {
      const data: number[][] = [];
      for await (const packet of new EncodedPacketSink(track).packets()) data.push(Array.from(packet.data));
      return { codec: track.codec, data };
    }));
  } finally { input.dispose(); }
}
it('copies MOV encoded packets into MP4 without encoding or dropping media', async () => {
  const original = await mov(); const result = await remuxMov(original);
  expect(result.type).toBe('video/mp4');
  expect(await packets(result)).toEqual(await packets(original));
  expect(new TextDecoder().decode(await result.slice(4, 12).arrayBuffer())).toMatch(/^ftyp/);
});
it('rejects a MOV if any media track would be dropped', async () => {
  await expect(remuxMov(await mov(true))).rejects.toThrow(/cannot.*copy|without.*dropping|unsupported/i);
});
it('rejects non-MOV input without changing its contents', async () => {
  await expect(remuxMov(new File(['hello'], 'file.txt'))).rejects.toThrow(/MOV/);
});

it('rejects MOV tracks hidden by the demuxer rather than silently dropping them', async () => {
  const source = await mov(false, true), bytes = new Uint8Array(await source.arrayBuffer());
  const handler = Buffer.from(bytes).indexOf('hdlr');
  bytes.set(new TextEncoder().encode('meta'), handler + 12);
  await expect(remuxMov(new File([bytes], 'extra-track.mov'))).rejects.toThrow(/unsupported.*track|track.*unsupported/i);
});

it.each([{ rate: 2, duration: 1000 }, { rate: 1, duration: 500 }])('rejects QuickTime playback edits: %j', async ({ rate, duration }) => {
  const { readFile } = await import('node:fs/promises');
  const original = await readFile('tests/fixtures/playable.mov');
  const payload = Buffer.alloc(20); payload.writeUInt32BE(1, 4); payload.writeUInt32BE(duration, 8); payload.writeInt32BE(rate * 65536, 16);
  const box = (type: string, data: Buffer) => {
    const header = Buffer.alloc(8); header.writeUInt32BE(data.length + 8); header.write(type, 4); return Buffer.concat([header, data]);
  };
  const extra = box('edts', box('elst', payload)), track = original.indexOf('trak') - 4, movie = original.indexOf('moov') - 4;
  const insert = track + original.readUInt32BE(track);
  const modified = Buffer.concat([original.subarray(0, insert), extra, original.subarray(insert)]);
  modified.writeUInt32BE(original.readUInt32BE(track) + extra.length, track);
  modified.writeUInt32BE(original.readUInt32BE(movie) + extra.length, movie);
  const { inspectMovTracks } = await import('../src/media/video/mov-tracks');
  await expect(inspectMovTracks(new File([modified], 'edited.mov'))).rejects.toThrow(/playback edits/i);
});
