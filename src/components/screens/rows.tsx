import { CircleCheck, CircleX, FolderOpen, Play, ShieldAlert, ShieldCheck, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { formatBytes, formatDay, formatEta, formatSpeed } from '../../lib/format';
import type { InboxItem, TransferItem } from '../../lib/model';
import { openFileLocation } from '../../lib/platform';
import {
  analyzeRisk,
  explainTransferError,
  summarizeIncomingMetadata,
  useCloudInspect,
  useCloudTroubleshoot,
} from '../../lib/ai';
import { scanFileMetadata, shouldBlockIncoming } from '../../lib/transfer/firewall';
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
  const [inspecting, setInspecting] = useState(false);
  const verdict = scanFileMetadata(item.fileName, item.fileSize, item.mimeType);
  const aiRisk = analyzeRisk(item.fileName, item.fileSize, item.mimeType);
  const summary = summarizeIncomingMetadata(item.fileName, item.fileSize, item.mimeType);
  const cloud = useCloudInspect(inspecting, store.aiAssist, item.fileName, item.fileSize, item.mimeType);
  const displayScore = cloud.riskScore ?? aiRisk.riskScore;
  const blocked = shouldBlockIncoming(verdict, store.firewallPolicy);
  return (
    <div className="py-3">
      <div className="flex items-center gap-3">
        <Envelope width={40} />
        <FileSummary name={item.fileName} detail={`${item.from}, ${formatBytes(item.fileSize)}${item.waiting ? ', left while you were away' : ''}`} />
        {verdict.level === 'safe' ? (
          <span className="hidden items-center gap-1 text-[12px] font-medium text-ok sm:flex">
            <ShieldCheck size={14} aria-hidden="true" /> Safe
          </span>
        ) : (
          <span className={`hidden items-center gap-1 text-[12px] font-medium sm:flex ${blocked ? 'text-red' : 'text-ink'}`}>
            <ShieldAlert size={14} aria-hidden="true" /> {blocked ? 'Blocked' : `Risk ${displayScore}`}
          </span>
        )}
        <Button small kind="quiet" onClick={() => setInspecting((v) => !v)}>
          {inspecting ? 'Hide' : 'Inspect'}
        </Button>
        <Button small kind="quiet" onClick={() => store.declineIncoming(item)}>
          Decline
        </Button>
        <Button small kind="primary" disabled={blocked} onClick={() => store.acceptIncoming(item)}>
          {blocked ? 'Blocked' : 'Accept'}
        </Button>
      </div>
      {inspecting && (
        <div className="mt-2 ml-13 rounded-xl bg-raised p-3 text-[13px] text-ink-2 shadow-[inset_0_0_0_1px_var(--line)]">
          <p className="font-semibold text-ink">
            {cloud.summary ?? summary.headline}
            {cloud.model && (
              <span className="ml-2 rounded-full bg-hover px-1.5 py-0.5 text-[10px] font-medium text-ink-2">
                AI
              </span>
            )}
          </p>
          <p className="mt-0.5">{cloud.explanation ?? aiRisk.explanation}</p>
          {cloud.loading && <p className="mt-0.5 text-[12px] text-ink-2">Checking with server AI…</p>}
          {summary.details.map((d, i) => (
            <p key={`d-${i}`} className="mt-0.5">{d}</p>
          ))}
        </div>
      )}
    </div>
  );
}

export function TransferRow({ item }: { item: TransferItem }) {
  const store = useCourierStore();
  const shell = useShell();
  const percent = percentOf(item);
  const running = isRunning(item);
  const held = isHeld(item);
  const cloudTip = useCloudTroubleshoot(
    item.state === 'failed' && Boolean(item.error),
    store.aiAssist,
    item.fileName,
    item.error,
  );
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
        {item.state === 'completed' && item.path && (
          <Button small kind="quiet" onClick={() => void openFileLocation(item.path!)}>
            <FolderOpen size={15} /> {shell.os === 'android' ? 'Open Downloads' : 'Show file'}
          </Button>
        )}
        {item.swarmId && (
          <span className="hidden rounded-full bg-hover px-2 py-0.5 text-[11px] font-medium text-ink-2 sm:inline">
            Swarm
          </span>
        )}
        {!running && !held && item.resumable && (item.state === 'failed' || item.state === 'cancelled') && (
          <Button small kind="quiet" onClick={() => store.resumeTransfer(item)}>
            <Play size={14} /> Resume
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
        <div className="mt-1.5 pl-13 text-[13px]">
          <p role="alert" className="text-red">
            {item.error}
          </p>
          <p className="mt-0.5 text-[12px] text-ink-2">
            Tip: {cloudTip.tip ?? explainTransferError(item.error).action}
            {cloudTip.model && (
              <span className="ml-1.5 rounded-full bg-hover px-1.5 py-0.5 text-[10px] font-medium text-ink-2">
                AI
              </span>
            )}
          </p>
        </div>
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
