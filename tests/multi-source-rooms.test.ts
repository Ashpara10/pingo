import { afterEach, expect, it, vi } from 'vitest';
import { RoomService } from '../server/rooms';
import type { ServerMessage } from '../shared/protocol';

afterEach(() => vi.useRealTimers());
const file = (id: string, size = 5) => ({ id, name: id + '.txt', size, mime: 'text/plain', sha256: 'a'.repeat(64) });
function setup() {
  const messages = new Map<string, ServerMessage[]>();
  const service = new RoomService((id, message) => messages.set(id, [...(messages.get(id) ?? []), message]), () => []);
  function last<T extends ServerMessage['type']>(id: string, type: T) {
    const value = messages.get(id)?.filter(message => message.type === type).at(-1);
    if (!value) throw new Error('Missing ' + type + ' for ' + id);
    return value as Extract<ServerMessage, { type: T }>;
  }
  service.handle('owner', { type: 'create', name: 'Owner' });
  const room = last('owner', 'created');
  function join(id: string, approve = true) {
    service.handle(id, { type: 'join', name: id, roomId: room.roomId, invite: room.invite });
    if (approve) service.handle('owner', { type: 'approve', peerId: id });
  }
  return { service, messages, last, room, join };
}

it('aggregates files from approved members and attributes each source authoritatively', () => {
  const h = setup(); h.join('a'); h.join('b');
  h.service.handle('owner', { type: 'manifest', files: [file('owner-file')] });
  h.service.handle('a', { type: 'manifest', files: [file('member-file')] });
  for (const id of ['owner', 'a', 'b']) {
    expect(h.last(id, 'manifest').files.map(file => [file.id, file.sourceId])).toEqual([
      ['owner-file', 'owner'], ['member-file', 'a'],
    ]);
  }
});

it('rejects source impersonation, ID replacement, and conversion parents belonging to another member', () => {
  const h = setup(); h.join('a');
  h.service.handle('owner', { type: 'manifest', files: [file('original')] });
  for (const files of [
    [{ ...file('fake'), sourceId: 'owner' }],
    [file('original')],
    [{ ...file('copy'), originalId: 'original' }],
  ]) {
    h.service.handle('a', { type: 'manifest', files });
    expect(h.last('a', 'error').message).toMatch(/source|identifier|original|parent/i);
  }
  expect(h.last('owner', 'manifest').files).toHaveLength(1);
});

it('retains approval and room boundaries for publication and mesh signaling', () => {
  const h = setup(); h.join('a'); h.join('b'); h.join('pending', false);
  h.service.handle('pending', { type: 'manifest', files: [file('private')] });
  expect(h.last('pending', 'error').message).toMatch(/approved/i);
  expect(h.messages.get('pending')?.some(message => message.type === 'manifest')).toBe(false);
  h.service.handle('a', { type: 'signal', peerId: 'b', generation: 0, signal: { description: { type: 'offer', sdp: 'test' } } });
  expect(h.last('b', 'signal').peerId).toBe('a');
  h.service.handle('other-owner', { type: 'create', name: 'Other' });
  h.service.handle('a', { type: 'signal', peerId: 'other-owner', generation: 0, signal: { description: { type: 'offer', sdp: 'test' } } });
  expect(h.last('a', 'error').message).toMatch(/approved/i);
  h.service.handle('a', { type: 'approve', peerId: 'pending' });
  expect(h.last('a', 'error').message).toMatch(/owner|sender/i);
});

it('applies byte and file limits across sources and reconciles a rejected publication', () => {
  const h = setup(); h.join('a');
  h.service.handle('owner', { type: 'manifest', files: [0, 1, 2, 3, 4].map(i => file('big-' + i, 100_000_000)) });
  h.service.handle('a', { type: 'manifest', files: [file('extra')] });
  expect(h.last('a', 'error').message).toMatch(/500 MB|limit/i);
  expect(h.last('a', 'manifest').files).toHaveLength(5);
  h.service.handle('owner', { type: 'manifest', files: Array.from({ length: 200 }, (_, i) => file('small-' + i, 0)) });
  h.service.handle('a', { type: 'manifest', files: [file('extra', 0)] });
  expect(h.last('a', 'error').message).toMatch(/200|limit/i);
});

it('withdraws only departed source files and informs every surviving approved member', () => {
  const h = setup(); h.join('a'); h.join('b');
  h.service.handle('owner', { type: 'manifest', files: [file('owner-file')] });
  h.service.handle('a', { type: 'manifest', files: [file('a-file')] });
  h.service.handle('b', { type: 'manifest', files: [file('b-file')] });
  h.service.handle('a', { type: 'leave' });
  for (const id of ['owner', 'b']) {
    expect(h.last(id, 'peer-left').peerId).toBe('a');
    expect(h.last(id, 'manifest').files.map(file => file.id)).toEqual(['owner-file', 'b-file']);
  }
});

it('resumes source identity and generation-scoped member-to-member connectivity', () => {
  const h = setup(); h.join('a'); h.join('b');
  const identity = h.last('a', 'joined').recovery!;
  h.service.handle('a', { type: 'manifest', files: [file('a-file')] });
  h.service.handle('a', { type: 'reconnect', peerId: 'b', generation: 0 });
  expect(h.last('b', 'reconnect-peer').generation).toBe(1);
  h.service.disconnect('a');
  h.service.handle('a-new', { type: 'resume', roomId: identity.roomId, participantId: identity.participantId, token: identity.token });
  const resumed = h.last('a-new', 'resumed');
  expect(resumed.files?.find(file => file.id === 'a-file')?.sourceId).toBe('a');
  expect(resumed.generations.b).toBe(1);
  expect(resumed.peers?.some(peer => peer.id === 'owner')).toBe(true);
  h.service.handle('a', { type: 'manifest', files: [] });
  expect(h.last('a', 'error')).toBeDefined();
});

it('keeps a completed local copy shareable when its original cannot be restored', () => {
  const h = setup(); h.join('a');
  const copy = { ...file('copy'), originalId: 'original' };
  h.service.handle('a', { type: 'manifest', files: [file('original'), copy] });
  h.service.handle('a', { type: 'manifest', files: [copy] });
  expect(h.messages.get('a')?.filter(message => message.type === 'error')).toHaveLength(0);
  h.service.handle('a', { type: 'manifest', files: [copy, file('later')] });
  expect(h.last('owner', 'manifest').files.map(file => file.id)).toEqual(['copy', 'later']);
});
