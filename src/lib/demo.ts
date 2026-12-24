import type { BinarySource } from './transfer/types';
import type { TransferRoute, TransferState } from './transfer/types';

export interface ConnectionPerson {
  id: string;
  username: string;
  online: boolean;
  /** Backend connection row id (live mode only) — used for remove/block. */
  connectionId?: string;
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
  /** Live transfers report real throughput; demo transfers estimate it. */
  speedBps?: number;
  etaSeconds?: number | null;
}

export interface SelectedFile {
  name: string;
  size: number;
  path?: string;
  /** Real browser `File` backing this selection — required for live sends. */
  file?: BinarySource;
  /** How many other files came in the same drop. Courier sends one at a time. */
  skipped?: number;
}

const DAY_MS = 86_400_000;

export const DEMO_CONNECTIONS: ConnectionPerson[] = [
  { id: 'maya', username: 'maya.chen', online: true },
  { id: 'jules', username: 'jules.okonkwo', online: true },
  { id: 'noor', username: 'noor.alvi', online: false },
  { id: 'rio', username: 'rio.santos', online: true },
];

export const DEMO_INBOX: InboxItem[] = [
  {
    id: 'in-1',
    from: 'jules.okonkwo',
    fileName: 'studio-stills.zip',
    fileSize: 48_200_000,
    route: 'direct',
    waiting: false,
  },
  {
    id: 'in-2',
    from: 'maya.chen',
    fileName: 'weekend-cut.mov',
    fileSize: 182_400_000,
    route: 'offline',
    waiting: true,
  },
];

export const DEMO_TRANSFERS: TransferItem[] = [
  {
    id: 'tx-1',
    peer: 'rio.santos',
    fileName: 'moodboard.pdf',
    fileSize: 6_400_000,
    direction: 'outgoing',
    state: 'completed',
    route: 'direct',
    bytesTransferred: 6_400_000,
  },
  {
    id: 'tx-3',
    peer: 'noor.alvi',
    fileName: 'contact-sheet.pdf',
    fileSize: 9_100_000,
    direction: 'outgoing',
    state: 'pending',
    route: 'offline',
    bytesTransferred: 9_100_000,
    heldUntil: Date.now() + 5 * DAY_MS,
  },
  {
    id: 'tx-2',
    peer: 'noor.alvi',
    fileName: 'set-notes.txt',
    fileSize: 18_240,
    direction: 'incoming',
    state: 'expired',
    route: 'offline',
    bytesTransferred: 0,
  },
];
