import { describe, it, expect } from 'vitest';
import { RoomService } from '../server/rooms';

function setup() {
  const messages = new Map<string, any[]>();
  const service = new RoomService((id, message) => {
    messages.set(id, [...(messages.get(id) ?? []), message]);
  }, () => [{ urls: 'stun:localhost:3478' }]);
  const create = () => {
    service.handle('owner', { type: 'create', name: 'Sender' });
    return messages.get('owner')!.find(m => m.type === 'created');
  };
  return { service, messages, create };
}

describe('room authorization', () => {
  it('keeps manifests and ICE credentials hidden until sender approval', () => {
    const { service, messages, create } = setup();
    const room = create();
    service.handle('owner', { type: 'manifest', files: [{ id: 'file-1', name: 'private.jpg', size: 12, mime: 'image/jpeg', sha256: 'a'.repeat(64) }] });
    service.handle('guest', { type: 'join', roomId: room.roomId, invite: room.invite, name: 'Mom' });
    expect(messages.get('guest')!.map(m => m.type)).toEqual(['waiting']);
    service.handle('owner', { type: 'approve', peerId: 'guest' });
    expect(messages.get('guest')!.find(m => m.type === 'joined').files[0].name).toBe('private.jpg');
    expect(messages.get('guest')!.find(m => m.type === 'joined').iceServers).toHaveLength(1);
  });

  it('rejects invalid invitations and receiver attempts to approve or publish files', () => {
    const { service, messages, create } = setup();
    const room = create();
    service.handle('intruder', { type: 'join', roomId: room.roomId, invite: 'wrong', name: 'Bad' });
    expect(messages.get('intruder')!.at(-1).type).toBe('error');
    service.handle('guest', { type: 'join', roomId: room.roomId, invite: room.invite, name: 'Mom' });
    service.handle('guest', { type: 'approve', peerId: 'guest' });
    service.handle('guest', { type: 'manifest', files: [] });
    expect(messages.get('guest')!.slice(-2).every(m => m.type === 'error')).toBe(true);
    expect(messages.get('guest')!.some(m => m.type === 'joined')).toBe(false);
  });

  it('blocks signaling until approval and allows signaling between approved participants', () => {
    const { service, messages, create } = setup();
    const room = create();
    for (const id of ['a', 'b']) service.handle(id, { type: 'join', roomId: room.roomId, invite: room.invite, name: id });
    service.handle('a', { type: 'signal', peerId: 'owner', signal: { description: { type: 'offer', sdp: 'x' } } });
    expect(messages.get('a')!.at(-1).type).toBe('error');
    for (const id of ['a', 'b']) service.handle('owner', { type: 'approve', peerId: id });
    service.handle('a', { type: 'signal', peerId: 'b', signal: { description: { type: 'offer', sdp: 'x' } } });
    expect(messages.get('b')!.at(-1).type).toBe('signal');
    service.handle('owner', { type: 'signal', peerId: 'a', signal: { description: { type: 'offer', sdp: 'x' } } });
    expect(messages.get('a')!.at(-1).type).toBe('signal');
  });

  it('limits approved receivers to five and frees a slot when one leaves', () => {
    const { service, messages, create } = setup();
    const room = create();
    for (let i = 0; i < 6; i++) {
      service.handle(`g${i}`, { type: 'join', roomId: room.roomId, invite: room.invite, name: `Guest ${i}` });
      service.handle('owner', { type: 'approve', peerId: `g${i}` });
    }
    expect(messages.get('owner')!.at(-1).type).toBe('error');
    expect(messages.get('g5')!.some(m => m.type === 'joined')).toBe(false);
    service.handle('g0', { type: 'leave' });
    service.handle('owner', { type: 'approve', peerId: 'g5' });
    expect(messages.get('g5')!.filter(message => message.type === 'joined')).toHaveLength(1);
  });

  it('closes the room for pending and approved receivers when sender leaves', () => {
    const { service, messages, create } = setup();
    const room = create();
    for (const id of ['approved', 'pending']) service.handle(id, { type: 'join', roomId: room.roomId, invite: room.invite, name: id });
    service.handle('owner', { type: 'approve', peerId: 'approved' });
    service.handle('owner', { type: 'leave' });
    expect(messages.get('approved')!.at(-1).type).toBe('closed');
    expect(messages.get('pending')!.at(-1).type).toBe('closed');
    service.handle('late', { type: 'join', roomId: room.roomId, invite: room.invite, name: 'Late' });
    expect(messages.get('late')!.at(-1).type).toBe('error');
  });

  it('rejects malformed, duplicate, oversized manifests and over-budget rooms', () => {
    const { service, messages, create } = setup(); create();
    const file = { id: 'f', name: 'x', size: 100_000_001, mime: '', sha256: 'a'.repeat(64) };
    service.handle('owner', { type: 'manifest', files: [file] });
    expect(messages.get('owner')!.filter(message => message.type === 'error')).toHaveLength(1);
    file.size = 100_000_000;
    service.handle('owner', { type: 'manifest', files: Array.from({ length: 6 }, (_, i) => ({ ...file, id: String(i) })) });
    expect(messages.get('owner')!.filter(message => message.type === 'error')).toHaveLength(2);
    service.handle('owner', { type: 'manifest', files: [file, file] });
    expect(messages.get('owner')!.filter(message => message.type === 'error')).toHaveLength(3);
  });
});
