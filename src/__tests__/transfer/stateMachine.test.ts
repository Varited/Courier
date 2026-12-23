import { describe, it, expect } from 'vitest';
import {
  canTransition,
  InvalidTransitionError,
  TransferStateMachine,
} from '../../lib/transfer/stateMachine';
import type { TransferState } from '../../lib/transfer/types';
import { FakeClock } from './mocks';

describe('TransferStateMachine (contract-locked states)', () => {
  it('allows all valid transitions from docs/contracts.md', () => {
    expect(canTransition('pending', 'accepted')).toBe(true);
    expect(canTransition('pending', 'declined')).toBe(true);
    expect(canTransition('pending', 'expired')).toBe(true);
    expect(canTransition('pending', 'cancelled')).toBe(true);
    expect(canTransition('accepted', 'transferring')).toBe(true);
    expect(canTransition('accepted', 'cancelled')).toBe(true);
    expect(canTransition('accepted', 'failed')).toBe(true);
    expect(canTransition('transferring', 'completed')).toBe(true);
    expect(canTransition('transferring', 'cancelled')).toBe(true);
    expect(canTransition('transferring', 'failed')).toBe(true);
  });

  it('rejects invalid and terminal transitions', () => {
    const terminal: TransferState[] = ['declined', 'completed', 'cancelled', 'failed', 'expired'];
    for (const state of terminal) {
      expect(canTransition(state, 'pending')).toBe(false);
      expect(canTransition(state, 'accepted')).toBe(false);
      expect(canTransition(state, 'transferring')).toBe(false);
    }
    expect(canTransition('pending', 'transferring')).toBe(false);
    expect(canTransition('pending', 'completed')).toBe(false);
  });

  it('tracks ConnectionPhase sub-state inside accepted without changing wire state', () => {
    const clock = new FakeClock(1000);
    const machine = new TransferStateMachine(
      {
        transferId: 't-1',
        direction: 'outgoing',
        peerUserId: 'bob',
        fileName: 'report.pdf',
        fileSize: 4096,
        mimeType: 'application/pdf',
        route: 'direct',
      },
      clock.now,
    );

    expect(machine.snapshot().state).toBe('pending');
    expect(machine.snapshot().phase).toBe('idle');

    clock.advance(500);
    machine.transition('accepted');
    machine.setPhase('negotiating');
    expect(machine.snapshot().state).toBe('accepted');
    expect(machine.snapshot().phase).toBe('negotiating');

    machine.setPhase('connecting');
    expect(machine.snapshot().state).toBe('accepted');
    expect(machine.snapshot().phase).toBe('connecting');

    clock.advance(200);
    machine.transition('transferring');
    machine.setPhase('open');
    expect(machine.snapshot().state).toBe('transferring');
    expect(machine.snapshot().updatedAt).toBe(1700);
  });

  it('throws InvalidTransitionError on disallowed state transition', () => {
    const machine = new TransferStateMachine({
      transferId: 't-2',
      direction: 'incoming',
      peerUserId: 'alice',
      fileName: 'a.txt',
      fileSize: 10,
      mimeType: 'text/plain',
      route: 'direct',
    });

    expect(() => machine.transition('completed')).toThrow(InvalidTransitionError);
    expect(machine.snapshot().state).toBe('pending');
  });

  it('transitions to closed phase on terminal state', () => {
    const machine = new TransferStateMachine({
      transferId: 't-3',
      direction: 'outgoing',
      peerUserId: 'bob',
      fileName: 'video.mp4',
      fileSize: 1000,
      mimeType: 'video/mp4',
      route: 'direct',
    });
    machine.transition('accepted');
    machine.setPhase('connecting');
    machine.transition('cancelled', { reason: 'user aborted' });
    expect(machine.snapshot().state).toBe('cancelled');
    expect(machine.snapshot().phase).toBe('closed');
    expect(machine.snapshot().reason).toBe('user aborted');
  });
});
