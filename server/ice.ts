import { createHmac, randomBytes } from 'node:crypto';

export function createIceConfig(env: Record<string, string | undefined>): { getServers: () => RTCIceServer[]; relayAvailable: boolean } {
  const stun = (env.STUN_URLS ?? '').split(',').map(s => s.trim()).filter(s => /^stuns?:/.test(s));
  const turn = (env.TURN_URLS ?? '').split(',').map(s => s.trim()).filter(s => /^turns?:/.test(s));
  const secret = env.TURN_SECRET;
  const relayAvailable = Boolean(turn.length && secret);
  return { relayAvailable, getServers: () => {
    const servers: RTCIceServer[] = stun.length ? [{ urls: stun }] : [];
    if (relayAvailable && secret) {
      const username = `${Math.floor(Date.now() / 1000) + 3600}:${randomBytes(12).toString('hex')}`;
      servers.push({ urls: turn, username, credential: createHmac('sha1', secret).update(username).digest('base64') });
    }
    return servers;
  } };
}
