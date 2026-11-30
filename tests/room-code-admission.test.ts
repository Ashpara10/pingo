import { afterEach, expect, it, vi } from 'vitest';
import { RoomService } from '../server/rooms';
import type { ServerMessage } from '../shared/protocol';

afterEach(() => vi.useRealTimers());

function harness() {
  const messages = new Map<string, ServerMessage[]>();
  const service = new RoomService((socket, message) => {
    messages.set(socket, [...(messages.get(socket) ?? []), message]);
  }, () => [{ urls: 'stun:local.test' }]);
  function last<T extends ServerMessage['type']>(socket: string, type: T): Extract<ServerMessage, { type: T }> {
    const message = messages.get(socket)?.filter(message => message.type === type).at(-1);
    if (!message) throw new Error('Expected ' + type);
    return message as Extract<ServerMessage, { type: T }>;
  }
  service.handle('owner', { type: 'create', name: 'Owner' });
  return { messages, service, last, room: last('owner', 'created') };
}

it('code entry requests approval and grants no metadata or ICE until approved', () => {
  const h = harness();
  expect(h.room.roomCode).toMatch(/^[0-9]{6}$/);
  h.service.handle('owner', { type: 'manifest', files: [{ id: 'secret', name: 'private.txt', size: 1, mime: 'text/plain', sha256: 'a'.repeat(64) }] });
  h.service.handle('guest', { type: 'join-code', code: h.room.roomCode, name: 'Maya' }, 'network-a');
  expect(h.messages.get('guest')?.map(message => message.type)).toEqual(['waiting']);
  expect(h.last('guest', 'waiting').recovery?.invite).toBeUndefined();
  h.service.handle('guest', { type: 'signal', peerId: 'owner', generation: 0, signal: { description: { type: 'offer', sdp: 'x' } } });
  expect(h.last('guest', 'error').message).toMatch(/approved/i);
  h.service.handle('owner', { type: 'approve', peerId: 'guest' });
  const joined = h.last('guest', 'joined');
  expect(joined.files[0].id).toBe('secret');
  expect(joined.iceServers).toHaveLength(1);
  expect(joined.roomCode).toBe(h.room.roomCode);
  expect(joined.recovery?.invite).toBe(h.room.invite);
  expect(joined.recovery?.token).not.toBe(h.room.recovery?.token);
});

it('keeps the code and approved invitation available across reconnect', () => {
  const h = harness();
  h.service.handle('guest', { type: 'join-code', code: h.room.roomCode, name: 'Maya' });
  h.service.handle('owner', { type: 'approve', peerId: 'guest' });
  const identity = h.last('guest', 'joined').recovery!;
  h.service.disconnect('owner'); h.service.disconnect('guest');
  h.service.handle('new-guest', { type: 'resume', roomId: identity.roomId, participantId: identity.participantId, token: identity.token });
  expect(h.last('new-guest', 'resumed').roomCode).toBe(h.room.roomCode);
  expect(h.last('new-guest', 'resumed').recovery.invite).toBe(h.room.invite);
  h.service.handle('late', { type: 'join-code', code: h.room.roomCode, name: 'Rohan' });
  expect(h.last('late', 'waiting').recovery?.invite).toBeUndefined();
});

it('revokes the code when the room ends', () => {
  const h = harness(); h.service.handle('owner', { type: 'leave' });
  h.service.handle('late', { type: 'join-code', code: h.room.roomCode, name: 'Maya' });
  expect(h.last('late', 'error').message).toMatch(/unavailable|invalid/i);
  expect(h.messages.get('late')?.some(message => message.type === 'waiting')).toBe(false);
});

it('revokes the code when the owner absence window expires', () => {
  vi.useFakeTimers(); vi.setSystemTime(0);
  const h = harness(); h.service.disconnect('owner');
  vi.setSystemTime(24 * 60 * 60 * 1000);
  h.service.handle('late', { type: 'join-code', code: h.room.roomCode, name: 'Maya' });
  expect(h.last('late', 'error').message).toMatch(/unavailable|invalid/i);
});

it('limits code attempts on one connection without allowing a valid-code bypass', () => {
  const h = harness();
  for (let i = 0; i < 10; i++) h.service.handle('guesser', { type: 'join-code', code: 'bad', name: 'Maya' }, 'same-network');
  h.service.handle('guesser', { type: 'join-code', code: h.room.roomCode, name: 'Maya' }, 'same-network');
  expect(h.last('guesser', 'error').message).toMatch(/too many/i);
  expect(h.messages.get('guesser')?.some(message => message.type === 'waiting')).toBe(false);
});

it('keeps the network budget across fresh connections and permits retry after its window', () => {
  vi.useFakeTimers(); vi.setSystemTime(0);
  const h = harness();
  for (let i = 0; i < 30; i++) {
    h.service.handle('guess-' + i, { type: 'join-code', code: '999999', name: 'Maya' }, 'shared-network');
    h.service.disconnect('guess-' + i);
  }
  h.service.handle('fresh', { type: 'join-code', code: h.room.roomCode, name: 'Maya' }, 'shared-network');
  expect(h.last('fresh', 'error').message).toMatch(/too many/i);
  vi.setSystemTime(60_001);
  h.service.handle('fresh', { type: 'join-code', code: h.room.roomCode, name: 'Maya' }, 'shared-network');
  expect(h.last('fresh', 'waiting')).toBeDefined();
});

it('enforces the six-device capacity regardless of the invitation method', () => {
  const h = harness();
  for (let i = 0; i < 6; i++) {
    h.service.handle('guest-' + i, { type: 'join-code', code: h.room.roomCode, name: 'Guest ' + i }, 'network-' + i);
    h.service.handle('owner', { type: 'approve', peerId: 'guest-' + i });
  }
  expect(h.last('owner', 'error').message).toMatch(/five|six|limit/i);
  expect(h.messages.get('guest-5')?.some(message => message.type === 'joined')).toBe(false);
});
