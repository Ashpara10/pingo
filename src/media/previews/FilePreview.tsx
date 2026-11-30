import { useEffect, useState } from 'react';
import type { SharedFile } from '../../../shared/protocol';
import type { Preview } from '../../../shared/previews';
import type { Session } from '../../session/session';
import { MediaViewer } from '../viewer/MediaViewer';

export function fileDescription(file: SharedFile): string {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf' || file.mime === 'application/pdf') return 'PDF document';
  if (['heic', 'heif', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'].includes(ext) || file.mime.startsWith('image/')) return `${ext.toUpperCase()} image`;
  if (file.mime.startsWith('video/') || ['mp4', 'mov', 'm4v', 'webm'].includes(ext)) return ext === 'mov' ? 'MOV video' : 'Video';
  if (file.mime.startsWith('audio/')) return 'Audio';
  if (['txt', 'md', 'log', 'yaml', 'yml'].includes(ext)) return 'Text document';
  if (ext === 'json') return 'JSON document';
  if (ext === 'csv') return 'CSV spreadsheet';
  return ext && ext !== file.name ? `${ext.toUpperCase()} file` : 'File';
}

export function FilePreview({ file, preview, sender, session }: { file: SharedFile; preview?: Preview; sender: boolean; session: Session }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (sender) void session.preparePreview(file.id); }, [file.id, sender, session]);
  const ext = file.name.includes('.') ? file.name.split('.').pop()?.toUpperCase().slice(0, 6) : 'FILE';
  return <>
    <button className={`file-preview-tile ${preview?.kind === 'text' ? 'text-tile' : ''}`} aria-label={`Preview ${file.name}`} title={`Preview ${file.name}`} onClick={() => setOpen(true)}>
      {preview?.kind === 'image' ? <><img src={preview.dataUrl} alt={`Thumbnail for ${file.name}`}/>{fileDescription(file).toLowerCase().includes('video') && <span className="video-preview-label">▶ Play video</span>}</> : preview?.kind === 'text' ? <span className="tiny-text-preview">{preview.text || 'Empty'}</span> : <span className="file-extension">{ext}</span>}
    </button>
    {open && <MediaViewer file={file} files={session.state.files} session={session} onClose={() => setOpen(false)}/>}
  </>;
}
