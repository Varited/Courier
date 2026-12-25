import { AnimatePresence, motion, useReducedMotionConfig, useSpring, useTransform } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { ConnectionPerson, TransferItem } from '../lib/model';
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
import {
  clampToEdge,
  CONTINENTS,
  distanceKm,
  formatDistance,
  projectCamera,
} from '../lib/worldMap';
import { pickFile } from '../lib/useFileDrag';
import { isHeld, useCourierStore } from '../state/courier-store';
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

/** A send that broke off: the envelope drops out of the sky where it was. */
function Fall({ path, at }: { path: FlightPath; at: number }) {
  const reduceMotion = useReducedMotionConfig();
  const spot = pointOn(path, at);
  if (reduceMotion) return null;
  return (
    <motion.g
      initial={{ x: spot.x, y: spot.y, rotate: 0, opacity: 1 }}
      animate={{ x: spot.x + 46, y: [spot.y, spot.y - 22, spot.y + 190], rotate: 250, opacity: [1, 1, 0] }}
      transition={{ duration: 1.05, times: [0, 0.22, 1], ease: ['easeOut', 'easeIn'] }}
    >
      <g transform="translate(-24 -16)">
        <Envelope width={48} />
      </g>
    </motion.g>
  );
}

/** How a flight ended: the whole route in green, or red shrinking back to its start. */
function Outcome({ good, transfer, path }: { good: boolean; transfer: TransferItem; path: FlightPath }) {
  const incoming = transfer.direction === 'incoming';
  const flown = transfer.bytesTransferred / transfer.fileSize;
  const stretch = (length: number) => ({ pathLength: length, pathOffset: incoming ? 1 - length : 0 });
  const drawing = { duration: good ? 0.6 : 1.4, ease: 'easeOut' as const };
  return (
    <>
      <motion.path
        d={pathData(path)}
        fill="none"
        stroke={good ? 'var(--ok)' : 'var(--red)'}
        strokeWidth="4"
        strokeLinecap="round"
        initial={{ ...stretch(good ? 0 : flown), opacity: 1 }}
        animate={{ ...stretch(good ? 1 : 0), opacity: [1, 1, 0] }}
        transition={{
          pathLength: drawing,
          pathOffset: drawing,
          opacity: { duration: 3, times: [0, 0.7, 1] },
        }}
      />
      {!good && <Fall path={path} at={incoming ? 1 - flown : flown} />}
    </>
  );
}

function PersonSpot({
  person,
  at,
  aimed,
  marked,
  distanceLabel,
  onAim,
  onChoose,
  onDropFile,
}: {
  person: ConnectionPerson;
  at: Point;
  aimed: boolean;
  marked: boolean;
  distanceLabel?: string;
  onAim: (aimed: boolean) => void;
  onChoose: () => void;
  onDropFile: (event: React.DragEvent) => void;
}) {
  const { dragActive } = useCourierStore();
  const reduceMotion = useReducedMotionConfig();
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
          <span className="absolute -left-3 -top-3 text-ok">
            <Postmark word="DELIVERED" size={80} />
          </span>
        )}
      </span>
      <span className="pointer-events-none mt-1 flex max-w-full items-center gap-1.5 rounded-md bg-sheet/85 px-1.5 text-[13px] font-semibold">
        <OnlineDot online={person.online} />
        <span className="truncate">{person.username}</span>
      </span>
      {(person.location?.label || distanceLabel) && (
        <span className="pointer-events-none mt-0.5 max-w-full truncate rounded-md bg-sheet/80 px-1.5 text-[11px] font-medium text-ink-2">
          {[person.location?.label, distanceLabel].filter(Boolean).join(' · ')}
        </span>
      )}
    </motion.button>
  );
}

const isInsideViewport = (pt: Point, width: number, height: number, pad = 34) =>
  pt.x >= pad && pt.x <= width - pad && pt.y >= pad && pt.y <= height - pad;

/** Your people, accurately placed on a world map with cardinal edge arrows when off-screen. */
export function FlightMap() {
  const store = useCourierStore();
  const { ref, width, height } = useSize();
  const [aimedAt, setAimedAt] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'world' | 'near'>('world');
  const [focusedPeerId, setFocusedPeerId] = useState<string | null>(null);
  const chosen = useRef<string | null>(null);
  const picker = useFilePicker((file) => {
    if (chosen.current) store.sendTo(file, chosen.current);
  });

  const focusedPeer = focusedPeerId
    ? store.connections.find((p) => p.id === focusedPeerId && p.location) ?? null
    : null;

  const hasGeo = Boolean(store.myLocation || store.connections.some((p) => p.location));
  const zoom = viewMode === 'near' ? 2.8 : 1.05;
  const center = focusedPeer?.location
    ? { lat: focusedPeer.location.lat, lon: focusedPeer.location.lon }
    : viewMode === 'near' && store.myLocation
      ? { lat: store.myLocation.lat, lon: store.myLocation.lon }
      : { lat: 20, lon: 12 };

  const project = (lat: number, lon: number) => projectCamera(lat, lon, center, zoom, width, height);

  const home = store.myLocation
    ? project(store.myLocation.lat, store.myLocation.lon)
    : homeSpot(width, height);
  const active = store.activeTransfer;
  const spots = spotsFor(width);
  // Whoever is in a transfer, then whoever is online, gets a place first.
  const people = [...store.connections]
    .sort((a, b) => {
      const rank = (p: ConnectionPerson) => (p.username === active?.peer ? 0 : p.online ? 1 : 2);
      return rank(a) - rank(b);
    })
    .slice(0, Math.max(spots.length, store.connections.filter((p) => p.location).length))
    .sort((a, b) => store.connections.indexOf(a) - store.connections.indexOf(b));
  const positionFor = (person: ConnectionPerson, index: number): Point =>
    person.location
      ? project(person.location.lat, person.location.lon)
      : { x: spots[index % spots.length].x * width, y: spots[index % spots.length].y * height };

  const more = store.connections.length - people.length;
  const { verdict } = store;
  const judged = verdict && store.transfers.find((item) => item.id === verdict.transferId);
  const delivered = judged && verdict?.tone === 'good' && !isHeld(judged) ? judged : null;

  const continentPaths = CONTINENTS.map((ring) =>
    ring
      .map(([lon, lat], i) => {
        const pt = project(lat, lon);
        return `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
      })
      .join(' ') + ' Z',
  );

  const homeOffscreen = hasGeo && !isInsideViewport(home, width, height);
  const homeEdge = homeOffscreen ? clampToEdge(home, width, height, 48) : null;

  return (
    <div ref={ref} className="absolute inset-0 overflow-hidden" data-testid="flight-map">
      <svg className="absolute inset-0 h-full w-full overflow-hidden" aria-hidden="true">
        {/* Accurate simplified world map & graticule */}
        <g>
          <g stroke="var(--sky-line)" strokeOpacity="0.14" strokeWidth="1" fill="none">
            {[-45, -15, 0, 15, 45, 70].map((lat) => {
              const left = project(lat, center.lon - 179.9);
              const right = project(lat, center.lon + 179.9);
              return (
                <line
                  key={`lat-${lat}`}
                  x1={0}
                  y1={left.y}
                  x2={width}
                  y2={right.y}
                  strokeDasharray={lat === 0 ? '4 4' : undefined}
                />
              );
            })}
            {[-150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150].map((lon) => {
              const top = project(85, lon);
              return <line key={`lon-${lon}`} x1={top.x} y1={0} x2={top.x} y2={height} />;
            })}
          </g>
          <g
            fill="var(--sky-line)"
            fillOpacity="0.13"
            stroke="var(--sky-line)"
            strokeOpacity="0.34"
            strokeWidth="1.1"
            strokeLinejoin="round"
          >
            {continentPaths.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>
        </g>

        {people.map((person, index) => {
          const to = positionFor(person, index);
          const path = flightPath(home, to);
          const flying = active?.peer === person.username;
          const lit = flying || aimedAt === person.id;
          const d = pathData(path);
          const outcome = !flying && judged?.peer === person.username ? verdict : null;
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
              {outcome && judged && (
                <Outcome key={outcome.id} good={outcome.tone === 'good'} transfer={judged} path={path} />
              )}
              <AnimatePresence>
                {flying && active && <Flight key={active.id} path={path} transfer={active} />}
              </AnimatePresence>
            </g>
          );
        })}
      </svg>

      {/* "You" marker on map (or cardinal edge button if panned away) */}
      {!homeOffscreen ? (
        <div
          className="absolute flex w-28 flex-col items-center"
          style={{ left: home.x - 56, top: home.y - 26 }}
          title={store.myLocation?.label}
        >
          <span className="relative flex h-13 w-13 items-center justify-center rounded-full bg-ink text-sheet shadow-md">
            <span className="signal absolute inset-0 rounded-full bg-ink" />
            <span className="relative text-[13px] font-semibold">You</span>
          </span>
          {store.myLocation?.label && (
            <span className="mt-1 max-w-full truncate rounded-md bg-sheet/85 px-1.5 text-[11px] font-medium text-ink-2">
              {store.myLocation.label}
            </span>
          )}
        </div>
      ) : (
        homeEdge && (
          <button
            type="button"
            onClick={() => setFocusedPeerId(null)}
            className="absolute z-10 flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-[12px] font-semibold text-sheet shadow-lg transition-transform hover:scale-105"
            style={{ left: homeEdge.x, top: homeEdge.y, transform: 'translate(-50%, -50%)' }}
            aria-label="Center map back on your location"
          >
            <span aria-hidden="true">{homeEdge.arrow}</span>
            <span>You</span>
          </button>
        )
      )}

      {/* Connections on map, or hovering cardinal edge buttons when off-screen */}
      {people.map((person, index) => {
        const at = positionFor(person, index);
        const distLabel =
          store.myLocation && person.location
            ? formatDistance(distanceKm(store.myLocation, person.location))
            : undefined;
        const offscreen = Boolean(person.location) && !isInsideViewport(at, width, height);

        if (offscreen) {
          const edge = clampToEdge(at, width, height, 52);
          return (
            <button
              key={person.id}
              type="button"
              onClick={() => {
                setFocusedPeerId(person.id);
                setViewMode('near');
              }}
              className="absolute z-10 flex items-center gap-1.5 rounded-full bg-raised px-3 py-1.5 text-[12px] font-semibold text-ink shadow-[var(--shadow-2)] ring-1 ring-line transition-transform hover:scale-105"
              style={{ left: edge.x, top: edge.y, transform: 'translate(-50%, -50%)' }}
              aria-label={`Jump to ${person.username}${distLabel ? `, ${distLabel} away` : ''}`}
            >
              <span aria-hidden="true" className="text-blue">
                {edge.arrow}
              </span>
              <OnlineDot online={person.online} className="h-1.5 w-1.5" />
              <span className="max-w-24 truncate">{person.username}</span>
              {distLabel && <span className="num text-[11px] font-normal text-ink-2">{distLabel}</span>}
            </button>
          );
        }

        return (
          <PersonSpot
            key={person.id}
            person={person}
            at={at}
            aimed={aimedAt === person.id}
            marked={delivered?.direction === 'outgoing' && delivered.peer === person.username}
            distanceLabel={distLabel}
            onAim={(aimed) => setAimedAt((current) => (aimed ? person.id : current === person.id ? null : current))}
            onChoose={() => {
              chosen.current = person.username;
              picker.open();
            }}
            onDropFile={(event) => {
              const file = pickFile(event);
              setAimedAt(null);
              if (!file) return;
              event.preventDefault();
              event.stopPropagation();
              store.sendTo(file, person.username);
            }}
          />
        );
      })}

      {/* Compact World / Near me zoom controls */}
      {hasGeo && (
        <div className="absolute right-4 top-4 z-10 flex items-center gap-1 rounded-[10px] bg-raised/90 p-0.5 shadow-[var(--shadow-1)] ring-1 ring-line backdrop-blur">
          {focusedPeer && (
            <button
              type="button"
              onClick={() => setFocusedPeerId(null)}
              className="rounded-[8px] px-2.5 py-1 text-[12px] font-medium text-ink-2 hover:bg-hover hover:text-ink"
            >
              You
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setFocusedPeerId(null);
              setViewMode('world');
            }}
            className={cn(
              'rounded-[8px] px-2.5 py-1 text-[12px] font-medium',
              viewMode === 'world' && !focusedPeer ? 'bg-blue text-on-blue' : 'text-ink-2 hover:text-ink',
            )}
          >
            World
          </button>
          <button
            type="button"
            onClick={() => {
              setFocusedPeerId(null);
              setViewMode('near');
            }}
            className={cn(
              'rounded-[8px] px-2.5 py-1 text-[12px] font-medium',
              viewMode === 'near' && !focusedPeer ? 'bg-blue text-on-blue' : 'text-ink-2 hover:text-ink',
            )}
          >
            Near me
          </button>
        </div>
      )}

      {more > 0 && (
        <button
          type="button"
          onClick={() => store.setScreen('Connections')}
          className={cn(
            'absolute right-4 rounded-lg bg-sheet/85 px-2 py-1 text-[13px] font-medium text-ink-2 hover:text-ink',
            isNarrow(width) ? 'top-14' : 'bottom-3',
          )}
        >
          {more} more
        </button>
      )}
      {picker.element}
    </div>
  );
}
