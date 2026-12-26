import { BorderBeam } from 'border-beam';
import { motion, useReducedMotionConfig } from 'motion/react';
import { FolderOpen, PanelsTopLeft, RotateCw, X } from 'lucide-react';
import { createContext, useContext, useRef, type MutableRefObject, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import type { ConnectionPerson } from '../../lib/model';
import { formatBytes, formatDay, formatEta, formatSpeed } from '../../lib/format';
import { isTauriRuntime, liftPill, openFileLocation, toggleMainWindow } from '../../lib/platform';
import { useShell } from '../../lib/useShell';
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
  useFilePicker,
  VerdictMark,
} from '../ui';

/** Online first, so the people you can reach right now are under the pointer. */
function byPresence(people: ConnectionPerson[]): ConnectionPerson[] {
  return [...people].sort((a, b) => Number(b.online) - Number(a.online));
}

function PeopleRow({
  selected,
  onPick,
  asChoice = false,
}: {
  selected?: string | null;
  onPick: (username: string) => void;
  asChoice?: boolean;
}) {
  const { connections } = useCourierStore();
  const reduceMotion = useReducedMotionConfig();
  return (
    <div
      role={asChoice ? 'radiogroup' : undefined}
      aria-label={asChoice ? 'Recipient' : undefined}
      className="scroll-quiet -mx-4 flex gap-0.5 overflow-x-auto px-4 pb-1 pt-1.5"
    >
      {byPresence(connections).map((person, index) => {
        const chosen = selected === person.username;
        return (
          <motion.button
            key={person.id}
            type="button"
            role={asChoice ? 'radio' : undefined}
            aria-checked={asChoice ? chosen : undefined}
            aria-label={`${person.username}, ${person.online ? 'online' : 'offline'}`}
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
              <OnlineDot online={person.online} className="h-1.5 w-1.5" />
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
  const picker = useFilePicker((file) => {
    if (dialogOpen) dialogOpen.current = false;
    if (recipient.current) store.sendTo(file, recipient.current);
    else store.dropFile(file);
  });
  const choose = (username: string | null) => {
    recipient.current = username;
    if (dialogOpen) dialogOpen.current = true;
    picker.open();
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
          Choose file
        </Button>
        {isTauriRuntime() && shell.window !== 'mobile' && (
          <Button small className="flex-1" onClick={() => void toggleMainWindow()}>
            <PanelsTopLeft size={15} /> Open Courier
          </Button>
        )}
        <TurnButton />
      </div>
      {picker.element}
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
  const file = store.selectedFile;
  if (!file) return null;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Envelope width={46} />
        <FileSummary name={file.name} detail={formatBytes(file.size)} />
      </div>
      {!!file.skipped && (
        <p className="text-[13px] text-ink-2">
          Courier sends one file at a time, so {file.skipped === 1 ? 'the other one was' : `${file.skipped} others were`}{' '}
          left out.
        </p>
      )}
      {store.connections.length > 0 ? (
        <PeopleRow asChoice selected={store.recipient} onPick={store.setRecipient} />
      ) : (
        <p className="text-ink-2">You have nobody to send to yet. Add someone in Courier first.</p>
      )}
      <div className="flex gap-2">
        <Button small className="flex-1" onClick={store.clearFile}>
          Cancel
        </Button>
        <Button small kind="primary" className="flex-1" disabled={!store.recipient} onClick={store.startSend}>
          Send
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
  const item = store.incoming;
  if (!item) return null;
  return (
    <div className="space-y-3">
      <BorderBeam size="md" borderRadius={16} colorVariant="sunset" duration={2.4}>
        <div className="flex items-center gap-3 rounded-2xl bg-raised p-3">
          <Stamp name={item.from} size={42} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] text-ink-2">{item.from} {item.waiting ? 'left you this' : 'is sending'}</span>
            <span className="block truncate font-semibold">{item.fileName}</span>
            <span className="block text-[13px] text-ink-2">{formatBytes(item.fileSize)}</span>
          </span>
        </div>
      </BorderBeam>
      <div className="flex gap-2">
        <Button small className="flex-1" onClick={() => store.declineIncoming()}>
          Decline
        </Button>
        <Button small kind="primary" className="flex-1" onClick={() => store.acceptIncoming()}>
          Accept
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
            <p className="mt-0.5 text-[12px] text-ink-2">Saved to Downloads</p>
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
