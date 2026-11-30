import express from 'express';
import { createServer, type IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { RoomService } from './rooms';
import { createIceConfig } from './ice';

export function createApp(env: Record<string, string | undefined> = process.env) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' ws: wss:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    next();
  });
  const ice = createIceConfig(env);
  app.get('/health', (_req, res) => res.json({ ok: true, relayConfigured: ice.relayAvailable }));
  app.use(express.static(resolve('dist')));
  app.get('/', (_req, res) => res.sendFile(resolve('dist/index.html')));
  const server = createServer(app);
  const sockets = new Map<string, WebSocket>();
  const rooms = new RoomService((id, message) => {
    const socket = sockets.get(id);
    if (socket?.readyState === WebSocket.OPEN) {
      if (socket.bufferedAmount > 1024 * 1024) return socket.terminate();
      socket.send(JSON.stringify(message));
    }
  }, ice.getServers, ice.relayAvailable);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false });
  const configuredLimit = Number(env.SIGNAL_UPGRADE_LIMIT);
  const upgradeLimit = Number.isSafeInteger(configuredLimit) && configuredLimit >= 1 && configuredLimit <= 2000 ? configuredLimit : 60;
  const attempts = new Map<string, { count: number; since: number }>();
  server.on('upgrade', (req, socket, head) => {
    const origin = req.headers.origin;
    let validOrigin = false;
    try { validOrigin = !!origin && (env.PUBLIC_ORIGIN ? origin === env.PUBLIC_ORIGIN : new URL(origin).host === req.headers.host); } catch { /* Reject malformed origins. */ }
    const address = req.socket.remoteAddress ?? 'unknown';
    const now = Date.now();
    let rate = attempts.get(address);
    if (!rate || now - rate.since > 60_000) { rate = { count: 0, since: now }; attempts.set(address, rate); }
    rate.count++;
    if (req.url !== '/signal' || !validOrigin || rate.count > upgradeLimit || sockets.size >= 2000) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  wss.on('connection', (socket: WebSocket, request: IncomingMessage) => {
    // Use the transport address; arbitrary forwarding headers cannot set budgets.
    const networkKey = request.socket.remoteAddress ?? 'unknown';
    const id = randomUUID(); sockets.set(id, socket);
    let count = 0, joins = 0, resumes = 0, windowStart = Date.now(), alive = true;
    socket.on('pong', () => { alive = true; });
    const heartbeat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false; socket.ping();
    }, 20_000);
    socket.on('message', (data, binary) => {
      if (Date.now() - windowStart > 60_000) { count = 0; joins = 0; resumes = 0; windowStart = Date.now(); }
      if (binary || ++count > 1000) return socket.close(1008, 'Message limit exceeded');
      try {
        const message: unknown = JSON.parse(data.toString());
        if (message && typeof message === 'object' && 'type' in message && (message.type === 'join' || message.type === 'join-code' || message.type === 'create') && ++joins > 20)
          return socket.close(1008, 'Too many room requests');
        if (message && typeof message === 'object' && 'type' in message && (message.type === 'resume' || message.type === 'terminate') && ++resumes > 30)
          return socket.close(1008, 'Too many recovery requests');
        rooms.handle(id, message, networkKey);
      } catch { socket.send(JSON.stringify({ type: 'error', message: 'Invalid message.' })); }
    });
    socket.on('error', () => { socket.terminate(); });
    socket.on('close', () => { clearInterval(heartbeat); rooms.disconnect(id); sockets.delete(id); });
  });
  const cleanup = setInterval(() => {
    rooms.cleanup();
    for (const [ip, rate] of attempts) if (Date.now() - rate.since > 60_000) attempts.delete(ip);
  }, 60_000);
  cleanup.unref();
  server.on('close', () => { clearInterval(cleanup); for (const socket of sockets.values()) socket.terminate(); wss.close(); });
  let shutdownPromise: Promise<void> | undefined;
  function shutdown(): Promise<void> {
    if (shutdownPromise) return shutdownPromise;
    for (const socket of sockets.values()) socket.terminate();
    shutdownPromise = new Promise(resolve => server.close(() => resolve()));
    return shutdownPromise;
  }
  return { server, wss, shutdown };
}
