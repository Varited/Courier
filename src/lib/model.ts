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
  mimeType?: string;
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
  /** Shared group id for bulk sends eligible for peer-assisted chunk exchange. */
  swarmId?: string;
  /** True when this stopped transfer has a saved source or checkpoint to resume from. */
  resumable?: boolean;
}

export interface SelectedFile {
  name: string;
  size: number;
  path?: string;
  /** Optional custom filename chosen by the sender before hitting Send. */
  renamedTo?: string;
  /** Real browser `File` backing this selection. Sends need it. */
  file?: BinarySource;
  /** How many other files came in the same drop. */
  skipped?: number;
}
