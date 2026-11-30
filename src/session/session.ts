import { transferControlSchema, type ServerMessage, type SharedFile, type Signal, type TransferControl } from '../../shared/protocol';
import { sendBlob } from '../transfer/files';
import type { OutputFormat } from '../media/images/images';
import { SenderFiles } from '../sender/files';
import { PreviewExchange } from '../media/previews/exchange';
import { ReceiverDownloads } from '../receiver/downloads';
import { initialState, type SessionState, type Transfer } from './state';
import { parseInvitation, parseRoomCode } from './invitation';
import { SessionLifecycle } from './lifecycle';
import { LocalRecovery } from '../recovery/local-recovery';
import type { RecoveryIdentity } from '../../shared/protocol';

export { parseInvitation } from './invitation';
export type { SessionState, Transfer, BatchDownload } from './state';

type Link = {
  generation: number;
  pc: RTCPeerConnection;
  channel?: RTCDataChannel;
  candidates: RTCIceCandidateInit[];
  queue: Promise<void>;
  connectionTimer?: ReturnType<typeof setTimeout>;
  disconnectTimer?: ReturnType<typeof setTimeout>;
  sending?: {
    transfer: Transfer;
    controller: AbortController;
    timer?: ReturnType<typeof setTimeout>;
  };
};

/** Public application interface; coordinates rooms and per-peer transports. */
export class Session {
  state = initialState();
  private socket?: WebSocket;
  private links = new Map<string, Link>();
  private iceServers: RTCIceServer[] = [];
  private ownerId = '';
  private lastProgress = 0;
  private get generation() { return this.lifecycle.generation; }
  private recovery = new LocalRecovery(message => {
    this.state.storageWarning = this.state.missingFiles?.length ? 'Some recovery files are missing or damaged. Add the matching originals again to restore them.' : message; this.emit();
  });
  private epochs = new Map<string, number>();
  private retryTimer?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private retryCount = 0;
  private lastPong = 0;
  private lastPersist = 0;
  private reconnectAt = new Map<string, number>();
  private previews: PreviewExchange;
  private sender: SenderFiles;
  private lifecycle: SessionLifecycle;
  private downloads: ReceiverDownloads;
  constructor(private onChange: (state: SessionState) => void) {
    this.previews = new PreviewExchange({
      state: () => this.state, generation: () => this.generation,
      artifact: fileId => this.sharedArtifact(fileId), emit: () => this.emit(),
    });
    this.sender = new SenderFiles({
      state: () => this.state, generation: () => this.generation,
      emit: () => this.emit(), publish: () => this.publishManifest(), error: error => this.error(error),
    }, this.recovery);
    this.downloads = new ReceiverDownloads({
      state: () => this.state,
      connection: file => {
        const target = file?.sourceId ?? this.ownerId;
        const link = this.links.get(target);
        if (!link || link.channel?.readyState !== 'open') return;
        return { peerId: target, token: link, send: message => this.control(link, message) };
      },
      emit: () => this.emit(),
      publish: transfer => this.publishTransfer(transfer),
      progress: (transfer, bytes) => this.progress(transfer, bytes),
      stalled: peerId => { this.interruptLink(peerId); this.requestReconnect(peerId); this.emit(); },
    }, this.recovery);
    this.lifecycle = new SessionLifecycle(this.recovery, () => this.downloads.intent, {
      restore: current => this.restore(current),
      reconnect: () => {
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN || Date.now() - this.lastPong > 30_000) this.resume();
        else { this.send({ type: 'ping', nonce: crypto.randomUUID() }); this.recoverPeers(); }
      },
      pause: () => {
        clearTimeout(this.retryTimer); this.retryTimer = undefined; this.closeSocket();
        for (const id of [...this.links.keys()]) this.interruptLink(id);
        if (this.recovery.record) this.state.recoveryStatus = 'Paused. Reconnecting when this device wakes…';
        this.emit();
      },
      offline: () => {
        this.closeSocket(); this.state.recoveryStatus = 'Offline. Reconnecting when the network returns…';
        for (const id of [...this.links.keys()]) this.interruptLink(id);
        this.emit();
      },
      warning: error => { this.state.storageWarning = error instanceof Error ? error.message : String(error); this.emit(); },
    });
  }
  private emit() { this.onChange({ ...this.state, files: [...this.state.files], peers: [...this.state.peers], transfers: { ...this.state.transfers }, previews: { ...this.state.previews }, connections: { ...this.state.connections } }); }
  private error(error: unknown) { this.state.error = error instanceof Error ? error.message : String(error); this.emit(); }
  clearError() { this.state.error = ''; this.emit(); }
  private send(message: unknown) {
    if (this.socket?.readyState !== WebSocket.OPEN) throw new Error('Room connection lost. Create or join a room again.');
    this.socket.send(JSON.stringify(message));
  }
  attach() { return this.lifecycle.attach(); }
  private async restore(current: () => boolean) {
    this.state.phase = 'restoring'; this.state.recoveryStatus = 'Restoring room…'; this.emit();
    try {
      const saved = await this.recovery.restore();
      if (!current()) { this.recovery.releaseClaim(); return; }
      if (!saved) { this.state = initialState(); this.emit(); return; }
      this.downloads.restoreIntent(saved.record.intent);
      const identity = saved.record.identity;
      this.state.selfId = identity.participantId;
      this.state.role = identity.role; this.state.phase = saved.record.terminal ? 'closed' : 'active';
      if (identity.invite) this.state.invitation = `${location.origin}/#join=${identity.roomId}.${identity.invite}`;
      if (!saved.record.terminal) {
        const expected = (saved.record.manifest ?? saved.artifacts.map(artifact => artifact.meta))
          .filter(meta => meta.sourceId === identity.participantId || (!meta.sourceId && identity.role === 'sender'))
          .map(meta => ({ ...meta, sourceId: identity.participantId }));
        await this.sender.restore(expected, saved.artifacts, current);
        if (!current()) return;
      }
      this.state.busy = false;
      this.resume();
    } catch (error) {
      if (!current()) return;
      this.state = initialState(); this.state.storageWarning = error instanceof Error ? error.message : 'Could not restore local room data.'; this.emit();
    }
  }
  private connect(message: unknown) {
    if (!window.isSecureContext || !crypto.subtle || !window.RTCPeerConnection) return this.error('Open this app over HTTPS or localhost in a supported browser.');
    if (this.recovery.record?.terminal) return this.error('Room termination is waiting for server confirmation. Reconnect before creating another room.');
    this.leave(false); this.lifecycle.activate();
    this.state = initialState(); this.state.phase = 'connecting'; this.emit();
    this.openSocket(message);
  }
  private openSocket(message: unknown) {
    this.closeSocket(); clearTimeout(this.retryTimer); this.retryTimer = undefined;
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/signal`);
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.lastPong = Date.now(); socket.send(JSON.stringify(message));
      this.heartbeat = setInterval(() => {
        if (this.socket !== socket) return;
        if (Date.now() - this.lastPong > 30_000) { this.closeSocket(); this.scheduleResume(); return; }
        if (this.recovery.record && !this.recovery.record.terminal && Date.now() - this.lastPersist > 60_000) { this.lastPersist = Date.now(); void this.recovery.update(this.downloads.intent); }
        try { this.send({ type: 'ping', nonce: crypto.randomUUID() }); } catch { this.scheduleResume(); }
      }, 10_000);
    };
    socket.onmessage = event => {
      if (this.socket !== socket) return;
      try { this.lastPong = Date.now(); this.onServer(JSON.parse(event.data) as ServerMessage); } catch (error) { this.error(error); }
    };
    socket.onerror = () => { if (this.socket === socket && !this.recovery.record) this.error('Cannot reach the room server. Please retry.'); };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      clearInterval(this.heartbeat); this.socket = undefined;
      if (this.recovery.record) this.scheduleResume();
      else if (this.state.phase !== 'closed') { this.shutdown(); this.state.phase = 'closed'; this.state.notice = 'Room connection lost. Create or join a room again.'; this.emit(); }
    };
  }
  private resume() {
    const record = this.recovery.record;
    if (!record || this.lifecycle.isSuspended) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.scheduleResume(); return; }
    const { roomId, participantId, token } = record.identity;
    this.state.recoveryStatus = record.terminal ? 'Ending room when the server is reachable…' : 'Reconnecting…'; this.emit();
    this.openSocket({ type: record.terminal ? 'terminate' : 'resume', roomId, participantId, token });
  }
  private scheduleResume() {
    if (!this.recovery.record || this.lifecycle.isSuspended || this.retryTimer) return;
    this.state.recoveryStatus = this.recovery.record.terminal ? 'Room ended locally. Server confirmation pending…' : 'Reconnecting…'; this.emit();
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.retryCount++, 5)) * (0.8 + Math.random() * 0.4);
    this.retryTimer = setTimeout(() => { this.retryTimer = undefined; this.resume(); }, delay);
  }
  private acceptIdentity(identity?: RecoveryIdentity) {
    if (!identity) return;
    if (identity.invite) this.state.invitation = `${location.origin}/#join=${identity.roomId}.${identity.invite}`;
    void this.recovery.accept(identity, [...this.sender.manifest(), ...(this.state.missingFiles ?? [])]);
  }
  removePeer(peerId: string) { try { this.send({ type: 'remove', peerId }); } catch (error) { this.error(error); } }
  private recoverPeers() {
    if (!this.recovery.record || this.recovery.record.terminal || this.state.phase !== 'active') return;
    const peers = this.state.peers.filter(peer => peer.approved && peer.online !== false).map(peer => peer.id);
    for (const peer of peers) {
      const link = this.links.get(peer);
      if (!link || ['closed', 'failed'].includes(link.pc.connectionState) || link.channel?.readyState === 'closed') this.requestReconnect(peer);
    }
  }
  private requestReconnect(peerId: string) {
    if (!this.recovery.record || this.lifecycle.isSuspended || this.socket?.readyState !== WebSocket.OPEN || !peerId) return;
    if (this.state.peers.find(peer => peer.id === peerId)?.online === false) return;
    if (Date.now() - (this.reconnectAt.get(peerId) ?? 0) < 1500) return;
    this.reconnectAt.set(peerId, Date.now());
    this.send({ type: 'reconnect', peerId, generation: this.epochs.get(peerId) ?? 0 });
  }
  create(name: string) { this.connect({ type: 'create', name: name.trim() || 'Sender' }); }
  joinCode(name: string, value: string) {
    const code = parseRoomCode(value);
    if (!code) return this.error('Enter a six-digit room code.');
    if (!name.trim()) return this.error('Enter your name before asking to join.');
    this.connect({ type: 'join-code', code, name: name.trim() });
  }
  join(name: string, invitation: string) {
    if (!name.trim()) return this.error('Enter your name before asking to join.');
    const parsed = parseInvitation(invitation);
    if (!parsed) return this.error('Paste a complete room invitation link.');
    this.connect({ type: 'join', ...parsed, name: name.trim() });
  }
  approve(peerId: string) { try { this.send({ type: 'approve', peerId }); } catch (e) { this.error(e); } }
  reject(peerId: string) { try { this.send({ type: 'reject', peerId }); } catch (e) { this.error(e); } }
  private onServer(message: ServerMessage) {
    switch (message.type) {
      case 'created':
        this.state.selfId = message.selfId;
        this.state.roomCode = message.roomCode;
        this.iceServers = message.iceServers;
        this.state.role = 'sender'; this.state.phase = 'active'; this.state.relayAvailable = message.relayAvailable;
        this.ownerId = message.selfId; this.state.ownerOnline = true;
        this.state.invitation = `${location.origin}/#join=${message.roomId}.${message.invite}`;
        this.acceptIdentity(message.recovery);
        break;
      case 'waiting': this.state.phase = 'waiting'; this.state.role = 'receiver'; this.acceptIdentity(message.recovery); break;
      case 'joined':
        this.state.selfId = message.selfId;
        this.state.peers = message.peers ?? [{ id: message.ownerId, name: 'Room owner', approved: true, online: true }];
        this.state.roomCode = message.roomCode;
        this.state.role = 'receiver'; this.state.phase = 'active'; this.ownerId = message.ownerId;
        this.iceServers = message.iceServers; this.applyManifest(message.files); this.state.relayAvailable = message.relayAvailable;
        this.state.ownerOnline = true; this.state.recoveryStatus = undefined; this.acceptIdentity(message.recovery);
        break;
      case 'resumed':
        this.state.selfId = message.selfId;
        this.state.roomCode = message.approved ? message.roomCode : undefined;
        if (!message.approved) this.state.invitation = '';
        this.retryCount = 0; this.state.error = ''; this.state.recoveryStatus = undefined;
        this.state.role = message.recovery.role; this.ownerId = message.ownerId;
        this.state.phase = message.recovery.role === 'sender' || message.approved ? 'active' : 'waiting';
        this.state.ownerOnline = message.ownerOnline; this.iceServers = message.iceServers;
        this.state.relayAvailable = message.relayAvailable;
        for (const [id, epoch] of Object.entries(message.generations)) this.epochs.set(id, epoch);
        if (message.peers) this.state.peers = message.peers;
        if (message.files) {
          const local = this.sender.manifest();
          const others = message.files.filter(file => (file.sourceId ?? this.ownerId) !== this.state.selfId);
          this.applyManifest([...others, ...local]);
        }
        this.acceptIdentity(message.recovery);
        this.publishManifest();
        if (!message.ownerOnline) this.state.recoveryStatus = 'Waiting for sender…';
        this.reconnectAt.clear(); this.recoverPeers();
        break;
      case 'resume-rejected':
        this.closeSocket(); clearTimeout(this.retryTimer); this.retryTimer = undefined;
        this.shutdown(); void this.recovery.forget();
        this.state.phase = 'closed'; this.state.recoveryStatus = undefined; this.state.notice = message.message;
        break;
      case 'terminated':
        this.closeSocket(); clearTimeout(this.retryTimer); this.retryTimer = undefined;
        void this.recovery.forget(); this.state.recoveryStatus = undefined;
        break;
      case 'pong': this.lastPong = Date.now(); break;
      case 'presence':
        if (message.peerId === this.ownerId && this.state.role === 'receiver') {
          this.state.ownerOnline = message.online; this.state.recoveryStatus = message.online ? undefined : 'Waiting for sender…';
        }
        this.state.peers = this.state.peers.map(peer => peer.id === message.peerId ? { ...peer, online: message.online } : peer);
        if (message.online) { this.reconnectAt.delete(message.peerId); this.recoverPeers(); }
        break;
      case 'reconnect-peer':
        if (message.iceServers) this.iceServers = message.iceServers;
        if (message.relayAvailable !== undefined) this.state.relayAvailable = message.relayAvailable;
        if (message.generation <= (this.links.get(message.peerId)?.generation ?? -1)) break;
        this.epochs.set(message.peerId, message.generation); this.interruptLink(message.peerId);
        if (this.offerer(message.peerId)) void this.makeOffer(message.peerId).catch(error => this.error(error));
        else this.makeLink(message.peerId);
        break;
      case 'peers': this.state.peers = message.peers; this.recoverPeers(); break;
      case 'manifest': this.applyManifest(message.files); break;
      case 'peer-approved':
        this.epochs.set(message.peer.id, message.generation ?? 0);
        this.state.peers = [...this.state.peers.filter(peer => peer.id !== message.peer.id), message.peer];
        if (!this.links.has(message.peer.id)) {
          if (this.offerer(message.peer.id)) void this.makeOffer(message.peer.id).catch(error => this.error(error));
          else this.makeLink(message.peer.id);
        }
        break;
      case 'peer-left': this.closeLink(message.peerId); delete this.state.connections[message.peerId]; break;
      case 'signal': {
        if ((message.generation ?? 0) !== (this.epochs.get(message.peerId) ?? 0)) break;
        let link = this.links.get(message.peerId);
        if (!link) {
          if (this.state.phase !== 'active' || !this.state.peers.some(peer => peer.id === message.peerId && peer.approved)) return;
          link = this.makeLink(message.peerId);
        }
        const expected = link;
        link.queue = link.queue.then(() => this.handleSignal(message.peerId, message.signal, expected)).catch(e => { if (this.links.get(message.peerId) === expected) this.error(e); });
        break;
      }
      case 'closed': this.closeSocket(); clearTimeout(this.retryTimer); this.retryTimer = undefined; this.shutdown(); void this.recovery.forget(); this.state.phase = 'closed'; this.state.recoveryStatus = undefined; this.state.notice = message.message; break;
      case 'error':
        this.state.error = message.message;
        if (this.state.phase === 'connecting') { this.closeSocket(); this.state.phase = 'idle'; }
        break;
    }
    this.emit();
  }
  private offerer(peerId: string) {
    return this.state.selfId === this.ownerId || (peerId !== this.ownerId && (this.state.selfId ?? '') < peerId);
  }
  private makeLink(peerId: string): Link {
    const forceRelay = new URLSearchParams(location.search).get('relay') === '1';
    const pc = new RTCPeerConnection({ iceServers: this.iceServers, iceTransportPolicy: forceRelay ? 'relay' : 'all' });
    const link: Link = { generation: this.epochs.get(peerId) ?? 0, pc, candidates: [], queue: Promise.resolve() };
    this.links.set(peerId, link); this.state.connections[peerId] = 'Connecting';
    link.connectionTimer = setTimeout(() => {
      if (this.links.get(peerId) !== link || link.channel?.readyState === 'open') return;
      this.interruptLink(peerId); this.state.connections[peerId] = 'Disconnected';
      if (this.recovery.record) { this.requestReconnect(peerId); return; }
      this.state.error = 'Could not connect. Try another network, check relay access, and rejoin the room.'; this.emit();
    }, 30_000);
    pc.onicecandidate = event => { if (this.links.get(peerId) === link && event.candidate) try { this.send({ type: 'signal', peerId, generation: link.generation, signal: { candidate: event.candidate.toJSON() } }); } catch { /* Socket closure handles the room. */ } };
    pc.ondatachannel = event => { if (this.links.get(peerId) !== link) { event.channel.close(); return; } return event.channel.label === 'previews' ? this.previews.bind(link, event.channel, peerId) : this.bindChannel(peerId, link, event.channel); };
    pc.onconnectionstatechange = () => {
      if (this.links.get(peerId) !== link) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.interruptLink(peerId); this.requestReconnect(peerId);
        this.state.connections[peerId] = 'Disconnected'; this.emit();
      } else if (pc.connectionState === 'disconnected') {
        this.state.connections[peerId] = 'Reconnecting'; this.emit();
        clearTimeout(link.disconnectTimer);
        link.disconnectTimer = setTimeout(() => {
          if (this.links.get(peerId) === link && pc.connectionState === 'disconnected') { this.interruptLink(peerId); this.requestReconnect(peerId); this.emit(); }
        }, 5000);
      }
      else if (pc.connectionState === 'connected') {
        clearTimeout(link.disconnectTimer);
        this.state.connections[peerId] = 'Connected'; this.emit();
        void pc.getStats().then(stats => {
          if (this.links.get(peerId) !== link || pc.connectionState !== 'connected') return;
          let relay = false;
          stats.forEach(report => {
            if (report.type === 'transport' && report.selectedCandidatePairId) {
              const pair = stats.get(report.selectedCandidatePairId);
              relay = stats.get(pair?.localCandidateId)?.candidateType === 'relay' || stats.get(pair?.remoteCandidateId)?.candidateType === 'relay';
            }
          });
          this.state.connections[peerId] = relay ? 'Encrypted · relayed' : 'Encrypted · direct'; this.emit();
        }).catch(() => {});
      }
    };
    return link;
  }
  private async makeOffer(peerId: string) {
    const link = this.makeLink(peerId);
    this.bindChannel(peerId, link, link.pc.createDataChannel('files', { ordered: true }));
    const offer = await link.pc.createOffer();
    if (this.links.get(peerId) !== link) return;
    await link.pc.setLocalDescription(offer);
    if (this.links.get(peerId) !== link) return;
    this.send({ type: 'signal', peerId, generation: link.generation, signal: { description: link.pc.localDescription!.toJSON() } });
  }
  private async handleSignal(peerId: string, signal: Signal, link = this.links.get(peerId)) {
    if (!link || this.links.get(peerId) !== link) return;
    if (signal.description) {
      await link.pc.setRemoteDescription(signal.description);
      if (this.links.get(peerId) !== link) return;
      for (const candidate of link.candidates.splice(0)) await link.pc.addIceCandidate(candidate);
      if (signal.description.type === 'offer') {
        const answer = await link.pc.createAnswer();
        if (this.links.get(peerId) !== link) return;
        await link.pc.setLocalDescription(answer);
        if (this.links.get(peerId) !== link) return;
        this.send({ type: 'signal', peerId, generation: link.generation, signal: { description: link.pc.localDescription!.toJSON() } });
      }
    } else if (signal.candidate) {
      if (link.pc.remoteDescription) await link.pc.addIceCandidate(signal.candidate);
      else link.candidates.push(signal.candidate);
    }
  }
  private bindChannel(peerId: string, link: Link, channel: RTCDataChannel) {
    if (link.channel) { channel.close(); return; }
    link.channel = channel; channel.binaryType = 'arraybuffer';
    channel.onopen = () => {
      if (this.links.get(peerId) !== link) return;
      this.reconnectAt.delete(peerId); this.state.recoveryStatus = this.state.ownerOnline === false ? 'Waiting for sender…' : undefined;
      clearTimeout(link.connectionTimer); this.state.connections[peerId] = 'Connected'; this.emit();
      if (!this.offerer(peerId) && !this.previews.has(link)) {
        try { this.previews.bind(link, link.pc.createDataChannel('previews', { ordered: true }), peerId); }
        catch { this.previews.unavailable(peerId); }
      }
      void this.downloads.retry();
    };
    channel.onclose = () => { if (this.links.get(peerId) !== link) return; this.interruptLink(peerId); this.requestReconnect(peerId); this.emit(); };
    channel.onerror = () => { if (this.links.get(peerId) === link) { this.interruptLink(peerId); this.requestReconnect(peerId); } };
    channel.onmessage = event => {
      if (this.links.get(peerId) !== link) return;
      try {
        if (typeof event.data === 'string') {
          if (event.data.length > 2000) throw new Error('Invalid transfer message.');
          const control = transferControlSchema.parse(JSON.parse(event.data));
          void this.onControl(peerId, link, control).catch(e => {
            const message = e instanceof Error ? e.message : 'Transfer failed.';
            if (link.sending?.transfer.id === control.transferId) this.failSending(peerId, message);
            this.downloads.failCurrent(link, control.transferId, message);
          });
        } else if (event.data instanceof ArrayBuffer) this.downloads.receiveChunk(link, event.data);
      } catch (e) { this.failTransfer(peerId, e instanceof Error ? e.message : 'Transfer failed.'); }
    };
  }
  private control(link: Link, message: TransferControl) { if (link.channel?.readyState === 'open') link.channel.send(JSON.stringify(message)); }
  private applyManifest(files: SharedFile[]) {
    this.previews.setManifest(files);
    this.downloads.setManifest(files);
  }
  preparePreview(fileId: string) { return this.previews.prepare(fileId); }
  private transferKey(transfer: Transfer) { return transfer.direction === 'send' ? 'out:' + transfer.peerId : transfer.peerId; }
  private progress(transfer: Transfer, bytes: number) {
    transfer.bytes = bytes; this.state.transfers[this.transferKey(transfer)] = { ...transfer };
    if (performance.now() - this.lastProgress > 80) { this.lastProgress = performance.now(); this.emit(); }
  }
  private publishTransfer(transfer: Transfer) { this.state.transfers[this.transferKey(transfer)] = { ...transfer }; this.emit(); }
  private async onControl(peerId: string, link: Link, message: TransferControl) {
    if (this.links.get(peerId) !== link) return;
    if (message.type === 'request') {
      if (this.state.phase !== 'active') throw new Error('Unexpected file request.');
      const artifact = this.sharedArtifact(message.fileId);
      if (!artifact || link.sending) return this.control(link, { type: 'failure', transferId: message.transferId, message: 'File unavailable or connection busy. Retry.' });
      const transfer: Transfer = { id: message.transferId, fileId: message.fileId, peerId, bytes: 0, total: artifact.file.size, direction: 'send', phase: 'sending' };
      const sending = { transfer, controller: new AbortController(), timer: undefined as ReturnType<typeof setTimeout> | undefined };
      link.sending = sending; this.publishTransfer(transfer);
      this.control(link, { type: 'begin', fileId: message.fileId, transferId: message.transferId });
      try {
        await sendBlob(artifact.file, link.channel!, sending.controller.signal, bytes => this.progress(transfer, bytes));
        if (link.sending !== sending || sending.controller.signal.aborted) return;
        this.control(link, { type: 'end', transferId: message.transferId });
        transfer.phase = 'verifying'; this.publishTransfer(transfer);
        sending.timer = setTimeout(() => this.failSending(peerId, 'Receiver did not confirm the download. Please retry.'), 60_000);
      } catch (error) {
        this.control(link, { type: 'failure', transferId: transfer.id, message: 'Transfer interrupted. Please retry.' });
        if (link.sending === sending) { link.sending = undefined; transfer.phase = sending.controller.signal.aborted ? 'cancelled' : 'error'; transfer.message = error instanceof Error ? error.message : 'Transfer failed.'; this.publishTransfer(transfer); }
      }
      return;
    }
    // Check outgoing acknowledgements before any asynchronous receive work.
    if (message.type === 'complete') {
      if (link.sending?.transfer.id === message.transferId && link.sending.transfer.phase === 'verifying') {
        clearTimeout(link.sending.timer); link.sending.transfer.phase = 'complete';
        this.publishTransfer(link.sending.transfer); link.sending = undefined;
      }
      return;
    }
    if ((message.type === 'cancel' || message.type === 'failure') && link.sending?.transfer.id === message.transferId) {
      this.failSending(peerId, message.type === 'cancel' ? 'Transfer cancelled.' : message.message, false);
      return;
    }
    return this.downloads.onControl(link, message);
  }

  private publishManifest() { if (this.socket?.readyState === WebSocket.OPEN) this.send({ type: 'manifest', files: this.sender.manifest() }); }
  addFiles(files: File[]) { return this.sender.addFiles(files); }
  convert(fileIds: string[], format: OutputFormat) { return this.sender.convert(fileIds, format); }
  makeMp4Copy(fileId: string) { return this.sender.makeMp4Copy(fileId); }
  cancelConversion() { this.sender.cancelConversion(); }
  private sharedArtifact(fileId: string) {
    const artifact = this.sender.get(fileId);
    return artifact && this.state.files.some(file => file.id === fileId && (!file.sourceId || file.sourceId === this.state.selfId) && file.sha256 === artifact.meta.sha256) ? artifact : undefined;
  }
  getFile(fileId: string) { return this.sender.getFile(fileId); }
  async loadViewerFile(fileId: string, signal: AbortSignal, expectedSha: string, expectedSource?: string): Promise<File> {
    signal.throwIfAborted();
    const artifact = this.sender.get(fileId);
    const meta = this.state.files.find(file => file.id === fileId);
    if (expectedSource !== undefined && meta?.sourceId !== expectedSource) throw new Error('File changed. Close this preview and open the file again.');
    if (artifact && (!meta?.sourceId || meta.sourceId === this.state.selfId)) {
      if (artifact.meta.sha256 !== expectedSha) throw new Error('File changed. Close this preview and open the file again.');
      return artifact.file;
    }
    return this.downloads.loadViewerFile(fileId, signal, expectedSha, expectedSource);
  }
  hasFileConnection(fileId?: string) {
    if (fileId && this.sender.get(fileId)) return true;
    const file = this.state.files.find(file => file.id === fileId);
    return file ? this.links.get(file.sourceId ?? this.ownerId)?.channel?.readyState === 'open' : [...this.links.values()].some(link => link.channel?.readyState === 'open');
  }
  canDownload(fileId?: string) { return this.downloads.canDownload(this.state.files.find(file => file.id === fileId)); }
  canDownloadAll() { return this.downloads.canDownloadAll(); }
  download(fileId: string) { this.downloads.download(fileId); }
  downloadAll() { return this.downloads.downloadAll(); }
  save(peerId: string, discard = false) { this.downloads.save(peerId, discard); }
  saveDownloadAll() { this.downloads.saveDownloadAll(); }
  cancelDownloadAll() { this.downloads.cancelDownloadAll(); }
  dismissDownloadAll() { this.downloads.dismissDownloadAll(); }
  cancelPendingDownload() { this.downloads.cancelPendingDownload(); }
  cancel(peerId: string, direction?: 'send' | 'receive') {
    if (direction === 'send' || (!direction && this.state.role === 'sender')) this.failSending(peerId, 'Transfer cancelled.');
    else this.downloads.cancel();
  }
  private failTransfer(peerId: string, message: string, notify = true) {
    const link = this.links.get(peerId);
    if (link) this.downloads.failFrom(link, message, notify);
    this.failSending(peerId, message, notify);
  }
  private failSending(peerId: string, message: string, notify = true) {
    const link = this.links.get(peerId), sending = link?.sending;
    if (!link || !sending) return;
    if (notify) this.control(link, { type: 'cancel', transferId: sending.transfer.id });
    clearTimeout(sending.timer); sending.controller.abort();
    sending.transfer.phase = message === 'Transfer cancelled.' ? 'cancelled' : 'error';
    sending.transfer.message = message;
    link.sending = undefined; this.publishTransfer(sending.transfer);
  }
  private interruptLink(peerId: string) {
    this.closeLink(peerId, true);
    this.state.connections[peerId] = 'Reconnecting';
    if (this.downloads.intent) this.state.notice = 'Transfer interrupted. It will restart from the beginning after reconnection.';
  }
  private closeLink(peerId: string, recoverable = false) {
    const link = this.links.get(peerId); if (!link) return;
    clearTimeout(link.connectionTimer); clearTimeout(link.disconnectTimer); this.previews.close(link);
    this.downloads.disconnect(link, recoverable, peerId);
    this.failSending(peerId, 'Connection closed.', false);
    link.pc.onconnectionstatechange = null; link.pc.onicecandidate = null; link.pc.ondatachannel = null;
    if (link.channel) { link.channel.onclose = null; link.channel.onerror = null; link.channel.onmessage = null; link.channel.close(); }
    link.pc.close(); this.links.delete(peerId);
  }
  private shutdown() {
    this.lifecycle.invalidate(); this.sender.clear();
    this.downloads.shutdown();
    this.previews.reset();
    for (const id of [...this.links.keys()]) this.closeLink(id);
    this.epochs.clear(); this.reconnectAt.clear();
    this.state.roomCode = undefined; this.state.invitation = '';
    this.state.files = []; this.state.peers = []; this.state.busy = false; this.state.mp4Copy = undefined;
  }
  private closeSocket() {
    clearInterval(this.heartbeat); this.heartbeat = undefined;
    const socket = this.socket; this.socket = undefined; socket?.close();
  }
  leave(notify = true) {
    clearTimeout(this.retryTimer); this.retryTimer = undefined; this.closeSocket();
    this.shutdown();
    this.state = initialState();
    if (notify && this.recovery.record) this.state.recoveryStatus = 'Ending room. Waiting for server confirmation…';
    this.emit();
    if (notify && this.recovery.record) {
      void this.recovery.terminate().then(() => { this.lifecycle.activate(); this.resume(); });
    } else this.recovery.releaseClaim();
  }
}
