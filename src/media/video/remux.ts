/** A separate worker keeps container parsing off the UI and terminates on cancel. */
export function createMp4Copy(file: File, signal: AbortSignal, onProgress: (progress: number) => void): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./remux.worker.ts', import.meta.url), { type: 'module' });
    const cleanup = () => { clearTimeout(timer); worker.terminate(); signal.removeEventListener('abort', cancel); };
    const cancel = () => { cleanup(); reject(new DOMException('MP4 copy cancelled. Original remains available.', 'AbortError')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('MP4 copy timed out. Original remains available.')); }, 120_000);
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = event => {
      if (typeof event.data.progress === 'number') { onProgress(Math.max(0, Math.min(1, event.data.progress))); return; }
      cleanup();
      if (event.data.blob instanceof Blob) resolve(event.data.blob);
      else reject(new Error(event.data.error || 'MP4 copy failed. Original remains available.'));
    };
    worker.onerror = () => { cleanup(); reject(new Error('MP4 copy failed. Original remains available.')); };
    worker.postMessage({ file });
  });
}
