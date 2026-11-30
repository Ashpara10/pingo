import { createApp } from './app';
const { server, shutdown } = createApp();
const port = Number(process.env.PORT ?? 3001);
server.listen(port, '0.0.0.0', () => {
  console.log(`Signaling server listening on port ${port}`);
  if (!process.env.TURN_URLS || !process.env.TURN_SECRET) console.log('TURN is not configured. Cross-network connections may fail.');
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => { void shutdown(); });
