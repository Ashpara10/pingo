import { useState, type FormEvent } from 'react';
import { parseInvitation, type Session } from '../session/session';
import type { SessionState } from '../session/state';
import { Icon } from './Icon';

export function WelcomeScreen({ current, session }: { current: SessionState; session: Session }) {
  const [name, setName] = useState('');
  const [joinLink, setJoinLink] = useState(() => parseInvitation(location.href) ? location.href : '');
  const [roomCode, setRoomCode] = useState('');
  const [joinMethod, setJoinMethod] = useState<'code' | 'link'>(() => parseInvitation(location.href) ? 'link' : 'code');
  const [mode, setMode] = useState<'send' | 'join'>(() => parseInvitation(location.href) ? 'join' : 'send');
  const connecting = current.phase === 'connecting' || current.phase === 'restoring';
  const submit = (event: FormEvent) => { event.preventDefault(); if (mode === 'send') session.create(name); else if (joinMethod === 'code') session.joinCode(name, roomCode); else session.join(name, joinLink); };
  // Keep entry fields mounted so ending a room preserves the user's name and mode.
  if (current.phase === 'active') return null;
  return <>
        <section className="intro"><div className="eyebrow"><span className="tiny-line"/> A LITTLE CLOSER, FROM ANYWHERE</div><h1>Your files.<br/>Exactly as{' '}<br/><em>you sent them.</em></h1><p>From your phone to their laptop.<br/>Share originals, skip the quality loss.</p><div className="intro-tags"><span><Icon name="check" size={16}/> No accounts</span><span><Icon name="check" size={16}/> Any device</span><span><Icon name="check" size={16}/> Up to 6 devices</span></div><div className="orbital" aria-hidden="true"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="orbit orbit-three"/><span className="floating-file"><Icon name="file" size={30}/></span><span className="floating-image"><Icon name="image" size={26}/></span><span className="orbit-dot"/></div></section>
        <section className="welcome-panel">
          <div className="panel-top"><span className="eyebrow">GOOD FILES TRAVEL INTACT</span><span className="version-label">BROWSER EDITION</span></div>
          {current.phase === 'waiting' ? <div className="waiting-state"><div className="waiting-orbit"><Icon name="link" size={30}/></div><h2>Waiting for approval</h2><p>The sender will let you in.<br/>Your files will appear once approved.</p><button className="button secondary" onClick={() => session.leave()}>Cancel request</button></div> : <>
            <h2>A better way<br/>to pass it along.</h2><p className="muted">No install. No downscaling. No detours.</p>
            <div className="mode-switch" role="group" aria-label="Sharing mode"><button className={mode === 'send' ? 'selected' : ''} onClick={() => setMode('send')} disabled={connecting}>Send files</button><button className={mode === 'join' ? 'selected' : ''} onClick={() => setMode('join')} disabled={connecting}>Receive files</button></div>
            <form onSubmit={submit} className="entry-form"><label htmlFor="your-name">Your name {mode === 'send' && <span className="muted">(optional)</span>}</label><input id="your-name" placeholder={mode === 'send' ? 'What should we call you?' : 'So the sender knows it’s you'} maxLength={40} required={mode === 'join'} value={name} onChange={e => setName(e.target.value)} disabled={connecting}/>
              {mode === 'join' && <>
                <div className="mode-switch" role="group" aria-label="Join using">
                  <button type="button" className={joinMethod === 'code' ? 'selected' : ''} aria-pressed={joinMethod === 'code'} onClick={() => setJoinMethod('code')} disabled={connecting}>Room code</button>
                  <button type="button" className={joinMethod === 'link' ? 'selected' : ''} aria-pressed={joinMethod === 'link'} onClick={() => setJoinMethod('link')} disabled={connecting}>Invite link</button>
                </div>
                {joinMethod === 'code' ? <>
                  <label htmlFor="join-room-code">Room code</label>
                  <input id="join-room-code" type="text" inputMode="numeric" autoComplete="off" placeholder="042 781" aria-describedby="room-code-help" maxLength={13} required value={roomCode} onChange={event => setRoomCode(event.target.value)} disabled={connecting}/>
                  <p id="room-code-help" className="small muted">Enter the six-digit code. The room owner will approve your request.</p>
                </> : <>
                  <label htmlFor="room-link">Room invitation link</label>
                  <input id="room-link" type="text" placeholder="Paste the link from your friend" required value={joinLink} onChange={event => setJoinLink(event.target.value)} disabled={connecting}/>
                </>}
              </>}
              <button type="submit" className="button primary large-button" disabled={connecting}>{connecting ? 'Connecting…' : mode === 'send' ? 'Create a room' : 'Ask to join'}<Icon name={mode === 'send' ? 'send' : 'link'} size={19}/></button>
            </form><div className="how-it-works"><span className="step-mark">01</span><p>{mode === 'send' ? 'Create a room, share the link, and approve your people. They choose what to download.' : 'Enter a room code or invitation, ask to join, and choose your downloads once the owner approves.'}</p></div>
          </>}
          {(current.error || current.notice) && <div role="alert" className={current.error ? 'notice error' : 'notice'}>{current.error || current.notice}</div>}
          <div className="panel-footer"><Icon name="shield" size={17}/><span>Files are encrypted during transfer.<br/>Keep this tab open while sharing.</span></div>
        </section>
      </>;
}
