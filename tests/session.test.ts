import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../src/session/session';
import * as archives from '../src/transfer/zip';

class Channel extends EventTarget {
  constructor(public label = 'files') { super(); }
  readyState = 'open'; bufferedAmount = 0; bufferedAmountLowThreshold = 0; binaryType = 'arraybuffer';
  onmessage?: (event: { data: unknown }) => void; onopen?: () => void; onclose?: () => void; onerror?: () => void;
  sent: unknown[] = [];
  send(value: unknown) { this.sent.push(value); }
  control(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
  close() { this.readyState = 'closed'; this.onclose?.(); }
}
class Socket {
  static OPEN = 1; static last: Socket;
  readyState = 1; onopen?: () => void; onmessage?: (event: { data: string }) => void; onclose?: () => void; onerror?: () => void;
  constructor() { Socket.last = this; }
  sent: { type: string; [key: string]: unknown }[] = [];
  send(value: string) { this.sent.push(JSON.parse(value)); }
  receive(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
  close() { this.readyState = 3; this.onclose?.(); }
}
class Connection {
  static last: Connection;
  connectionState = 'new'; remoteDescription: unknown; localDescription: { toJSON(): unknown } | null = null;
  ondatachannel?: (event: { channel: Channel }) => void; onicecandidate?: unknown; onconnectionstatechange?: unknown;
  channel = new Channel();
  previewChannel = new Channel('previews');
  createdLabels: string[] = [];
  constructor() { Connection.last = this; }
  createDataChannel(label: string) { this.createdLabels.push(label); return label === 'previews' ? this.previewChannel : this.channel; }
  async createOffer() { return { type: 'offer', sdp: 'test' }; }
  async createAnswer() { return { type: 'answer', sdp: 'test' }; }
  async setLocalDescription(value: unknown) { this.localDescription = { toJSON: () => value }; }
  async setRemoteDescription(value: unknown) { this.remoteDescription = value; }
  async addIceCandidate() {}
  close() { this.connectionState = 'closed'; }
}
const file = { id: 'file', name: 'hello.txt', size: 5, mime: 'text/plain', sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824' };
let sessions: Session[];
beforeEach(() => {
  sessions = [];
  vi.stubGlobal('window', { isSecureContext: true, RTCPeerConnection: Connection });
  vi.stubGlobal('location', new URL('http://localhost/'));
  vi.stubGlobal('WebSocket', Socket); vi.stubGlobal('RTCPeerConnection', Connection);
});
afterEach(() => { sessions.forEach(s => s.leave(false)); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function receiver(files = [file]) {
  const session = new Session(() => {}); sessions.push(session);
  session.join('Receiver', 'http://localhost/#join=room.invite');
  Socket.last.receive({ type: 'joined', roomId: 'room', selfId: 'receiver', ownerId: 'owner', files, iceServers: [], relayAvailable: false });
  Socket.last.receive({ type: 'signal', peerId: 'owner', signal: { description: { type: 'offer', sdp: 'test' } } });
  const connection = Connection.last; const channel = connection.channel;
  connection.ondatachannel?.({ channel });
  await new Promise(resolve => setImmediate(resolve));
  return { session, channel };
}
const lastRequest = (channel: Channel) => channel.sent.filter((v): v is string => typeof v === 'string').map(v => JSON.parse(v)).filter(v => v.type === 'request').at(-1);

describe('all-participant sharing', () => {
  it('cancels an outgoing transfer without cancelling an incoming transfer from the same peer', async () => {
    const { session, channel } = await receiver();
    await session.addFiles([new File(['local'], 'member.txt', { type: 'text/plain' })]);
    const own = session.state.files.find(file => file.name === 'member.txt')!;
    channel.bufferedAmount = 1_048_576;
    channel.control({ type: 'request', fileId: own.id, transferId: 'outgoing' });
    session.download('file'); const request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    session.cancel('owner', 'send');
    expect(session.state.transfers['out:owner'].phase).toBe('cancelled');
    expect(session.state.transfers.owner.phase).toBe('receiving');
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer });
    channel.control({ type: 'end', transferId: request.transferId });
    await vi.waitFor(() => expect(session.state.transfers.owner.phase).toBe('ready'));
  });

  it('lets an approved receiver publish and send its own source files', async () => {
    const { session, channel } = await receiver();
    await session.addFiles([new File(['local'], 'member.txt', { type: 'text/plain' })]);
    const own = session.state.files.find(file => file.name === 'member.txt');
    expect(own?.sourceId).toBe('receiver');
    const manifest = Socket.last.sent.filter(message => message.type === 'manifest').at(-1);
    expect(manifest?.files).toEqual([own]);
    channel.control({ type: 'request', fileId: own!.id, transferId: 'outgoing' });
    await vi.waitFor(() => expect(channel.sent.some(value => typeof value === 'string' && JSON.parse(value).type === 'end')).toBe(true));
    expect(session.state.transfers['out:owner'].phase).toBe('verifying');
    channel.control({ type: 'complete', transferId: 'outgoing' });
    expect(session.state.transfers['out:owner'].phase).toBe('complete');
  });

  it('lets the room owner receive a member file while its own file is shared', async () => {
    const session = new Session(() => {}); sessions.push(session);
    session.create('Owner');
    Socket.last.receive({ type: 'created', roomId: 'room', invite: 'invite', selfId: 'owner', iceServers: [], relayAvailable: false });
    await session.addFiles([new File(['local'], 'owner.txt', { type: 'text/plain' })]);
    Socket.last.receive({ type: 'peer-approved', peer: { id: 'guest', name: 'Guest', approved: true } });
    const channel = Connection.last.channel;
    Socket.last.receive({ type: 'manifest', files: [...session.state.files, { ...file, sourceId: 'guest' }] });
    expect(session.canDownload('file')).toBe(true);
    session.download('file');
    const request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer });
    channel.control({ type: 'end', transferId: request.transferId });
    await vi.waitFor(() => expect(session.state.transfers.guest.phase).toBe('ready'));
    expect(await (await fetch(session.state.transfers.guest.url!)).text()).toBe('hello');
  });
});

describe('room code client entry', () => {
  it('normalizes a grouped code and sends the entered name without losing zeroes', () => {
    const session = new Session(() => {}); sessions.push(session);
    session.joinCode(' Maya ', '000 042');
    Socket.last.onopen?.();
    expect(Socket.last.sent[0]).toEqual({ type: 'join-code', name: 'Maya', code: '000042' });
  });

  it('rejects malformed codes and empty names before opening a room connection', () => {
    const session = new Session(() => {}); sessions.push(session);
    session.joinCode('Maya', '1234');
    expect(session.state.error).toMatch(/six-digit/i);
    expect(session.state.phase).toBe('idle');
    session.joinCode(' ', '000042');
    expect(session.state.error).toMatch(/name/i);
    session.join(' ', 'http://localhost/#join=room.invite');
    expect(session.state.error).toMatch(/name/i);
    expect(session.state.phase).toBe('idle');
  });

  it('exposes shareable invitations and codes only after room approval', async () => {
    const { session } = await receiver();
    Socket.last.receive({
      type: 'joined', roomId: 'room', selfId: 'receiver', ownerId: 'owner', files: [],
      iceServers: [], relayAvailable: false, roomCode: '000042',
      recovery: { roomId: 'room', participantId: 'receiver', token: 'a'.repeat(43), role: 'receiver', name: 'Maya', invite: 'public-invitation' },
    });
    expect(session.state.roomCode).toBe('000042');
    expect(session.state.invitation).toBe('http://localhost/#join=room.public-invitation');
    session.leave(false);
    expect(session.state.roomCode).toBeUndefined();
    expect(session.state.invitation).toBe('');
  });
});

describe('session lifecycle and transfer ordering', () => {
  it('loads and verifies an original for the full viewer without starting a browser download', async () => {
    const { session, channel } = await receiver();
    const controller = new AbortController();
    const pending = session.loadViewerFile('file', controller.signal, file.sha256);
    const request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer });
    channel.control({ type: 'end', transferId: request.transferId });
    const loaded = await pending;
    expect(await loaded.text()).toBe('hello'); expect(loaded.name).toBe('hello.txt');
    expect(session.state.transfers.owner.purpose).toBe('preview');
    expect(session.state.transfers.owner.url).toBeUndefined();
    expect(session.canDownload()).toBe(false);
    controller.abort(); expect(session.canDownload()).toBe(true);
  });
  it('reopens a verified preview without another file request', async () => {
    const { session, channel } = await receiver(), controller = new AbortController();
    const pending = session.loadViewerFile('file', controller.signal, file.sha256), request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer }); channel.control({ type: 'end', transferId: request.transferId });
    await pending; controller.abort();
    const second = new AbortController();
    const reopened = session.loadViewerFile('file', second.signal, file.sha256);
    expect(channel.sent.filter(value => typeof value === 'string').map(value => JSON.parse(value as string)).filter(value => value.type === 'request')).toHaveLength(1);
    expect(await (await reopened).text()).toBe('hello');
    expect(session.canDownload()).toBe(false); second.abort(); expect(session.canDownload()).toBe(true);
  });
  it('never reuses preview bytes after the file checksum changes', async () => {
    const { session, channel } = await receiver(), controller = new AbortController();
    const pending = session.loadViewerFile('file', controller.signal, file.sha256), request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer }); channel.control({ type: 'end', transferId: request.transferId });
    await pending; controller.abort();
    Socket.last.receive({ type: 'manifest', files: [{ ...file, sha256: 'a'.repeat(64) }] });
    const second = new AbortController(), replacement = session.loadViewerFile('file', second.signal, 'a'.repeat(64));
    expect(lastRequest(channel).transferId).not.toBe(request.transferId);
    second.abort(); await expect(replacement).rejects.toThrow(/cancel/i);
  });
  it('closing the full viewer cancels only its request and ignores its late result', async () => {
    const { session, channel } = await receiver();
    const controller = new AbortController();
    const pending = session.loadViewerFile('file', controller.signal, file.sha256);
    const request = lastRequest(channel); controller.abort();
    await expect(pending).rejects.toThrow(/abort|closed|cancel/i);
    session.download('file'); const next = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    expect(session.state.transfers.owner.id).toBe(next.transferId);
    expect(session.state.transfers.owner.phase).toBe('requesting');
  });
  it('closing a viewer does not cancel an already prepared individual download', async () => {
    const { session, channel } = await receiver(); session.download('file');
    const request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer });
    channel.control({ type: 'end', transferId: request.transferId });
    await vi.waitFor(() => expect(session.state.transfers.owner.phase).toBe('ready'));
    const controller = new AbortController();
    expect(await (await session.loadViewerFile('file', controller.signal, file.sha256)).text()).toBe('hello');
    controller.abort(); expect(session.state.transfers.owner.phase).toBe('ready');
    expect(session.state.transfers.owner.url).toBeTruthy();
    expect(channel.sent.filter(value => typeof value === 'string').map(value => JSON.parse(value as string)).filter(value => value.type === 'request')).toHaveLength(1);
  });
  it('does not reuse a ready original after its manifest checksum changes', async () => {
    const { session, channel } = await receiver(); session.download('file');
    const request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer });
    channel.control({ type: 'end', transferId: request.transferId });
    await vi.waitFor(() => expect(session.state.transfers.owner.phase).toBe('ready'));
    Socket.last.receive({ type: 'manifest', files: [{ ...file, sha256: 'a'.repeat(64) }] });
    const controller = new AbortController();
    await expect(session.loadViewerFile('file', controller.signal, 'a'.repeat(64))).rejects.toThrow(/current file transfer/i);
    controller.abort();
    expect(session.state.transfers.owner.phase).toBe('ready');
  });
  it('rejects a manifest replacement before requesting its unselected contents', async () => {
    const { session, channel } = await receiver();
    Socket.last.receive({ type: 'manifest', files: [{ ...file, sha256: 'a'.repeat(64) }] });
    await expect(session.loadViewerFile('file', new AbortController().signal, file.sha256)).rejects.toThrow(/file changed/i);
    expect(lastRequest(channel)).toBeUndefined();
  });
  it('responds to a queued preview request instead of dropping it while the first is preparing', async () => {
    const session = new Session(() => {}); sessions.push(session); session.create('Sender');
    Socket.last.receive({ type: 'created', roomId: 'room', invite: 'invite', selfId: 'owner', iceServers: [], relayAvailable: false });
    await session.addFiles([new File(['first'], 'a.txt', { type: 'text/plain' }), new File(['second'], 'b.txt', { type: 'text/plain' })]);
    Socket.last.receive({ type: 'peer-approved', peer: { id: 'receiver', name: 'Receiver', approved: true } });
    await new Promise(resolve => setImmediate(resolve));
    const preview = Connection.last.previewChannel;
    Connection.last.ondatachannel?.({ channel: preview });
    for (const file of session.state.files) preview.control({ type: 'request', fileId: file.id, sha256: file.sha256 });
    await vi.waitFor(() => expect(preview.sent.filter(value => typeof value === 'string').map(value => JSON.parse(value as string)).filter(value => value.type === 'result').map(value => value.preview.text)).toEqual(['first', 'second']));
  });
  it('reconciles previews by current file checksum and ignores withdrawn results', async () => {
    const { session, channel } = await receiver(); channel.onopen?.();
    const preview = Connection.last.previewChannel; preview.onopen?.();
    preview.control({ type: 'result', fileId: 'file', sha256: file.sha256, preview: { kind: 'text', text: 'Old preview' } });
    expect(session.state.previews.file).toEqual({ kind: 'text', text: 'Old preview' });
    Socket.last.receive({ type: 'manifest', files: [{ ...file, sha256: 'b'.repeat(64) }] });
    expect(session.state.previews.file).toBeUndefined();
    preview.control({ type: 'result', fileId: 'file', sha256: file.sha256, preview: { kind: 'text', text: 'Stale' } });
    expect(session.state.previews.file).toBeUndefined();
    preview.control({ type: 'result', fileId: 'file', sha256: 'b'.repeat(64), preview: { kind: 'text', text: 'New preview' } });
    expect(session.state.previews.file).toEqual({ kind: 'text', text: 'New preview' });
    Socket.last.receive({ type: 'manifest', files: [] });
    preview.control({ type: 'result', fileId: 'file', sha256: 'b'.repeat(64), preview: { kind: 'text', text: 'Withdrawn' } });
    expect(session.state.previews).toEqual({});
  });
  it('uses a terminal details fallback when a legacy sender closes previews', async () => {
    const { session, channel } = await receiver(); channel.onopen?.();
    Connection.last.previewChannel.close();
    expect(session.state.previews.file).toEqual({ kind: 'none' });
    expect(session.canDownload()).toBe(true);
  });
  it('does not open a preview channel toward legacy receivers', async () => {
    const session = new Session(() => {}); sessions.push(session); session.create('Sender');
    Socket.last.receive({ type: 'created', roomId: 'room', invite: 'invite', selfId: 'owner', iceServers: [], relayAvailable: false });
    Socket.last.receive({ type: 'peer-approved', peer: { id: 'receiver', name: 'Receiver', approved: true } });
    await new Promise(resolve => setImmediate(resolve));
    expect(Connection.last.createdLabels).toEqual(['files']);
  });
  it('downloads a snapshot sequentially into one ZIP and retains it until dismissed', async () => {
    const { session, channel } = await receiver([file, { ...file, id: 'second', name: 'again.txt' }]);
    await session.downloadAll();
    expect(session.state.batch?.total).toBe(2); expect(session.canDownload()).toBe(false);
    for (const fileId of ['file', 'second']) {
      await vi.waitFor(() => expect(lastRequest(channel).fileId).toBe(fileId));
      const request = lastRequest(channel);
      channel.control({ type: 'begin', fileId, transferId: request.transferId });
      channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer });
      channel.control({ type: 'end', transferId: request.transferId });
    }
    await vi.waitFor(() => expect(session.state.batch?.phase).toBe('ready'));
    expect(session.state.batch?.completed).toBe(2);
    const bytes = new Uint8Array(await (await fetch(session.state.batch!.url!)).arrayBuffer());
    expect(new DataView(bytes.buffer).getUint16(bytes.length - 12, true)).toBe(2);
    const start = 30 + new DataView(bytes.buffer).getUint16(26, true);
    expect(new TextDecoder().decode(bytes.slice(start, start + 5))).toBe('hello');
    session.dismissDownloadAll(); expect(session.canDownload()).toBe(true);
  });
  it('stops the ZIP queue on a checksum failure without saving a partial archive', async () => {
    const { session, channel } = await receiver([file, { ...file, id: 'second', name: 'again.txt' }]);
    await session.downloadAll(); const request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('wrong').buffer });
    channel.control({ type: 'end', transferId: request.transferId });
    await vi.waitFor(() => expect(session.state.batch?.phase).toBe('error'));
    expect(session.state.batch?.url).toBeUndefined();
    expect(lastRequest(channel).fileId).toBe('file'); expect(session.canDownload()).toBe(true);
  });
  it('cancels the ZIP queue without starting later files', async () => {
    const { session, channel } = await receiver([file, { ...file, id: 'second', name: 'again.txt' }]);
    await session.downloadAll(); const request = lastRequest(channel);
    session.cancelDownloadAll();
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    await new Promise(resolve => setImmediate(resolve));
    expect(session.state.batch?.phase).toBe('cancelled');
    expect(lastRequest(channel).fileId).toBe('file'); expect(session.canDownload()).toBe(true);
  });
  it('gives a usable error when a peer never opens its file connection', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { session, channel } = await receiver(); channel.readyState = 'connecting';
    await vi.advanceTimersByTimeAsync(30_000);
    expect(session.state.error).toMatch(/could not connect/i);
    expect(session.canDownload()).toBe(false);
  });
  it('ignores a delayed begin from a cancelled request without cancelling its retry', async () => {
    const { session, channel } = await receiver();
    session.download('file'); const old = lastRequest(channel);
    session.cancel('owner'); session.download('file'); const retry = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: old.transferId });
    await new Promise(resolve => setImmediate(resolve));
    expect(session.state.transfers.owner.id).toBe(retry.transferId);
    expect(session.state.transfers.owner.phase).toBe('requesting');
    channel.control({ type: 'begin', fileId: 'file', transferId: retry.transferId });
    expect(session.state.transfers.owner.phase).toBe('receiving');
  });
  it('does not let an old verification failure cancel a newer request', async () => {
    const { session, channel } = await receiver();
    let rejectDigest!: (error: Error) => void;
    vi.spyOn(crypto.subtle, 'digest').mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectDigest = reject; }));
    session.download('file'); const old = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: old.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer });
    channel.control({ type: 'end', transferId: old.transferId });
    await vi.waitFor(() => expect(rejectDigest).toBeTypeOf('function'));
    session.cancel('owner'); session.download('file'); const retry = lastRequest(channel);
    rejectDigest(new Error('Old checksum failed'));
    await new Promise(resolve => setImmediate(resolve));
    expect(session.state.transfers.owner.id).toBe(retry.transferId);
    expect(session.state.transfers.owner.phase).toBe('requesting');
  });
  it('accepts end only once while verification is pending', async () => {
    const { session, channel } = await receiver();
    const originalDigest = crypto.subtle.digest.bind(crypto.subtle);
    let release!: () => void;
    vi.spyOn(crypto.subtle, 'digest').mockImplementation((algorithm, data) => new Promise(resolve => {
      release = () => { void originalDigest(algorithm, data).then(resolve); };
    }));
    session.download('file'); const request = lastRequest(channel);
    channel.control({ type: 'begin', fileId: 'file', transferId: request.transferId });
    channel.onmessage?.({ data: new TextEncoder().encode('hello').buffer });
    channel.control({ type: 'end', transferId: request.transferId });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    channel.control({ type: 'end', transferId: request.transferId });
    await new Promise(resolve => setImmediate(resolve)); release();
    await vi.waitFor(() => expect(session.state.transfers.owner.phase).toBe('ready'));
  });
  it('ignores a premature complete while the sender is still sending', async () => {
    const session = new Session(() => {}); sessions.push(session);
    session.create('Sender');
    Socket.last.receive({ type: 'created', roomId: 'room', invite: 'invite', selfId: 'owner', iceServers: [], relayAvailable: false });
    await session.addFiles([new File(['hello'], 'hello.txt', { type: 'text/plain' })]);
    Socket.last.receive({ type: 'peer-approved', peer: { id: 'receiver', name: 'Receiver', approved: true } });
    await new Promise(resolve => setImmediate(resolve));
    const channel = Connection.last.channel; channel.bufferedAmount = 1_048_576;
    channel.control({ type: 'request', fileId: session.state.files[0].id, transferId: 'transfer' });
    channel.control({ type: 'complete', transferId: 'transfer' });
    expect(session.state.transfers['out:receiver'].phase).toBe('sending');
    session.cancel('receiver');
  });
  it('closes the signaling socket on room closure and invalid invitations', () => {
    const session = new Session(() => {}); sessions.push(session);
    session.join('Receiver', 'http://localhost/#join=room.invite');
    Socket.last.receive({ type: 'closed', message: 'Room closed' });
    expect(Socket.last.readyState).toBe(3); expect(session.state.notice).toBe('Room closed');
    session.join('Receiver', 'http://localhost/#join=room.bad');
    Socket.last.receive({ type: 'error', message: 'Invalid invitation' });
    expect(Socket.last.readyState).toBe(3); expect(session.state.error).toBe('Invalid invitation');
  });
});

describe('optional MP4 copy lifecycle', () => {
  class CopyWorker {
    static last: CopyWorker;
    onmessage?: (event: { data: unknown }) => void;
    onerror?: () => void;
    terminated = false;
    constructor() { CopyWorker.last = this; }
    postMessage() {}
    terminate() { this.terminated = true; }
  }
  async function sender() {
    vi.stubGlobal('Worker', CopyWorker);
    const session = new Session(() => {}); sessions.push(session); session.create('Sender');
    Socket.last.receive({ type: 'created', roomId: 'room', invite: 'invite', selfId: 'owner', iceServers: [], relayAvailable: false });
    await session.addFiles([new File(['MOV source'], 'clip.mov', { type: 'video/quicktime' })]);
    return session;
  }
  it('cancels the worker without publishing an incomplete copy', async () => {
    const session = await sender(), original = session.state.files[0];
    const pending = session.makeMp4Copy(original.id), worker = CopyWorker.last;
    session.cancelConversion(); await pending;
    expect(worker.terminated).toBe(true); expect(session.state.busy).toBe(false);
    expect(session.state.mp4Copy).toBeUndefined(); expect(session.state.files).toEqual([original]);
  });
  it('discards a late worker result after leaving the room', async () => {
    const session = await sender(); const pending = session.makeMp4Copy(session.state.files[0].id), worker = CopyWorker.last;
    session.leave(false);
    worker.onmessage?.({ data: { blob: new Blob(['late'], { type: 'video/mp4' }) } });
    await pending;
    expect(worker.terminated).toBe(true); expect(session.state.files).toEqual([]);
    expect(session.state.phase).toBe('idle'); expect(session.state.busy).toBe(false);
  });
});


describe('peer recovery ownership', () => {
  it('restarts a peer that stays disconnected instead of waiting indefinitely', async () => {
    vi.useFakeTimers();
    const session = new Session(() => {}); sessions.push(session); session.create('Sender');
    Socket.last.receive({ type: 'created', roomId: 'room', invite: 'invite', selfId: 'owner', recovery: { roomId: 'room', participantId: 'owner', token: 'a'.repeat(43), role: 'sender', name: 'Sender', invite: 'invite' }, iceServers: [], relayAvailable: false });
    Socket.last.receive({ type: 'peer-approved', peer: { id: 'guest', name: 'Guest', approved: true } });
    const connection = Connection.last; connection.channel.readyState = 'connecting'; connection.connectionState = 'disconnected';
    (connection.onconnectionstatechange as () => void)();
    await vi.advanceTimersByTimeAsync(6000);
    expect(Socket.last.sent.some(message => message.type === 'reconnect' && message.peerId === 'guest')).toBe(true);
  });
  it('ignores late channel-close callbacks after replacing a peer generation', async () => {
    const { session, channel } = await receiver();
    const obsoleteClose = channel.onclose;
    Socket.last.receive({ type: 'reconnect-peer', peerId: 'owner', generation: 1 });
    const fresh = Connection.last.channel;
    Connection.last.ondatachannel?.({ channel: fresh });
    session.download('file'); const request = lastRequest(fresh);
    obsoleteClose?.();
    expect(session.state.transfers.owner.id).toBe(request.transferId);
    expect(session.state.transfers.owner.phase).toBe('requesting');
  });
});


it('retries ZIP after a second interruption during archive initialization', async () => {
  const { session } = await receiver(); await session.downloadAll();
  const factory = archives.createDownloadArchive;
  let finishInitialization!: (archive: archives.DownloadArchive) => void;
  vi.spyOn(archives, 'createDownloadArchive').mockImplementationOnce(() => new Promise(resolve => { finishInitialization = resolve; }));
  Socket.last.receive({ type: 'reconnect-peer', peerId: 'owner', generation: 1 });
  Connection.last.ondatachannel?.({ channel: Connection.last.channel }); Connection.last.channel.onopen?.();
  expect(finishInitialization).toBeTypeOf('function');
  Socket.last.receive({ type: 'reconnect-peer', peerId: 'owner', generation: 2 });
  const fresh = Connection.last.channel;
  Connection.last.ondatachannel?.({ channel: fresh }); fresh.onopen?.();
  finishInitialization(await factory(5));
  await vi.waitFor(() => expect(lastRequest(fresh)?.fileId).toBe('file'));
});
