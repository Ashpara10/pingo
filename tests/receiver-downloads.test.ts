import { afterEach, expect, it, vi } from 'vitest';
import { ReceiverDownloads, type ReceiverConnection } from '../src/receiver/downloads';
import { LocalRecovery } from '../src/recovery/local-recovery';
import { initialState } from '../src/session/state';
import type { TransferControl } from '../shared/protocol';

const file = { id: 'file', name: 'hello.txt', size: 5, mime: 'text/plain', sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824' };
const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.restoreAllMocks(); });

function harness() {
  const state = initialState(); state.role = 'receiver'; state.phase = 'active'; state.files = [file];
  const sent: TransferControl[] = [];
  let connection: ReceiverConnection | undefined = { peerId: 'owner', token: {}, send: message => sent.push(message) };
  const recovery = new LocalRecovery(() => {});
  const downloads = new ReceiverDownloads({
    state: () => state, connection: () => connection, emit() {},
    publish: transfer => { state.transfers[transfer.peerId] = { ...transfer }; },
    progress: (transfer, bytes) => { transfer.bytes = bytes; }, stalled() {},
  }, recovery);
  downloads.setManifest([file]); cleanups.push(() => downloads.shutdown());
  return {
    downloads, recovery, state, sent,
    connection: () => connection!, replace: () => { connection = { ...connection!, token: {} }; },
    request: () => sent.filter(message => message.type === 'request').at(-1)!,
  };
}

it('reuses a verified preview while retaining the exclusive file reservation', async () => {
  const h = harness(), first = new AbortController();
  const loading = h.downloads.loadViewerFile(file.id, first.signal, file.sha256);
  const request = h.request(), token = h.connection().token;
  await h.downloads.onControl(token, { type: 'begin', fileId: file.id, transferId: request.transferId });
  h.downloads.receiveChunk(token, new TextEncoder().encode('hello').buffer);
  await h.downloads.onControl(token, { type: 'end', transferId: request.transferId });
  await loading; first.abort();
  const second = new AbortController();
  expect(await (await h.downloads.loadViewerFile(file.id, second.signal, file.sha256)).text()).toBe('hello');
  expect(h.sent.filter(message => message.type === 'request')).toHaveLength(1);
  expect(h.downloads.canDownload()).toBe(false);
  second.abort(); expect(h.downloads.canDownload()).toBe(true);
});

it('preserves retry authorization on interruption and clears it on cancellation', async () => {
  const h = harness(); h.downloads.download(file.id);
  h.downloads.disconnect(h.connection().token, true); h.replace();
  await h.downloads.retry();
  expect(h.sent.filter(message => message.type === 'request')).toHaveLength(2);
  h.downloads.cancel(); h.downloads.disconnect(h.connection().token, true); h.replace();
  await h.downloads.retry();
  expect(h.sent.filter(message => message.type === 'request')).toHaveLength(2);
  expect(h.downloads.intent).toBeUndefined();
});

it('reserves the file slot while download authorization is being persisted', async () => {
  const h = harness();
  h.recovery.record = {
    key: 'room:receiver', expiresAt: Date.now() + 1000,
    identity: { roomId: 'room', participantId: 'receiver', token: 'secret', role: 'receiver', name: 'Receiver' },
  };
  let finish!: () => void;
  vi.spyOn(h.recovery, 'update').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  h.downloads.download(file.id);
  const controller = new AbortController();
  const preview = h.downloads.loadViewerFile(file.id, controller.signal, file.sha256);
  // Always release a wrongly admitted preview so a failed assertion cannot leak work.
  controller.abort();
  await expect(preview).rejects.toThrow(/current file transfer/i);
  finish(); await Promise.resolve();
  expect(h.sent.filter(message => message.type === 'request')).toHaveLength(1);
});

it('retains the authorized ZIP when a later source drops during another source transfer', async () => {
  const state = initialState();
  state.role = 'receiver'; state.phase = 'active'; state.selfId = 'viewer';
  state.files = [{ ...file, sourceId: 'a' }, { ...file, id: 'second', sourceId: 'b' }];
  const sent: { peer: string; message: TransferControl }[] = [];
  const connections = new Map<string, ReceiverConnection>();
  const connect = (peer: string) => {
    const value = { peerId: peer, token: {}, send: (message: TransferControl) => { sent.push({ peer, message }); } };
    connections.set(peer, value); return value;
  };
  const a = connect('a'), b = connect('b');
  const downloads = new ReceiverDownloads({
    state: () => state, connection: meta => connections.get(meta?.sourceId ?? 'a'),
    emit() {}, publish: transfer => { state.transfers[transfer.peerId] = { ...transfer }; },
    progress() {}, stalled() {},
  }, new LocalRecovery(() => {}));
  cleanups.push(() => downloads.shutdown());
  const request = (peer: string) => sent.filter(item => item.peer === peer && item.message.type === 'request').at(-1)!.message;
  async function finish(connection: ReceiverConnection, transferId: string, fileId: string) {
    await downloads.onControl(connection.token, { type: 'begin', fileId, transferId });
    downloads.receiveChunk(connection.token, new TextEncoder().encode('hello').buffer);
    await downloads.onControl(connection.token, { type: 'end', transferId });
  }
  await downloads.downloadAll();
  const old = request('a');
  connections.delete('b'); downloads.disconnect(b.token, true, 'b');
  await finish(a, old.transferId, 'file');
  expect(downloads.intent?.kind).toBe('batch');
  expect(sent.some(item => item.peer === 'a' && item.message.type === 'cancel')).toBe(true);
  connect('b'); await downloads.retry();
  const fresh = request('a');
  expect(fresh.transferId).not.toBe(old.transferId);
  await finish(a, fresh.transferId, 'file');
  await finish(connections.get('b')!, request('b').transferId, 'second');
  expect(state.batch?.phase).toBe('ready');
  expect(state.batch?.completed).toBe(2);
});
