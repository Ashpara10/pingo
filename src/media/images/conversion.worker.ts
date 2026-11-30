import { detectAnimation, sniffImageKind, imageDimensions, validateDimensions, type OutputFormat } from './images';
import { MAX_FILE_BYTES } from '../../../shared/protocol';

self.onmessage = async (event: MessageEvent<{ file: File; format: OutputFormat; thumbnail?: boolean; maxEdge?: number }>) => {
  let bitmap: ImageBitmap | undefined;
  try {
    const { file, format, thumbnail = false, maxEdge } = event.data;
    const displayOnly = maxEdge === 3072;
    if (!['png', 'jpeg', 'webp'].includes(format) || file.size > MAX_FILE_BYTES) throw new Error('Unsupported conversion.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = sniffImageKind(bytes);
    if (!kind) throw new Error('This image format cannot be converted. Share the original instead.');
    if (!thumbnail && detectAnimation(bytes, kind)) throw new Error('Animated images must be shared as originals.');
    const dimensions = imageDimensions(bytes, kind);
    if (thumbnail && kind !== 'heic' && !dimensions) throw new Error('Preview dimensions could not be verified.');
    if (dimensions) validateDimensions(...dimensions);
    let imageData: ImageData | undefined;
    let width: number, height: number;
    if (kind === 'heic') {
      // HEIC sequence brands indicate animation; auxiliary still images are allowed.
      const brands = new TextDecoder('latin1').decode(bytes.subarray(8, 64));
      if (/hevc|hevx|msf1/.test(brands)) throw new Error('HEIC sequences must be shared as originals.');
      const initialize = (await import('libheif-js/libheif-wasm/libheif-bundle.mjs')).default;
      const lib = await initialize();
      const images = new lib.HeifDecoder().decode(bytes);
      try {
        const primary = images.find(image => image.is_primary()) ?? images[0];
        if (!primary) throw new Error('Could not decode this HEIC image.');
        width = primary.get_width(); height = primary.get_height();
        validateDimensions(width, height);
        imageData = new ImageData(width, height);
        imageData = await new Promise<ImageData>((resolve, reject) => primary.display(imageData!, result => result ? resolve(result) : reject(new Error('HEIC decoding failed.'))));
      } finally { images.forEach(image => image.free()); }
    } else {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      width = bitmap.width; height = bitmap.height;
      validateDimensions(width, height);
    }
    const scale = thumbnail || displayOnly ? Math.min(1, (thumbnail ? 192 : 3072) / Math.max(width, height)) : 1;
    const outputWidth = Math.max(1, Math.round(width * scale)), outputHeight = Math.max(1, Math.round(height * scale));
    const canvas = new OffscreenCanvas(outputWidth, outputHeight);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image conversion is not supported by this browser.');
    if (imageData && !thumbnail && !displayOnly) context.putImageData(imageData, 0, 0);
    else {
      if (imageData) bitmap = await createImageBitmap(imageData, { resizeWidth: outputWidth, resizeHeight: outputHeight, resizeQuality: 'high' });
      context.drawImage(bitmap!, 0, 0, outputWidth, outputHeight);
    }
    if (format === 'jpeg') {
      context.globalCompositeOperation = 'destination-over'; context.fillStyle = '#ffffff'; context.fillRect(0, 0, outputWidth, outputHeight);
    }
    let blob = await canvas.convertToBlob({ type: `image/${format}`, quality: thumbnail ? 0.65 : 0.92 });
    if (thumbnail && blob.size > 8000) {
      const smaller = new OffscreenCanvas(Math.max(1, Math.round(outputWidth / 2)), Math.max(1, Math.round(outputHeight / 2)));
      smaller.getContext('2d')!.drawImage(canvas, 0, 0, smaller.width, smaller.height);
      blob = await smaller.convertToBlob({ type: 'image/jpeg', quality: 0.55 });
      if (blob.size > 8000) throw new Error('Preview is too large.');
    }
    if (blob.type !== `image/${format}`) throw new Error('This browser cannot encode that output format. Choose PNG.');
    if (blob.size > MAX_FILE_BYTES) throw new Error('Converted image exceeds 100 MB. Choose another format or share the original.');
    self.postMessage({ blob, width, height });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Image conversion failed. Original remains available.' });
  } finally { bitmap?.close(); }
};
