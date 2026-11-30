import { describe, expect, it } from 'vitest';
import { ReceiverBuffer, CHUNK_SIZE, hashBlob, sendBlob } from '../src/transfer/files';

describe('file transfer integrity', () => {
  it('reconstructs exact bytes and verifies the expected digest', async () => {
    const blob = new Blob(['hello']);
    const digest = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
    expect(await hashBlob(blob)).toBe(digest);
    const receiver = new ReceiverBuffer(5, digest);
    receiver.append(new TextEncoder().encode('hello').buffer);
    expect(await (await receiver.finish('text/plain')).text()).toBe('hello');
  });
  it('rejects corrupt, truncated, and excess bytes', async () => {
    const digest = await hashBlob(new Blob(['hello']));
    const corrupt = new ReceiverBuffer(5, digest);
    corrupt.append(new TextEncoder().encode('hullo').buffer);
    await expect(corrupt.finish('text/plain')).rejects.toThrow(/checksum/i);
    const short = new ReceiverBuffer(5, digest);
    await expect(short.finish('text/plain')).rejects.toThrow(/incomplete/i);
    expect(() => short.append(new ArrayBuffer(6))).toThrow(/size/i);
  });
  it('rejects empty and non-final short chunks to bound retained chunk count', () => {
    const receiver = new ReceiverBuffer(20_000, 'a'.repeat(64));
    expect(() => receiver.append(new ArrayBuffer(0))).toThrow(/chunk/i);
    expect(() => receiver.append(new ArrayBuffer(1))).toThrow(/chunk/i);
    receiver.append(new ArrayBuffer(16_384));
    receiver.append(new ArrayBuffer(3_616));
    expect(receiver.received).toBe(20_000);
  });
  it('bounds chunks and stops when cancelled', async () => {
    const chunks: Uint8Array[] = [];
    const signal = new AbortController();
    await sendBlob(new Blob([new Uint8Array(40_000)]), {
      bufferedAmount: 0, readyState: 'open', bufferedAmountLowThreshold: 0,
      send(data: Uint8Array) { chunks.push(data); },
      addEventListener() {}, removeEventListener() {},
    } as unknown as RTCDataChannel, signal.signal);
    expect(chunks.map(c => c.byteLength)).toEqual([16_384, 16_384, 7_232]);
    expect(chunks.every(c => c.byteLength <= CHUNK_SIZE)).toBe(true);
    signal.abort();
    await expect(sendBlob(new Blob(['x']), {} as RTCDataChannel, signal.signal)).rejects.toThrow();
  });
  it('accepts an empty file and releases retained chunks after finishing', async () => {
    const receiver = new ReceiverBuffer(0, await hashBlob(new Blob([])));
    expect((await receiver.finish('application/octet-stream')).size).toBe(0);
    receiver.clear();
    expect(receiver.received).toBe(0);
  });
  it('pauses on a full send buffer and resumes when it drains', async () => {
    const target = new EventTarget();
    let sent = 0;
    const channel = Object.assign(target, { bufferedAmount: 1_048_576, readyState: 'open', bufferedAmountLowThreshold: 0, send(data: Uint8Array) { sent += data.byteLength; } });
    const pending = sendBlob(new Blob(['abc']), channel as unknown as RTCDataChannel, new AbortController().signal);
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(sent).toBe(0);
    channel.bufferedAmount = 0; channel.dispatchEvent(new Event('bufferedamountlow'));
    await pending; expect(sent).toBe(3);
  });
  it('cancels promptly while waiting for send-buffer space', async () => {
    const controller = new AbortController();
    const channel = Object.assign(new EventTarget(), { bufferedAmount: 1_048_576, readyState: 'open', bufferedAmountLowThreshold: 0, send() { throw new Error('Must not send after cancellation'); } });
    const pending = sendBlob(new Blob(['abc']), channel as unknown as RTCDataChannel, controller.signal);
    controller.abort(); await expect(pending).rejects.toThrow(/cancel/i);
  });
});
