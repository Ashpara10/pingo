import { RoomCodes } from './room-codes';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { clientMessageSchema, MAX_FILES, MAX_ROOM_BYTES, type Peer, type RecoveryIdentity, type ServerMessage, type SharedFile } from '../shared/protocol';

const OFFLINE_WINDOW = 24 * 60 * 60 * 1000;
type Participant = { id: string; name: string; approved: boolean; tokenHash: Buffer; pendingTokenHash?: Buffer; socket?: string };
type Room = { id: string; invite: string; code: string; owner: Participant; peers: Map<string, Participant>; files: SharedFile[];
  offlineSince?: number; generations: Map<string, number> };
type Binding = { room: Room; participant: Participant };

export class RoomService {
  private codes = new RoomCodes();
  private rooms = new Map<string, Room>();
  private bindings = new Map<string, Binding>();
  private rates = new Map<string, { since: number; count: number }>();
  constructor(private send: (id: string, message: ServerMessage) => void, private ice: () => RTCIceServer[], private relayAvailable = false) {}

  handle(socket: string, input: unknown, networkKey = socket): void {
    this.cleanup();
    // Apply code budgets before validation/resolution, including malformed requests.
    if (input && typeof input === 'object' && 'type' in input && input.type === 'join-code') {
      const connectionAllowed = this.withinRate(`code-socket:${socket}`, 10);
      const networkAllowed = this.withinRate(`code-network:${networkKey}`, 30);
      if (!connectionAllowed || !networkAllowed) return this.error(socket, 'Too many room-code attempts. Wait a minute and try again.');
    }
    const parsed = clientMessageSchema.safeParse(input);
    if (!parsed.success) {
      if (input && typeof input === 'object' && 'type' in input && (input.type === 'resume' || input.type === 'terminate'))
        return this.rejectResume(socket);
      return this.error(socket, 'Invalid message or file limits exceeded.');
    }
    const message = parsed.data;
    if (message.type === 'ping') { this.send(socket, { type: 'pong', nonce: message.nonce }); return; }
    const binding = this.bindings.get(socket);
    // Old transports retain a binding until they close, but never retain authority.
    if (binding && binding.participant.socket !== socket) return this.error(socket, 'Connection was replaced.');
    if (message.type === 'resume' || message.type === 'terminate') {
      if (!this.withinRate(`recovery:${socket}`, 30)) return this.rejectResume(socket);
      const room = this.rooms.get(message.roomId);
      const participant = room && (room.owner.id === message.participantId ? room.owner : room.peers.get(message.participantId));
      if (!room || !participant) return this.rejectResume(socket);
      const tokenHash = this.hash(message.token);
      if (!timingSafeEqual(participant.tokenHash, tokenHash) &&
          !(participant.pendingTokenHash && timingSafeEqual(participant.pendingTokenHash, tokenHash))) return this.rejectResume(socket);
      if (binding && (binding.room !== room || binding.participant !== participant)) return this.rejectResume(socket);
      if (message.type === 'terminate') {
        this.remove(room, participant);
        this.send(socket, { type: 'terminated' }); return;
      }
      participant.socket = socket; this.bindings.set(socket, { room, participant });
      if (participant === room.owner) room.offlineSince = undefined;
      this.send(socket, { type: 'resumed', recovery: this.identity(room, participant, message.token), selfId: participant.id,
        ownerId: room.owner.id, approved: participant.approved, ownerOnline: Boolean(room.owner.socket),
        ...(participant.approved ? { files: room.files, roomCode: room.code, peers: this.peers(room, participant) } : {}),
        iceServers: participant.approved ? this.ice() : [], relayAvailable: participant.approved && this.relayAvailable,
        generations: participant.approved ? Object.fromEntries(this.members(room).filter(peer => peer.approved && peer !== participant).map(peer => [peer.id, room.generations.get(this.pair(participant.id, peer.id)) ?? 0])) : {} });
      this.presence(room, participant, true); this.publishPeers(room); return;
    }
    if (message.type === 'create' || message.type === 'join' || message.type === 'join-code') {
      if (binding) return this.error(socket, 'Leave the current room first.');
      const token = randomBytes(32).toString('base64url');
      const participant: Participant = { id: socket, name: message.name, approved: message.type === 'create', tokenHash: this.hash(token), socket };
      if (message.type === 'create') {
        if (this.rooms.size >= 1000) return this.error(socket, 'Server is busy. Try again later.');
        const id = randomUUID();
        let code: string;
        try { code = this.codes.create(id); }
        catch { return this.error(socket, 'Could not create a room code. Try again.'); }
        const room: Room = { id, code, invite: randomBytes(32).toString('base64url'), owner: participant, peers: new Map(), files: [], generations: new Map() };
        this.rooms.set(room.id, room); this.bindings.set(socket, { room, participant });
        this.send(socket, { type: 'created', roomId: room.id, invite: room.invite, roomCode: room.code, selfId: participant.id,
          recovery: this.identity(room, participant, token), iceServers: this.ice(), relayAvailable: this.relayAvailable });
      } else {
        const roomId = message.type === 'join-code' ? this.codes.find(message.code) : message.roomId;
        const room = roomId ? this.rooms.get(roomId) : undefined;
        if (!room || (message.type === 'join' && !this.sameSecret(room.invite, message.invite)))
          return this.error(socket, 'Room unavailable or invitation invalid.');
        if (room.peers.size >= 20) return this.error(socket, 'Too many join requests. Try again later.');
        room.peers.set(participant.id, participant); this.bindings.set(socket, { room, participant });
        this.send(socket, { type: 'waiting', recovery: this.identity(room, participant, token) }); this.publishPeers(room);
      }
      return;
    }
    if (!binding) return this.error(socket, 'Join or create a room first.');
    const { room, participant } = binding;
    if (message.type === 'leave') { this.remove(room, participant); return; }
    const isOwner = participant === room.owner;
    if (message.type === 'signal' || message.type === 'reconnect') {
      const target = message.peerId === room.owner.id ? room.owner : room.peers.get(message.peerId);
      const allowed = participant.approved && target && target !== participant && target.approved;
      if (!allowed || !target) return this.error(socket, 'Connection is not approved.');
      const pair = this.pair(participant.id, target.id);
      const generation = room.generations.get(pair) ?? 0;
      if (message.generation !== generation) return;
      if (message.type === 'signal') {
        this.deliver(target, { type: 'signal', peerId: participant.id, signal: message.signal, generation }); return;
      }
      if (!this.withinRate(`reconnect:${room.id}:${pair}`, 30)) return this.error(socket, 'Too many reconnect attempts.');
      if (!target.socket) return;
      room.generations.set(pair, generation + 1);
      this.deliver(participant, { type: 'reconnect-peer', peerId: target.id, generation: generation + 1, iceServers: this.ice(), relayAvailable: this.relayAvailable });
      this.deliver(target, { type: 'reconnect-peer', peerId: participant.id, generation: generation + 1, iceServers: this.ice(), relayAvailable: this.relayAvailable }); return;
    }
    if (message.type === 'manifest') {
      if (!participant.approved) return this.error(socket, 'Connection is not approved.');
      const others = room.files.filter(file => file.sourceId !== participant.id);
      const ids = new Set(message.files.map(file => file.id));
      let error = '';
      if (ids.size !== message.files.length || others.some(file => ids.has(file.id))) error = 'Duplicate file identifier belongs to another source.';
      else if (message.files.some(file => file.sourceId && file.sourceId !== participant.id)) error = 'A file source cannot impersonate another participant.';
      // Parent IDs are source-relative. A restored copy can outlive a missing
      // original, but cannot claim a known other source or a converted parent.
      else if (message.files.some(file => file.originalId && (file.originalId === file.id || others.some(parent => parent.id === file.originalId) || message.files.some(parent => parent.id === file.originalId && parent.originalId)))) error = 'Converted files must reference an original from the same source.';
      else if (others.length + message.files.length > MAX_FILES || [...others, ...message.files].reduce((sum, file) => sum + file.size, 0) > MAX_ROOM_BYTES) error = 'Room limit reached: 500 MB or 200 files.';
      if (error) {
        this.error(socket, error);
        this.deliver(participant, { type: 'manifest', files: room.files });
        return;
      }
      room.files = [...others, ...message.files.map(file => ({ ...file, sourceId: participant.id }))];
      this.publishManifest(room);
      return;
    }
    if (!isOwner) return this.error(socket, 'Only the room owner can do that.');
    const peer = room.peers.get(message.peerId);
    if (!peer) return this.error(socket, 'Participant is no longer in the room.');
    if (message.type === 'remove') { this.remove(room, peer, 'The sender removed this receiver.'); return; }
    if (peer.approved) return this.error(socket, 'Join request is no longer pending.');
    if (message.type === 'reject') { this.remove(room, peer, 'The sender declined this request.'); return; }
    if ([...room.peers.values()].filter(p => p.approved).length >= 5) return this.error(socket, 'A room supports up to five receivers.');
    peer.approved = true;
    for (const member of this.members(room)) if (member !== peer && member.approved) room.generations.set(this.pair(peer.id, member.id), 0);
    // A connected pending client receives its new credential with approval. An offline
    // participant keeps the issued credential so it can return already approved.
    let recovery: RecoveryIdentity | undefined;
    if (peer.socket) {
      const token = randomBytes(32).toString('base64url');
      // Keep the pre-approval hash valid: a lost joined response must not strand recovery.
      peer.pendingTokenHash = peer.tokenHash; peer.tokenHash = this.hash(token); recovery = this.identity(room, peer, token);
      this.deliver(peer, { type: 'joined', recovery, roomId: room.id, roomCode: room.code, selfId: peer.id, ownerId: room.owner.id,
        files: room.files, peers: this.peers(room, peer), iceServers: this.ice(), relayAvailable: this.relayAvailable });
    }
    for (const member of this.members(room)) if (member !== peer && member.approved) {
      this.deliver(member, { type: 'peer-approved', peer: this.peer(peer), generation: 0 });
      this.deliver(peer, { type: 'peer-approved', peer: this.peer(member), generation: 0 });
    }
    this.publishPeers(room);
  }

  disconnect(socket: string): void {
    const binding = this.bindings.get(socket); this.bindings.delete(socket); this.rates.delete(`recovery:${socket}`);
    if (!binding || binding.participant.socket !== socket) return;
    const { room, participant } = binding;
    participant.socket = undefined;
    if (participant === room.owner) room.offlineSince = Date.now();
    this.presence(room, participant, false); this.publishPeers(room);
  }

  cleanup(): void {
    const now = Date.now();
    for (const room of this.rooms.values()) if (room.offlineSince !== undefined && now - room.offlineSince >= OFFLINE_WINDOW)
      this.remove(room, room.owner, 'Room expired after the sender was offline for 24 hours.');
    for (const [key, rate] of this.rates) if (now - rate.since >= 60_000) this.rates.delete(key);
  }
  private remove(room: Room, participant: Participant, message = 'The sender left. Ask for a new room link.'): void {
    if (participant === room.owner) {
      this.rooms.delete(room.id); this.codes.remove(room.id);
      for (const peer of room.peers.values()) this.deliver(peer, { type: 'closed', message });
      this.deliver(room.owner, { type: 'closed', message });
      for (const [socket, binding] of this.bindings) if (binding.room === room) this.bindings.delete(socket);
      room.peers.clear(); room.files = []; room.generations.clear(); room.owner.socket = undefined;
    } else {
      room.peers.delete(participant.id);
      for (const key of room.generations.keys()) if (JSON.parse(key).includes(participant.id)) room.generations.delete(key);
      room.files = room.files.filter(file => file.sourceId !== participant.id);
      this.deliver(participant, { type: 'closed', message });
      for (const [socket, binding] of this.bindings) if (binding.participant === participant) this.bindings.delete(socket);
      participant.socket = undefined;
      for (const member of this.members(room)) if (member.approved && (participant.approved || member === room.owner)) this.deliver(member, { type: 'peer-left', peerId: participant.id });
      if (participant.approved) this.publishManifest(room);
      this.publishPeers(room);
    }
  }
  private hash(token: string): Buffer { return createHash('sha256').update(token).digest(); }
  private identity(room: Room, participant: Participant, token: string): RecoveryIdentity {
    return { roomId: room.id, participantId: participant.id, token, role: participant === room.owner ? 'sender' : 'receiver', name: participant.name,
      ...(participant.approved ? { invite: room.invite } : {}) };
  }
  private sameSecret(a: string, b: string): boolean {
    const left = Buffer.from(a), right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
  }
  private withinRate(key: string, limit: number): boolean {
    const now = Date.now(); let rate = this.rates.get(key);
    if (!rate || now - rate.since >= 60_000) { rate = { since: now, count: 0 }; this.rates.set(key, rate); }
    return ++rate.count <= limit;
  }
  private peer(participant: Participant): Peer { return { id: participant.id, name: participant.name, approved: participant.approved, online: Boolean(participant.socket) }; }
  private members(room: Room): Participant[] { return [room.owner, ...room.peers.values()]; }
  private pair(a: string, b: string) { return JSON.stringify([a, b].sort()); }
  private peers(room: Room, viewer = room.owner): Peer[] {
    return this.members(room).filter(peer => peer !== viewer && (viewer === room.owner || peer.approved)).map(peer => this.peer(peer));
  }
  private deliver(participant: Participant, message: ServerMessage): void { if (participant.socket) this.send(participant.socket, message); }
  private publishManifest(room: Room) {
    for (const member of this.members(room)) if (member.approved) this.deliver(member, { type: 'manifest', files: room.files });
  }
  private publishPeers(room: Room): void {
    for (const member of this.members(room)) if (member.approved) this.deliver(member, { type: 'peers', peers: this.peers(room, member) });
  }
  private presence(room: Room, participant: Participant, online: boolean): void {
    for (const member of this.members(room)) if (member !== participant && member.approved && (participant.approved || member === room.owner))
      this.deliver(member, { type: 'presence', peerId: participant.id, online });
  }
  private rejectResume(socket: string): void { this.send(socket, { type: 'resume-rejected', message: 'Recovery unavailable, revoked, or expired.' }); }
  private error(socket: string, message: string): void { this.send(socket, { type: 'error', message }); }
}
