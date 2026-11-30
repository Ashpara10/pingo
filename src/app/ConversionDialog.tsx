import { useEffect, useRef, useState } from 'react';
import type { Session } from '../session/session';
import { sniffImageKind, imageDimensions, validateDimensions, type OutputFormat } from '../media/images/images';

export function ConversionDialog({ request, session, onClose }: { request: { ids: string[]; format: OutputFormat }; session: Session; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState('');
  const [previewError, setPreviewError] = useState('');
  useEffect(() => {
    ref.current?.showModal();
    const file = session.getFile(request.ids[0]);
    let cancelled = false, url = '';
    setPreview(''); setPreviewError('');
    if (file) void file.slice(0, 1_048_576).arrayBuffer().then(buffer => {
      if (cancelled) return;
      const bytes = new Uint8Array(buffer), kind = sniffImageKind(bytes);
      if (!kind || kind === 'heic') return;
      const dimensions = imageDimensions(bytes, kind);
      if (!dimensions) return;
      try { validateDimensions(...dimensions); }
      catch { setPreviewError('This image exceeds the 24 MP conversion limit. Share the original.'); return; }
      url = URL.createObjectURL(file); setPreview(url);
    }).catch(() => {});
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [request, session]);
  return <dialog ref={ref} onCancel={onClose} aria-labelledby="conversion-title" className="conversion-dialog">
    <div className="eyebrow">YOUR CHOICE, YOUR ORIGINALS</div><h2 id="conversion-title">Convert selected images?</h2>
    {preview && <div className={`conversion-preview ${request.format === 'jpeg' ? 'white-preview' : ''}`}><img src={preview} alt="Source image preview" /></div>}
    {previewError && <p className="notice error" role="alert">{previewError}</p>}
    <p>Create {request.ids.length} {request.format.toUpperCase()} {request.ids.length === 1 ? 'copy' : 'copies'}. Original files stay available.</p>
    <ul className="conversion-notes">
      <li>Dimensions and orientation stay the same.</li>
      <li>{request.format === 'png' ? 'PNG encodes decoded pixels without further loss. Files may become larger.' : 'This output uses lossy compression at quality 92%. Some detail may change.'}</li>
      {request.format === 'jpeg' && <li>Transparent areas become <strong>white</strong>.</li>}
      <li>Converted copies use standard SDR. Metadata, HDR, and extra HEIC images are not preserved.</li>
    </ul>
    <div className="row end"><button className="button secondary" onClick={onClose}>Keep originals</button><button className="button primary" disabled={!!previewError} onClick={() => { onClose(); void session.convert(request.ids, request.format); }}>Confirm conversion</button></div>
  </dialog>;
}

