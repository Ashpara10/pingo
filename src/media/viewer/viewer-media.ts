import type { SharedFile } from '../../../shared/protocol';
import { createDisplayImage } from '../images/convert';
import { imageDimensions, sniffImageKind, validateDimensions } from '../images/images';

export type ViewerMedia = {
  kind: 'image' | 'video' | 'audio' | 'text' | 'details';
  sourceUrl: string;
  displayUrl?: string;
  text?: string;
  truncated?: boolean;
  width?: number;
  height?: number;
  note?: string;
  dispose: () => void;
};

const TEXT_BYTES = 65_536;
function checkAbort(signal: AbortSignal) { if (signal.aborted) throw new DOMException('Preview cancelled.', 'AbortError'); }

/** Inspect bounded headers before allowing an image decoder to allocate pixels. */
export async function prepareViewerMedia(file: File, signal: AbortSignal): Promise<ViewerMedia> {
  const urls: string[] = [];
  const url = (blob: Blob) => { const value = URL.createObjectURL(blob); urls.push(value); return value; };
  const dispose = () => { urls.splice(0).forEach(value => URL.revokeObjectURL(value)); };
  try {
    checkAbort(signal);
    const bytes = new Uint8Array(await file.slice(0, 1_048_576).arrayBuffer());
    checkAbort(signal);
    const sourceUrl = url(file.slice(0, file.size, 'application/octet-stream')), base = { sourceUrl, dispose };
    const kind = sniffImageKind(bytes);
    const signature = String.fromCharCode(...bytes.subarray(0, 6));
    const gif = signature === 'GIF87a' || signature === 'GIF89a';
    if (kind || gif) {
      if (kind === 'heic') {
        try {
          const rendition = await createDisplayImage(file, signal);
          checkAbort(signal);
          return { ...base, kind: 'image', displayUrl: url(rendition), note: 'HEIC display rendition. Download keeps the original bytes.' };
        } catch (error) {
          checkAbort(signal);
          return { ...base, kind: 'details', note: error instanceof Error ? `${error.message} Download the original to open it.` : 'HEIC preview failed. Download the original to open it.' };
        }
      }
      const dimensions = gif && bytes.length >= 10
        ? [bytes[6] | bytes[7] << 8, bytes[8] | bytes[9] << 8]
        : kind ? imageDimensions(bytes, kind) : null;
      if (!dimensions) return { ...base, kind: 'details', note: 'Image dimensions could not be checked safely. Download the original to open it.' };
      const [width, height] = dimensions;
      try { validateDimensions(width, height); }
      catch { return { ...base, kind: 'details', note: 'Images above 24 megapixels cannot be previewed here. Download the original to open it.' }; }
      const mime = gif ? 'image/gif' : `image/${kind}`;
      return { ...base, kind: 'image', displayUrl: url(file.slice(0, file.size, mime)), width, height };
    }
    if (file.type.startsWith('image/') || /\.(svg|avif|heic|heif|jpe?g|png|webp|gif|bmp|tiff?)$/i.test(file.name))
      return { ...base, kind: 'details', note: 'This image format cannot be previewed safely here. Download the original to open it.' };
    if (file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|ogv)$/i.test(file.name)) return { ...base, kind: 'video', displayUrl: url(file.slice(0, file.size, file.type.startsWith('video/') ? file.type : /\.mov$/i.test(file.name) ? 'video/quicktime' : /\.webm$/i.test(file.name) ? 'video/webm' : /\.ogv$/i.test(file.name) ? 'video/ogg' : 'video/mp4')) };
    if (file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name)) return { ...base, kind: 'audio', displayUrl: url(file.slice(0, file.size, file.type.startsWith('audio/') ? file.type : /\.wav$/i.test(file.name) ? 'audio/wav' : /\.ogg$/i.test(file.name) ? 'audio/ogg' : /\.flac$/i.test(file.name) ? 'audio/flac' : /\.m4a$/i.test(file.name) ? 'audio/mp4' : /\.aac$/i.test(file.name) ? 'audio/aac' : 'audio/mpeg')) };
    if (file.type.startsWith('text/') || /\.(txt|md|log|json|csv|ya?ml)$/i.test(file.name)) {
      const text = await file.slice(0, TEXT_BYTES).text(); checkAbort(signal);
      return { ...base, kind: 'text', text, truncated: file.size > TEXT_BYTES };
    }
    return { ...base, kind: 'details', note: 'Content preview unavailable. Download the original to open it in a compatible app.' };
  } catch (error) { dispose(); throw error; }
}

export function viewerDescription(file: SharedFile): string {
  if (file.mime === 'application/pdf' || /\.pdf$/i.test(file.name)) return 'PDF document';
  if (file.mime.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(file.name)) return 'Image';
  if (file.mime.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name)) return 'Video';
  if (file.mime.startsWith('audio/')) return 'Audio';
  return file.mime || 'File';
}
