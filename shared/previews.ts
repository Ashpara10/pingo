import { z } from 'zod';
export const previewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('text'), text: z.string().max(2048) }),
  z.object({ kind: z.literal('image'), dataUrl: z.string().max(12_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/) }),
]);
export type Preview = z.infer<typeof previewSchema>;
export const previewMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('request'), fileId: z.string().min(1).max(80), sha256: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.object({ type: z.literal('result'), fileId: z.string().min(1).max(80), sha256: z.string().regex(/^[a-f0-9]{64}$/), preview: previewSchema }),
]);
export type PreviewMessage = z.infer<typeof previewMessageSchema>;
