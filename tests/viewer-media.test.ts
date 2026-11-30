import { afterEach, expect, it, vi } from 'vitest';
import { prepareViewerMedia } from '../src/media/viewer/viewer-media';

afterEach(() => vi.restoreAllMocks());
it('keeps active documents download-only and revokes their URLs', async () => {
  const blobs: Blob[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => { blobs.push(blob as Blob); return `blob:test-${blobs.length}`; });
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const original = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'drawing.svg', { type: 'image/svg+xml' });
  const media = await prepareViewerMedia(original, new AbortController().signal);
  expect(media.kind).toBe('details');
  expect(blobs[0].type).toBe('application/octet-stream');
  expect(await blobs[0].text()).toBe(await original.text());
  media.dispose(); expect(revoke).toHaveBeenCalledWith(media.sourceUrl);
});
it('overrides an active-document MIME on extension-detected video', async () => {
  const blobs: Blob[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => { blobs.push(blob as Blob); return `blob:test-${blobs.length}`; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const media = await prepareViewerMedia(new File(['<script>bad()</script>'], 'clip.mov', { type: 'text/html' }), new AbortController().signal);
  expect(media.kind).toBe('video');
  expect(blobs.map(blob => blob.type)).toEqual(['application/octet-stream', 'video/quicktime']);
  media.dispose();
});
