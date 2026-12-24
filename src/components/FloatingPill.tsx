import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowUpRight,
  Check,
  FileUp,
  Inbox,
  LoaderCircle,
  PanelRightOpen,
  Send,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatBytes, formatEta, formatSpeed } from '../lib/format';
import {
  listenNativeFileDrop,
  readBrowserDrop,
  resizePillWindow,
  startWindowDrag,
  toggleMainWindow,
} from '../lib/platform';
import { useCourierStore, type PillMode } from '../state/courier-store';
import { CourierMark } from './CourierMark';

const PILL_SIZES: Record<PillMode, { width: number; height: number }> = {
  idle: { width: 320, height: 76 },
  expanded: { width: 372, height: 448 },
  drop: { width: 372, height: 250 },
  compose: { width: 372, height: 360 },
  transferring: { width: 372, height: 228 },
  incoming: { width: 372, height: 268 },
  delivered: { width: 372, height: 188 },
};

function progressOf(bytes: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.round((bytes / total) * 100));
}

export function FloatingPill({ framed = false }: { framed?: boolean }) {
  const store = useCourierStore();
  const reduceMotion = useReducedMotion();
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const modeRef = useRef<PillMode>('idle');
  const shellRef = useRef<HTMLDivElement>(null);
  const [measuredHeight, setMeasuredHeight] = useState(PILL_SIZES.idle.height);
  const mode = store.dragActive ? 'drop' : store.pillMode;
  modeRef.current = mode;
  const [panelOpen, setPanelOpen] = useState(mode !== 'idle');
  const [renderedMode, setRenderedMode] = useState<PillMode | null>(mode !== 'idle' ? mode : null);
  const [bodyOpen, setBodyOpen] = useState(mode !== 'idle');
  const size = {
    ...PILL_SIZES[mode !== 'idle' ? mode : panelOpen ? 'expanded' : 'idle'],
    height: measuredHeight,
  };
  const onlineCount = store.connections.filter((person) => person.online).length;

  useEffect(() => {
    if (mode !== 'idle') {
      setPanelOpen(true);
      setRenderedMode(mode);
      if (reduceMotion) {
        setBodyOpen(true);
        return undefined;
      }
      const raf = window.requestAnimationFrame(() => {
        setBodyOpen(true);
      });
      return () => window.cancelAnimationFrame(raf);
    }
    setBodyOpen(false);
    if (reduceMotion) {
      setRenderedMode(null);
      setPanelOpen(false);
    }
    return undefined;
  }, [mode, reduceMotion]);

  useLayoutEffect(() => {
    const node = shellRef.current;
    if (!node) return;
    const update = () => {
      const next = Math.max(56, Math.ceil(node.getBoundingClientRect().height));
      setMeasuredHeight((current) => (current === next ? current : next));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [renderedMode, bodyOpen, panelOpen, mode]);

  useEffect(() => {
    void resizePillWindow(size.width, size.height);
  }, [size.height, size.width]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenNativeFileDrop(
      (files) => {
        const file = files[0];
        if (file) store.dropFile(file);
      },
      (hovering) => store.setDragActive(hovering),
    ).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [store.dropFile, store.setDragActive]);

  const headline = useMemo(() => {
    const labelMode = mode !== 'idle' ? mode : renderedMode;
    if (labelMode === 'drop') return 'Drop to send';
    if (labelMode === 'incoming') return 'Incoming file';
    if (labelMode === 'transferring') return 'Sending';
    if (labelMode === 'delivered') return 'Delivered';
    if (labelMode === 'compose') return 'Choose a person';
    return 'Courier';
  }, [mode, renderedMode]);

  const openExpanded = () => {
    if (store.pillMode !== 'idle' && store.pillMode !== 'incoming') {
      store.setPillMode(store.incoming ? 'incoming' : 'idle');
      return;
    }
    if (store.incoming) {
      store.setPillMode(store.pillMode === 'incoming' ? 'idle' : 'incoming');
      return;
    }
    store.setPillMode(store.pillMode === 'idle' ? 'expanded' : 'idle');
  };

  const activeBodyMode = mode !== 'idle' ? mode : renderedMode;

  return (
    <div
      data-testid="floating-pill"
      className="relative mx-auto"
      style={{ width: framed ? '100%' : size.width, maxWidth: size.width }}
      onDragOver={(event) => {
        event.preventDefault();
        store.setDragActive(true);
        store.setPillMode('drop');
      }}
      onDragLeave={() => {
        store.setDragActive(false);
        if (store.pillMode === 'drop') store.setPillMode('idle');
      }}
      onDrop={(event) => {
        event.preventDefault();
        const files = readBrowserDrop(event);
        if (files[0]) store.dropFile(files[0]);
      }}
    >
      <div
        ref={shellRef}
        className={`pill-shell relative ${panelOpen || mode !== 'idle' ? 'is-panel' : ''} ${
          mode === 'drop' ? 'drop-target' : ''
        }`}
      >
        <div
          className="flex items-center gap-3 px-3.5 py-2.5"
          onPointerDown={(event) => {
            dragOrigin.current = { x: event.clientX, y: event.clientY };
            dragged.current = false;
          }}
          onPointerMove={(event) => {
            if (!dragOrigin.current || dragged.current) return;
            const dx = event.clientX - dragOrigin.current.x;
            const dy = event.clientY - dragOrigin.current.y;
            if (Math.hypot(dx, dy) > 5) {
              dragged.current = true;
              void startWindowDrag();
            }
          }}
        >
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
            onClick={() => {
              if (dragged.current) return;
              openExpanded();
            }}
            aria-label="Toggle Courier pill"
          >
            <CourierMark size={30} />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--mint)] status-orb" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold tracking-tight">{headline}</span>
              <span className="block truncate text-[11px] text-[var(--text-muted)]">
                {mode === 'idle' && !renderedMode
                  ? `${onlineCount} online · drop a file`
                  : 'Courier is ready'}
              </span>
            </span>
          </button>
          {store.incoming && (
            <span className="rounded-full bg-[var(--mint)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--mint)]">
              1 new
            </span>
          )}
        </div>

        <div
          className={`pill-body ${bodyOpen ? 'is-open' : ''}`}
          onTransitionEnd={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.propertyName === 'grid-template-rows' && !bodyOpen && modeRef.current === 'idle') {
              setRenderedMode(null);
              setPanelOpen(false);
            }
          }}
        >
          <div className="pill-body-inner">
            {activeBodyMode && (
              <div className="px-3.5 pb-3.5">
                <PillPanel mode={activeBodyMode} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function PillPanel({ mode }: { mode: PillMode }) {
  const store = useCourierStore();
  const reduceMotion = useReducedMotion();
  const transfer = store.activeTransfer;
  const percent = transfer ? progressOf(transfer.bytesTransferred, transfer.fileSize) : 0;
  const speed = transfer ? transfer.fileSize / 8 : 0;
  const eta = transfer && speed > 0 ? (transfer.fileSize - transfer.bytesTransferred) / speed : null;

  return (
    <>
      {mode === 'expanded' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Connections</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 text-[var(--mint)]"
              onClick={() => void toggleMainWindow()}
            >
              Open Courier <PanelRightOpen size={13} />
            </button>
          </div>
          <div className="space-y-1.5">
            {store.connections.map((person, index) => (
              <motion.button
                key={person.id}
                type="button"
                initial={reduceMotion ? false : { opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: index * 0.05 }}
                whileHover={reduceMotion ? undefined : { x: 2 }}
                whileTap={reduceMotion ? undefined : { scale: 0.98 }}
                className="flex w-full cursor-pointer items-center justify-between rounded-2xl border border-[var(--line)] px-3 py-2 text-left hover:bg-[var(--nav-hover)]"
                onClick={() => {
                  store.setRecipient(person.username);
                  store.setPillMode(store.selectedFile ? 'compose' : 'expanded');
                }}
              >
                <span className="text-sm">{person.username}</span>
                <span className={`text-[11px] ${person.online ? 'text-[var(--mint)]' : 'text-[var(--text-muted)]'}`}>
                  {person.online ? 'Online' : 'Offline'}
                </span>
              </motion.button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-[var(--line)] px-2 py-2 text-[11px]"
              onClick={store.simulateIncoming}
            >
              <Inbox size={13} />
              Incoming
            </button>
            <button
              type="button"
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl border border-[var(--line)] px-2 py-2 text-[11px]"
              onClick={() =>
                store.dropFile({ name: 'harbor-notes.pdf', size: 2_480_000 })
              }
            >
              <FileUp size={13} />
              Sample file
            </button>
          </div>
        </div>
      )}

      {mode === 'drop' && (
        <div className="rounded-[22px] border border-dashed border-[var(--brass)]/50 px-4 py-8 text-center">
          <FileUp className="mx-auto mb-2 text-[var(--brass)]" />
          <p className="text-sm font-medium">Release to attach the file</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">Courier will ask who should receive it.</p>
        </div>
      )}

      {mode === 'compose' && store.selectedFile && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[var(--line)] px-3 py-2">
            <p className="truncate text-sm font-medium">{store.selectedFile.name}</p>
            <p className="text-xs text-[var(--text-muted)]">{formatBytes(store.selectedFile.size)}</p>
          </div>
          <div className="space-y-1.5">
            {store.connections.map((person) => (
              <button
                key={person.id}
                type="button"
                onClick={() => store.setRecipient(person.username)}
                className={`flex w-full items-center justify-between rounded-2xl px-3 py-2 text-sm ${
                  store.recipient === person.username
                    ? 'bg-[var(--brass)]/15 text-[var(--text)]'
                    : 'border border-[var(--line)]'
                }`}
              >
                {person.username}
                {store.recipient === person.username && <Check size={14} />}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="flex-1 rounded-2xl border border-[var(--line)] px-3 py-2 text-sm"
              onClick={store.clearFile}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!store.recipient}
              className="flex flex-1 items-center justify-center gap-1 rounded-2xl bg-[var(--brass)] px-3 py-2 text-sm font-semibold text-[#062016] disabled:opacity-40"
              onClick={store.startSend}
            >
              Send <Send size={14} />
            </button>
          </div>
        </div>
      )}

      {mode === 'incoming' && store.incoming && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[var(--line)] px-3 py-3">
            <p className="text-xs text-[var(--text-muted)]">{store.incoming.from} wants to send</p>
            <p className="mt-1 text-sm font-medium">{store.incoming.fileName}</p>
            <p className="text-xs text-[var(--text-muted)]">{formatBytes(store.incoming.fileSize)}</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="flex-1 rounded-2xl border border-[var(--line)] px-3 py-2 text-sm"
              onClick={() => store.declineIncoming()}
            >
              Decline
            </button>
            <button
              type="button"
              className="flex-1 rounded-2xl bg-[var(--mint)] px-3 py-2 text-sm font-semibold text-[#062016]"
              onClick={() => store.acceptIncoming()}
            >
              Accept
            </button>
          </div>
        </div>
      )}

      {mode === 'transferring' && transfer && (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="shimmer-text font-medium">{transfer.fileName}</span>
            <span>{percent}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-white/10">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[var(--brass)] to-[var(--mint)]"
              animate={{ width: `${percent}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <LoaderCircle size={12} className="animate-spin" />
              {formatSpeed(speed)} · {formatEta(eta)}
            </span>
            <button type="button" className="inline-flex items-center gap-1" onClick={store.cancelTransfer}>
              Cancel <X size={12} />
            </button>
          </div>
        </div>
      )}

      {mode === 'delivered' && (
        <div className="space-y-3 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[var(--mint)]/15 text-[var(--mint)]">
            <Check />
          </div>
          <p className="text-sm font-medium">File delivered</p>
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-[var(--brass)]"
            onClick={() => store.setPillMode('idle')}
          >
            Done <ArrowUpRight size={12} />
          </button>
        </div>
      )}
    </>
  );
}
