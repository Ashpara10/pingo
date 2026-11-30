import { test, expect } from '@playwright/test';
import WebSocket from 'ws';
import { createApp } from '../../server/app';

test('server shuts down with an active upgraded WebSocket', async () => {
  const app = createApp({});
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Missing server port');
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/signal`, { origin: `http://127.0.0.1:${address.port}` });
  try {
    await new Promise<void>((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    const started = Date.now();
    await app.shutdown();
    expect(Date.now() - started).toBeLessThan(3000);
    expect(app.server.listening).toBe(false);
  } finally { socket.terminate(); app.server.close(); }
});

test('signaling rejects cross-origin upgrade requests', async () => {
  const app = createApp({ PUBLIC_ORIGIN: 'https://files.example.test' });
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Missing server port');
  try {
    const status = await new Promise<number>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}/signal`, { origin: 'https://untrusted.example.test' });
      socket.once('open', () => { socket.terminate(); reject(new Error('Untrusted origin accepted')); });
      socket.once('unexpected-response', (_request, response) => { const status = response.statusCode ?? 0; response.resume(); resolve(status); socket.on('error', () => {}); socket.terminate(); });
      socket.once('error', reject);
    });
    expect(status).toBe(403);
  } finally { await app.shutdown(); }
});

test('signaling upgrade limit is configurable without removing the bound', async () => {
  const app = createApp({ SIGNAL_UPGRADE_LIMIT: '2' });
  await new Promise<void>(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Missing server port');
  try {
    const statuses: number[] = [];
    for (let index = 0; index < 3; index++) statuses.push(await new Promise<number>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${address.port}/signal`, { origin: `http://127.0.0.1:${address.port}` });
      socket.once('open', () => { socket.terminate(); resolve(101); });
      socket.once('unexpected-response', (_request, response) => {
        const status = response.statusCode ?? 0; response.resume(); socket.on('error', () => {}); socket.terminate(); resolve(status);
      });
      socket.once('error', reject);
    }));
    expect(statuses).toEqual([101, 101, 403]);
  } finally { await app.shutdown(); }
});
