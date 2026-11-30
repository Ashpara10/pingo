import { describe, expect, it } from 'vitest';
import { RoomCodes } from '../server/room-codes';
import { clientMessageSchema } from '../shared/protocol';
import { parseRoomCode } from '../src/session/invitation';

describe('room code registry', () => {
  it('preserves leading zeroes and allocates a different code after a collision', () => {
    const values = [42, 42, 43];
    const codes = new RoomCodes(() => values.shift()!);
    expect(codes.create('first')).toBe('000042');
    expect(codes.create('second')).toBe('000043');
    expect(codes.find('000042')).toBe('first');
    expect(codes.find('000043')).toBe('second');
    expect(codes.create('first')).toBe('000042');
  });

  it('revokes a code without revoking another room', () => {
    let value = 0;
    const codes = new RoomCodes(() => value++);
    codes.create('first'); codes.create('second'); codes.remove('first');
    expect(codes.find('000000')).toBeUndefined();
    expect(codes.find('000001')).toBe('second');
    expect(codes.create('first')).toBe('000002');
  });

  it('bounds collision retries without replacing an existing valid code', () => {
    const codes = new RoomCodes(() => 7);
    codes.create('first');
    expect(() => codes.create('second')).toThrow(/code/i);
    expect(codes.find('000007')).toBe('first');
  });
});

describe('code entry validation', () => {
  it('normalizes pasted spaces without converting a code to a number', () => {
    expect(parseRoomCode(' 000 042 ')).toBe('000042');
    expect(parseRoomCode('123456')).toBe('123456');
    for (const input of ['12345', '1234567', '12a456', '', '１２３４５６', '+12345'])
      expect(parseRoomCode(input)).toBeNull();
  });

  it('accepts only six-digit strings and nonblank names in the wire protocol', () => {
    expect(clientMessageSchema.safeParse({ type: 'join-code', code: '000042', name: 'Maya' }).success).toBe(true);
    for (const input of [
      { type: 'join-code', code: 42, name: 'Maya' },
      { type: 'join-code', code: '1234', name: 'Maya' },
      { type: 'join-code', code: '123456', name: ' ' },
    ]) expect(clientMessageSchema.safeParse(input).success).toBe(false);
  });
});
