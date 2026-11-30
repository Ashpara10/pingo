import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Development-only storage probes. Production checks exercise the actual application UI.
async function zipModule() {
  return ts.transpileModule(await readFile('src/transfer/zip.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
}

test('ZIP uses real OPFS, reads after finish, and removes storage only on disposal', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const { createDownloadArchive } = await import(url);
    URL.revokeObjectURL(url);
    const directory = await navigator.storage.getDirectory();
    const files = async () => {
      const names: string[] = [];
      for await (const [name] of directory as unknown as AsyncIterable<[string, FileSystemHandle]>) {
        if (name.startsWith('nearby-download-')) names.push(name);
      }
      return names;
    };
    const before = await files();
    const archive = await createDownloadArchive(200_000_000);
    try {
      const payload = new Uint8Array(150_000);
      for (let index = 0; index < payload.length; index++) payload[index] = index % 251;
      await archive.add('unchanged.bin', new Blob([payload]));
      const blob: Blob = await archive.finish();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const view = new DataView(bytes.buffer);
      const start = 30 + view.getUint16(26, true);
      const unchanged = payload.every((value, index) => bytes[start + index] === value);
      const whileFinished = await files();
      await archive.dispose();
      return {
        isDiskFile: blob instanceof File,
        unchanged,
        addedFiles: whileFinished.filter(name => !before.includes(name)).length,
        remainingFiles: (await files()).filter(name => !before.includes(name)).length,
        signature: view.getUint32(bytes.length - 22, true),
      };
    } finally { await archive.dispose(); }
  }, await zipModule());
  expect(result).toEqual({ isDiskFile: true, unchanged: true, addedFiles: 1, remainingFiles: 0, signature: 0x06054b50 });
});

test('ZIP browser fallback preserves bytes and refuses oversized memory archives', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const { createDownloadArchive } = await import(url);
    URL.revokeObjectURL(url);
    Object.defineProperty(navigator.storage, 'getDirectory', {
      configurable: true,
      value: async () => { throw new DOMException('Storage unavailable', 'SecurityError'); },
    });
    try {
      const archive = await createDownloadArchive(3);
      try {
        await archive.add('small.bin', new Blob([new Uint8Array([0, 128, 255])]));
        const blob: Blob = await archive.finish();
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const start = 30 + new DataView(bytes.buffer).getUint16(26, true);
        let largeError = '';
        try { await createDownloadArchive(100_000_001); }
        catch (error) { largeError = (error as Error).message; }
        return { isDiskFile: blob instanceof File, content: Array.from(bytes.slice(start, start + 3)), largeError };
      } finally { await archive.dispose(); }
    } finally { delete (navigator.storage as Partial<StorageManager>).getDirectory; }
  }, await zipModule());
  expect(result.isDiskFile).toBe(false);
  expect(result.content).toEqual([0, 128, 255]);
  expect(result.largeError).toContain('individual downloads');
});

test('archive locks protect active files and refresh cleanup removes abandoned files', async ({ page }) => {
  await page.goto('/');
  const filename = await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const { createDownloadArchive, cleanupAbandonedArchives } = await import(url); URL.revokeObjectURL(url);
    const directory = await navigator.storage.getDirectory();
    const archive = await createDownloadArchive(200_000_000);
    await archive.add('test.txt', new Blob(['retained until page exit'])); await archive.finish();
    const names: string[] = [];
    for await (const [name] of directory as unknown as AsyncIterable<[string, FileSystemHandle]>) if (name.startsWith('nearby-download-')) names.push(name);
    await cleanupAbandonedArchives();
    await directory.getFileHandle(names[0]);
    // Keep the archive live in this tab. Reload intentionally abandons it without dispose.
    Object.assign(window, { activeArchiveForTest: archive });
    return names[0];
  }, await zipModule());
  await page.reload();
  await expect.poll(() => page.evaluate(async name => {
    try { await (await navigator.storage.getDirectory()).getFileHandle(name); return 'still present'; }
    catch { return 'removed'; }
  }, filename)).toBe('removed');
});
