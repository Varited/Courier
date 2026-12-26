import { CircleCheck, CircleX, FolderOpen, Undo2, X } from 'lucide-react';
import { formatBytes, formatDay, formatEta, formatSpeed } from '../../lib/format';
import type { InboxItem, TransferItem } from '../../lib/model';
import { openFileLocation } from '../../lib/platform';
import { useShell } from '../../lib/useShell';
import type { TransferState } from '../../lib/transfer/types';
import { isHeld, isRunning, useCourierStore } from '../../state/courier-store';
import { AirmailProgress, Button, Envelope, FileSummary, percentOf, RouteTag } from '../ui';

const OUTCOME: Record<TransferState, string> = {
  pending: 'Waiting for an answer',
  accepted: 'Connecting',
  transferring: 'On its way',
  completed: 'Delivered',
  declined: 'Declined',
  cancelled: 'Cancelled',
  failed: 'Failed',
  expired: 'Expired',
};

const MISSED: TransferState[] = ['declined', 'failed', 'expired'];

export function InboxRow({ item }: { item: InboxItem }) {
  const store = useCourierStore();
  return (
    <div className="flex items-center gap-3 py-3">
      <Envelope width={40} />
      <FileSummary name={item.fileName} detail={`${item.from}, ${formatBytes(item.fileSize)}${item.waiting ? ', left while you were away' : ''}`} />
      <Button small kind="quiet" onClick={() => store.declineIncoming(item)}>
        Decline
      </Button>
      <Button small kind="primary" onClick={() => store.acceptIncoming(item)}>
        Accept
      </Button>
    </div>
  );
}

export function TransferRow({ item }: { item: TransferItem }) {
  const store = useCourierStore();
  const shell = useShell();
  const percent = percentOf(item);
  const running = isRunning(item);
  const held = isHeld(item);
  // Until bytes move, or a fallback was needed, a route is only a guess.
  const routeKnown = item.state === 'transferring' || item.state === 'completed' || item.route !== 'direct';
  return (
    <div className="py-3">
      <div className="flex items-center gap-3">
        <Envelope width={40} open={item.state === 'completed'} />
        <FileSummary
          name={item.fileName}
          detail={`${item.direction === 'outgoing' ? 'To' : 'From'} ${item.peer}, ${formatBytes(item.fileSize)}`}
        />
        {routeKnown && <RouteTag route={item.route} />}
        {item.state === 'completed' && item.path && shell.os !== 'android' && (
          <Button small kind="quiet" onClick={() => void openFileLocation(item.path!)}>
            <FolderOpen size={15} /> Show file
          </Button>
        )}
        {running ? (
          <Button small kind="quiet" aria-label={`Cancel ${item.fileName}`} onClick={store.cancelTransfer}>
            <X size={15} /> Cancel
          </Button>
        ) : held ? (
          <Button small kind="quiet" aria-label={`Take back ${item.fileName}`} onClick={() => store.takeBack(item)}>
            <Undo2 size={15} /> Take back
          </Button>
        ) : (
          <span
            className={`flex shrink-0 items-center gap-1.5 text-[13px] font-medium ${
              item.state === 'completed' ? 'text-ok' : MISSED.includes(item.state) ? 'text-red' : 'text-ink-2'
            }`}
          >
            {item.state === 'completed' && <CircleCheck size={15} aria-hidden="true" />}
            {MISSED.includes(item.state) && <CircleX size={15} aria-hidden="true" />}
            {OUTCOME[item.state]}
          </span>
        )}
      </div>
      {held && (
        <p className="num mt-1.5 pl-13 text-[13px] text-ink-2">
          {item.state === 'pending'
            ? `Waits for ${item.peer} until ${formatDay(item.heldUntil!)}`
            : `${item.peer} is downloading it`}
        </p>
      )}
      {item.state === 'failed' && item.error && (
        <p role="alert" className="mt-1.5 pl-13 text-[13px] text-red">
          {item.error}
        </p>
      )}
      {running && (
        <div className="mt-2.5">
          <AirmailProgress percent={percent} label={`${item.fileName} progress`} />
          <p className="num mt-1.5 flex justify-between text-[13px] text-ink-2">
            <span>{percent}%</span>
            <span>
              {item.state !== 'transferring'
                ? OUTCOME[item.state]
                : `${formatSpeed(item.speedBps ?? 0)}, ${formatEta(item.etaSeconds ?? null)}`}
            </span>
          </p>
        </div>
      )}
    </div>
  );
}
