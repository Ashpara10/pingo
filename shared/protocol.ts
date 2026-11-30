import { z } from 'zod';

export const MAX_FILE_BYTES = 100_000_000;
export const MAX_ROOM_BYTES = 500_000_000;
export const MAX_PIXELS = 24_000_000;
export const MAX_FILES = 200;
export const fileSchema = z.object({
  id: z.string().min(1).max(80), name: z.string().min(1).max(240),
  size: z.number().int().min(0).max(MAX_FILE_BYTES), mime: z.string().max(120),
  sourceId: z.string().min(1).max(100).optional(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), originalId: z.string().max(80).optional(),
});
export type SharedFile = z.infer<typeof fileSchema>;
const id = z.string().min(1).max(100);
const generation = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const credentials = { roomId: id, participantId: id, token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) };
const name = z.string().trim().min(1).max(40);
export const signalSchema = z.object({
  description: z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().max(100_000) }).optional(),
  candidate: z.object({ candidate: z.string().max(8000), sdpMid: z.string().max(100).nullable().optional(),
    sdpMLineIndex: z.number().int().min(0).max(100).nullable().optional(), usernameFragment: z.string().max(256).nullable().optional() }).optional(),
}).refine(s => Boolean(s.description) !== Boolean(s.candidate));
export type Signal = z.infer<typeof signalSchema>;
export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create'), name }),
  z.object({ type: z.literal('join'), roomId: id, invite: id, name }),
  z.object({ type: z.literal('join-code'), code: z.string().regex(/^[0-9]{6}$/), name }),
  z.object({ type: z.literal('resume'), ...credentials }),
  z.object({ type: z.literal('terminate'), ...credentials }),
  z.object({ type: z.literal('ping'), nonce: z.string().min(1).max(100) }),
  z.object({ type: z.literal('reconnect'), peerId: id, generation }),
  z.object({ type: z.literal('remove'), peerId: id }),
  z.object({ type: z.literal('approve'), peerId: id }),
  z.object({ type: z.literal('reject'), peerId: id }),
  z.object({ type: z.literal('manifest'), files: z.array(fileSchema).max(MAX_FILES) }),
  z.object({ type: z.literal('signal'), peerId: id, signal: signalSchema, generation: generation.default(0) }),
  z.object({ type: z.literal('leave') }),
]);
export type RecoveryIdentity = { roomId: string; participantId: string; token: string; role: 'sender' | 'receiver'; name: string; invite?: string };
export type Peer = { id: string; name: string; approved: boolean; online?: boolean };
export type ServerMessage =
  | { type: 'created'; recovery?: RecoveryIdentity; roomId: string; invite: string; roomCode?: string; selfId: string; iceServers: RTCIceServer[]; relayAvailable: boolean }
  | { type: 'waiting'; recovery?: RecoveryIdentity }
  | { type: 'joined'; peers?: Peer[]; recovery?: RecoveryIdentity; roomId: string; roomCode?: string; selfId: string; ownerId: string; files: SharedFile[]; iceServers: RTCIceServer[]; relayAvailable: boolean }
  | { type: 'resumed'; recovery: RecoveryIdentity; roomCode?: string; selfId: string; ownerId: string; approved: boolean; files?: SharedFile[]; peers?: Peer[]; iceServers: RTCIceServer[]; relayAvailable: boolean; ownerOnline: boolean; generations: Record<string, number> }
  | { type: 'resume-rejected'; message: string }
  | { type: 'terminated' }
  | { type: 'presence'; peerId: string; online: boolean }
  | { type: 'reconnect-peer'; peerId: string; generation: number; iceServers?: RTCIceServer[]; relayAvailable?: boolean }
  | { type: 'pong'; nonce: string }
  | { type: 'peers'; peers: Peer[] }
  | { type: 'peer-approved'; peer: Peer; generation?: number }
  | { type: 'peer-left'; peerId: string }
  | { type: 'manifest'; files: SharedFile[] }
  | { type: 'signal'; peerId: string; signal: Signal; generation?: number }
  | { type: 'closed'; message: string }
  | { type: 'error'; message: string };

export const transferControlSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('request'), fileId: id, transferId: id }),
  z.object({ type: z.literal('begin'), fileId: id, transferId: id }),
  z.object({ type: z.literal('end'), transferId: id }),
  z.object({ type: z.literal('cancel'), transferId: id }),
  z.object({ type: z.literal('complete'), transferId: id }),
  z.object({ type: z.literal('failure'), transferId: id, message: z.string().max(300) }),
]);
export type TransferControl = z.infer<typeof transferControlSchema>;
