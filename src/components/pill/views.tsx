import { BorderBeam } from 'border-beam';
import { motion, useReducedMotionConfig } from 'motion/react';
import { FolderArchive, FolderOpen, PanelsTopLeft, RotateCw, ShieldAlert, ShieldCheck, Sparkles, X } from 'lucide-react';
import { createContext, useContext, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import type { ConnectionPerson } from '../../lib/model';
import { formatBytes, formatDay, formatEta, formatSpeed } from '../../lib/format';
import { isTauriRuntime, liftPill, openFileLocation, toggleMainWindow } from '../../lib/platform';
import { useShell } from '../../lib/useShell';
import {
  analyzeRisk,
  evaluateCompression,
  requestCloudRename,
  suggestBetterName,
  suggestRecipients,
  summarizeBatch,
  summarizeIncomingMetadata,
  useCloudInspect,
} from '../../lib/ai';
import { scanFileMetadata, shouldBlockIncoming } from '../../lib/transfer/firewall';
import { isHeld, useCourierStore, type PillMode } from '../../state/courier-store';
import { SlidingNumber } from '../effects/sliding-number';
import { canStand } from './geometry';
import {
  AirmailProgress,
  Button,
  Envelope,
  FileSummary,
  OnlineDot,
  percentOf,
  Postmark,
  RouteTag,
  Stamp,
  VerdictMark,
} from '../ui';

/** Online first, so the people you can reach right now are under the pointer. */
function byPresence(people: ConnectionPerson[]): ConnectionPerson[] {
  return [...people].sort((a, b) => Number(b.online) - Number(a.online));
}

function PeopleRow({
  selected,
  selectedList,
  fileName,
  onPick,
  asChoice = false,
}: {
  selected?: string | null;
  selectedList?: string[];
  fileName?: string;
  onPick: (username: string) => void;
  asChoice?: boolean;
}) {
  const { connections } = useCourierStore();
  const reduceMotion = useReducedMotionConfig();
  const { ordered, topSuggestion } = suggestRecipients(byPresence(connections), fileName);
  return (
    <div
      role={asChoice ? 'group' : undefined}
      aria-label={asChoice ? 'Recipients' : undefined}
      className="scroll-quiet -mx-4 flex gap-0.5 overflow-x-auto px-4 pb-1 pt-1.5"
    >
      {ordered.map((person, index) => {
        const chosen = selectedList ? selectedList.includes(person.username) : selected === person.username;
        const suggested = topSuggestion === person.username && !chosen;
        return (
          <motion.button
            key={person.id}
            type="button"
            role={asChoice ? 'checkbox' : undefined}
            aria-checked={asChoice ? chosen : undefined}
            aria-label={`${person.username}, ${person.online ? 'online' : 'offline'}${suggested ? ', suggested' : ''}`}
            onClick={() => onPick(person.username)}
            className={cn(
              'flex w-[4.9rem] shrink-0 flex-col items-center gap-1.5 rounded-xl px-1 pb-1.5 pt-2 transition-colors',
              chosen ? 'bg-raised shadow-[inset_0_0_0_1.5px_var(--blue)]' : 'hover:bg-hover',
            )}
            initial={reduceMotion ? false : { opacity: 0, y: 14, rotate: index % 2 ? 7 : -7 }}
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 24, delay: 0.05 + index * 0.035 }}
          >
            <motion.span
              animate={{ y: chosen && !reduceMotion ? -2 : 0, rotate: chosen && !reduceMotion ? -5 : 0 }}
              transition={{ type: 'spring', stiffness: 500, damping: 18 }}
            >
              <Stamp name={person.username} size={38} dimmed={!person.online} />
            </motion.span>
            <span className="flex max-w-full items-center gap-1 text-[11px] font-medium">
              {suggested ? (
                <Sparkles size={10} className="shrink-0 text-blue" aria-hidden="true" />
              ) : (
                <OnlineDot online={person.online} className="h-1.5 w-1.5" />
              )}
              <span className="truncate">{person.username}</span>
            </span>
          </motion.button>
        );
      })}
    </div>
  );
}

/** Turns the pill on its end and back, or null where it has no room to. */
export function useTurn(): (() => void) | null {
  const { uprightPill, setUprightPill, setPillMode } = useCourierStore();
  const { pill } = useShell();
  if (pill.style === 'notch' || pill.style === 'mobile') return null;
  return () => {
    // A docked pill lies flat whatever was chosen, so turning it means upright.
    setUprightPill(pill.style === 'taskbar' || !uprightPill);
    if (pill.style === 'taskbar') void liftPill().catch(() => undefined);
    setPillMode('idle');
  };
}

function TurnButton() {
  const turn = useTurn();
  const { uprightPill } = useCourierStore();
  const { pill } = useShell();
  if (!turn) return null;
  const label = uprightPill && canStand(pill.style) ? 'Lay the pill flat' : 'Stand the pill up';
  return (
    <Button small className="w-8 !px-0" aria-label={label} title={label} onClick={turn}>
      <RotateCw size={15} />
    </Button>
  );
}

function SignedOutView() {
  const { setPillMode, setScreen } = useCourierStore();
  const signIn = () => {
    setScreen('Home');
    setPillMode('idle');
    void toggleMainWindow();
  };
  return (
    <div className="space-y-3">
      <p className="text-ink-2">Sign in to send files to people you know.</p>
      <div className="flex gap-2">
        <Button small kind="primary" className="flex-1" onClick={signIn}>
          Sign in
        </Button>
        <TurnButton />
      </div>
    </div>
  );
}

/** Tracks when an OS file dialog is open so the pill does not collapse on blur. */
export const PillDialogContext = createContext<MutableRefObject<boolean> | null>(null);

function QuickPanel() {
  const store = useCourierStore();
  const shell = useShell();
  const dialogOpen = useContext(PillDialogContext);
  const recipient = useRef<string | null>(null);
  const multiInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const choose = (username: string | null) => {
    recipient.current = username;
    if (dialogOpen) dialogOpen.current = true;
    multiInputRef.current?.click();
  };
  const chooseFolder = () => {
    if (dialogOpen) dialogOpen.current = true;
    folderInputRef.current?.click();
  };

  return (
    <div className="space-y-3">
      {store.connections.length > 0 ? (
        <PeopleRow onPick={choose} />
      ) : (
        <p className="text-ink-2">Add someone in Courier and they show up here.</p>
      )}
      <div className="flex gap-2">
        <Button small kind="primary" className="flex-1" onClick={() => choose(null)}>
          Choose files
        </Button>
        {shell.os !== 'android' && (
          <Button small className="!px-2.5" aria-label="Send folder" title="Send a folder as a ZIP" onClick={chooseFolder}>
            <FolderArchive size={15} />
          </Button>
        )}
        {isTauriRuntime() && shell.window !== 'mobile' && (
          <Button small className="flex-1" onClick={() => void toggleMainWindow()}>
            <PanelsTopLeft size={15} /> Open Courier
          </Button>
        )}
        <TurnButton />
      </div>
      <input
        ref={multiInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          if (dialogOpen) dialogOpen.current = false;
          const files = Array.from(event.target.files ?? []).map((file) => ({
            name: file.name,
            size: file.size,
            file,
          }));
          if (files.length === 1 && recipient.current) store.sendTo(files[0], recipient.current);
          else if (files.length > 0) store.dropFiles(files);
          event.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        hidden
        webkitdirectory=""
        multiple
        onChange={(event) => {
          if (dialogOpen) dialogOpen.current = false;
          const files = Array.from(event.target.files ?? []);
          if (files.length > 0) void store.sendFolder(files);
          event.target.value = '';
        }}
      />
    </div>
  );
}

function ExpandedView() {
  const { authUser } = useCourierStore();
  return authUser ? <QuickPanel /> : <SignedOutView />;
}

function DropView() {
  const { authUser } = useCourierStore();
  return (
    <div className="airmail relative overflow-hidden rounded-[18px] p-1.5">
      <div className="airmail airmail-run" />
      <div className="relative flex flex-col items-center gap-2 rounded-[13px] bg-[#0b1220] py-5 text-[#f4f7fc]">
        <Envelope width={60} open />
        <p className="font-semibold">{authUser ? 'Let go to pick who gets it' : 'Sign in first to send files'}</p>
      </div>
    </div>
  );
}

function ComposeView() {
  const store = useCourierStore();
  const [aiRenaming, setAiRenaming] = useState(false);
  const files = store.selectedFiles;
  if (files.length === 0) return null;
  const recipientCount = store.recipients.length;
  const singleRenameHint = files.length === 1 ? suggestBetterName(files[0].renamedTo ?? files[0].name) : null;
  const singleCompressHint =
    files.length === 1 && files[0].file ? evaluateCompression(files[0].name, files[0].size) : null;
  const batchSummary = files.length > 1 ? summarizeBatch(files) : null;
  const askAiRename = () => {
    if (files.length !== 1 || aiRenaming) return;
    setAiRenaming(true);
    void requestCloudRename(
      store.aiAssist,
      files[0].renamedTo ?? files[0].name,
      files[0].file?.type,
      files[0].file,
    )
      .then((res) => {
        if (res?.suggestedName) store.renameSelectedFile(0, res.suggestedName);
      })
      .finally(() => setAiRenaming(false));
  };
  const sendLabel =
    files.length === 1 && recipientCount <= 1
      ? 'Send'
      : recipientCount > 1 && files.length > 1
        ? `Send ${files.length} × ${recipientCount}`
        : recipientCount > 1
          ? `Send to ${recipientCount}`
          : `Send ${files.length} files`;
  return (
    <div className="space-y-3">
      {files.length === 1 ? (
        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <Envelope width={46} />
            <div className="min-w-0 flex-1 space-y-1">
              <input
                aria-label="Rename file before sending"
                value={files[0].renamedTo ?? files[0].name}
                onChange={(event) => store.renameSelectedFile(0, event.target.value)}
                className="w-full rounded-lg bg-raised px-2 py-1 text-[13px] font-semibold text-ink shadow-[inset_0_0_0_1px_var(--line)]"
              />
              <p className="text-[12px] text-ink-2">{formatBytes(files[0].size)}</p>
            </div>
          </div>
          {(singleRenameHint || singleCompressHint?.recommended || store.aiAssist) && (
            <div className="flex flex-wrap gap-1.5 pl-14">
              {singleRenameHint && (
                <button
                  type="button"
                  onClick={() => store.renameSelectedFile(0, singleRenameHint.suggestedName)}
                  title={singleRenameHint.reason}
                  className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-blue shadow-[inset_0_0_0_1px_var(--line)] hover:bg-hover"
                >
                  <Sparkles size={10} /> Rename to {singleRenameHint.suggestedName}
                </button>
              )}
              {store.aiAssist && (
                <button
                  type="button"
                  disabled={aiRenaming}
                  onClick={askAiRename}
                  title="Ask Hack Club AI to suggest a cleaner filename"
                  className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-blue shadow-[inset_0_0_0_1px_var(--line)] hover:bg-hover disabled:opacity-60"
                >
                  <Sparkles size={10} /> {aiRenaming ? 'Thinking…' : 'AI rename'}
                </button>
              )}
              {singleCompressHint?.recommended && (
                <button
                  type="button"
                  onClick={() => void store.compressSelectedFile(0)}
                  title={singleCompressHint.reason}
                  className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-ink shadow-[inset_0_0_0_1px_var(--line)] hover:bg-hover"
                >
                  Shrink (~{Math.round(singleCompressHint.estimatedSavedRatio * 100)}% smaller)
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[12px] text-ink-2">
            <span className="truncate">{batchSummary?.headline}</span>
            <button
              type="button"
              className="shrink-0 font-medium text-blue hover:underline"
              onClick={() => void store.zipBatch()}
            >
              Zip batch
            </button>
          </div>
          <div className="scroll-quiet max-h-24 space-y-1 overflow-y-auto pr-1">
            {files.map((f, idx) => (
              <div key={`${f.name}-${idx}`} className="flex items-center gap-1.5">
                <input
                  aria-label={`Rename ${f.name}`}
                  value={f.renamedTo ?? f.name}
                  onChange={(event) => store.renameSelectedFile(idx, event.target.value)}
                  className="min-w-0 flex-1 rounded-md bg-raised px-2 py-0.5 text-[12px] text-ink shadow-[inset_0_0_0_1px_var(--line)]"
                />
                <span className="num shrink-0 text-[11px] text-ink-2">{formatBytes(f.size)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => store.removeSelectedFile(idx)}
                  className="rounded p-0.5 text-ink-2 hover:bg-hover hover:text-ink"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {!!files[0].skipped && (
        <p className="text-[12px] text-ink-2">
          Courier sends one file at a time, so {files[0].skipped === 1 ? 'the other one was' : `${files[0].skipped} others were`}{' '}
          left out.
        </p>
      )}
      {store.connections.length > 0 ? (
        <PeopleRow
          asChoice
          fileName={files[0].renamedTo ?? files[0].name}
          selectedList={store.recipients}
          onPick={store.toggleRecipient}
        />
      ) : (
        <p className="text-ink-2">You have nobody to send to yet. Add someone in Courier first.</p>
      )}
      <div className="flex gap-2">
        <Button small className="flex-1" onClick={store.clearFile}>
          Cancel
        </Button>
        <Button small kind="primary" className="flex-1" disabled={recipientCount === 0} onClick={store.startSend}>
          {sendLabel}
        </Button>
      </div>
    </div>
  );
}

function TransferringView() {
  const store = useCourierStore();
  const transfer = store.activeTransfer;
  if (!transfer) return null;
  const percent = percentOf(transfer);
  const outgoing = transfer.direction === 'outgoing';
  const moving = transfer.state === 'transferring';
  const waiting =
    transfer.state === 'pending'
      ? transfer.route === 'offline'
        ? 'Sealing it for when they are back'
        : `Waiting for ${transfer.peer} to accept`
      : transfer.state === 'accepted'
        ? transfer.route === 'relay'
          ? 'No direct way through. Trying the relay'
          : 'Connecting'
        : null;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Stamp name={transfer.peer} size={38} />
        <FileSummary name={transfer.fileName} detail={`${outgoing ? 'To' : 'From'} ${transfer.peer}`} />
        {moving && <RouteTag route={transfer.route} />}
        <span className="flex items-baseline text-[26px] font-bold tracking-tight">
          <SlidingNumber value={percent} />
          <span className="text-[15px]">%</span>
        </span>
      </div>
      <AirmailProgress percent={percent} label={`${transfer.fileName} progress`} />
      <div className="flex items-center justify-between">
        <span className="num text-[13px] text-ink-2">
          {waiting ?? `${formatSpeed(transfer.speedBps ?? 0)}, ${formatEta(transfer.etaSeconds ?? null)}`}
        </span>
        <Button small kind="quiet" className="-mr-2" onClick={store.cancelTransfer}>
          <X size={15} /> Cancel
        </Button>
      </div>
    </div>
  );
}

function IncomingView() {
  const store = useCourierStore();
  const [inspecting, setInspecting] = useState(false);
  const item = store.incoming;
  const cloud = useCloudInspect(
    inspecting && Boolean(item),
    store.aiAssist,
    item?.fileName ?? '',
    item?.fileSize ?? 0,
    item?.mimeType,
  );
  if (!item) return null;
  const verdict = scanFileMetadata(item.fileName, item.fileSize, item.mimeType);
  const aiRisk = analyzeRisk(item.fileName, item.fileSize, item.mimeType);
  const summary = summarizeIncomingMetadata(item.fileName, item.fileSize, item.mimeType);
  const displayScore = cloud.riskScore ?? aiRisk.riskScore;
  const blocked = shouldBlockIncoming(verdict, store.firewallPolicy);
  return (
    <div className="space-y-3">
      <BorderBeam size="md" borderRadius={16} colorVariant="sunset" duration={2.4}>
        <div className="flex items-center gap-3 rounded-2xl bg-raised p-3">
          <Stamp name={item.from} size={42} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] text-ink-2">{item.from} {item.waiting ? 'left you this' : 'is sending'}</span>
            <span className="block truncate font-semibold">{item.fileName}</span>
            <span className="flex items-center gap-1.5 text-[12px] text-ink-2">
              <span>{formatBytes(item.fileSize)}</span>
              {verdict.level === 'safe' ? (
                <span className="inline-flex items-center gap-0.5 text-ok">
                  <ShieldCheck size={12} /> Safe
                </span>
              ) : (
                <span className={cn('inline-flex items-center gap-0.5 font-medium', blocked ? 'text-red' : 'text-ink')}>
                  <ShieldAlert size={12} /> {blocked ? 'Blocked' : `Risk ${displayScore}`}
                </span>
              )}
            </span>
          </span>
        </div>
      </BorderBeam>
      {inspecting && (
        <div className="rounded-xl bg-raised p-2.5 text-[12px] text-ink-2 shadow-[inset_0_0_0_1px_var(--line)]">
          <p className="font-semibold text-ink">
            {cloud.summary ?? summary.headline}
            {cloud.model && (
              <span className="ml-1.5 rounded-full bg-hover px-1.5 py-0.5 text-[10px] font-medium text-ink-2">
                AI
              </span>
            )}
          </p>
          <p className="mt-0.5">{cloud.explanation ?? aiRisk.explanation}</p>
          {cloud.loading && <p className="mt-0.5">Checking with server AI…</p>}
          {summary.details.map((d, i) => (
            <p key={`d-${i}`} className="mt-0.5">{d}</p>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Button small kind="quiet" onClick={() => setInspecting((v) => !v)}>
          {inspecting ? 'Hide' : 'Inspect'}
        </Button>
        <Button small className="flex-1" onClick={() => store.declineIncoming()}>
          Decline
        </Button>
        <Button small kind="primary" className="flex-1" disabled={blocked} onClick={() => store.acceptIncoming()}>
          {blocked ? 'Blocked' : 'Accept'}
        </Button>
      </div>
    </div>
  );
}

function DeliveredView() {
  const store = useCourierStore();
  const shell = useShell();
  const transfer = store.settledTransfer;
  if (!transfer) return null;
  const incoming = transfer.direction === 'incoming';
  const held = isHeld(transfer);
  return (
    <div className="flex items-center gap-4">
      <span className="relative text-ok">
        <Postmark word={held ? 'ON HOLD' : incoming ? 'RECEIVED' : 'DELIVERED'} size={76} />
        <span className="absolute -bottom-1 left-13">
          <VerdictMark tone="good" size={28} />
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{transfer.fileName}</p>
        {held ? (
          <p className="text-[13px] text-ink-2">
            {transfer.peer} gets it when they are back, until {formatDay(transfer.heldUntil!)}.
          </p>
        ) : (
          <p className="truncate text-[13px] text-ink-2">
            {incoming ? 'From' : 'To'} {transfer.peer}
          </p>
        )}
        {transfer.path &&
          (shell.os === 'android' ? (
            <Button small kind="quiet" className="-ml-3 mt-0.5" onClick={() => void openFileLocation(transfer.path!)}>
              <FolderOpen size={15} /> Open Downloads
            </Button>
          ) : (
            <Button small kind="quiet" className="-ml-3 mt-0.5" onClick={() => void openFileLocation(transfer.path!)}>
              <FolderOpen size={15} /> Show file
            </Button>
          ))}
      </div>
    </div>
  );
}

function NoticeView() {
  const { notice, setPillMode } = useCourierStore();
  const reduceMotion = useReducedMotionConfig();
  if (!notice) return null;
  return (
    <div role="alert" className="space-y-3">
      <motion.div
        className="flex items-start gap-3"
        animate={reduceMotion ? undefined : { x: [0, -10, 9, -7, 5, -2, 0] }}
        transition={{ duration: 0.5, delay: 0.12 }}
      >
        <VerdictMark tone="bad" size={38} />
        <div className="min-w-0">
          <p className="font-semibold text-red">{notice.title}</p>
          <p className="mt-0.5 text-ink-2">{notice.detail}</p>
        </div>
      </motion.div>
      <Button small className="w-full" onClick={() => setPillMode('idle')}>
        Close
      </Button>
    </div>
  );
}

export const VIEWS: Record<Exclude<PillMode, 'idle'>, () => ReactNode> = {
  expanded: ExpandedView,
  drop: DropView,
  compose: ComposeView,
  transferring: TransferringView,
  incoming: IncomingView,
  delivered: DeliveredView,
  notice: NoticeView,
};
