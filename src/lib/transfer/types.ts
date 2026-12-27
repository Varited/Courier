export type TransferState =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'transferring'
  | 'completed'
  | 'cancelled'
  | 'failed'
  | 'expired';

export type TransferRoute = 'direct' | 'relay' | 'offline';

/**
 * Client-side connection phase tracked under wire state `accepted`
 * so `docs/contracts.md`'s 8-state machine remains unchanged.
 */
export type ConnectionPhase =
  | 'idle'
  | 'negotiating'
  | 'connecting'
  | 'open'
  | 'closing'
  | 'closed';

export type DeclineReason = 'declined' | 'busy' | 'offline';

export type TransferDirection = 'outgoing' | 'incoming';

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceServersResponse {
  ice_servers: IceServerEntry[];
  ttl_seconds?: number;
}

export type RtcSignalPayload =
  | { type: 'offer'; sdp: string; attempt?: number }
  | { type: 'answer'; sdp: string; attempt?: number }
  | { type: 'ice-candidate'; candidate: RTCIceCandidateInit; attempt?: number };

export interface PresenceUpdateData {
  user_id: string;
  online: boolean;
}

export interface TransferRequestData {
  transfer_id: string;
  from_user?: string;
  to_user?: string;
  file_name: string;
  file_size: number;
  route: TransferRoute;
  mime_type?: string;
  checksum_sha256?: string;
}

export interface TransferResponseData {
  transfer_id: string;
  accepted: boolean;
  reason?: DeclineReason;
}

export interface RtcSignalData {
  transfer_id: string;
  from_user?: string;
  to_user?: string;
  payload: RtcSignalPayload;
}

export interface TransferStatusData {
  transfer_id: string;
  state: TransferState;
  bytes_transferred: number;
  total_bytes?: number;
  error?: string;
  reason?: string;
  route?: TransferRoute;
}

export type SignalingEnvelope =
  | { event: 'presence:update'; data: PresenceUpdateData }
  | { event: 'transfer:request'; data: TransferRequestData }
  | { event: 'transfer:response'; data: TransferResponseData }
  | { event: 'rtc:signal'; data: RtcSignalData }
  | { event: 'transfer:status'; data: TransferStatusData };

export interface TransferProgress {
  transferId: string;
  bytesTransferred: number;
  totalBytes: number;
  percentage: number;
  speedBps: number;
  etaSeconds: number | null;
}

export interface TransferSnapshot {
  transferId: string;
  direction: TransferDirection;
  peerUserId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  route: TransferRoute;
  state: TransferState;
  phase: ConnectionPhase;
  bytesTransferred: number;
  checksumSha256?: string;
  reason?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BinarySource {
  name: string;
  size: number;
  type?: string;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

export interface DataChannelMetaMessage {
  type: 'meta';
  transferId: string;
  name: string;
  size: number;
  mimeType: string;
  totalChunks: number;
  chunkSize: number;
  checksumSha256?: string;
}

export interface DataChannelEofMessage {
  type: 'eof';
  transferId: string;
  totalChunks: number;
  totalBytes: number;
  checksumSha256?: string;
}

export interface DataChannelAckMessage {
  type: 'ack';
  transferId: string;
  ok: boolean;
  checksumSha256?: string;
  error?: string;
}

export type DataChannelControlMessage =
  | DataChannelMetaMessage
  | DataChannelEofMessage
  | DataChannelAckMessage;

export interface SignalingTransport {
  send(message: SignalingEnvelope): void | Promise<void>;
  onMessage(handler: (message: SignalingEnvelope) => void): () => void;
  close?(): void;
}

export interface DataChannelLike {
  readonly label: string;
  binaryType: BinaryType;
  readonly readyState: RTCDataChannelState;
  readonly bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  onopen: ((ev: Event) => void) | null;
  onclose: ((ev: Event) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onbufferedamountlow: ((ev: Event) => void) | null;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(): void;
}

export interface PeerConnectionLike {
  readonly connectionState: RTCPeerConnectionState;
  readonly iceConnectionState?: RTCIceConnectionState;
  readonly signalingState: RTCSignalingState;
  readonly remoteDescription: RTCSessionDescriptionInit | null;
  readonly localDescription: RTCSessionDescriptionInit | null;
  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null;
  onconnectionstatechange: ((ev: Event) => void) | null;
  oniceconnectionstatechange?: ((ev: Event) => void) | null;
  ondatachannel: ((ev: RTCDataChannelEvent) => void) | null;
  createDataChannel(label: string, init?: RTCDataChannelInit): DataChannelLike;
  createOffer(): Promise<RTCSessionDescriptionInit>;
  createAnswer(): Promise<RTCSessionDescriptionInit>;
  setLocalDescription(description: RTCSessionDescriptionInit): Promise<void>;
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
  addIceCandidate(candidate: RTCIceCandidateInit): Promise<void>;
  getStats?(): Promise<RTCStatsReport>;
  close(): void;
}

export interface TransferControllerEvents {
  incoming: {
    transferId: string;
    fromUser: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    route: TransferRoute;
    checksumSha256?: string;
  };
  state: {
    transferId: string;
    previousState: TransferState;
    state: TransferState;
    phase: ConnectionPhase;
    reason?: string;
    error?: string;
  };
  progress: TransferProgress;
  complete: {
    transferId: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    checksumSha256?: string;
    data?: Uint8Array;
    /**
     * Only for a file from storage, which is deleted there once this side is
     * done. Hand over the saving, and the original is kept if that fails.
     */
    waitUntil?: (saved: Promise<unknown>) => void;
  };
  /** The route is known, or has changed. */
  route: { transferId: string; route: TransferRoute };
  /** An outgoing file now waits in storage for its recipient. */
  stored: { transferId: string; expiresAtMs: number };
  /** An incoming file was accepted or declined in another window or device. */
  answered: { transferId: string };
  declined: {
    transferId: string;
    byUserId: string;
    reason?: DeclineReason;
  };
  cancelled: {
    transferId: string;
    byUserId: string;
    reason?: string;
  };
  error: {
    transferId: string;
    code: string;
    message: string;
    recoverable: boolean;
  };
}
