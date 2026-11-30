import { expect, it } from 'vitest';
import { createPreview, validateImagePreview } from '../src/media/previews/previews';
import { previewMessageSchema } from '../shared/previews';
import { readFileSync } from 'node:fs';

it('accepts small JPEG previews but rejects declared giant dimensions', () => {
  const bytes = readFileSync('tests/fixtures/rotated.jpg');
  expect(validateImagePreview(`data:image/jpeg;base64,${bytes.toString('base64')}`)).toBe(true);
  const bad = Buffer.from(bytes);
  for (let i = 0; i + 9 < bad.length; i++) {
    if (bad[i] === 0xff && bad[i + 1] === 0xc0) { bad.writeUInt16BE(8000, i + 5); break; }
  }
  expect(validateImagePreview(`data:image/jpeg;base64,${bad.toString('base64')}`)).toBe(false);
});

it('previews a bounded text snippet without changing the source', async () => {
  const source = new File(['<script>example</script>\nHello '.repeat(300)], 'notes.txt', { type: 'text/plain' });
  const preview = await createPreview(source);
  expect(preview.kind).toBe('text');
  if (preview.kind !== 'text') throw new Error('Missing text preview');
  expect(preview.text.length).toBeLessThanOrEqual(2048);
  expect(preview.text.startsWith('<script>example</script>')).toBe(true);
  expect((await source.text()).length).toBeGreaterThan(2048);
});
it('does not treat binary or unsupported documents as executable previews', async () => {
  expect(await createPreview(new File([new Uint8Array([0, 1, 2])], 'binary.txt', { type: 'text/plain' }))).toEqual({ kind: 'none' });
  expect(await createPreview(new File(['<script>unsafe</script>'], 'page.html', { type: 'text/html' }))).toEqual({ kind: 'none' });
  expect(await createPreview(new File(['pdf'], 'document.pdf', { type: 'application/pdf' }))).toEqual({ kind: 'none' });
});
it('rejects oversized preview messages and active-content image URLs', () => {
  expect(previewMessageSchema.safeParse({ type: 'result', fileId: 'a', sha256: 'a'.repeat(64), preview: { kind: 'text', text: 'x'.repeat(2049) } }).success).toBe(false);
  expect(previewMessageSchema.safeParse({ type: 'result', fileId: 'a', sha256: 'a'.repeat(64), preview: { kind: 'image', dataUrl: 'data:image/svg+xml,<svg/>' } }).success).toBe(false);
  expect(validateImagePreview('data:image/jpeg;base64,bm90IGFuIGltYWdl')).toBe(false);
});
