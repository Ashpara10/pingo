export function parseRoomCode(value: string): string | null {
  const code = value.replace(/\s/g, '');
  return /^[0-9]{6}$/.test(code) ? code : null;
}

export function parseInvitation(value: string): { roomId: string; invite: string } | null {
  try {
    const raw = new URL(value, location.origin).hash.slice(1);
    const [roomId, invite] = new URLSearchParams(raw).get('join')?.split('.') ?? [];
    return roomId && invite && /^[\w-]+$/.test(roomId + invite) ? { roomId, invite } : null;
  } catch { return null; }
}
