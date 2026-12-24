import { AnimatePresence, motion, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { ConnectionPerson, TransferItem } from '../lib/demo';
import {
  flightPath,
  homeSpot,
  isNarrow,
  pathData,
  pointOn,
  spotsFor,
  type FlightPath,
  type Point,
} from '../lib/flight';
import { pickFile } from '../lib/useFileDrag';
import { useCourierStore } from '../state/courier-store';
import { Envelope, OnlineDot, Postmark, Stamp, useFilePicker } from './ui';

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 820, height: 420 });
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width, height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, ...size };
}

/** The envelope in the air. Its place on the curve is the real progress. */
function Flight({ path, transfer }: { path: FlightPath; transfer: TransferItem }) {
  const incoming = transfer.direction === 'incoming';
  const fraction = transfer.fileSize > 0 ? transfer.bytesTransferred / transfer.fileSize : 0;
  const progress = useSpring(0, { stiffness: 90, damping: 22 });
  useEffect(() => {
    progress.set(fraction);
  }, [fraction, progress]);
  const place = useTransform(progress, (value) => pointOn(path, incoming ? 1 - value : value));
  const x = useTransform(place, (p) => p.x);
  const y = useTransform(place, (p) => p.y);
  const rotate = useTransform(place, (p) => p.angle * 0.6);

  return (
    <motion.g style={{ x, y, rotate }} exit={{ opacity: 0 }} data-testid="flight">
      <g transform="translate(-24 -16)" className="stamp-shadow">
        <Envelope width={48} />
      </g>
    </motion.g>
  );
}

function PersonSpot({
  person,
  at,
  aimed,
  marked,
  onAim,
  onChoose,
  onDropFile,
}: {
  person: ConnectionPerson;
  at: Point;
  aimed: boolean;
  marked: boolean;
  onAim: (aimed: boolean) => void;
  onChoose: () => void;
  onDropFile: (event: React.DragEvent) => void;
}) {
  const { dragActive } = useCourierStore();
  const reduceMotion = useReducedMotion();
  const size = 54;
  return (
    <motion.button
      type="button"
      aria-label={`${person.username}, ${person.online ? 'online' : 'offline'}. Choose a file`}
      className="absolute flex w-32 flex-col items-center rounded-2xl text-ink"
      style={{ left: at.x - 64, top: at.y - 34 }}
      initial={reduceMotion ? false : { opacity: 0, scale: 0.7 }}
      animate={{
        opacity: 1,
        scale: aimed ? 1.16 : dragActive ? 1.05 : 1,
        rotate: aimed && !reduceMotion ? -4 : 0,
      }}
      whileTap={{ scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 420, damping: 24 }}
      onHoverStart={() => onAim(true)}
      onHoverEnd={() => onAim(false)}
      onFocus={() => onAim(true)}
      onBlur={() => onAim(false)}
      onClick={onChoose}
      onDragEnter={() => onAim(true)}
      onDragOver={(event) => {
        event.preventDefault();
        onAim(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onAim(false);
      }}
      onDrop={onDropFile}
    >
      <span className="pointer-events-none relative">
        <Stamp name={person.username} size={size} dimmed={!person.online} />
        {marked && (
          <span className="absolute -left-3 -top-3 text-ink">
            <Postmark word="DELIVERED" size={80} />
          </span>
        )}
      </span>
      <span className="pointer-events-none mt-1 flex max-w-full items-center gap-1.5 rounded-md bg-sheet/85 px-1.5 text-[13px] font-semibold">
        <OnlineDot online={person.online} />
        <span className="truncate">{person.username}</span>
      </span>
    </motion.button>
  );
}

/** Your people, and the route a file takes to reach them. */
export function FlightMap() {
  const store = useCourierStore();
  const { ref, width, height } = useSize();
  const [aimedAt, setAimedAt] = useState<string | null>(null);
  const chosen = useRef<string | null>(null);
  const picker = useFilePicker((file) => {
    if (chosen.current) store.sendTo(file, chosen.current);
  });

  const home = homeSpot(width, height);
  const active = store.activeTransfer;
  const spots = spotsFor(width);
  // Whoever is in a transfer, then whoever is online, gets a place first.
  const people = [...store.connections]
    .sort((a, b) => {
      const rank = (p: ConnectionPerson) => (p.username === active?.peer ? 0 : p.online ? 1 : 2);
      return rank(a) - rank(b);
    })
    .slice(0, spots.length)
    .sort((a, b) => store.connections.indexOf(a) - store.connections.indexOf(b));
  const more = store.connections.length - people.length;
  const delivered = store.pillMode === 'delivered' ? store.transfers[0] : null;

  return (
    <div ref={ref} className="absolute inset-0" data-testid="flight-map">
      <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        {people.map((person, index) => {
          const to = { x: spots[index].x * width, y: spots[index].y * height };
          const path = flightPath(home, to);
          const flying = active?.peer === person.username;
          const lit = flying || aimedAt === person.id;
          const d = pathData(path);
          return (
            <g key={person.id}>
              {lit ? (
                <>
                  <path d={d} fill="none" stroke="var(--sheet)" strokeWidth="7" strokeLinecap="round" />
                  <path className="flow" d={d} fill="none" stroke="var(--edge-red)" strokeWidth="3" strokeDasharray="7 17" />
                  <path
                    className="flow"
                    d={d}
                    fill="none"
                    stroke="var(--edge-blue)"
                    strokeWidth="3"
                    strokeDasharray="0 12 7 5"
                  />
                </>
              ) : (
                <path
                  d={d}
                  fill="none"
                  stroke="var(--ink)"
                  strokeOpacity={person.online ? 0.42 : 0.2}
                  strokeWidth="1.5"
                  strokeDasharray="2 7"
                  strokeLinecap="round"
                />
              )}
              <AnimatePresence>
                {flying && active && <Flight key={active.id} path={path} transfer={active} />}
              </AnimatePresence>
            </g>
          );
        })}
      </svg>

      <div
        className="absolute flex w-24 flex-col items-center"
        style={{ left: home.x - 48, top: home.y - 26 }}
      >
        <span className="relative flex h-13 w-13 items-center justify-center rounded-full bg-ink text-sheet">
          <span className="signal absolute inset-0 rounded-full bg-ink" />
          <span className="relative text-[13px] font-semibold">You</span>
        </span>
      </div>

      {people.map((person, index) => (
        <PersonSpot
          key={person.id}
          person={person}
          at={{ x: spots[index].x * width, y: spots[index].y * height }}
          aimed={aimedAt === person.id}
          marked={delivered?.direction === 'outgoing' && delivered.peer === person.username}
          onAim={(aimed) => setAimedAt((current) => (aimed ? person.id : current === person.id ? null : current))}
          onChoose={() => {
            chosen.current = person.username;
            picker.open();
          }}
          onDropFile={(event) => {
            const file = pickFile(event);
            setAimedAt(null);
            if (!file) return;
            // Claimed here, so the window-wide handler must not stage it too.
            event.preventDefault();
            event.stopPropagation();
            store.sendTo(file, person.username);
          }}
        />
      ))}

      {more > 0 && (
        <button
          type="button"
          onClick={() => store.setScreen('Connections')}
          className={cn(
            'absolute right-4 rounded-lg bg-sheet/85 px-2 py-1 text-[13px] font-medium text-ink-2 hover:text-ink',
            isNarrow(width) ? 'top-2' : 'bottom-3',
          )}
        >
          {more} more
        </button>
      )}
      {picker.element}
    </div>
  );
}
