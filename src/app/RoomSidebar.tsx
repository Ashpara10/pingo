import type { Session } from '../session/session';
import type { SessionState } from '../session/state';
import { Icon } from './Icon';
import { TransferStatus } from './DownloadStatus';
import { InvitationCard } from './InvitationCard';

export function RoomSidebar({ current, session, onCopyError }: {
  current: SessionState; session: Session; onCopyError(): void;
}) {
  const sender = current.role === 'sender';
  const pending = current.peers.filter(peer => !peer.approved);
  const approved = current.peers.filter(peer => peer.approved);
  return <aside className="room-sidebar">
    <InvitationCard current={current} onCopyError={onCopyError}/>
    {sender ? <section className="people-card card"><div className="row between"><h2>In the room</h2><span className="count-badge">{approved.length + 1} / 6</span></div>{pending.length === 0 && approved.length === 0 && <p className="muted small">A little quiet here. Share your link to get started.</p>}{pending.map(peer => <div className="person" key={peer.id}><div className="row"><span className="avatar">{peer.name[0].toUpperCase()}</span><div><strong>{peer.name}</strong><p className="small muted">Wants to join</p></div></div><div className="row"><button className="button primary small-button" aria-label={`Approve ${peer.name}`} disabled={approved.length >= 5} onClick={() => session.approve(peer.id)}>Approve</button><button className="text-button" aria-label={`Decline ${peer.name}`} onClick={() => session.reject(peer.id)}>Decline</button></div></div>)}{approved.map(peer => <div className="person" key={peer.id}><div className="row"><span className="avatar approved-avatar">{peer.name[0].toUpperCase()}</span><div><strong>{peer.name}</strong><p className="small muted">{peer.online === false ? 'Offline · approval kept' : current.connections[peer.id] ?? 'Connecting'}</p></div></div><button className="text-button" aria-label={`Remove ${peer.name}`} onClick={() => session.removePeer(peer.id)}>Remove</button>{Object.values(current.transfers).filter(transfer => transfer.peerId === peer.id).map(transfer => <TransferStatus key={transfer.id} transfer={transfer} files={current.files} session={session}/>)}</div>)}</section> : <section className="card receive-card"><span className="section-icon"><Icon name="shield" size={24}/></span><h2>As it was shared.</h2><p className="muted">Original files arrive without changes. Converted copies are labelled.</p><div className="connection-label">{Object.values(current.connections)[0] ?? 'Connecting to sender…'}</div>{Object.values(current.transfers).map(transfer => <TransferStatus key={transfer.id} transfer={transfer} files={current.files} session={session}/>)}</section>}
  </aside>;
}
