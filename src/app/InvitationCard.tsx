import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { SessionState } from '../session/state';
import { Icon } from './Icon';

/** Shareable room identifiers are shown only after the server approves membership. */
export function InvitationCard({ current, onCopyError }: {
  current: SessionState;
  onCopyError(): void;
}) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState<'link' | 'code'>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    let cancelled = false;
    setQr('');
    if (current.invitation) {
      void QRCode.toDataURL(current.invitation, {
        width: 220, margin: 2, color: { dark: '#122d23', light: '#ffffff' },
      }).then(url => { if (!cancelled) setQr(url); }).catch(() => {
        // The link and code remain usable if QR generation is unavailable.
      });
    }
    return () => { cancelled = true; };
  }, [current.invitation]);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(value: string, kind: 'link' | 'code') {
    try {
      await navigator.clipboard.writeText(value);
      clearTimeout(timer.current);
      setCopied(kind);
      timer.current = setTimeout(() => setCopied(undefined), 2000);
    } catch { onCopyError(); }
  }

  if (!current.invitation && !current.roomCode) return null;
  const code = current.roomCode?.replace(/^([0-9]{3})([0-9]{3})$/, '$1 $2');
  return <section className="invite-card card">
    <div className="eyebrow">INVITE PEOPLE</div>
    <h2>Bring your people.</h2>
    <p className="muted small">Share a code, link, or QR. The room owner approves who joins.</p>
    {current.roomCode && <>
      <label htmlFor="invitation-code">Room code</label>
      <input id="invitation-code" readOnly value={code} onClick={event => event.currentTarget.select()}/>
      <button className="button secondary" onClick={() => { void copy(current.roomCode!, 'code'); }}>
        <Icon name={copied === 'code' ? 'check' : 'copy'} size={17}/>
        {copied === 'code' ? 'Code copied' : 'Copy room code'}
      </button>
    </>}
    {qr && <div className="qr-wrap"><img src={qr} width={172} height={172} alt="QR code for this room invitation"/></div>}
    {current.invitation && <>
      <label className="sr-only" htmlFor="invitation">Room invitation link</label>
      <input id="invitation" readOnly value={current.invitation} onClick={event => event.currentTarget.select()}/>
      <button className="button primary" onClick={() => { void copy(current.invitation, 'link'); }}>
        <Icon name={copied === 'link' ? 'check' : 'copy'} size={17}/>
        {copied === 'link' ? 'Link copied' : 'Copy invitation'}
      </button>
    </>}
    <p className="small muted">Only approved people see the shared files.</p>
    <p className="sr-only" aria-live="polite" aria-atomic="true">
      {copied ? (copied === 'code' ? 'Room code copied.' : 'Invitation link copied.') : ''}
    </p>
  </section>;
}
