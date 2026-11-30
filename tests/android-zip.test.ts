import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { createDownloadArchive } from '../src/transfer/zip';

describe('ZIP image compatibility', () => {
  it('puts STORE sizes and CRCs in local headers for sequential mobile extractors', async () => {
    const names = ['transparent.png', 'rotated.jpg', 'sample.heic'];
    const inputs = await Promise.all(names.map(name => readFile(`tests/fixtures/${name}`)));
    const archive = await createDownloadArchive(inputs.reduce((sum, input) => sum + input.length, 0));
    try {
      for (let i = 0; i < names.length; i++) await archive.add(names[i], new Blob([new Uint8Array(inputs[i])]));
      const zip = new Uint8Array(await (await archive.finish()).arrayBuffer());
      const view = new DataView(zip.buffer);
      let directory = view.getUint32(zip.length - 6, true);
      let local = 0;
      for (let i = 0; i < names.length; i++) {
        expect(view.getUint32(local, true)).toBe(0x04034b50);
        // Android's ZipInputStream reads STORE entries from local headers. A data
        // descriptor leaves their sizes unknown, even when central extraction works.
        expect(view.getUint16(local + 6, true) & 0x0008).toBe(0);
        expect(view.getUint16(local + 8, true)).toBe(0);
        expect(view.getUint32(local + 14, true)).toBe(view.getUint32(directory + 16, true));
        expect(view.getUint32(local + 18, true)).toBe(inputs[i].length);
        expect(view.getUint32(local + 22, true)).toBe(inputs[i].length);
        const nameBytes = view.getUint16(local + 26, true);
        expect(new TextDecoder().decode(zip.subarray(local + 30, local + 30 + nameBytes))).toBe(names[i]);
        const start = local + 30 + nameBytes + view.getUint16(local + 28, true);
        expect(zip.subarray(start, start + inputs[i].length)).toEqual(new Uint8Array(inputs[i]));
        local = start + inputs[i].length;
        directory += 46 + view.getUint16(directory + 28, true) + view.getUint16(directory + 30, true) + view.getUint16(directory + 32, true);
      }
      expect(view.getUint32(local, true)).toBe(0x02014b50);
    } finally {
      await archive.dispose();
    }
  });
});
