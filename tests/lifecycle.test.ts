import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionLifecycle } from '../src/session/lifecycle';

beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
});
afterEach(() => vi.unstubAllGlobals());

function harness() {
  let pauseCount = 0, reconnectCount = 0;
  const restores: { current(): boolean; finish(): void }[] = [];
  const recovery = {
    record: undefined as { terminal?: boolean } | undefined,
    async claim() {}, releaseClaim() {}, async update() {},
  };
  const lifecycle = new SessionLifecycle(recovery, () => undefined, {
    restore: current => new Promise<void>(resolve => { restores.push({ current, finish: resolve }); }),
    pause: () => { pauseCount++; }, reconnect: () => { reconnectCount++; },
    offline() {}, warning() {},
  });
  return { lifecycle, restores, recovery, pauses: () => pauseCount, reconnects: () => reconnectCount };
}

it('keeps StrictMode replay from pausing the surviving attachment', async () => {
  const h = harness();
  const detach = h.lifecycle.attach(); detach();
  const activeDetach = h.lifecycle.attach();
  await Promise.resolve();
  expect(h.pauses()).toBe(0); expect(h.restores).toHaveLength(1);
  activeDetach(); await Promise.resolve(); expect(h.pauses()).toBe(1);
  h.restores[0].finish();
});

it('waits for suspended verification before restoring again', async () => {
  const h = harness(); h.lifecycle.attach();
  window.dispatchEvent(new Event('pagehide'));
  expect(h.restores[0].current()).toBe(false);
  window.dispatchEvent(new Event('pageshow'));
  expect(h.restores).toHaveLength(1);
  h.restores[0].finish();
  await vi.waitFor(() => expect(h.restores).toHaveLength(2));
  expect(h.restores[1].current()).toBe(true); h.restores[1].finish();
});

it('invalidates queued wake work when a room is replaced', async () => {
  const h = harness(); h.lifecycle.attach();
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(new Event('pageshow'));
  h.lifecycle.invalidate(); h.lifecycle.activate(); h.restores[0].finish();
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(h.restores).toHaveLength(1);
});

it('lets only the latest overlapping wake reconnect', async () => {
  const h = harness(); h.lifecycle.attach(); h.restores[0].finish();
  await Promise.resolve(); await Promise.resolve();
  h.recovery.record = {};
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('pageshow'));
  await Promise.resolve(); await Promise.resolve();
  expect(h.reconnects()).toBe(1);
});
