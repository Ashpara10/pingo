import { useState } from 'react';
import type { Session } from '../session/session';
import type { SessionState } from '../session/state';
import { imageKind, type OutputFormat } from '../media/images/images';
import { FilePreview, fileDescription } from '../media/previews/FilePreview';
import { Icon } from './Icon';
import { formatSize } from './format-size';
import { BatchStatus } from './DownloadStatus';
import { ConversionDialog } from './ConversionDialog';

export function FilePanel({ current, session }: { current: SessionState; session: Session }) {
  const [selection, setSelection] = useState<string[]>([]);
  const [formats, setFormats] = useState<Record<string, string>>({});
  const [batchFormat, setBatchFormat] = useState('original');
  const [conversion, setConversion] = useState<{ ids: string[]; format: OutputFormat } | null>(null);
  const [dragging, setDragging] = useState(false);
  const totalSize = current.files.reduce((sum, file) => sum + file.size, 0);
  const chooseFiles = (files: FileList | null) => { if (files) void session.addFiles(Array.from(files)); };
  const requestConversion = (ids: string[], format: string) => { if (ids.length && format !== 'original') setConversion({ ids, format: format as OutputFormat }); };
  return <>
    <section className="file-panel card">
          <div className="section-heading">
            <div className="row"><span className="section-icon"><Icon name="file"/></span><div><h2>Shared files</h2><p className="small muted">{current.files.length} files · {formatSize(totalSize)} / 500 MB</p></div></div>
            <div className="row">
              <button className="button secondary small-button" aria-label="Download all files" disabled={!session.canDownloadAll()} onClick={() => { void session.downloadAll(); }}>Download all</button>
              <label className={`button primary add-label ${current.busy ? 'disabled' : ''}`}><Icon name="upload" size={17}/>Add files<input className="sr-only" type="file" multiple aria-label="Add files" disabled={current.busy} onChange={event => { chooseFiles(event.target.files); event.target.value = ''; }}/></label>
            </div>
          </div>
          {current.batch && <BatchStatus batch={current.batch} session={session}/>}
          <div className={`drop-zone ${dragging ? 'dragging' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); chooseFiles(event.dataTransfer.files); }}>
            <span className="upload-circle"><Icon name="upload" size={27}/></span><h3>{current.busy ? 'Preparing your files…' : 'Drop something worth sharing.'}</h3><p>Everyone in the room can add files. Originals stay original.</p><span className="small muted">100 MB per file · Up to 200 shared files</span>
            {current.busy && <button className="text-button" onClick={() => session.cancelConversion()}>Cancel conversion</button>}
          </div>
          {selection.length > 0 && <div className="batch-toolbar"><span>{selection.length} selected</span><label className="sr-only" htmlFor="batch-format">Batch output format</label><select id="batch-format" value={batchFormat} onChange={event => setBatchFormat(event.target.value)}><option value="original">Original</option><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select><button className="button secondary small-button" disabled={current.busy || batchFormat === 'original'} onClick={() => requestConversion(selection, batchFormat)}>Convert selected</button><button className="text-button" onClick={() => setSelection([])}>Clear</button></div>}
          {current.mp4Copy && <div className="notice row between" role="status"><span>Making MP4 copy… {Math.round(current.mp4Copy.progress * 100)}%</span><button className="text-button" onClick={() => session.cancelConversion()}>Cancel MP4 copy</button></div>}
          <div className="file-list">{current.files.length === 0 ? <div className="empty-files"><Icon name="file" size={28}/><p>Shared files will appear here.</p></div> : current.files.map(file => {
            const local = Boolean(session.getFile(file.id)) && (!file.sourceId || file.sourceId === current.selfId);
            const convertible = local && !file.originalId && imageKind(file.name, file.mime);
            const transfer = Object.values(current.transfers).find(t => t.fileId === file.id && t.purpose !== 'preview' && t.direction !== 'send');
            return <div className="file-row" key={file.id}>
              {convertible && <input type="checkbox" aria-label={`Select ${file.name} for conversion`} checked={selection.includes(file.id)} onChange={e => setSelection(e.target.checked ? [...selection, file.id] : selection.filter(id => id !== file.id))}/>}
              <FilePreview file={file} preview={current.previews[file.id]} sender={local} session={session}/>
              <div className="file-details"><strong title={file.name}>{file.name}</strong><span>{formatSize(file.size)} · {fileDescription(file)} · {file.originalId ? (file.mime === 'video/mp4' ? 'MP4 copy' : 'Converted copy') : 'Original'} · {local ? 'Yours' : current.peers.find(peer => peer.id === file.sourceId)?.name ?? 'Room owner'}</span></div>
              {convertible && <div className="conversion-controls"><select aria-label={`Output format for ${file.name}`} value={formats[file.id] ?? 'original'} disabled={current.busy} onChange={e => setFormats({ ...formats, [file.id]: e.target.value })}><option value="original">Original</option><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select><button className="text-button" aria-label={`Convert ${file.name}`} disabled={current.busy || !formats[file.id] || formats[file.id] === 'original'} onClick={() => requestConversion([file.id], formats[file.id])}>Convert</button></div>}
              {local && !file.originalId && /\.mov$/i.test(file.name) && <button className="button secondary small-button" aria-label={`Make MP4 copy of ${file.name}`} disabled={current.busy || current.files.some(copy => copy.originalId === file.id && copy.mime === 'video/mp4')} onClick={() => { void session.makeMp4Copy(file.id); }}>{current.files.some(copy => copy.originalId === file.id && copy.mime === 'video/mp4') ? 'MP4 copy ready' : 'Make MP4 copy'}</button>}
              {!local && <button className="button secondary small-button" aria-label={`Download ${file.name}`} disabled={!session.canDownload(file.id)} onClick={() => session.download(file.id)}>{transfer?.phase === 'complete' ? 'Download again' : 'Download'}</button>}
            </div>;
          })}</div>
          {current.files.some(file => /\.mov$/i.test(file.name)) && <p className="notice small" style={{ margin: '0 20px 16px' }}>MOV playback depends on the device and video codec. ZIP files keep MOV originals unchanged. The sender can make an optional MP4 copy without re-encoding; codec support still varies.</p>}
          <div className="file-footnote"><Icon name="shield" size={16}/><span>Download all saves files from other people as one ZIP. Your own originals stay on this device.</span></div>
        </section>
    {conversion && <ConversionDialog request={conversion} session={session} onClose={() => setConversion(null)}/>}
  </>;
}
