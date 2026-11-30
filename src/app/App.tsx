import { useEffect, useRef, useState } from 'react';
import { Session } from '../session/session';
import type { SessionState } from '../session/state';
import { cleanupAbandonedArchives } from '../transfer/zip';
import { Icon } from './Icon';
import { FilePanel } from './FilePanel';
import { RoomSidebar } from './RoomSidebar';
import { WelcomeScreen } from './WelcomeScreen';
import './style.css';

export default function App() {
  const [state, setState] = useState<SessionState>();
  const sessionRef = useRef<Session | null>(null);
  if (!sessionRef.current) sessionRef.current = new Session(setState);
  const session = sessionRef.current;
  const current = state ?? session.state;
  useEffect(() => { void cleanupAbandonedArchives(); return session.attach(); }, [session]);
  const active = current.phase === 'active';
  const sender = current.role === 'sender';

  return <div className="app-shell">
    <header className="site-header"><a className="wordmark" href="/" aria-label="Nearby home"><span className="brand-icon"><Icon name="send" size={20}/></span>nearby<span className="brand-period">.</span></a><span className="header-note"><Icon name="shield" size={17}/> Original files. Private transfers.</span></header>
    <main className={active ? 'workspace' : 'welcome'}>
      {!active && current.storageWarning && <div className="notice" role="alert">{current.storageWarning}</div>}
      {!active && current.recoveryStatus && <div className="notice" role="status">{current.recoveryStatus}</div>}
      <WelcomeScreen current={current} session={session}/>
      {active && <>
        <div className="workspace-title"><div><div className="eyebrow">A DIRECT LINE TO YOUR PEOPLE</div><h1>Your sharing room</h1><p className="muted">Add your files, invite people, and download what others share.</p></div><button className="button secondary" onClick={() => { session.leave(); }}>{sender ? 'End room' : 'Leave room'}</button></div>
        {current.recoveryStatus && <div className="notice" role="status">{current.recoveryStatus}</div>}
        {current.pendingDownload && (current.recoveryStatus || Object.values(current.connections).some(status => ['Connecting', 'Reconnecting', 'Disconnected'].includes(status))) && <div className="notice row between"><span>Download will restart after reconnection.</span><button className="text-button" onClick={() => session.cancelPendingDownload()}>Cancel pending download</button></div>}
        {current.storageWarning && <div className="notice">{current.storageWarning}</div>}
        {current.notice && <div className="notice">{current.notice}</div>}
        {current.error && <div className="notice error row between" role="alert"><span>{current.error}</span><button className="text-button" onClick={() => session.clearError()}>Dismiss</button></div>}
        {!current.relayAvailable && <div className="notice network-note">Direct connections only in this setup. Some networks may not connect.</div>}
        {sender && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && <div className="notice">This preview link works on this computer only. Sharing with a phone needs a reachable HTTPS address.</div>}
        <div className="workspace-grid"><FilePanel current={current} session={session}/>
          <RoomSidebar current={current} session={session} onCopyError={() => {
            session.state.error = 'Copy the room code or invitation link from the fields below.';
            setState({ ...session.state });
          }}/>
        </div>
      </>}
    </main>
    <footer className="site-footer"><span>Less friction. More sharing.</span><span>No install needed · Keep your tab open</span></footer>
  </div>;
}
