import type { BinarySource } from './transfer/types';
import type { TransferRoute, TransferState } from './transfer/types';
import type { UserLocation } from './location';

export interface ConnectionPerson {
  id: string;
  username: string;
  online: boolean;
  /** Backend connection row id, used for remove/block. */
  connectionId?: string;
  /** Approximate globe location shared by this person, when available. */
  location?: UserLocation;
}

export interface InboxItem {
  id: string;
  from: string;
  fileName: string;
  fileSize: number;
  route: TransferRoute;
  waiting: boolean;
}

export interface TransferItem {
  id: string;
  peer: string;
  fileName: string;
  fileSize: number;
  direction: 'outgoing' | 'incoming';
  state: TransferState;
  route: TransferRoute;
  bytesTransferred: number;
  /** Outgoing, and kept in storage for its recipient until this moment. */
  heldUntil?: number;
  path?: string;
  speedBps?: number;
  etaSeconds?: number | null;
  /** Human-readable diagnostic preserved when a transfer stops. */
  error?: string;
}

export interface SelectedFile {
  name: string;
  size: number;
  path?: string;
  /** Real browser `File` backing this selection. Sends need it. */
  file?: BinarySource;
  /** How many other files came in the same drop. Courier sends one at a time. */
  skipped?: number;
}
