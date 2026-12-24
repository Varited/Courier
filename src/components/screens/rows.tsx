import { CircleCheck, CircleX, FolderOpen, X } from 'lucide-react';
import { formatBytes, formatEta, formatSpeed } from '../../lib/format';
import type { InboxItem, TransferItem } from '../../lib/demo';
import { openFileLocation } from '../../lib/platform';
import type { TransferState } from '../../lib/transfer/types';
import { isRunning, useCourierStore } from '../../state/courier-store';
import { AirmailProgress, Button, Envelope, FileSummary, percentOf } from '../ui';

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
      <FileSummary name={item.fileName} detail={`${item.from}, ${formatBytes(item.fileSize)}`} />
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
  const percent = percentOf(item);
  const running = isRunning(item);
  return (
    <div className="py-3">
      <div className="flex items-center gap-3">
        <Envelope width={40} open={item.state === 'completed'} />
        <FileSummary
          name={item.fileName}
          detail={`${item.direction === 'outgoing' ? 'To' : 'From'} ${item.peer}, ${formatBytes(item.fileSize)}`}
        />
        {item.state === 'completed' && item.path && (
          <Button small kind="quiet" onClick={() => void openFileLocation(item.path!)}>
            <FolderOpen size={15} /> Show file
          </Button>
        )}
        {running ? (
          <Button small kind="quiet" aria-label={`Cancel ${item.fileName}`} onClick={store.cancelTransfer}>
            <X size={15} /> Cancel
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
