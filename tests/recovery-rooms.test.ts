import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoomService } from '../server/rooms';

function setup() {
  const messages = new Map<string, any[]>();
  let iceNumber = 0;
  const service = new RoomService((id, message) => messages.set(id, [...(messages.get(id) ?? []), message]),
    () => [{ urls: 'turn:localhost', username: String(++iceNumber) }], true);
  const last = (id: string, type?: string) => type ? messages.get(id)?.filter(m => m.type === type).at(-1) : messages.get(id)?.at(-1);
  service.handle('owner', { type: 'create', name: 'Sender' });
  const created = last('owner');
  const join = (id: string, approve = true) => {
    service.handle(id, { type: 'join', roomId: created.roomId, invite: created.invite, name: id });
    if (approve) service.handle('owner', { type: 'approve', peerId: id });
    return (last(id, 'joined') ?? last(id, 'waiting')).recovery;
  };
  const resume = (socket: string, identity: any) => service.handle(socket, { type: 'resume', ...identity });
  return { service, messages, last, created, join, resume };
}

afterEach(() => vi.useRealTimers());
describe('retained room recovery', () => {
  it('restores stable sender identity, invitation, manifest and fresh ICE', () => {
    const { service, created, last, resume } = setup();
    service.handle('owner', { type: 'manifest', files: [{ id: 'f', name: 'x', mime: '', size: 1, sha256: 'a'.repeat(64) }] });
    service.disconnect('owner');
    resume('new-owner', created.recovery);
    expect(last('new-owner', 'resumed')).toMatchObject({ type: 'resumed', selfId: 'owner', ownerId: 'owner', ownerOnline: true,
      recovery: { invite: created.invite }, files: [{ id: 'f' }] });
    expect(last('new-owner', 'resumed').iceServers).not.toEqual(created.iceServers);
  });
  it('restores approved membership but keeps pending credentials without metadata or ICE', () => {
    const { service, last, join, resume } = setup();
    const approved = join('a'); const pending = join('b', false);
    service.disconnect('a'); service.disconnect('b');
    resume('a2', approved); resume('b2', pending);
    expect(last('a2', 'resumed')).toMatchObject({ type: 'resumed', approved: true, selfId: 'a' });
    expect(last('b2')).toMatchObject({ type: 'resumed', approved: false, iceServers: [] });
    expect(last('b2').files).toBeUndefined();
    expect(last('b2').recovery.token).toBe(pending.token);
  });
  it('recovers explicit approval even when the approval response was lost', () => {
    const { service, last, join, resume } = setup();
    const pending = join('a', false);
    service.handle('owner', { type: 'approve', peerId: 'a' });
    service.disconnect('a'); resume('a2', pending);
    expect(last('a2', 'resumed')).toMatchObject({ type: 'resumed', approved: true, selfId: 'a' });
  });
  it('rejects wrong tokens and cross-participant credentials', () => {
    const { last, created, join, resume } = setup();
    const guest = join('a');
    resume('bad', { ...created.recovery, token: guest.token });
    expect(last('bad').type).toBe('resume-rejected');
    resume('bad', { ...guest, token: 'x'.repeat(43) });
    expect(last('bad').type).toBe('resume-rejected');
  });
  it('ignores stale socket close, leave, manifest and signaling after replacement', () => {
    const { service, messages, created, join, resume, last } = setup(); join('a');
    resume('owner2', created.recovery);
    service.disconnect('owner'); service.handle('owner', { type: 'leave' });
    const before = messages.get('a')!.length;
    service.handle('owner', { type: 'manifest', files: [] });
    service.handle('owner', { type: 'signal', peerId: 'a', generation: 0, signal: { description: { type: 'offer', sdp: 'old' } } });
    expect(messages.get('a')!.length).toBe(before);
    service.handle('owner2', { type: 'manifest', files: [] });
    expect(last('a').type).toBe('manifest');
  });
  it('retains five offline approvals until explicit removal revokes credentials', () => {
    const { service, last, join, resume } = setup();
    const first = join('g0'); service.disconnect('g0');
    for (let i = 1; i < 6; i++) join(`g${i}`);
    expect(last('owner').type).toBe('error');
    service.handle('owner', { type: 'remove', peerId: 'g0' });
    service.handle('owner', { type: 'approve', peerId: 'g5' });
    expect(last('g5', 'joined')).toBeDefined();
    resume('g0new', first); expect(last('g0new').type).toBe('resume-rejected');
  });
  it('expires after 24 continuous sender-offline hours despite receiver traffic', () => {
    vi.useFakeTimers();
    const { service, created, join, resume, last } = setup(); const guest = join('a');
    service.disconnect('owner');
    vi.advanceTimersByTime(23 * 60 * 60 * 1000); resume('a2', guest);
    vi.advanceTimersByTime(60 * 60 * 1000); service.cleanup();
    resume('owner2', created.recovery); expect(last('owner2').type).toBe('resume-rejected');
    expect(last('a2').type).toBe('closed');
  });
  it('cancels the expiry deadline when sender returns and starts a new deadline on next loss', () => {
    vi.useFakeTimers(); const { service, created, resume, last } = setup();
    service.disconnect('owner'); vi.advanceTimersByTime(23 * 60 * 60 * 1000);
    resume('owner2', created.recovery); vi.advanceTimersByTime(2 * 60 * 60 * 1000); service.cleanup();
    service.disconnect('owner2'); resume('owner3', created.recovery);
    expect(last('owner3', 'resumed').type).toBe('resumed');
  });
  it('authenticates terminal intents without resuming and revokes whole sender room', () => {
    const { service, created, last, join, resume } = setup(); const guest = join('a'); service.disconnect('owner');
    service.handle('terminal', { type: 'terminate', ...created.recovery, token: guest.token });
    expect(last('terminal').type).toBe('resume-rejected');
    service.handle('terminal', { type: 'terminate', ...created.recovery });
    expect(last('terminal').type).toBe('terminated'); expect(last('a').type).toBe('closed');
    resume('owner2', created.recovery); expect(last('owner2').type).toBe('resume-rejected');
  });
  it('coalesces concurrent reconnects and filters delayed signaling generations', () => {
    const { service, last, messages, join } = setup(); join('a');
    service.handle('a', { type: 'reconnect', peerId: 'owner', generation: 0 });
    service.handle('owner', { type: 'reconnect', peerId: 'a', generation: 0 });
    expect(last('owner')).toMatchObject({ type: 'reconnect-peer', peerId: 'a', generation: 1 });
    expect(last('a')).toMatchObject({ type: 'reconnect-peer', peerId: 'owner', generation: 1 });
    const before = messages.get('a')!.length;
    service.handle('owner', { type: 'signal', peerId: 'a', generation: 0, signal: { description: { type: 'offer', sdp: 'old' } } });
    expect(messages.get('a')!.length).toBe(before);
    service.handle('owner', { type: 'signal', peerId: 'a', generation: 1, signal: { description: { type: 'offer', sdp: 'new' } } });
    expect(last('a')).toMatchObject({ type: 'signal', generation: 1 });
  });
  it('refreshes ICE credentials for both endpoints on each peer-only reconnect', () => {
    const { service, last, created, join } = setup();
    join('a');
    const joined = last('a', 'joined');
    service.handle('a', { type: 'reconnect', peerId: 'owner', generation: 0 });
    const ownerFirst = last('owner', 'reconnect-peer');
    const receiverFirst = last('a', 'reconnect-peer');
    expect(ownerFirst.iceServers).toHaveLength(1);
    expect(receiverFirst.iceServers).toHaveLength(1);
    expect(ownerFirst.iceServers).not.toEqual(created.iceServers);
    expect(receiverFirst.iceServers).not.toEqual(joined.iceServers);
    expect(ownerFirst.relayAvailable).toBe(true);
    expect(receiverFirst.relayAvailable).toBe(true);
    service.handle('owner', { type: 'reconnect', peerId: 'a', generation: 1 });
    expect(last('owner', 'reconnect-peer').iceServers).not.toEqual(ownerFirst.iceServers);
    expect(last('a', 'reconnect-peer').iceServers).not.toEqual(receiverFirst.iceServers);
  });
  it('provides health pongs without creating membership', () => {
    const { service, last } = setup(); service.handle('unbound', { type: 'ping', nonce: 'health' });
    expect(last('unbound')).toEqual({ type: 'pong', nonce: 'health' });
  });
});
