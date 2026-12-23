import {
  DEFAULT_CHUNK_SIZE,
  calculateChunkCount,
  decodeChunkFrame,
  normalizeChunkSize,
  streamChunksWithBackpressure,
} from './chunking';
import { TypedEventEmitter } from './events';
import { buildRtcConfiguration } from './ice';
import { ProgressEstimator } from './progress';
import { ChunkAssembler } from './reassembly';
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
  TransferSnapshot,
  TransferState,
} from './types';

const DATA_CHANNEL_LABEL = 'courier-transfer';

export interface DirectTransferControllerOptions {
  userId: string;
  signaling: SignalingTransport;
  fetchIceServers: () => Promise<IceServerEntry[]>;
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
  pendingIceCandidates: RTCIceCandidateInit[];
  expectedEof?: { totalChunks: number; totalBytes: number; checksumSha256?: string };
  streamStarted: boolean;
  finalized: boolean;
}

/**
 * Event-driven, non-UI controller managing direct WebRTC DataChannel file transfers:
 * - Handshake (`transfer:request` -> explicit `acceptTransfer` / `declineTransfer`)
 * - Lazy peer-connection creation (only AFTER accept)
 * - SDP Offer/Answer + trickle ICE with early-candidate buffering
 * - Chunked streaming (16–64 KiB) with `bufferedAmount` backpressure
 * - Real-time progress (bytes, total, %, speed, ETA) & SHA-256 verification
 * - Cancellation and full buffer/socket cleanup at any active stage
 */
export class DirectTransferController {
  private readonly userId: string;
  private readonly signaling: SignalingTransport;
  private readonly fetchIceServers: () => Promise<IceServerEntry[]>;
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

    const session: InternalSession = {
      machine,
      source: input.file,
      abortController: new AbortController(),
      pendingIceCandidates: [],
      streamStarted: false,
      finalized: false,
    };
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
    const session = this.requireSession(transferId);
    const snap = session.machine.snapshot();
    if (snap.direction !== 'incoming') {
      throw new Error(`Cannot accept outgoing transfer "${transferId}"`);
    }

    this.transitionSession(session, 'accepted');
    session.machine.setPhase('negotiating');
    this.emitState(session, 'accepted');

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
    const session = this.requireSession(transferId);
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

  private handleIncomingRequest(data: {
    transfer_id: string;
    from_user?: string;
    file_name: string;
    file_size: number;
    route: 'direct' | 'relay' | 'offline';
    mime_type?: string;
    checksum_sha256?: string;
  }): void {
    if (this.sessions.has(data.transfer_id)) return;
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

    const session: InternalSession = {
      machine,
      abortController: new AbortController(),
      pendingIceCandidates: [],
      streamStarted: false,
      finalized: false,
    };
    this.sessions.set(data.transfer_id, session);

    this.emitter.emit('incoming', {
      transferId: data.transfer_id,
      fromUser,
      fileName: data.file_name,
      fileSize: data.file_size,
      mimeType,
      route: data.route,
      checksumSha256: data.checksum_sha256,
    });
  }

  private async handleIncomingResponse(data: {
    transfer_id: string;
    accepted: boolean;
    reason?: DeclineReason;
  }): Promise<void> {
    const session = this.sessions.get(data.transfer_id);
    if (!session || isTerminalState(session.machine.state)) return;

    const snap = session.machine.snapshot();
    if (snap.direction !== 'outgoing') return;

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
    session.machine.setPhase('negotiating');
    this.emitState(session, 'accepted');

    try {
      const pc = await this.ensurePeerConnection(session);
      if (isTerminalState(session.machine.state)) {
        pc.close();
        return;
      }

      const dc = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true });
      this.attachDataChannel(session, dc);

      const offer = await pc.createOffer();
      if (isTerminalState(session.machine.state)) return;

      await pc.setLocalDescription(offer);
      session.machine.setPhase('connecting');
      this.emitState(session, 'accepted');

      await this.signaling.send({
        event: 'rtc:signal',
        data: {
          transfer_id: data.transfer_id,
          to_user: snap.peerUserId,
          payload: {
            type: 'offer',
            sdp: offer.sdp ?? '',
          },
        },
      });
    } catch (err) {
      if (!isTerminalState(session.machine.state)) {
        this.failSession(
          session,
          'OFFER_FAILED',
          err instanceof Error ? err.message : String(err),
        );
      }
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
    if (payload.type === 'ice-candidate') {
      if (session.pc && session.pc.remoteDescription) {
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
        session.pendingIceCandidates.push(payload.candidate);
      }
      return;
    }

    try {
      const pc = await this.ensurePeerConnection(session);
      if (isTerminalState(session.machine.state)) {
        pc.close();
        return;
      }

      if (payload.type === 'offer') {
        await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
        await this.flushPendingIceCandidates(session);

        const answer = await pc.createAnswer();
        if (isTerminalState(session.machine.state)) return;

        await pc.setLocalDescription(answer);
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
            },
          },
        });
      } else if (payload.type === 'answer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
        await this.flushPendingIceCandidates(session);
      }
    } catch (err) {
      if (!isTerminalState(session.machine.state)) {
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
  }): void {
    const session = this.sessions.get(data.transfer_id);
    if (!session || isTerminalState(session.machine.state)) return;

    const snap = session.machine.snapshot();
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

    const iceServers = await this.fetchIceServers();
    if (isTerminalState(session.machine.state)) {
      throw new Error('Transfer ended before peer connection could be created');
    }

    const rtcConfig = buildRtcConfiguration(iceServers);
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
          },
        },
      });
    };

    pc.onconnectionstatechange = () => {
      if (isTerminalState(session.machine.state)) return;
      if (pc.connectionState === 'connected') {
        session.machine.setPhase('open');
      } else if (pc.connectionState === 'failed') {
        this.failSession(session, 'ICE_CONNECTION_FAILED', 'WebRTC peer connection failed');
      }
    };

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
      session.machine.setPhase('open');
      if (canTransition(session.machine.state, 'transferring')) {
        this.transitionSession(session, 'transferring');
      }
      const snap = session.machine.snapshot();
      session.progress = new ProgressEstimator(snap.transferId, snap.fileSize, this.now);

      if (snap.direction === 'outgoing' && !session.streamStarted) {
        session.streamStarted = true;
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

    dc.onerror = () => {
      if (!isTerminalState(session.machine.state)) {
        this.failSession(session, 'DATACHANNEL_ERROR', 'RTCDataChannel error');
      }
    };

    dc.onclose = () => {
      if (!isTerminalState(session.machine.state) && !session.finalized) {
        this.failSession(
          session,
          'DATACHANNEL_CLOSED',
          'RTCDataChannel closed before transfer completed',
        );
      }
    };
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

      void this.signaling.send({
        event: 'transfer:status',
        data: {
          transfer_id: completedSnap.transferId,
          state: 'completed',
          bytes_transferred: completedSnap.fileSize,
          total_bytes: completedSnap.fileSize,
        },
      });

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
    const queue = session.pendingIceCandidates.splice(0);
    for (const candidate of queue) {
      if (isTerminalState(session.machine.state)) break;
      await session.pc.addIceCandidate(candidate);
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

  private failSession(session: InternalSession, code: string, message: string): void {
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
      recoverable: false,
    });
  }

  private cleanupResources(session: InternalSession): void {
    session.assembler?.clear();
    session.pendingIceCandidates.length = 0;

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
      session.pc.ondatachannel = null;
      try {
        session.pc.close();
      } catch {
        // Ignore close errors during cleanup
      }
      session.pc = undefined;
    }

    session.machine.setPhase('closed');
    session.source = undefined;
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
