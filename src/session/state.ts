import type { Peer, SharedFile } from '../../shared/protocol';
import type { Preview } from '../../shared/previews';

export type Transfer = {
  id: string;
  fileId: string;
  peerId: string;
  bytes: number;
  total: number;
  purpose?: 'preview';
  direction?: 'send' | 'receive';
  phase: 'requesting' | 'sending' | 'receiving' | 'verifying' | 'ready' | 'complete' | 'cancelled' | 'error';
  message?: string;
  url?: string;
};

export type BatchDownload = {
  phase: 'preparing' | 'ready' | 'error' | 'cancelled';
  total: number;
  completed: number;
  totalBytes: number;
  bytes: number;
  url?: string;
  saved?: boolean;
  message?: string;
};

/** Shared view state. Each domain module receives only the fields it uses. */
export type SessionState = {
  role: 'none' | 'sender' | 'receiver';
  selfId?: string;
  phase: 'idle' | 'connecting' | 'waiting' | 'restoring' | 'active' | 'closed';
  invitation: string;
  roomCode?: string;
  files: SharedFile[];
  peers: Peer[];
  connections: Record<string, string>;
  pendingDownload?: boolean;
  recoveryStatus?: string;
  storageWarning?: string;
  ownerOnline?: boolean;
  missingFiles?: SharedFile[];
  mp4Copy?: { fileId: string; progress: number };
  transfers: Record<string, Transfer>;
  previews: Record<string, Preview>;
  batch?: BatchDownload;
  error: string;
  notice: string;
  busy: boolean;
  relayAvailable: boolean;
};

export const initialState = (): SessionState => ({
  role: 'none', phase: 'idle', invitation: '', files: [], peers: [],
  connections: {}, transfers: {}, previews: {}, error: '', notice: '',
  busy: false, relayAvailable: false,
});
