import type { Session } from '../session/session';
import type { SessionState, Transfer } from '../session/state';
import type { SharedFile } from '../../shared/protocol';
import { formatSize } from './format-size';

const activePhases = ['requesting', 'sending', 'receiving', 'verifying'];

export function BatchStatus({ batch, session }: { batch: NonNullable<SessionState['batch']>; session: Session }) {
  return <section className={`batch-download batch-${batch.phase}`} aria-label="Download all progress" aria-live="polite">
    <div className="row between"><strong>{batch.phase === 'preparing' ? 'Preparing your ZIP' : batch.phase === 'ready' ? 'Your ZIP is ready' : batch.phase === 'error' ? 'ZIP download stopped' : 'ZIP download cancelled'}</strong>{batch.phase === 'preparing' && <button className="text-button" onClick={() => session.cancelDownloadAll()}>Cancel all</button>}</div>
    <p className="small">{batch.completed} of {batch.total} files verified</p>
    {batch.phase === 'preparing' && <><progress value={batch.completed} max={batch.total} aria-label="Files verified for ZIP"/><p className="small muted">{formatSize(batch.bytes)} / {formatSize(batch.totalBytes)} · Files transfer one at a time.</p></>}
    {batch.phase === 'ready' && <><p className="small muted">Contains the files listed when you started. Originals stay unchanged. Save before dismissing.</p><div className="row"><button className="button primary small-button" onClick={() => session.saveDownloadAll()}>{batch.saved ? 'Save ZIP again' : 'Save all files (.zip)'}</button><button className="text-button" onClick={() => session.dismissDownloadAll()}>Dismiss ZIP</button></div></>}
    {batch.message && <p className="small">{batch.message}</p>}
    {(batch.phase === 'error' || batch.phase === 'cancelled') && <button className="text-button" onClick={() => session.dismissDownloadAll()}>Dismiss ZIP</button>}
  </section>;
}

export function TransferStatus({ transfer, files, session }: { transfer: Transfer; files: SharedFile[]; session: Session }) {
  if (transfer.purpose === 'preview') return null;
  const name = files.find(f => f.id === transfer.fileId)?.name ?? 'File';
  const active = activePhases.includes(transfer.phase);
  const labels: Record<Transfer['phase'], string> = { requesting: 'Requesting', sending: 'Sending', receiving: 'Receiving', verifying: 'Verifying file', ready: 'Verified · ready to save', complete: 'Complete', cancelled: 'Cancelled', error: 'Transfer failed' };
  return <div className={`transfer transfer-${transfer.phase}`}>
    <div className="row between"><span className="truncate">{name}</span><span className="muted">{labels[transfer.phase]}</span></div>
    {active && <><progress max={Math.max(transfer.total, 1)} value={transfer.bytes} aria-label={`Transfer progress for ${name}`} /><div className="row between"><small>{formatSize(transfer.bytes)} / {formatSize(transfer.total)}</small><button className="text-button" onClick={() => session.cancel(transfer.peerId, transfer.direction)}>Cancel transfer</button></div></>}
    {transfer.message && <p className="small muted">{transfer.message}</p>}
    {transfer.phase === 'ready' && <div className="row"><button className="button primary small-button" onClick={() => session.save(transfer.peerId)}>Save {name}</button><button className="text-button" onClick={() => session.save(transfer.peerId, true)}>Discard</button></div>}
  </div>;
}

