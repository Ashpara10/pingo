import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { SharedFile } from '../../../shared/protocol';
import type { Session } from '../../session/session';
import { prepareViewerMedia, viewerDescription, type ViewerMedia } from './viewer-media';
import './viewer.css';

type Props = { file: SharedFile; files: SharedFile[]; session: Session; onClose: () => void };
type Point = { x: number; y: number };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function ImageCanvas({ media, name, controlsId }: { media: ViewerMedia; name: string; controlsId: string }) {
  const stage = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: 1, height: 1 });
  const [dimensions, setDimensions] = useState({ width: media.width ?? 1, height: media.height ?? 1 });
  const [rotation, setRotation] = useState(0), [scale, setScale] = useState<number | null>(null);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 }), [failed, setFailed] = useState(false), [decoded, setDecoded] = useState(false);
  const pointers = useRef(new Map<number, Point>()), gesture = useRef<{ distance: number; scale: number } | null>(null);
  const rotated = Math.abs(rotation % 180) === 90;
  const width = rotated ? dimensions.height : dimensions.width, height = rotated ? dimensions.width : dimensions.height;
  const fit = Math.min(1, viewport.width / width, viewport.height / height), currentScale = scale ?? fit;
  const limitPan = (point: Point): Point => ({ x: clamp(point.x, -Math.max(0, (width * currentScale - viewport.width) / 2), Math.max(0, (width * currentScale - viewport.width) / 2)), y: clamp(point.y, -Math.max(0, (height * currentScale - viewport.height) / 2), Math.max(0, (height * currentScale - viewport.height) / 2)) });
  const zoom = (factor: number) => setScale(clamp(currentScale * factor, Math.max(0.01, fit / 2), 16));
  const rotate = (degrees: number) => { setRotation(value => value + degrees); setPan({ x: 0, y: 0 }); };
  const reset = () => { setScale(null); setRotation(0); setPan({ x: 0, y: 0 }); };
  useEffect(() => {
    const element = stage.current; if (!element) return;
    const observer = new ResizeObserver(entries => {
      const rect = entries[0].contentRect;
      setViewport({ width: Math.max(1, rect.width - 32), height: Math.max(1, rect.height - 32) });
    });
    observer.observe(element); return () => observer.disconnect();
  }, []);
  useEffect(() => { setPan(value => limitPan(value)); }, [currentScale, viewport.width, viewport.height, rotation]); // Clamp panning after a fit or rotation.
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (['+', '=', '-', 'r', 'R', '0'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      if (event.key === '+' || event.key === '=') zoom(1.25);
      else if (event.key === '-') zoom(0.8);
      else if (event.key.toLowerCase() === 'r') rotate(event.shiftKey ? -90 : 90);
      else reset();
    }
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    stage.current?.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: currentScale };
    }
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId); if (!previous) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (gesture.current.distance > 0) setScale(clamp(gesture.current.scale * distance / gesture.current.distance, Math.max(0.01, fit / 2), 16));
    } else setPan(value => limitPan({ x: value.x + event.clientX - previous.x, y: value.y + event.clientY - previous.y }));
  };
  const up = (event: PointerEvent<HTMLDivElement>) => { pointers.current.delete(event.pointerId); gesture.current = null; };
  return <div className="viewer-image-layout" onKeyDown={key}>
    <div ref={stage} className="viewer-image-stage" aria-label="Image canvas" tabIndex={0}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
      onWheel={event => { event.preventDefault(); zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12); }}
      onDoubleClick={() => { setScale(scale === 1 ? null : 1); setPan({ x: 0, y: 0 }); }}>
      {!failed && !decoded && <span className="viewer-image-loading" role="status"><span className="viewer-spinner"/> Decoding image…</span>}
      {failed ? <p role="alert" className="viewer-message">This image could not be decoded. Download the original to open it.</p> :
        <img draggable={false} src={media.displayUrl} alt={`Preview of ${name}`} onLoad={event => {
          setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); setDecoded(true);
        }} onError={() => setFailed(true)} style={{ width: dimensions.width, height: dimensions.height, transform: `translate(${pan.x}px, ${pan.y}px) rotate(${rotation}deg) scale(${currentScale})` }}/>} 
    </div>
    <div className="viewer-tools" id={controlsId} role="group" aria-label="Image controls">
      <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoom(0.8)}>−</button>
      <output aria-label="Zoom level">{Math.round(currentScale * 100)}%</output>
      <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoom(1.25)}>+</button>
      <span className="viewer-divider"/>
      <button type="button" onClick={() => { setScale(null); setPan({ x: 0, y: 0 }); }}>Fit</button>
      <button type="button" aria-label="Actual size" onClick={() => { setScale(1); setPan({ x: 0, y: 0 }); }}>1:1</button>
      <span className="viewer-divider"/>
      <button type="button" aria-label="Rotate left" title="Rotate left (Shift+R)" onClick={() => rotate(-90)}>↶</button>
      <button type="button" aria-label="Rotate right" title="Rotate right (R)" onClick={() => rotate(90)}>↷</button>
      <button type="button" onClick={reset} title="Reset view (0)">Reset</button>
    </div>
  </div>;
}

function Playback({ media, name }: { media: ViewerMedia; name: string }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [error, setError] = useState(''), [waiting, setWaiting] = useState(false), [ready, setReady] = useState(false);
  const [capabilities, setCapabilities] = useState({ fullscreen: false, pip: false });
  const [actionError, setActionError] = useState('');
  useEffect(() => {
    const element = ref.current;
    // StrictMode replays effects after cleanup; restore the source on every setup.
    if (element && media.displayUrl) element.src = media.displayUrl;
    setCapabilities({ fullscreen: Boolean(document.fullscreenEnabled && element?.requestFullscreen), pip: Boolean(document.pictureInPictureEnabled && element?.requestPictureInPicture) });
    const timeout = setTimeout(() => {
      if (element && element.readyState === 0) setError('This browser could not load this file for playback. Download the original to open it in a compatible player, or retry in another browser.');
    }, 15_000);
    return () => {
      clearTimeout(timeout);
      if (!element) return;
      element.pause(); element.removeAttribute('src'); element.load();
      if (document.pictureInPictureElement === element) void document.exitPictureInPicture().catch(() => {});
    };
  }, []);
  const failed = () => { setWaiting(false); setError('This browser cannot play this file’s codec or container. Download the original and open it in a compatible player, or try another browser.'); };
  const events = { onError: failed, onWaiting: () => setWaiting(true), onPlaying: () => setWaiting(false), onCanPlay: () => setWaiting(false), onLoadedMetadata: () => { setReady(true); setError(''); } };
  return <div className="viewer-playback">
    {media.kind === 'video' ? <video ref={ref} src={media.displayUrl} controls playsInline preload="metadata" aria-label={`Play ${name}`} {...events}/> :
      <div className="viewer-audio"><span aria-hidden="true">♫</span><audio ref={ref} src={media.displayUrl} controls preload="metadata" aria-label={`Play ${name}`} {...events}/></div>}
    {!ready && !error && <p className="viewer-media-status" role="status">Loading media metadata… Use Play to start.</p>}
    {waiting && !error && <p className="viewer-media-status" role="status">Buffering…</p>}
    {error && <p className="viewer-message" role="alert">{error}</p>}
    <div className="viewer-tools" role="group" aria-label="Playback controls">
      <label>Speed <select aria-label="Playback speed" defaultValue="1" onChange={event => { if (ref.current) ref.current.playbackRate = Number(event.target.value); }}>
        {[0.5, 0.75, 1, 1.25, 1.5, 2].map(value => <option key={value} value={value}>{value}×</option>)}
      </select></label>
      {media.kind === 'video' && capabilities.fullscreen && <button type="button" onClick={() => { void ref.current?.requestFullscreen().catch(() => setActionError('Fullscreen is unavailable. Use the player controls.')); }}>Fullscreen</button>}
      {media.kind === 'video' && capabilities.pip && <button type="button" disabled={!ready || !!error} onClick={() => { void ref.current?.requestPictureInPicture().catch(() => setActionError('Picture in picture is unavailable for this file.')); }}>Picture in picture</button>}
    </div>
    {actionError && <p className="viewer-media-status" role="status">{actionError}</p>}
  </div>;
}

export function MediaViewer({ file, files, session, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), title = useId(), controlsId = useId();
  const [selected, setSelected] = useState(file), [revision, setRevision] = useState(0);
  const active = selected;
  const available = files.some(entry => entry.id === selected.id && entry.sourceId === selected.sourceId && entry.sha256 === selected.sha256);
  const [loaded, setLoaded] = useState<{ key: string; media: ViewerMedia } | null>(null), [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const key = `${active.sourceId ?? ""}:${active.id}:${active.sha256}:${revision}`, media = loaded?.key === key ? loaded.media : null;
  const index = files.findIndex(entry => entry.id === active.id);
  const progress = Object.values(session.state.transfers).find(transfer => transfer.fileId === active.id && transfer.purpose === 'preview' && ['requesting', 'receiving', 'verifying'].includes(transfer.phase));
  useEffect(() => {
    const element = dialog.current; element?.showModal();
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { element?.close(); document.body.style.overflow = overflow; };
  }, []);
  useEffect(() => { if (!available || session.state.phase !== 'active') onClose(); }, [available, session.state.phase, onClose]);
  useEffect(() => {
    if (!available) return;
    const abort = new AbortController(); controller.current = abort;
    let result: ViewerMedia | undefined;
    setLoaded(null); setError('');
    void session.loadViewerFile(active.id, abort.signal, active.sha256, active.sourceId).then(source => prepareViewerMedia(source, abort.signal)).then(value => {
      result = value;
      if (abort.signal.aborted) value.dispose(); else setLoaded({ key, media: value });
    }).catch(reason => { if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : 'Preview could not be opened. Please retry.'); });
    return () => { abort.abort(); result?.dispose(); if (controller.current === abort) controller.current = null; };
  }, [active.id, active.sha256, available, key, session]);
  const connected = session.hasFileConnection(active.id);
  useEffect(() => {
    if (connected && /connection closed|connect to the sender|network|connection lost/i.test(error)) {
      setError(''); setRevision(value => value + 1);
    }
  }, [connected, error]);
  const navigate = (offset: number) => {
    const next = files[index + offset]; if (next) { setError(''); setSelected(next); }
  };
  const keyboard = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || (event.target instanceof HTMLElement && event.target.closest('video,audio,input,textarea,select,[contenteditable="true"]'))) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); navigate(event.key === 'ArrowLeft' ? -1 : 1); }
    if (media?.kind === 'image' && ['+', '=', '-', 'r', 'R', '0'].includes(event.key)) {
      // Let image shortcuts work while focus remains on the dialog header or gallery controls.
      const canvas = dialog.current?.querySelector<HTMLDivElement>('.viewer-image-stage');
      if (canvas && !canvas.parentElement?.contains(event.target as Node)) {
        event.preventDefault(); canvas.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: event.key, shiftKey: event.shiftKey, bubbles: true }));
      }
    }
  };
  return <dialog ref={dialog} className="media-viewer" aria-labelledby={title} onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={keyboard}>
    <header className="viewer-header">
      <div className="viewer-heading"><span className="viewer-eyebrow">{viewerDescription(active)} · {index + 1} / {files.length}</span><h2 id={title}>Preview: {active.name}</h2><p>{(active.size / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 2 })} MB · {active.originalId ? 'Converted copy' : 'Original file'}</p></div>
      <div className="viewer-header-actions">
        {media && <a className="viewer-download" href={media.sourceUrl} download={active.name}>{active.originalId ? 'Download file' : 'Download original'}</a>}
        <button type="button" className="viewer-close" aria-label="Close preview" onClick={onClose}>✕</button>
      </div>
    </header>
    <div className="viewer-body">
      {!media && !error && <div className="viewer-state" role="status"><span className="viewer-spinner"/><h3>Opening preview</h3><p>{!session.getFile(active.id) ? 'Received files are cached on this device and reused when you reopen a preview.' : 'Preparing the full file for display.'}</p>{progress && <><progress max={progress.total || 1} value={progress.bytes}/><p>{progress.phase === 'verifying' ? 'Verifying SHA-256…' : `${Math.round(progress.bytes / (progress.total || 1) * 100)}% received`}</p></>}<button type="button" onClick={() => { controller.current?.abort(); setError('Preview cancelled. Retry to open this file.'); }}>Cancel preview</button></div>}
      {error && <div className="viewer-state" role="alert"><span className="viewer-state-symbol" aria-hidden="true">!</span><h3>Preview unavailable</h3><p>{error}</p><button type="button" onClick={() => setRevision(value => value + 1)}>Retry preview</button></div>}
      {media?.kind === 'image' && <ImageCanvas key={key} media={media} name={active.name} controlsId={controlsId}/>}
      {(media?.kind === 'video' || media?.kind === 'audio') && <Playback key={key} media={media} name={active.name}/>}
      {media?.kind === 'text' && <div className="viewer-text"><pre>{media.text || '(Empty file)'}</pre>{media.truncated && <p>Showing the first 64 KB. Download the original for the complete text.</p>}</div>}
      {media?.kind === 'details' && <div className="viewer-state"><span className="viewer-state-symbol" aria-hidden="true">{active.name.split('.').pop()?.toUpperCase().slice(0, 8)}</span><h3>{viewerDescription(active)}</h3><p>{media.note}</p></div>}
    </div>
    <footer className="viewer-footer">
      <button type="button" aria-label="Previous file" disabled={index <= 0} onClick={() => navigate(-1)}>‹ <span>Previous</span></button>
      <p>{media?.note && media.kind !== 'details' ? media.note : 'View controls only change the preview. Downloads keep exact file bytes.'}</p>
      <button type="button" aria-label="Next file" disabled={index < 0 || index >= files.length - 1} onClick={() => navigate(1)}><span>Next</span> ›</button>
    </footer>
  </dialog>;
}
