import { randomInt } from 'node:crypto';

/** Codes locate a room for approval; they are never participant credentials. */
export class RoomCodes {
  private byCode = new Map<string, string>();
  private byRoom = new Map<string, string>();

  constructor(private generate: () => number = () => randomInt(1_000_000)) {}

  create(roomId: string): string {
    const existing = this.byRoom.get(roomId);
    if (existing) return existing;
    for (let attempt = 0; attempt < 64; attempt++) {
      const code = this.generate().toString().padStart(6, '0');
      if (!/^[0-9]{6}$/.test(code) || this.byCode.has(code)) continue;
      this.byCode.set(code, roomId);
      this.byRoom.set(roomId, code);
      return code;
    }
    throw new Error('Could not allocate a room code. Try again.');
  }

  find(code: string) { return this.byCode.get(code); }

  remove(roomId: string) {
    const code = this.byRoom.get(roomId);
    if (code !== undefined) this.byCode.delete(code);
    this.byRoom.delete(roomId);
  }
}
