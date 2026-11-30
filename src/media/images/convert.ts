import type { OutputFormat } from './images';

export function convertImage(file: File, format: OutputFormat, signal?: AbortSignal): Promise<Blob> {
  return runImageWorker(file, format, false, signal);
}

export function createImageThumbnail(file: File, signal?: AbortSignal): Promise<Blob> {
  return runImageWorker(file, 'jpeg', true, signal);
}
export function createDisplayImage(file: File, signal?: AbortSignal): Promise<Blob> {
  return runImageWorker(file, 'png', false, signal, 3072);
}

let imageWork: Promise<void> = Promise.resolve();
function runImageWorker(file: File, format: OutputFormat, thumbnail: boolean, signal?: AbortSignal, maxEdge?: number): Promise<Blob> {
  const job = imageWork.then(() => { signal?.throwIfAborted(); return executeImageWorker(file, format, thumbnail, signal, maxEdge); });
  imageWork = job.then(() => {}, () => {});
  if (!signal) return job;
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(new DOMException('Cancelled', 'AbortError')); };
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    job.then(value => { signal.removeEventListener('abort', abort); resolve(value); }, error => { signal.removeEventListener('abort', abort); reject(error); });
  });
}

function executeImageWorker(file: File, format: OutputFormat, thumbnail: boolean, signal?: AbortSignal, maxEdge?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./conversion.worker.ts', import.meta.url), { type: 'module' });
    const cleanup = () => { clearTimeout(timer); worker.terminate(); signal?.removeEventListener('abort', cancel); };
    const cancel = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('Conversion timed out. Share the original or retry.')); }, thumbnail ? 20_000 : 90_000);
    if (signal?.aborted) return cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onmessage = event => {
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.blob);
    };
    worker.onerror = () => { cleanup(); reject(new Error('Conversion failed. Your original is still available.')); };
    worker.postMessage({ file, format, thumbnail, maxEdge });
  });
}
