import { createHmac } from 'node:crypto';
import { expect, it } from 'vitest';
import { createIceConfig } from '../server/ice';

it('issues expiring TURN credentials without exposing the shared secret', () => {
  const config = createIceConfig({ TURN_URLS: 'turn:relay.example:3478,turns:relay.example:5349', TURN_SECRET: 'test-secret', STUN_URLS: 'stun:relay.example:3478' });
  const servers = config.getServers();
  expect(config.relayAvailable).toBe(true);
  const turn = servers[1];
  expect(Number(turn.username!.split(':')[0])).toBeGreaterThan(Math.floor(Date.now() / 1000));
  expect(turn.credential).toBe(createHmac('sha1', 'test-secret').update(turn.username!).digest('base64'));
  expect(JSON.stringify(servers)).not.toContain('test-secret');
});
it('does not claim relay availability without TURN credentials', () => {
  expect(createIceConfig({}).getServers()).toEqual([]);
  expect(createIceConfig({ TURN_URLS: 'turn:localhost' }).relayAvailable).toBe(false);
});
