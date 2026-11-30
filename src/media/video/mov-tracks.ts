/** Inspect real MOV track handlers, including tracks the media demuxer may omit. */
export async function inspectMovTracks(file: Blob): Promise<number> {
  let budget = 20_000;
  async function boxes(start: number, end: number) {
    const result: { type: string; start: number; end: number }[] = [];
    while (start < end) {
      if (--budget < 0 || end - start < 8) throw new Error('MOV structure is too complex or invalid.');
      const bytes = new Uint8Array(await file.slice(start, Math.min(end, start + 16)).arrayBuffer());
      const view = new DataView(bytes.buffer), small = view.getUint32(0), header = small === 1 ? 16 : 8;
      if (bytes.length < header) throw new Error('Invalid MOV box.');
      const size = small === 1 ? Number(view.getBigUint64(8)) : small === 0 ? end - start : small;
      if (!Number.isSafeInteger(size) || size < header || size > end - start) throw new Error('Invalid MOV box size.');
      result.push({ type: String.fromCharCode(...bytes.subarray(4, 8)), start: start + header, end: start + size });
      start += size;
    }
    return result;
  }
  const movies = (await boxes(0, file.size)).filter(box => box.type === 'moov');
  if (movies.length !== 1) throw new Error('MOV must contain one readable movie.');
  const tracks = (await boxes(movies[0].start, movies[0].end)).filter(box => box.type === 'trak');
  if (!tracks.length || tracks.length > 128) throw new Error('MOV track count is unsupported.');
  for (const track of tracks) {
    const children = await boxes(track.start, track.end);
    if (children.some(box => box.type === 'edts')) throw new Error('Unsupported QuickTime playback edits. Share the MOV original instead.');
    const media = children.filter(box => box.type === 'mdia');
    if (media.length !== 1) throw new Error('Unsupported MOV track structure.');
    const handlers = (await boxes(media[0].start, media[0].end)).filter(box => box.type === 'hdlr');
    if (handlers.length !== 1 || handlers[0].end - handlers[0].start < 12) throw new Error('Unsupported MOV track handler.');
    const handler = await file.slice(handlers[0].start + 8, handlers[0].start + 12).text();
    if (!['vide', 'soun'].includes(handler)) throw new Error('Unsupported MOV track, such as captions, timecode, or timed metadata. Share the original to preserve it.');
  }
  return tracks.length;
}
