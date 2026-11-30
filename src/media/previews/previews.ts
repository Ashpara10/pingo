import type { Preview } from '../../../shared/previews';
import { createImageThumbnail } from '../images/convert';
import { imageKind, sniffImageKind, imageDimensions, validateDimensions } from '../images/images';

export async function createPreview(file: File, signal?: AbortSignal): Promise<Preview> {
  try {
    signal?.throwIfAborted();
    if (imageKind(file.name, file.type)) {
      const blob = await createImageThumbnail(file, signal);
      const dataUrl = await thumbnailUrl(blob);
      return validateImagePreview(dataUrl) ? { kind: 'image', dataUrl } : { kind: 'none' };
    }
    if (/^video\//.test(file.type) || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
      const dataUrl = await thumbnailUrl(await videoPoster(file, signal));
      return validateImagePreview(dataUrl) ? { kind: 'image', dataUrl } : { kind: 'none' };
    }
    if (/\.(txt|md|json|csv|log|ya?ml)$/i.test(file.name) || ['text/plain', 'text/csv', 'application/json', 'text/markdown'].includes(file.type)) {
      if (/\.(html?|svg|xml)$/i.test(file.name)) return { kind: 'none' };
      const text = new TextDecoder().decode(await file.slice(0, 2048).arrayBuffer()).slice(0, 2048);
      return /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) ? { kind: 'none' } : { kind: 'text', text };
    }
  } catch { /* Previews are optional; originals remain transferable. */ }
  return { kind: 'none' };
}

async function thumbnailUrl(blob: Blob): Promise<string> {
  if (blob.type !== 'image/jpeg' || blob.size > 8000) throw new Error('Invalid thumbnail.');
  return `data:image/jpeg;base64,${btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))}`;
}

export function validateImagePreview(dataUrl: string): boolean {
  if (dataUrl.length > 12_000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) return false;
  try {
    const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), char => char.charCodeAt(0));
    if (sniffImageKind(bytes) !== 'jpeg') return false;
    const dimensions = imageDimensions(bytes, 'jpeg');
    return !!dimensions && dimensions.every(value => value > 0 && value <= 192);
  } catch { return false; }
}

function videoPoster(file: File, signal?: AbortSignal): Promise<Blob> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    let rendering = false;
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); video.onloadedmetadata = null; video.onseeked = null; video.onloadeddata = null; video.onerror = null; video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); };
    const fail = () => { cleanup(); reject(new Error('Video preview unavailable.')); };
    const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(fail, 8000);
    const render = () => {
      if (rendering || video.readyState < 2) return;
      rendering = true;
      try {
        validateDimensions(video.videoWidth, video.videoHeight);
        const scale = Math.min(1, 192 / Math.max(video.videoWidth, video.videoHeight));
        const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(video.videoWidth * scale)); canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => {
          if (!blob) return fail();
          if (blob.size <= 8000) { cleanup(); resolve(blob); return; }
          const smaller = document.createElement('canvas'); smaller.width = Math.max(1, Math.round(canvas.width / 2)); smaller.height = Math.max(1, Math.round(canvas.height / 2));
          smaller.getContext('2d')!.drawImage(canvas, 0, 0, smaller.width, smaller.height);
          smaller.toBlob(result => { if (!result || result.size > 8000) return fail(); cleanup(); resolve(result); }, 'image/jpeg', 0.55);
        }, 'image/jpeg', 0.65);
      } catch { fail(); }
    };
    signal?.addEventListener('abort', abort, { once: true });
    video.muted = true; video.playsInline = true; video.preload = 'metadata'; video.onerror = fail;
    video.onloadedmetadata = () => {
      try { validateDimensions(video.videoWidth, video.videoHeight); } catch { fail(); return; }
      if (Number.isFinite(video.duration) && video.duration > 0) video.currentTime = Math.min(0.1, video.duration / 2);
      else render();
    };
    video.onseeked = render; video.onloadeddata = render; video.src = url;
  });
}
