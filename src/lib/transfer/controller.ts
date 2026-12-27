import {
  DEFAULT_CHUNK_SIZE,
  calculateChunkCount,
  decodeChunkFrame,
  normalizeChunkSize,
  streamChunksWithBackpressure,
} from './chunking';
import { TypedEventEmitter } from './events';
import { buildRtcConfiguration, hasRelay, routeFromStats } from './ice';
import { OfflineError, type OfflineRoute } from './offline';
import { ProgressEstimator } from './progress';
import { ChunkAssembler } from './reassembly';
import type { Letter } from './seal';
import {
  TransferStateMachine,
  canTransition,
  isTerminalState,
} from './stateMachine';
import type {
  BinarySource,
  DataChannelControlMessage,
  DataChannelLike,
  DeclineReason,
  IceServerEntry,
  PeerConnectionLike,
  RtcSignalPayload,
  SignalingEnvelope,
  SignalingTransport,
  TransferControllerEvents,
  TransferRequestData,
  TransferRoute,
  TransferSnapshot,
  TransferState,
} from './types';

const DATA_CHANNEL_LABEL = 'courier-transfer';

/** Networks that drop packets in silence would keep ICE trying far longer. */
const CONNECT_TIMEOUT_MS = 12_000;
const RELAY_TIMEOUT_MS = 20_000;
/** How long the recipient allows for both of those, and the messages between. */
const SLACK_MS = 8_000;
const RELAY_ATTEMPT = 2;

/** Thrown inside a connection attempt that a newer one has replaced. */
const SUPERSEDED = new Error('A newer connection attempt took over');

export interface DirectTransferControllerOptions {
  userId: string;
  signaling: SignalingTransport;
  fetchIceServers: () => Promise<IceServerEntry[]>;
  /** Delivery through storage. Without it, people who are offline get nothing. */
  offline?: OfflineRoute;
  connectTimeoutMs?: number;
  relayTimeoutMs?: number;
  peerConnectionFactory?: (config: RTCConfiguration) => PeerConnectionLike;
  chunkSize?: number;
  highWaterMark?: number;
  lowWaterMark?: number;
  now?: () => number;
  idGenerator?: () => string;
}

export interface InitiateTransferInput {
  toUserId: string;
  file: BinarySource;
  transferId?: string;
  checksumSha256?: string;
}

interface InternalSession {
  machine: TransferStateMachine;
  source?: BinarySource;
  pc?: PeerConnectionLike;
  dc?: DataChannelLike;
  assembler?: ChunkAssembler;
  progress?: ProgressEstimator;
  abortController: AbortController;
  pendingIceCandidates: Array<{ candidate: RTCIceCandidateInit; attempt: number }>;
  /** 1 with every ICE server, 2 through the relay only. */
  attempt: number;
  /** There is a relay left to try. */
  relayAvailable: boolean;
  connectTimer?: ReturnType<typeof setTimeout>;
  /** Settles once the server knows the route, so nothing overtakes that. */
  routeReported?: Promise<void>;
  /** What an incoming transfer was announced as, to offer it again. */
  request?: TransferRequestData;
  expectedEof?: { totalChunks: number; totalBytes: number; checksumSha256?: string };
  streamStarted: boolean;
  finalized: boolean;
}

function newSession(machine: TransferStateMachine): InternalSession {
  return {
    machine,
    abortController: new AbortController(),
    pendingIceCandidates: [],
    attempt: 1,
    relayAvailable: false,
    streamStarted: false,
    finalized: false,
  };
}

/** Marks everything but the first attempt, which older apps know nothing of. */
const attemptTag = (session: InternalSession) => (session.attempt > 1 ? { attempt: session.attempt } : {});

/**
 * Event-driven, non-UI controller managing file transfers over all three routes:
 * - Handshake (`transfer:request` -> explicit `acceptTransfer` / `declineTransfer`)
 * - Lazy peer-connection creation (only AFTER accept)
 * - SDP Offer/Answer + trickle ICE with early-candidate buffering
 * - A second attempt through the TURN relay when ICE fails before any data moved
 * - Delivery through encrypted storage when the recipient is offline
 * - Chunked streaming (16–64 KiB) with `bufferedAmount` backpressure
 * - Real-time progress (bytes, total, %, speed, ETA) & SHA-256 verification
 * - Cancellation and full buffer/socket cleanup at any active stage
 */
export class DirectTransferController {
  private readonly userId: string;
  private readonly signaling: SignalingTransport;
  private readonly fetchIceServers: () => Promise<IceServerEntry[]>;
  private readonly offline?: OfflineRoute;
  private readonly connectTimeoutMs: number;
  private readonly relayTimeoutMs: number;
  private readonly pcFactory: (config: RTCConfiguration) => PeerConnectionLike;
  private readonly chunkSize: number;
  private readonly highWaterMark?: number;
  private readonly lowWaterMark?: number;
  private readonly now: () => number;
  private readonly idGenerator: () => string;

  private readonly emitter = new TypedEventEmitter<TransferControllerEvents>();
  private readonly sessions = new Map<string, InternalSession>();
  private readonly unsubscribeSignaling: () => void;
  private disposed = false;

  constructor(options: DirectTransferControllerOptions) {
    this.userId = options.userId;
    this.signaling = options.signaling;
    this.fetchIceServers = options.fetchIceServers;
    this.offline = options.offline;
    this.connectTimeoutMs = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    this.relayTimeoutMs = options.relayTimeoutMs ?? RELAY_TIMEOUT_MS;
    this.pcFactory =
      options.peerConnectionFactory ??
      ((config) => new RTCPeerConnection(config) as unknown as PeerConnectionLike);
    this.chunkSize = normalizeChunkSize(options.chunkSize ?? DEFAULT_CHUNK_SIZE);
    this.highWaterMark = options.highWaterMark;
    this.lowWaterMark = options.lowWaterMark;
    this.now = options.now ?? (() => Date.now());
    this.idGenerator =
      options.idGenerator ??
      (() =>
        typeof globalThis.crypto?.randomUUID === 'function'
          ? globalThis.crypto.randomUUID()
          : `tr-${Date.now()}-${Math.random().toString(16).slice(2)}`);

    this.unsubscribeSignaling = this.signaling.onMessage((msg) => {
      this.handleRemoteMessage(msg);
    });
  }

  on<K extends keyof TransferControllerEvents>(
    event: K,
    handler: (payload: TransferControllerEvents[K]) => void,
  ): () => void {
    return this.emitter.on(event, handler);
  }

  off<K extends keyof TransferControllerEvents>(
    event: K,
    handler: (payload: TransferControllerEvents[K]) => void,
  ): void {
    this.emitter.off(event, handler);
  }

  getTransfer(transferId: string): TransferSnapshot | undefined {
    return this.sessions.get(transferId)?.machine.snapshot();
  }

  listTransfers(): TransferSnapshot[] {
    return Array.from(this.sessions.values(), (s) => s.machine.snapshot());
  }

  async initiateTransfer(input: InitiateTransferInput): Promise<TransferSnapshot> {
    this.assertNotDisposed();
    const transferId = input.transferId ?? this.idGenerator();
    if (this.sessions.has(transferId)) {
      throw new Error(`Transfer "${transferId}" already exists`);
    }

    const mimeType = input.file.type || 'application/octet-stream';
    const machine = new TransferStateMachine(
      {
        transferId,
        direction: 'outgoing',
        peerUserId: input.toUserId,
        fileName: input.file.name,
        fileSize: input.file.size,
        mimeType,
        route: 'direct',
        checksumSha256: input.checksumSha256,
      },
      this.now,
    );

    const session: InternalSession = { ...newSession(machine), source: input.file };
    this.sessions.set(transferId, session);

    await this.signaling.send({
      event: 'transfer:request',
      data: {
        transfer_id: transferId,
        to_user: input.toUserId,
        file_name: input.file.name,
        file_size: input.file.size,
        route: 'direct',
        mime_type: mimeType,
        checksum_sha256: input.checksumSha256,
      },
    });

    return machine.snapshot();
  }

  async acceptTransfer(transferId: string): Promise<void> {
    this.assertNotDisposed();
    const session = this.requireAnswerable(transferId);
    const snap = session.machine.snapshot();
    if (snap.direction !== 'incoming') {
      throw new Error(`Cannot accept outgoing transfer "${transferId}"`);
    }

    this.transitionSession(session, 'accepted');
    session.machine.setPhase('negotiating');
    this.emitState(session, 'accepted');

    if (snap.route === 'offline') {
      await this.signaling.send({
        event: 'transfer:response',
        data: { transfer_id: transferId, accepted: true },
      });
      void this.receiveOffline(session);
      return;
    }

    // The sender decides when to try again. This side only decides when to stop.
    this.setConnectTimer(session, this.connectTimeoutMs + this.relayTimeoutMs + SLACK_MS, () =>
      this.failConnection(session),
    );
    try {
      await this.ensurePeerConnection(session);
      await this.signaling.send({
        event: 'transfer:response',
        data: {
          transfer_id: transferId,
          accepted: true,
        },
      });
    } catch (err) {
      this.failSession(session, 'ICE_INIT_FAILED', err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  async declineTransfer(
    transferId: string,
    reason: DeclineReason = 'declined',
  ): Promise<void> {
    this.assertNotDisposed();
    const session = this.requireAnswerable(transferId);
    const snap = session.machine.snapshot();
    if (snap.direction !== 'incoming') {
      throw new Error(`Cannot decline outgoing transfer "${transferId}"`);
    }

    this.transitionSession(session, 'declined', { reason });
    this.cleanupResources(session);
    this.emitState(session, 'declined');
    this.emitter.emit('declined', {
      transferId,
      byUserId: this.userId,
      reason,
    });

    await this.signaling.send({
      event: 'transfer:response',
      data: {
        transfer_id: transferId,
        accepted: false,
        reason,
      },
    });
  }

  async cancelTransfer(transferId: string, reason?: string): Promise<void> {
    const session = this.sessions.get(transferId);
    if (!session) {
      throw new Error(`Unknown transfer "${transferId}"`);
    }
    if (isTerminalState(session.machine.state)) {
      return;
    }

    const bytesTransferred = session.machine.snapshot().bytesTransferred;
    const totalBytes = session.machine.snapshot().fileSize;

    session.abortController.abort(new Error(reason ?? 'Transfer cancelled'));
    this.transitionSession(session, 'cancelled', { reason });
    this.cleanupResources(session);
    this.emitter.emit('cancelled', {
      transferId,
      byUserId: this.userId,
      reason,
    });

    await this.signaling.send({
      event: 'transfer:status',
      data: {
        transfer_id: transferId,
        state: 'cancelled',
        bytes_transferred: bytesTransferred,
        total_bytes: totalBytes,
        reason,
      },
    });
  }

  handleRemoteMessage(message: SignalingEnvelope): void {
    if (this.disposed) return;

    switch (message.event) {
      case 'transfer:request':
        this.handleIncomingRequest(message.data);
        break;
      case 'transfer:response':
        void this.handleIncomingResponse(message.data);
        break;
      case 'rtc:signal':
        void this.handleIncomingRtcSignal(message.data);
        break;
      case 'transfer:status':
        this.handleIncomingStatus(message.data);
        break;
      case 'presence:update':
        break;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribeSignaling();
    for (const session of this.sessions.values()) {
      session.abortController.abort(new Error('Controller disposed'));
      this.cleanupResources(session);
    }
    this.sessions.clear();
    this.emitter.removeAllListeners();
  }

  private handleIncomingRequest(data: TransferRequestData): void {
    const known = this.sessions.get(data.transfer_id);
    // A stored file comes round again after every reconnection. That is news
    // only if this side gave up on it.
    if (known && !(data.route === 'offline' && known.machine.state === 'failed')) return;
    this.openIncoming(data);
    const fromUser = data.from_user ?? 'unknown';
    this.emitter.emit('incoming', {
      transferId: data.transfer_id,
      fromUser,
      fileName: data.file_name,
      fileSize: data.file_size,
      mimeType: data.mime_type || 'application/octet-stream',
      route: data.route,
      checksumSha256: data.checksum_sha256,
    });
  }

  /** When a download from storage breaks off, the question is open again. */
  private requireAnswerable(transferId: string): InternalSession {
    const session = this.requireSession(transferId);
    const { route, state } = session.machine;
    return route === 'offline' && state === 'failed' && session.request ? this.openIncoming(session.request) : session;
  }

  private openIncoming(data: TransferRequestData): InternalSession {
    const fromUser = data.from_user ?? 'unknown';
    const mimeType = data.mime_type || 'application/octet-stream';

    const machine = new TransferStateMachine(
      {
        transferId: data.transfer_id,
        direction: 'incoming',
        peerUserId: fromUser,
        fileName: data.file_name,
        fileSize: data.file_size,
        mimeType,
        route: data.route,
        checksumSha256: data.checksum_sha256,
      },
      this.now,
    );

    const session: InternalSession = { ...newSession(machine), request: data };
    this.sessions.set(data.transfer_id, session);
    return session;
  }

  private async handleIncomingResponse(data: {
    transfer_id: string;
    accepted: boolean;
    reason?: DeclineReason;
  }): Promise<void> {
    const session = this.sessions.get(data.transfer_id);
    if (!session || isTerminalState(session.machine.state)) return;

    const snap = session.machine.snapshot();
    if (snap.direction !== 'outgoing') {
      // Our own answer, given in another window or on another device.
      if (snap.state === 'pending') {
        this.sessions.delete(data.transfer_id);
        this.emitter.emit('answered', { transferId: data.transfer_id });
      }
      return;
    }

    if (!data.accepted && data.reason === 'offline' && this.offline && session.source) {
      await this.sendOffline(session, this.offline, session.source);
      return;
    }

    if (!data.accepted) {
      this.transitionSession(session, 'declined', { reason: data.reason ?? 'declined' });
      this.cleanupResources(session);
      this.emitter.emit('declined', {
        transferId: data.transfer_id,
        byUserId: snap.peerUserId,
        reason: data.reason,
      });
      return;
    }

    this.transitionSession(session, 'accepted');
    // From storage they fetch it by themselves.
    if (snap.route === 'offline') return;
    session.machine.setPhase('negotiating');
    this.emitState(session, 'accepted');
    await this.offerConnection(session);
  }

  /** The sender's side of one connection attempt. */
  private async offerConnection(session: InternalSession): Promise<void> {
    const { attempt } = session;
    const { transferId, peerUserId } = session.machine.snapshot();
    this.setConnectTimer(
      session,
      attempt === RELAY_ATTEMPT ? this.relayTimeoutMs : this.connectTimeoutMs,
      () => {
        if (attempt === RELAY_ATTEMPT || session.relayAvailable) this.connectionLost(session);
        // Nothing to switch to, so this attempt may have the other's time too.
        else this.setConnectTimer(session, this.relayTimeoutMs, () => this.failConnection(session));
      },
    );
    try {
      const pc = await this.ensurePeerConnection(session);
      const dc = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true });
      this.attachDataChannel(session, dc);

      const offer = await pc.createOffer();
      if (session.pc !== pc) return;

      await pc.setLocalDescription(offer);
      if (session.pc !== pc) return;
      session.machine.setPhase('connecting');
      this.emitState(session, 'accepted');

      await this.signaling.send({
        event: 'rtc:signal',
        data: {
          transfer_id: transferId,
          to_user: peerUserId,
          payload: { type: 'offer', sdp: offer.sdp ?? '', ...attemptTag(session) },
        },
      });
    } catch (err) {
      if (session.attempt !== attempt || isTerminalState(session.machine.state)) return;
      this.failSession(session, 'OFFER_FAILED', err instanceof Error ? err.message : String(err));
    }
  }

  /** An attempt ended without a connection. Try the relay, if that is left. */
  private connectionLost(session: InternalSession): void {
    if (isTerminalState(session.machine.state)) return;
    if (session.attempt >= RELAY_ATTEMPT || !session.relayAvailable) {
      this.failConnection(session);
      return;
    }
    this.closePeer(session);
    session.machine.setPhase('negotiating');
    // The recipient keeps waiting: the sender's next offer is on its way.
    if (session.machine.snapshot().direction !== 'outgoing') return;
    session.attempt = RELAY_ATTEMPT;
    this.setRoute(session, 'relay');
    void this.offerConnection(session);
  }

  private failConnection(session: InternalSession): void {
    this.failAndTell(
      session,
      'ICE_CONNECTION_FAILED',
      session.attempt >= RELAY_ATTEMPT
        ? 'The two devices could not connect, not even through the relay.'
        : 'The two devices could not connect. One of them may be on a network that does not allow it.',
    );
  }

  /** For a lost connection, where the other side may not have noticed yet. */
  private failAndTell(session: InternalSession, code: string, message: string): void {
    const { transferId, bytesTransferred } = session.machine.snapshot();
    this.failSession(session, code, message);
    void this.signaling.send({
      event: 'transfer:status',
      data: { transfer_id: transferId, state: 'failed', bytes_transferred: bytesTransferred, error: message },
    });
  }

  /** Until the first byte has left or arrived, starting over costs nothing. */
  private canStartOver(session: InternalSession): boolean {
    return !session.streamStarted && !session.assembler && !session.finalized;
  }

  private setConnectTimer(session: InternalSession, ms: number, onTimeout: () => void): void {
    clearTimeout(session.connectTimer);
    session.connectTimer = setTimeout(onTimeout, ms);
  }

  private setRoute(session: InternalSession, route: TransferRoute): void {
    session.machine.setRoute(route);
    this.emitter.emit('route', { transferId: session.machine.snapshot().transferId, route });
  }

  /** Finds out which way the bytes go, and tells the UI, the server and the peer. */
  private async reportRoute(session: InternalSession, pc: PeerConnectionLike | undefined): Promise<void> {
    let route: TransferRoute | null = session.attempt >= RELAY_ATTEMPT ? 'relay' : null;
    if (!route && pc?.getStats) {
      const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000));
      const stats = await Promise.race([pc.getStats().catch(() => null), late]);
      route = stats && routeFromStats(stats);
    }
    route ??= 'direct';
    this.setRoute(session, route);
    const snap = session.machine.snapshot();
    if (snap.state !== 'transferring' && snap.state !== 'completed') return;
    await this.signaling.send({
      event: 'transfer:status',
      data: {
        transfer_id: snap.transferId,
        state: 'transferring',
        bytes_transferred: 0,
        total_bytes: snap.fileSize,
        route,
      },
    });
  }

  /* ---------- Through storage ---------- */

  private letterFor(session: InternalSession): Letter {
    const { transferId, direction, peerUserId, fileName, fileSize } = session.machine.snapshot();
    const outgoing = direction === 'outgoing';
    return {
      transferId,
      senderId: outgoing ? this.userId : peerUserId,
      recipientId: outgoing ? peerUserId : this.userId,
      fileName,
      fileSize,
    };
  }

  private offlineProgress(session: InternalSession): (bytes: number) => void {
    const { transferId, fileSize } = session.machine.snapshot();
    const estimator = new ProgressEstimator(transferId, fileSize, this.now);
    return (bytes) => {
      if (isTerminalState(session.machine.state)) return;
      session.machine.setBytesTransferred(bytes);
      this.emitter.emit('progress', estimator.update(bytes));
    };
  }

  private async sendOffline(session: InternalSession, offline: OfflineRoute, file: BinarySource): Promise<void> {
    const letter = this.letterFor(session);
    this.setRoute(session, 'offline');
    try {
      const { expiresAtMs } = await offline.send(letter, file, {
        signal: session.abortController.signal,
        onProgress: this.offlineProgress(session),
      });
      session.source = undefined;
      if (isTerminalState(session.machine.state)) return;
      this.emitter.emit('stored', { transferId: letter.transferId, expiresAtMs });
    } catch (err) {
      if (isTerminalState(session.machine.state)) return;
      if (err instanceof OfflineError && err.trouble === 'off') {
        this.transitionSession(session, 'declined', { reason: 'offline' });
        this.cleanupResources(session);
        this.emitter.emit('declined', {
          transferId: letter.transferId,
          byUserId: letter.recipientId,
          reason: 'offline',
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.failSession(session, 'OFFLINE_SEND_FAILED', message);
      this.sayFailed(letter, message);
    }
  }

  private sayFailed({ transferId, fileSize }: Letter, error: string): void {
    void this.signaling.send({
      event: 'transfer:status',
      data: { transfer_id: transferId, state: 'failed', bytes_transferred: 0, total_bytes: fileSize, error },
    });
  }

  private async receiveOffline(session: InternalSession): Promise<void> {
    const letter = this.letterFor(session);
    const { transferId, fileName, fileSize } = letter;
    const say = (state: TransferState, bytes: number) =>
      this.signaling.send({
        event: 'transfer:status',
        data: { transfer_id: transferId, state, bytes_transferred: bytes, total_bytes: fileSize },
      });
    try {
      if (!this.offline) throw new Error('This version of Courier cannot open stored files.');
      this.transitionSession(session, 'transferring');
      await say('transferring', 0);
      const data = await this.offline.receive(letter, {
        signal: session.abortController.signal,
        onProgress: this.offlineProgress(session),
      });
      if (isTerminalState(session.machine.state)) return;

      const saving: Promise<unknown>[] = [];
      this.emitter.emit('complete', {
        transferId,
        fileName,
        fileSize,
        mimeType: session.machine.snapshot().mimeType,
        data,
        waitUntil: (saved) => saving.push(saved),
      });
      // Saying "completed" deletes the stored copy, so not before there is another.
      await Promise.all(saving);
      if (isTerminalState(session.machine.state)) return;
      session.machine.setBytesTransferred(fileSize);
      this.transitionSession(session, 'completed');
      this.cleanupResources(session);
      await say('completed', fileSize);
    } catch (err) {
      if (isTerminalState(session.machine.state)) return;
      const message = err instanceof Error ? err.message : String(err);
      const trouble = err instanceof OfflineError ? err.trouble : 'connection';
      this.failSession(session, 'OFFLINE_RECEIVE_FAILED', message, trouble === 'connection');
      if (trouble === 'damaged') this.sayFailed(letter, message);
    }
  }

  private async handleIncomingRtcSignal(data: {
    transfer_id: string;
    from_user?: string;
    payload: RtcSignalPayload;
  }): Promise<void> {
    const session = this.sessions.get(data.transfer_id);
    if (!session || isTerminalState(session.machine.state)) return;

    const payload = data.payload;
    const attempt = payload.attempt ?? 1;
    if (attempt < session.attempt) return;
    if (payload.type === 'ice-candidate') {
      if (attempt === session.attempt && session.pc && session.pc.remoteDescription) {
        try {
          await session.pc.addIceCandidate(payload.candidate);
        } catch (err) {
          this.emitter.emit('error', {
            transferId: data.transfer_id,
            code: 'ICE_CANDIDATE_ERROR',
            message: err instanceof Error ? err.message : String(err),
            recoverable: true,
          });
        }
      } else {
        session.pendingIceCandidates.push({ candidate: payload.candidate, attempt });
      }
      return;
    }

    // Accepted in another window: that one answers.
    if (session.machine.state === 'pending') return;
    if (attempt > session.attempt) {
      if (payload.type !== 'offer' || !this.canStartOver(session)) return;
      this.closePeer(session);
      session.attempt = attempt;
      this.setRoute(session, 'relay');
    }

    try {
      const pc = await this.ensurePeerConnection(session);

      if (payload.type === 'offer') {
        await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
        await this.flushPendingIceCandidates(session);

        const answer = await pc.createAnswer();
        if (session.pc !== pc) return;

        await pc.setLocalDescription(answer);
        if (session.pc !== pc) return;
        session.machine.setPhase('connecting');
        this.emitState(session, 'accepted');

        await this.signaling.send({
          event: 'rtc:signal',
          data: {
            transfer_id: data.transfer_id,
            to_user: session.machine.snapshot().peerUserId,
            payload: {
              type: 'answer',
              sdp: answer.sdp ?? '',
              ...attemptTag(session),
            },
          },
        });
      } else if (payload.type === 'answer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
        await this.flushPendingIceCandidates(session);
      }
    } catch (err) {
      if (session.attempt === attempt && !isTerminalState(session.machine.state)) {
        this.failSession(
          session,
          'SIGNAL_ERROR',
          err instanceof Error ? err.message : String(err),
        );
      }
    }
  }

  private handleIncomingStatus(data: {
    transfer_id: string;
    state: TransferState;
    bytes_transferred: number;
    error?: string;
    reason?: string;
    route?: TransferRoute;
  }): void {
    const session = this.sessions.get(data.transfer_id);
    if (!session) return;
    // A small file can be here before the news of how it came.
    if (data.route && data.route !== session.machine.route) this.setRoute(session, data.route);
    if (isTerminalState(session.machine.state)) return;

    const snap = session.machine.snapshot();
    if (data.state === 'transferring') {
      if (snap.route === 'offline' && snap.state === 'accepted') this.transitionSession(session, 'transferring');
      return;
    }
    if (data.state === 'expired') {
      session.abortController.abort(new Error('Expired'));
      if (canTransition(session.machine.state, 'expired')) this.transitionSession(session, 'expired');
      this.cleanupResources(session);
      return;
    }
    if (data.state === 'cancelled') {
      session.abortController.abort(new Error(data.reason ?? 'Remote peer cancelled'));
      if (canTransition(session.machine.state, 'cancelled')) {
        this.transitionSession(session, 'cancelled', { reason: data.reason });
      }
      this.cleanupResources(session);
      this.emitter.emit('cancelled', {
        transferId: data.transfer_id,
        byUserId: snap.peerUserId,
        reason: data.reason,
      });
      return;
    }

    if (data.state === 'failed') {
      this.failSession(session, 'REMOTE_FAILED', data.error ?? 'Remote peer failed');
      return;
    }

    if (data.state === 'completed' && canTransition(session.machine.state, 'completed')) {
      this.transitionSession(session, 'completed');
      this.cleanupResources(session);
    }
  }

  private async ensurePeerConnection(session: InternalSession): Promise<PeerConnectionLike> {
    if (session.pc) return session.pc;

    const { attempt } = session;
    // Asked for each time, because TURN credentials run out.
    const iceServers = await this.fetchIceServers();
    if (isTerminalState(session.machine.state)) {
      throw new Error('Transfer ended before peer connection could be created');
    }
    if (session.attempt !== attempt) throw SUPERSEDED;
    if (session.pc) return session.pc;
    session.relayAvailable = hasRelay(iceServers);

    // One relayed end is enough, so the recipient stays open to any address.
    const relayOnly = attempt >= RELAY_ATTEMPT && session.machine.snapshot().direction === 'outgoing';
    const rtcConfig = buildRtcConfiguration(iceServers, relayOnly ? { iceTransportPolicy: 'relay' } : undefined);
    const pc = this.pcFactory(rtcConfig);
    session.pc = pc;

    const snap = session.machine.snapshot();

    pc.onicecandidate = (ev) => {
      if (!ev.candidate || isTerminalState(session.machine.state)) return;
      const candidateInit =
        typeof ev.candidate.toJSON === 'function'
          ? ev.candidate.toJSON()
          : {
              candidate: ev.candidate.candidate,
              sdpMid: ev.candidate.sdpMid,
              sdpMLineIndex: ev.candidate.sdpMLineIndex,
            };

      void this.signaling.send({
        event: 'rtc:signal',
        data: {
          transfer_id: snap.transferId,
          to_user: snap.peerUserId,
          payload: {
            type: 'ice-candidate',
            candidate: candidateInit,
            ...attemptTag(session),
          },
        },
      });
    };

    const handleState = (state: string | undefined) => {
      if (isTerminalState(session.machine.state) || session.pc !== pc) return;
      if (state === 'connected' || state === 'completed') {
        session.machine.setPhase('open');
      } else if (state === 'failed') {
        if (this.canStartOver(session)) this.connectionLost(session);
        else this.failAndTell(session, 'ICE_CONNECTION_FAILED', 'The connection dropped. Send the file again.');
      }
    };

    pc.onconnectionstatechange = () => handleState(pc.connectionState);
    pc.oniceconnectionstatechange = () => handleState(pc.iceConnectionState);

    pc.ondatachannel = (ev) => {
      if (isTerminalState(session.machine.state)) {
        ev.channel.close();
        return;
      }
      this.attachDataChannel(session, ev.channel as unknown as DataChannelLike);
    };

    return pc;
  }

  private attachDataChannel(session: InternalSession, dc: DataChannelLike): void {
    session.dc = dc;
    dc.binaryType = 'arraybuffer';

    dc.onopen = () => {
      if (isTerminalState(session.machine.state)) {
        dc.close();
        return;
      }
      clearTimeout(session.connectTimer);
      session.machine.setPhase('open');
      if (canTransition(session.machine.state, 'transferring')) {
        this.transitionSession(session, 'transferring');
      }
      const snap = session.machine.snapshot();
      session.progress = new ProgressEstimator(snap.transferId, snap.fileSize, this.now);

      if (snap.direction === 'outgoing' && !session.streamStarted) {
        session.streamStarted = true;
        session.routeReported = this.reportRoute(session, session.pc).catch(() => undefined);
        void this.startSending(session, dc);
      }
    };

    dc.onmessage = (ev: MessageEvent) => {
      if (isTerminalState(session.machine.state)) return;
      if (typeof ev.data === 'string') {
        void this.handleControlMessage(session, dc, ev.data);
        return;
      }
      if (ev.data instanceof ArrayBuffer || ArrayBuffer.isView(ev.data)) {
        this.handleBinaryChunk(session, dc, ev.data);
      }
    };

    // Chrome reports a channel that the other side closed as an error first.
    dc.onerror = () => this.channelLost(session, 'DATACHANNEL_ERROR');
    dc.onclose = () => this.channelLost(session, 'DATACHANNEL_CLOSED');
  }

  private channelLost(session: InternalSession, code: string): void {
    if (isTerminalState(session.machine.state) || session.finalized) return;
    if (!this.canStartOver(session)) {
      this.failAndTell(session, code, 'The connection dropped. Send the file again.');
      return;
    }
    if (session.machine.snapshot().direction === 'incoming') {
      // Perhaps the sender is about to come back through the relay.
      this.setConnectTimer(session, this.relayTimeoutMs + SLACK_MS, () => this.failConnection(session));
    }
    this.connectionLost(session);
  }

  private async startSending(session: InternalSession, dc: DataChannelLike): Promise<void> {
    const snap = session.machine.snapshot();
    if (!session.source) {
      this.failSession(session, 'MISSING_SOURCE', 'Missing file source on sender');
      return;
    }

    const totalChunks = calculateChunkCount(snap.fileSize, this.chunkSize);

    try {
      const meta: DataChannelControlMessage = {
        type: 'meta',
        transferId: snap.transferId,
        name: snap.fileName,
        size: snap.fileSize,
        mimeType: snap.mimeType,
        totalChunks,
        chunkSize: this.chunkSize,
        checksumSha256: snap.checksumSha256,
      };
      dc.send(JSON.stringify(meta));

      const result = await streamChunksWithBackpressure({
        channel: dc,
        source: session.source,
        chunkSize: this.chunkSize,
        highWaterMark: this.highWaterMark,
        lowWaterMark: this.lowWaterMark,
        signal: session.abortController.signal,
        onProgress: (sentBytes) => {
          if (isTerminalState(session.machine.state)) return;
          session.machine.setBytesTransferred(sentBytes);
          const progress = session.progress?.update(sentBytes);
          if (progress) {
            this.emitter.emit('progress', progress);
          }
        },
      });

      if (isTerminalState(session.machine.state)) return;

      const eof: DataChannelControlMessage = {
        type: 'eof',
        transferId: snap.transferId,
        totalChunks: result.totalChunks,
        totalBytes: result.totalBytes,
        checksumSha256: snap.checksumSha256,
      };
      dc.send(JSON.stringify(eof));
    } catch (err) {
      if (isTerminalState(session.machine.state) || session.abortController.signal.aborted) {
        return;
      }
      this.failSession(
        session,
        'SEND_FAILED',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  private async handleControlMessage(
    session: InternalSession,
    dc: DataChannelLike,
    raw: string,
  ): Promise<void> {
    let msg: DataChannelControlMessage;
    try {
      msg = JSON.parse(raw) as DataChannelControlMessage;
    } catch {
      this.failSession(session, 'INVALID_CONTROL_FRAME', 'Invalid JSON control frame');
      return;
    }

    const snap = session.machine.snapshot();
    if (msg.type === 'meta' && snap.direction === 'incoming') {
      session.assembler = new ChunkAssembler({
        transferId: msg.transferId,
        name: msg.name,
        size: msg.size,
        mimeType: msg.mimeType,
        totalChunks: msg.totalChunks,
        chunkSize: msg.chunkSize,
        expectedChecksumSha256: msg.checksumSha256 ?? snap.checksumSha256,
      });
      if (!session.progress) {
        session.progress = new ProgressEstimator(snap.transferId, msg.size, this.now);
      }
      return;
    }

    if (msg.type === 'eof' && snap.direction === 'incoming') {
      session.expectedEof = {
        totalChunks: msg.totalChunks,
        totalBytes: msg.totalBytes,
        checksumSha256: msg.checksumSha256,
      };
      await this.tryFinalizeReceive(session, dc);
      return;
    }

    if (msg.type === 'ack' && snap.direction === 'outgoing') {
      if (!msg.ok) {
        this.failSession(
          session,
          'RECEIVER_VERIFY_FAILED',
          msg.error ?? 'Receiver failed integrity verification',
        );
        return;
      }
      session.finalized = true;
      if (msg.checksumSha256) {
        session.machine.setChecksum(msg.checksumSha256);
      }
      const completedSnap = session.machine.snapshot();
      this.transitionSession(session, 'completed');
      this.cleanupResources(session);

      // The server only takes `completed` after `transferring`.
      void Promise.resolve(session.routeReported).then(() =>
        this.signaling.send({
          event: 'transfer:status',
          data: {
            transfer_id: completedSnap.transferId,
            state: 'completed',
            bytes_transferred: completedSnap.fileSize,
            total_bytes: completedSnap.fileSize,
          },
        }),
      );

      this.emitter.emit('complete', {
        transferId: completedSnap.transferId,
        fileName: completedSnap.fileName,
        fileSize: completedSnap.fileSize,
        mimeType: completedSnap.mimeType,
        checksumSha256: msg.checksumSha256 ?? completedSnap.checksumSha256,
      });
    }
  }

  private handleBinaryChunk(
    session: InternalSession,
    dc: DataChannelLike,
    raw: ArrayBuffer | ArrayBufferView,
  ): void {
    if (!session.assembler) {
      this.failSession(session, 'MISSING_META', 'Received chunk frame before meta message');
      return;
    }
    try {
      const { chunkIndex, payload } = decodeChunkFrame(raw);
      session.assembler.addChunk(chunkIndex, payload);
      const receivedBytes = session.assembler.bytesReceived;
      session.machine.setBytesTransferred(receivedBytes);
      const progress = session.progress?.update(receivedBytes);
      if (progress) {
        this.emitter.emit('progress', progress);
      }
      if (session.expectedEof && session.assembler.isComplete()) {
        void this.tryFinalizeReceive(session, dc);
      }
    } catch (err) {
      this.failSession(
        session,
        'CHUNK_ERROR',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  private async tryFinalizeReceive(
    session: InternalSession,
    dc: DataChannelLike,
  ): Promise<void> {
    if (!session.assembler || session.finalized || isTerminalState(session.machine.state)) {
      return;
    }
    if (!session.assembler.isComplete()) return;

    const snap = session.machine.snapshot();
    try {
      const verified = await session.assembler.finalize();
      if (isTerminalState(session.machine.state)) return;

      session.finalized = true;
      session.machine.setBytesTransferred(verified.size);
      session.machine.setChecksum(verified.checksumSha256);

      // Transition and emit `complete` before sending `ack` so a fast remote
      // `transfer:status: completed` cannot race ahead and skip emitting file data.
      this.transitionSession(session, 'completed');
      const ack: DataChannelControlMessage = {
        type: 'ack',
        transferId: snap.transferId,
        ok: true,
        checksumSha256: verified.checksumSha256,
      };
      try {
        this.emitter.emit('complete', {
          transferId: snap.transferId,
          fileName: verified.name,
          fileSize: verified.size,
          mimeType: verified.mimeType,
          checksumSha256: verified.checksumSha256,
          data: verified.data,
        });
      } finally {
        if (dc.readyState === 'open') {
          dc.send(JSON.stringify(ack));
        }
        this.cleanupResources(session);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (dc.readyState === 'open') {
        const nack: DataChannelControlMessage = {
          type: 'ack',
          transferId: snap.transferId,
          ok: false,
          error: message,
        };
        dc.send(JSON.stringify(nack));
      }
      this.failSession(session, 'INTEGRITY_FAILED', message);
    }
  }

  private async flushPendingIceCandidates(session: InternalSession): Promise<void> {
    if (!session.pc || !session.pc.remoteDescription) return;
    const { pc, attempt } = session;
    const queue = session.pendingIceCandidates.filter((entry) => entry.attempt === attempt);
    session.pendingIceCandidates = session.pendingIceCandidates.filter((entry) => entry.attempt > attempt);
    for (const { candidate } of queue) {
      if (session.pc !== pc) break;
      try {
        await pc.addIceCandidate(candidate);
      } catch (err) {
        this.emitter.emit('error', {
          transferId: session.machine.snapshot().transferId,
          code: 'ICE_CANDIDATE_ERROR',
          message: err instanceof Error ? err.message : String(err),
          recoverable: true,
        });
      }
    }
  }

  private transitionSession(
    session: InternalSession,
    next: TransferState,
    details?: { reason?: string; error?: string },
  ): void {
    const previousState = session.machine.transition(next, details);
    const snap = session.machine.snapshot();
    this.emitter.emit('state', {
      transferId: snap.transferId,
      previousState,
      state: snap.state,
      phase: snap.phase,
      reason: snap.reason,
      error: snap.error,
    });
  }

  private emitState(session: InternalSession, previousState: TransferState): void {
    const snap = session.machine.snapshot();
    this.emitter.emit('state', {
      transferId: snap.transferId,
      previousState,
      state: snap.state,
      phase: snap.phase,
      reason: snap.reason,
      error: snap.error,
    });
  }

  private failSession(session: InternalSession, code: string, message: string, recoverable = false): void {
    if (isTerminalState(session.machine.state)) return;
    session.abortController.abort(new Error(message));
    if (canTransition(session.machine.state, 'failed')) {
      this.transitionSession(session, 'failed', { error: message });
    }
    this.cleanupResources(session);
    const snap = session.machine.snapshot();
    this.emitter.emit('error', {
      transferId: snap.transferId,
      code,
      message,
      recoverable,
    });
  }

  private cleanupResources(session: InternalSession): void {
    clearTimeout(session.connectTimer);
    session.assembler?.clear();
    session.pendingIceCandidates.length = 0;
    this.closePeer(session);
    session.machine.setPhase('closed');
    session.source = undefined;
  }

  private closePeer(session: InternalSession): void {
    if (session.dc) {
      session.dc.onopen = null;
      session.dc.onmessage = null;
      session.dc.onerror = null;
      session.dc.onclose = null;
      session.dc.onbufferedamountlow = null;
      try {
        session.dc.close();
      } catch {
        // Ignore close errors during cleanup
      }
      session.dc = undefined;
    }

    if (session.pc) {
      session.pc.onicecandidate = null;
      session.pc.onconnectionstatechange = null;
      session.pc.oniceconnectionstatechange = null;
      session.pc.ondatachannel = null;
      try {
        session.pc.close();
      } catch {
        // Ignore close errors during cleanup
      }
      session.pc = undefined;
    }
  }

  private requireSession(transferId: string): InternalSession {
    const session = this.sessions.get(transferId);
    if (!session) {
      throw new Error(`Unknown transfer "${transferId}"`);
    }
    return session;
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error('DirectTransferController has been disposed');
    }
  }
}
