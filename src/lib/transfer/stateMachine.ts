import type {
  ConnectionPhase,
  TransferDirection,
  TransferRoute,
  TransferSnapshot,
  TransferState,
} from './types';

const VALID_TRANSITIONS: Record<TransferState, ReadonlyArray<TransferState>> = {
  pending: ['accepted', 'declined', 'expired', 'cancelled', 'failed'],
  accepted: ['transferring', 'cancelled', 'failed'],
  declined: [],
  transferring: ['completed', 'cancelled', 'failed'],
  completed: [],
  cancelled: [],
  failed: [],
  expired: [],
};

export function canTransition(from: TransferState, to: TransferState): boolean {
  return VALID_TRANSITIONS[from].includes(to);
}

export function isTerminalState(state: TransferState): boolean {
  return VALID_TRANSITIONS[state].length === 0;
}

export class InvalidTransitionError extends Error {
  readonly from: TransferState;
  readonly to: TransferState;

  constructor(from: TransferState, to: TransferState) {
    super(`Invalid transfer transition from "${from}" to "${to}"`);
    this.name = 'InvalidTransitionError';
    this.from = from;
    this.to = to;
  }
}

export interface TransferMachineInit {
  transferId: string;
  direction: TransferDirection;
  peerUserId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  route: TransferRoute;
  checksumSha256?: string;
}

export interface TransitionDetails {
  reason?: string;
  error?: string;
}

export class TransferStateMachine {
  private readonly now: () => number;
  private stateValue: TransferState = 'pending';
  private phaseValue: ConnectionPhase = 'idle';
  private bytesTransferred = 0;
  private reason?: string;
  private error?: string;
  private checksumSha256?: string;
  private readonly createdAt: number;
  private updatedAt: number;
  private readonly meta: TransferMachineInit;
  private routeValue: TransferRoute;

  constructor(init: TransferMachineInit, now: () => number = () => Date.now()) {
    this.meta = init;
    this.routeValue = init.route;
    this.now = now;
    this.checksumSha256 = init.checksumSha256;
    const timestamp = now();
    this.createdAt = timestamp;
    this.updatedAt = timestamp;
  }

  get state(): TransferState {
    return this.stateValue;
  }

  get phase(): ConnectionPhase {
    return this.phaseValue;
  }

  transition(next: TransferState, details?: TransitionDetails): TransferState {
    if (!canTransition(this.stateValue, next)) {
      throw new InvalidTransitionError(this.stateValue, next);
    }
    const previous = this.stateValue;
    this.stateValue = next;
    this.updatedAt = this.now();

    if (details?.reason !== undefined) {
      this.reason = details.reason;
    }
    if (details?.error !== undefined) {
      this.error = details.error;
    }
    if (isTerminalState(next)) {
      this.phaseValue = 'closed';
    }
    return previous;
  }

  setPhase(phase: ConnectionPhase): void {
    if (isTerminalState(this.stateValue) && phase !== 'closed') {
      return;
    }
    this.phaseValue = phase;
    this.updatedAt = this.now();
  }

  setBytesTransferred(bytes: number): void {
    this.bytesTransferred = Math.max(0, Math.min(bytes, this.meta.fileSize));
    this.updatedAt = this.now();
  }

  get route(): TransferRoute {
    return this.routeValue;
  }

  setRoute(route: TransferRoute): void {
    this.routeValue = route;
    this.updatedAt = this.now();
  }

  setChecksum(checksumSha256: string): void {
    this.checksumSha256 = checksumSha256;
    this.updatedAt = this.now();
  }

  snapshot(): TransferSnapshot {
    return {
      transferId: this.meta.transferId,
      direction: this.meta.direction,
      peerUserId: this.meta.peerUserId,
      fileName: this.meta.fileName,
      fileSize: this.meta.fileSize,
      mimeType: this.meta.mimeType,
      route: this.routeValue,
      state: this.stateValue,
      phase: this.phaseValue,
      bytesTransferred: this.bytesTransferred,
      checksumSha256: this.checksumSha256,
      reason: this.reason,
      error: this.error,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}
