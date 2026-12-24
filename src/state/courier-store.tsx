import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DEMO_CONNECTIONS,
  DEMO_INBOX,
  DEMO_TRANSFERS,
  type ConnectionPerson,
  type InboxItem,
  type SelectedFile,
  type TransferItem,
} from '../lib/demo';
import {
  api,
  ApiError,
  getServerBaseUrl,
  getStoredToken,
  getStoredUser,
  type ApiUser,
  type LookupUser,
} from '../lib/api';
import {
  broadcastSync,
  getHostPlatform,
  getShellWindow,
  isTauriRuntime,
  openWelcomeWindow,
  listenSync,
  notify,
  platformDeviceLabel,
  requestNotificationAccess,
  saveReceivedFile,
  setNativeTheme,
} from '../lib/platform';
import { formatBytes } from '../lib/format';
import { play, setSoundEnabled } from '../lib/sound';
import { loadPreferences, savePreferences, type ThemePreference } from '../lib/prefs';
import { canTransition } from '../lib/transfer/stateMachine';
import {
  createLiveTransferController,
  type LiveTransferHandle,
} from '../lib/transfer/live';
import type { BinarySource, TransferControllerEvents } from '../lib/transfer/types';

export type Screen = 'Home' | 'Connections' | 'Inbox' | 'Transfers' | 'Settings';
export type PillMode =
  | 'idle'
  | 'expanded'
  | 'drop'
  | 'compose'
  | 'transferring'
  | 'incoming'
  | 'delivered'
  | 'notice';
export type { ThemePreference };

/** Why a send stopped, in words the pill can show as they are. */
export interface Notice {
  title: string;
  detail: string;
}

/** How the last transfer ended. Everything that turns green or red reads this. */
export interface Verdict {
  id: number;
  tone: 'good' | 'bad';
  title: string;
  detail: string;
  transferId?: string;
}

/** How long a verdict colours the window, in milliseconds. */
const VERDICT_MS = 5200;

const HOLD_MS = 7 * 86_400_000;

/** What the pill must not be pulled away from by news of an older file. */
const BUSY_MODES: PillMode[] = ['compose', 'transferring', 'incoming'];

/** `'demo'` = preview data, `'live'` = signed in against the real backend. */
export type StoreMode = 'demo' | 'live';

export type LookupState = 'idle' | 'searching' | 'found' | 'notfound' | 'error';

/** A pending connection request rendered on the Connections screen. */
export interface PendingRequest {
  id: string;
  peerId: string;
  peerUsername: string;
  direction: 'incoming' | 'outgoing';
}

interface CourierStoreValue {
  screen: Screen;
  setScreen: (screen: Screen) => void;
  pillMode: PillMode;
  setPillMode: (mode: PillMode) => void;
  dragActive: boolean;
  setDragActive: (active: boolean) => void;
  selectedFile: SelectedFile | null;
  recipient: string | null;
  setRecipient: (username: string | null) => void;
  connections: ConnectionPerson[];
  inbox: InboxItem[];
  transfers: TransferItem[];
  incoming: InboxItem | null;
  activeTransfer: TransferItem | null;
  /** What the pill is showing a postmark for. */
  settledTransfer: TransferItem | null;
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  notificationsEnabled: boolean;
  setNotificationsEnabled: (enabled: boolean) => void;
  usernameQuery: string;
  setUsernameQuery: (value: string) => void;
  dropFile: (file: SelectedFile) => void;
  clearFile: () => void;
  startSend: () => void;
  /** Sends straight to someone, skipping the recipient step. */
  sendTo: (file: SelectedFile, username: string) => void;
  notice: Notice | null;
  cancelTransfer: () => void;
  /** Deletes a file that still waits for its recipient. */
  takeBack: (item: TransferItem) => void;
  acceptIncoming: (item?: InboxItem) => void;
  declineIncoming: (item?: InboxItem) => void;
  simulateIncoming: () => void;
  simulateFailure: () => void;
  verdict: Verdict | null;
  soundsEnabled: boolean;
  setSoundsEnabled: (enabled: boolean) => void;

  /** Never been welcomed on this computer, so nothing else should show yet. */
  isNew: boolean;
  /** The welcome is on screen in this window. */
  welcoming: boolean;
  finishWelcome: () => void;
  replayWelcome: () => void;

  // Auth (gap item 3)
  mode: StoreMode;
  authUser: ApiUser | null;
  authBusy: boolean;
  authError: string | null;
  showAuth: boolean;
  setShowAuth: (open: boolean) => void;
  signIn: (email: string, password: string) => Promise<boolean>;
  signUp: (
    email: string,
    username: string,
    password: string,
  ) => Promise<{ ok: boolean; verificationSent: boolean; devToken?: string }>;
  verifyEmail: (email: string, token: string) => Promise<boolean>;
  signOut: () => Promise<void>;

  // Connection management (gap item 5)
  pendingRequests: PendingRequest[];
  lookupState: LookupState;
  foundUser: LookupUser | null;
  lookupError: string | null;
  runLookup: () => Promise<void>;
  sendConnectionRequest: (username: string) => Promise<string | null>;
  respondToConnection: (connectionId: string, accept: boolean) => Promise<void>;
  removeConnection: (person: ConnectionPerson) => Promise<string | null>;
  blockConnection: (person: ConnectionPerson) => Promise<string | null>;
}

const CourierStoreContext = createContext<CourierStoreValue | null>(null);

function applyResolvedTheme(theme: ThemePreference) {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const resolved = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme;
  document.documentElement.classList.toggle('theme-dark', resolved === 'dark');
}

/** Preview data is for signed-out visitors only. */
function hasSession(): boolean {
  return getStoredToken() !== null && getStoredUser() !== null;
}

/** Still going, including a send nobody has answered yet. */
export function isRunning(item: TransferItem): boolean {
  return !item.heldUntil && isOpen(item);
}

/** Out of our hands: the recipient fetches it when they are back. */
export function isHeld(item: TransferItem): boolean {
  return !!item.heldUntil && isOpen(item);
}

function isOpen(item: TransferItem): boolean {
  return item.state === 'pending' || item.state === 'accepted' || item.state === 'transferring';
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError || err instanceof Error ? err.message : fallback;
}

export function CourierProvider({ children }: { children: ReactNode }) {
  const [screen, setScreen] = useState<Screen>('Home');
  const [pillMode, setPillMode] = useState<PillMode>('idle');
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<SelectedFile | null>(null);
  const [recipient, setRecipient] = useState<string | null>(null);
  const [connections, setConnections] = useState<ConnectionPerson[]>(() => (hasSession() ? [] : DEMO_CONNECTIONS));
  const [inbox, setInbox] = useState<InboxItem[]>(() => (hasSession() ? [] : DEMO_INBOX));
  const [transfers, setTransfers] = useState<TransferItem[]>(() => (hasSession() ? [] : DEMO_TRANSFERS));
  const [incoming, setIncoming] = useState<InboxItem | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [settledId, setSettledId] = useState<string | null>(null);
  const [prefs, setPrefs] = useState(loadPreferences);
  const { theme, notifications: notificationsEnabled, sounds: soundsEnabled } = prefs;
  useEffect(() => {
    setSoundEnabled(soundsEnabled);
  }, [soundsEnabled]);
  // Someone already signed in has no need of a welcome.
  const [wasSignedIn] = useState(hasSession);
  const isNew = !prefs.onboarded && !wasSignedIn;
  // On the desktop the welcome has a window of its own, and only that shows it.
  const [welcoming, setWelcoming] = useState(isNew && !isTauriRuntime());
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const notificationsRef = useRef(notificationsEnabled);
  notificationsRef.current = notificationsEnabled;
  const [usernameQuery, setUsernameQuery] = useState('');
  const timerRef = useRef<number | null>(null);
  const liveRef = useRef<LiveTransferHandle | null>(null);

  // Auth state (restored from localStorage on boot).
  const [authUser, setAuthUser] = useState<ApiUser | null>(() => {
    if (!getStoredToken()) {
      return null;
    }
    return getStoredUser();
  });
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showAuth, setShowAuthState] = useState(false);

  // Connection management state.
  const [pendingRequests, setPendingRequests] = useState<PendingRequest[]>([]);
  const [lookupState, setLookupState] = useState<LookupState>('idle');
  const [foundUser, setFoundUser] = useState<LookupUser | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const isLive = authUser !== null;
  const connectionsRef = useRef<ConnectionPerson[]>(connections);

  useEffect(() => {
    connectionsRef.current = connections;
  }, [connections]);

  const judge = useCallback((tone: Verdict['tone'], title: string, detail: string, transferId?: string) => {
    setVerdict((last) => ({ id: (last?.id ?? 0) + 1, tone, title, detail, transferId }));
    play(tone === 'good' ? 'success' : 'failure');
  }, []);

  useEffect(() => {
    if (!verdict) return undefined;
    const timer = window.setTimeout(() => setVerdict(null), VERDICT_MS);
    return () => window.clearTimeout(timer);
  }, [verdict]);

  const transfersRef = useRef(transfers);
  transfersRef.current = transfers;

  /**
   * Shows how something ended. News of a file that was left days ago can come
   * at any moment, so it does not interrupt.
   */
  const settle = useCallback((next: PillMode, transferId?: string) => {
    const held = !!transfersRef.current.find((item) => item.id === transferId)?.heldUntil;
    setPillMode((mode) => (held && BUSY_MODES.includes(mode) ? mode : next));
    return held;
  }, []);

  /** Something went wrong. Every notice is one. */
  const showNotice = useCallback(
    (title: string, detail: string, transferId?: string) => {
      setNotice({ title, detail });
      settle('notice', transferId);
      judge('bad', title, detail, transferId);
    },
    [judge, settle],
  );

  const showDelivered = useCallback(
    (transferId: string) => {
      const item = transfersRef.current.find((entry) => entry.id === transferId);
      setSettledId(transferId);
      if (!settle('delivered', transferId)) setSelectedFile(null);
      judge(
        'good',
        item?.direction === 'incoming' ? 'Received' : 'Delivered',
        item ? `${item.fileName} ${item.direction === 'incoming' ? 'from' : 'to'} ${item.peer}` : '',
        transferId,
      );
    },
    [judge, settle],
  );

  const showHeld = useCallback(
    (transferId: string, heldUntil: number) => {
      const item = transfersRef.current.find((entry) => entry.id === transferId);
      setTransfers((current) =>
        current.map((entry) =>
          entry.id === transferId
            ? { ...entry, state: 'pending', heldUntil, bytesTransferred: entry.fileSize, speedBps: 0 }
            : entry,
        ),
      );
      setSettledId(transferId);
      setPillMode((mode) => (mode === 'transferring' || mode === 'idle' ? 'delivered' : mode));
      judge('good', 'Waiting for them', item ? `${item.fileName} is there when ${item.peer} is back` : '', transferId);
    },
    [judge],
  );

  /** It cannot be answered any more. */
  const dropIncoming = useCallback((transferId: string) => {
    setInbox((current) => current.filter((item) => item.id !== transferId));
    setIncoming((current) => (current?.id === transferId ? null : current));
  }, []);

  useEffect(() => {
    // Whatever closed the question also closes the card that asked it.
    if (!incoming) setPillMode((mode) => (mode === 'incoming' ? 'idle' : mode));
  }, [incoming]);

  // ---------------------------------------------------------------------
  // Live mode: connect the real transfer controller + signaling, load the
  // user's connections, and stream presence updates. Re-runs on sign-in/out.
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (!authUser) return undefined;
    const token = getStoredToken();
    if (!token) return undefined;

    const handle = createLiveTransferController({
      baseUrl: getServerBaseUrl(),
      userId: authUser.id,
      authToken: token,
    });
    if (!handle) return undefined;
    liveRef.current = handle;

    const unsubProgress = handle.controller.on('progress', (snap) => {
      setTransfers((current) => {
        if (!current.some((item) => item.id === snap.transferId)) return current;
        return current.map((item) =>
          item.id === snap.transferId
            ? {
                ...item,
                bytesTransferred: snap.bytesTransferred,
                state: 'transferring',
                speedBps: snap.speedBps,
                etaSeconds: snap.etaSeconds,
              }
            : item,
        );
      });
    });

    const unsubState = handle.controller.on('state', (ev) => {
      setTransfers((current) =>
        current.map((item) =>
          item.id === ev.transferId
            ? {
                ...item,
                state: ev.state,
                bytesTransferred:
                  ev.state === 'completed' ? item.fileSize : item.bytesTransferred,
                speedBps: ev.state === 'completed' ? 0 : item.speedBps,
                etaSeconds: ev.state === 'completed' ? 0 : item.etaSeconds,
              }
            : item,
        ),
      );
      const item = transfersRef.current.find((entry) => entry.id === ev.transferId);
      if (!item) {
        // A question nobody answered here, or one that was just declined.
        if (ev.state !== 'pending') dropIncoming(ev.transferId);
      } else if (ev.state === 'completed') {
        showDelivered(ev.transferId);
      } else if (ev.state === 'declined' && ev.reason === 'offline') {
        showNotice('They are offline', `Send it again when ${item.peer} is back.`, ev.transferId);
      } else if (ev.state === 'declined') {
        showNotice('Declined', 'They chose not to take this file.', ev.transferId);
      } else if (ev.state === 'expired') {
        showNotice(
          'Not picked up',
          item.direction === 'outgoing'
            ? `${item.peer} did not take ${item.fileName} within 7 days, so it was deleted.`
            : `${item.fileName} waited 7 days and was deleted.`,
          ev.transferId,
        );
      } else if (ev.state === 'failed') {
        showNotice('Transfer stopped', ev.error ?? 'The connection dropped. Send the file again.', ev.transferId);
      } else if (ev.state === 'cancelled') {
        setPillMode((mode) => (mode === 'transferring' ? 'idle' : mode));
      }
    });

    // Only the receiving side gets bytes here. Without this they would be lost.
    const unsubComplete = handle.controller.on('complete', (ev) => {
      if (!ev.data) return;
      const saving = saveReceivedFile(ev.fileName, ev.data, ev.mimeType).then((path) => {
        if (!path) return;
        setTransfers((current) =>
          current.map((item) => (item.id === ev.transferId ? { ...item, path } : item)),
        );
      });
      if (ev.waitUntil) {
        // Still in storage until this works. If it does not, `error` says so.
        ev.waitUntil(saving);
        return;
      }
      saving.catch((err) => {
          showNotice(
            'Could not save the file',
            errorMessage(err, 'Check that your Downloads folder is writable.'),
          );
      });
    });

    const unsubRoute = handle.controller.on('route', ({ transferId, route }) => {
      setTransfers((current) => current.map((item) => (item.id === transferId ? { ...item, route } : item)));
    });

    const unsubStored = handle.controller.on('stored', (ev) => showHeld(ev.transferId, ev.expiresAtMs));

    const unsubAnswered = handle.controller.on('answered', (ev) => dropIncoming(ev.transferId));

    const unsubError = handle.controller.on('error', (ev) => {
      if (!ev.recoverable || !ev.transferId) return;
      const item = transfersRef.current.find((entry) => entry.id === ev.transferId);
      if (!item) return;
      // The stored copy is still there, so the question goes back in the Inbox.
      setInbox((current) => [
        { id: item.id, from: item.peer, fileName: item.fileName, fileSize: item.fileSize, route: item.route, waiting: true },
        ...current.filter((entry) => entry.id !== item.id),
      ]);
    });

    const presence = new Map<string, boolean>();
    let listed: Promise<void> = Promise.resolve();

    const announce = (evt: TransferControllerEvents['incoming']) => {
      const peer = connectionsRef.current.find((person) => person.id === evt.fromUser);
      const item: InboxItem = {
        id: evt.transferId,
        from: peer?.username ?? evt.fromUser,
        fileName: evt.fileName,
        fileSize: evt.fileSize,
        route: evt.route,
        waiting: evt.route === 'offline',
      };
      setInbox((current) => [item, ...current.filter((entry) => entry.id !== item.id)]);
      setIncoming(item);
      setPillMode((mode) => (item.waiting && BUSY_MODES.includes(mode) ? mode : 'incoming'));
      // Every window hears about this file. Only one of them should knock.
      void getShellWindow().then((where) => {
        if (where === 'pill' || where === 'browser') play('incoming');
      });
      if (notificationsRef.current) {
        void notify(
          item.waiting ? `${item.from} left you a file` : `${item.from} wants to send you a file`,
          `${item.fileName}, ${formatBytes(item.fileSize)}`,
        ).catch(() => undefined);
      }
    };

    const unsubIncoming = handle.controller.on('incoming', (evt) => {
      if (connectionsRef.current.some((person) => person.id === evt.fromUser)) {
        announce(evt);
        return;
      }
      // Files that waited are offered at once, before the names have loaded.
      void listed.then(() => {
        if (liveRef.current === handle && handle.controller.getTransfer(evt.transferId)?.state === 'pending') announce(evt);
      });
    });

    const unsubSignaling = handle.signaling.onMessage((msg) => {
      if (msg.event === 'presence:update') {
        const { user_id, online } = msg.data;
        presence.set(user_id, online);
        setConnections((current) =>
          current.map((person) => (person.id === user_id ? { ...person, online } : person)),
        );
      }
    });

    listed = (async () => {
      try {
        const lists = await api.listConnections();
        const people = lists.connections.map((c) => ({
          id: c.peer_id,
          username: c.peer_username ?? c.peer_id,
          online: presence.get(c.peer_id) ?? false,
          connectionId: c.id,
        }));
        connectionsRef.current = people;
        setConnections(people);
        setPendingRequests([
          ...lists.incoming.map((c) => ({
            id: c.id,
            peerId: c.peer_id,
            peerUsername: c.peer_username ?? c.peer_id,
            direction: 'incoming' as const,
          })),
          ...lists.outgoing.map((c) => ({
            id: c.id,
            peerId: c.peer_id,
            peerUsername: c.peer_username ?? c.peer_id,
            direction: 'outgoing' as const,
          })),
        ]);
      } catch (err) {
        console.warn('[courier] failed to load connections:', err);
      }
    })();

    return () => {
      unsubProgress();
      unsubState();
      unsubComplete();
      unsubIncoming();
      unsubRoute();
      unsubStored();
      unsubAnswered();
      unsubError();
      unsubSignaling();
      handle.dispose();
      liveRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.id]);

  const activeTransfer = useMemo(
    () => transfers.find(isRunning) ?? null,
    [transfers],
  );
  const settledTransfer = useMemo(
    () => transfers.find((item) => item.id === settledId) ?? null,
    [settledId, transfers],
  );

  const updatePrefs = useCallback((patch: Partial<typeof prefs>) => {
    const next = { ...loadPreferences(), ...patch };
    savePreferences(next);
    setPrefs(next);
    void broadcastSync();
  }, []);

  const setTheme = useCallback((next: ThemePreference) => updatePrefs({ theme: next }), [updatePrefs]);

  const setNotificationsEnabled = useCallback(
    (enabled: boolean) => {
      updatePrefs({ notifications: enabled });
      if (enabled) void requestNotificationAccess().catch(() => undefined);
    },
    [updatePrefs],
  );

  const setSoundsEnabled = useCallback(
    (enabled: boolean) => {
      updatePrefs({ sounds: enabled });
      setSoundEnabled(enabled);
      // Switching sound on should make one.
      play('step', 2);
    },
    [updatePrefs],
  );

  const finishWelcome = useCallback(() => {
    setWelcoming(false);
    updatePrefs({ onboarded: true });
  }, [updatePrefs]);

  const replayWelcome = useCallback(() => {
    if (isTauriRuntime()) {
      void openWelcomeWindow().catch(() => undefined);
      return;
    }
    setPillMode('idle');
    setWelcoming(true);
  }, []);

  useEffect(() => {
    applyResolvedTheme(theme);
    void setNativeTheme(theme).catch(() => undefined);
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onChange = () => applyResolvedTheme(theme);
    media?.addEventListener?.('change', onChange);
    return () => media?.removeEventListener?.('change', onChange);
  }, [theme]);

  const stopTicker = useCallback(() => {
    if (timerRef.current != null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => stopTicker, [stopTicker]);

  /** Preview data only: moves a transfer along so the UI can be seen working. */
  const runDemoTransfer = useCallback(
    (id: string, dropsAt = 2) => {
      stopTicker();
      let elapsed = 0;
      const step = 80;
      const duration = 5200;
      timerRef.current = window.setInterval(() => {
        elapsed += step;
        const fraction = Math.min(1, elapsed / duration);
        // Ease in and out a little, so the speed readout changes like a real one.
        const eased = fraction + Math.sin(fraction * Math.PI * 2) * -0.05;
        const done = fraction >= 1;
        if (eased >= dropsAt) {
          stopTicker();
          setTransfers((current) =>
            current.map((item) => (item.id === id ? { ...item, state: 'failed', speedBps: 0 } : item)),
          );
          setSelectedFile(null);
          setRecipient(null);
          showNotice('Transfer stopped', 'The connection dropped. Send the file again.', id);
          return;
        }
        setTransfers((current) =>
          current.map((item) => {
            if (item.id !== id) return item;
            const bytes = done ? item.fileSize : item.fileSize * eased;
            const speed = ((bytes - item.bytesTransferred) * 1000) / step;
            return {
              ...item,
              bytesTransferred: bytes,
              state: done ? 'completed' : 'transferring',
              speedBps: done ? 0 : speed,
              etaSeconds: done ? 0 : (duration - elapsed) / 1000,
            };
          }),
        );
        if (done) {
          stopTicker();
          setRecipient(null);
          const held = transfersRef.current.find((item) => item.id === id);
          if (held?.route === 'offline' && held.direction === 'outgoing') {
            setSelectedFile(null);
            showHeld(id, Date.now() + HOLD_MS);
          } else {
            showDelivered(id);
          }
        }
      }, step);
    },
    [showDelivered, showHeld, showNotice, stopTicker],
  );

  const dropFile = useCallback((file: SelectedFile) => {
    setSelectedFile(file);
    setRecipient(null);
    setDragActive(false);
    setPillMode('compose');
  }, []);

  const clearFile = useCallback(() => {
    setSelectedFile(null);
    setRecipient(null);
    setPillMode(incoming ? 'incoming' : 'idle');
  }, [incoming]);

  // ---------------------------------------------------------------------
  // Sending. Live mode hands the real File to the WebRTC controller;
  // demo mode (preview data / sample file) keeps the simulated ticker.
  // ---------------------------------------------------------------------
  const sendTo = useCallback((selected: SelectedFile, username: string) => {
    const person = connections.find((entry) => entry.username === username);
    const controller = liveRef.current?.controller;
    setDragActive(false);
    play('send');

    if (authUser) {
      // Signed in: only real bytes over a real connection. Never simulate here.
      const file = selected.file;
      if (!controller || !person || !file) {
        showNotice('Not sent', 'Courier could not read that file. Drop it again or choose it from disk.');
        return;
      }
      const source: BinarySource = {
        name: file.name,
        size: file.size,
        type: file.type,
        slice: (start, end) => file.slice(start, end),
      };
      void controller
        .initiateTransfer({ toUserId: person.id, file: source })
        .then((snap) => {
          setTransfers((current) => [
            {
              id: snap.transferId,
              peer: username,
              fileName: snap.fileName,
              fileSize: snap.fileSize,
              direction: 'outgoing',
              state: snap.state,
              route: snap.route,
              bytesTransferred: snap.bytesTransferred,
            },
            ...current,
          ]);
          setPillMode('transferring');
          setSelectedFile(null);
          setRecipient(null);
        })
        .catch((err) => {
          console.warn('[courier] failed to start transfer:', err);
          showNotice('Not sent', errorMessage(err, 'Courier could not reach the server.'));
        });
      return;
    }

    if (!canTransition('pending', 'accepted')) return;

    const transfer: TransferItem = {
      id: `tx-${Date.now()}`,
      peer: username,
      fileName: selected.name,
      fileSize: selected.size || 4_200_000,
      direction: 'outgoing',
      state: 'accepted',
      route: person?.online ? 'direct' : 'offline',
      bytesTransferred: 0,
      path: selected.path,
    };

    setSelectedFile(selected);
    setTransfers((current) => [transfer, ...current]);
    setPillMode('transferring');
    runDemoTransfer(transfer.id);
  }, [authUser, connections, runDemoTransfer, showNotice]);

  const startSend = useCallback(() => {
    if (selectedFile && recipient) sendTo(selectedFile, recipient);
  }, [recipient, selectedFile, sendTo]);

  const cancelTransfer = useCallback(() => {
    stopTicker();
    const active = transfers.find(isRunning);
    if (authUser && liveRef.current && active) {
      void liveRef.current.controller.cancelTransfer(active.id).catch(() => undefined);
    }
    setTransfers((current) =>
      current.map((item) =>
        item.id === active?.id
          ? { ...item, state: 'cancelled' }
          : item,
      ),
    );
    setSelectedFile(null);
    setRecipient(null);
    setPillMode(incoming ? 'incoming' : 'idle');
  }, [authUser, incoming, stopTicker, transfers]);

  const takeBack = useCallback(
    (item: TransferItem) => {
      if (authUser) void liveRef.current?.controller.cancelTransfer(item.id).catch(() => undefined);
      setTransfers((current) =>
        current.map((entry) => (entry.id === item.id ? { ...entry, state: 'cancelled' } : entry)),
      );
    },
    [authUser],
  );

  // ---------------------------------------------------------------------
  // Incoming files. Live inbox entries are real controller sessions;
  // demo entries use the simulated ticker.
  // ---------------------------------------------------------------------
  const acceptIncoming = useCallback(
    (item?: InboxItem) => {
      const accepted = item ?? incoming;
      if (!accepted) return;
      setInbox((current) => current.filter((entry) => entry.id !== accepted.id));
      setIncoming((current) => (current?.id === accepted.id ? null : current));

      const controller = liveRef.current?.controller;
      if (authUser && controller) {
        void controller.acceptTransfer(accepted.id).catch((err) => {
          console.warn('[courier] failed to accept transfer:', err);
        });
        setTransfers((current) => [
          {
            id: accepted.id,
            peer: accepted.from,
            fileName: accepted.fileName,
            fileSize: accepted.fileSize,
            direction: 'incoming',
            state: 'accepted',
            route: accepted.route,
            bytesTransferred: 0,
          },
          ...current.filter((entry) => entry.id !== accepted.id),
        ]);
        setPillMode('transferring');
        return;
      }

      const transfer: TransferItem = {
        id: `rx-${accepted.id}`,
        peer: accepted.from,
        fileName: accepted.fileName,
        fileSize: accepted.fileSize,
        direction: 'incoming',
        state: 'transferring',
        route: accepted.route,
        bytesTransferred: 0,
      };
      setTransfers((current) => [transfer, ...current]);
      setPillMode('transferring');
      runDemoTransfer(transfer.id);
    },
    [authUser, incoming, runDemoTransfer],
  );

  const declineIncoming = useCallback(
    (item?: InboxItem) => {
      const declined = item ?? incoming;
      if (!declined) return;
      setInbox((current) => current.filter((entry) => entry.id !== declined.id));
      setIncoming((current) => (current?.id === declined.id ? null : current));
      const controller = liveRef.current?.controller;
      if (authUser && controller) {
        void controller.declineTransfer(declined.id).catch(() => undefined);
      }
      setPillMode('idle');
    },
    [authUser, incoming],
  );

  const simulateIncoming = useCallback(() => {
    const next: InboxItem = {
      id: `in-${Date.now()}`,
      from: 'maya.chen',
      fileName: 'pitch-deck.key',
      fileSize: 12_800_000,
      route: 'direct',
      waiting: false,
    };
    setIncoming(next);
    setInbox((current) => [next, ...current]);
    setPillMode('incoming');
    play('incoming');
  }, []);

  /** Preview data only: a send that breaks off part of the way. */
  const simulateFailure = useCallback(() => {
    const person = connections.find((entry) => entry.online);
    if (!person) return;
    const transfer: TransferItem = {
      id: `tx-${Date.now()}`,
      peer: person.username,
      fileName: 'long-video.mov',
      fileSize: 420_000_000,
      direction: 'outgoing',
      state: 'accepted',
      route: 'direct',
      bytesTransferred: 0,
    };
    setTransfers((current) => [transfer, ...current]);
    setPillMode('transferring');
    play('send');
    runDemoTransfer(transfer.id, 0.42);
  }, [connections, runDemoTransfer]);

  // The pill and the main window are separate webviews with their own store.
  // Preferences and the session live in shared storage, so re-read on a nudge.
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenSync(() => {
      setPrefs(loadPreferences());
      const user = getStoredToken() ? getStoredUser() : null;
      if (user?.id === authUser?.id) return;
      setAuthUser(user);
      setConnections(user ? [] : DEMO_CONNECTIONS);
      setInbox(user ? [] : DEMO_INBOX);
      setTransfers(user ? [] : DEMO_TRANSFERS);
      setIncoming(null);
      setPillMode('idle');
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [authUser?.id]);

  // ---------------------------------------------------------------------
  // Auth actions
  // ---------------------------------------------------------------------
  const setShowAuth = useCallback((open: boolean) => {
    setShowAuthState(open);
    if (!open) setAuthError(null);
  }, []);

  const deviceName = useCallback(async () => {
    try {
      return platformDeviceLabel(await getHostPlatform());
    } catch {
      return 'Courier Web';
    }
  }, []);

  const resetLiveSearchState = useCallback(() => {
    setPendingRequests([]);
    setLookupState('idle');
    setFoundUser(null);
    setLookupError(null);
    setUsernameQuery('');
  }, []);

  const signIn = useCallback(
    async (email: string, password: string): Promise<boolean> => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const session = await api.login({ email, password, device_name: await deviceName() });
        // Drop preview data; the live effect reloads real connections.
        setAuthUser(session.user);
        setConnections([]);
        setInbox([]);
        setTransfers([]);
        setIncoming(null);
        resetLiveSearchState();
        setShowAuthState(false);
        setPillMode('idle');
        void broadcastSync();
        return true;
      } catch (err) {
        setAuthError(errorMessage(err, 'Sign in failed'));
        return false;
      } finally {
        setAuthBusy(false);
      }
    },
    [deviceName, resetLiveSearchState],
  );

  const signUp = useCallback(
    async (
      email: string,
      username: string,
      password: string,
    ): Promise<{ ok: boolean; verificationSent: boolean; devToken?: string }> => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const result = await api.register({ email, username, password });
        return {
          ok: true,
          verificationSent: result.verification_sent,
          devToken: result.dev_token,
        };
      } catch (err) {
        setAuthError(errorMessage(err, 'Registration failed'));
        return { ok: false, verificationSent: false };
      } finally {
        setAuthBusy(false);
      }
    },
    [],
  );

  const verifyEmail = useCallback(async (email: string, token: string): Promise<boolean> => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await api.verify({ email, token });
      return true;
    } catch (err) {
      setAuthError(errorMessage(err, 'Verification failed'));
      return false;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setAuthUser(null);
    setShowAuthState(false);
    // Restore preview data for the signed-out experience.
    setConnections(DEMO_CONNECTIONS);
    setInbox(DEMO_INBOX);
    setTransfers(DEMO_TRANSFERS);
    setIncoming(null);
    resetLiveSearchState();
    setSelectedFile(null);
    setRecipient(null);
    setPillMode('idle');
    void broadcastSync();
  }, [resetLiveSearchState]);

  // ---------------------------------------------------------------------
  // Connection management (server-side enforced; see docs/contracts.md)
  // ---------------------------------------------------------------------
  const runLookup = useCallback(async () => {
    const query = usernameQuery.trim();
    if (!query) {
      setLookupState('idle');
      setFoundUser(null);
      setLookupError(null);
      return;
    }

    if (!authUser) {
      // Demo mode: exact match against preview data only.
      const match = DEMO_CONNECTIONS.find((person) => person.username === query);
      setFoundUser(match ? { id: match.id, username: match.username } : null);
      setLookupState(match ? 'found' : 'notfound');
      setLookupError(null);
      return;
    }

    setLookupState('searching');
    setLookupError(null);
    try {
      const user = await api.lookupUser(query);
      setFoundUser(user);
      setLookupState('found');
    } catch (err) {
      setFoundUser(null);
      if (err instanceof ApiError && err.status === 404) {
        setLookupState('notfound');
      } else {
        setLookupState('error');
        setLookupError(errorMessage(err, 'Lookup failed'));
      }
    }
  }, [authUser, usernameQuery]);

  const sendConnectionRequest = useCallback(
    async (username: string): Promise<string | null> => {
      if (!authUser) return 'Sign in to send connection requests';
      try {
        const { connection } = await api.requestConnection(username);
        if (connection) {
          setPendingRequests((current) => [
            {
              id: connection.id,
              peerId: connection.peer_id,
              peerUsername: connection.peer_username ?? username,
              direction: 'outgoing',
            },
            ...current,
          ]);
        }
        return null;
      } catch (err) {
        return errorMessage(err, 'Could not send request');
      }
    },
    [authUser],
  );

  const respondToConnection = useCallback(
    async (connectionId: string, accept: boolean): Promise<void> => {
      if (!authUser) return;
      const pending = pendingRequests.find((entry) => entry.id === connectionId);
      try {
        await api.respondConnection(connectionId, accept);
        setPendingRequests((current) => current.filter((entry) => entry.id !== connectionId));
        if (accept && pending) {
          setConnections((current) =>
            current.some((person) => person.id === pending.peerId)
              ? current
              : [
                  ...current,
                  {
                    id: pending.peerId,
                    username: pending.peerUsername,
                    online: false,
                    connectionId: pending.id,
                  },
                ],
          );
        }
      } catch (err) {
        console.warn('[courier] failed to respond to connection:', err);
      }
    },
    [authUser, pendingRequests],
  );

  const removeConnection = useCallback(
    async (person: ConnectionPerson): Promise<string | null> => {
      if (!authUser) {
        setConnections((current) => current.filter((entry) => entry.id !== person.id));
        return null;
      }
      if (!person.connectionId) return 'Connection id missing';
      try {
        await api.removeConnection(person.connectionId);
        setConnections((current) => current.filter((entry) => entry.id !== person.id));
        return null;
      } catch (err) {
        return errorMessage(err, 'Could not remove connection');
      }
    },
    [authUser],
  );

  const blockConnection = useCallback(
    async (person: ConnectionPerson): Promise<string | null> => {
      if (!authUser) {
        setConnections((current) => current.filter((entry) => entry.id !== person.id));
        return null;
      }
      if (!person.connectionId) return 'Connection id missing';
      try {
        await api.blockConnection(person.connectionId);
        setConnections((current) => current.filter((entry) => entry.id !== person.id));
        setPendingRequests((current) => current.filter((entry) => entry.peerId !== person.id));
        return null;
      } catch (err) {
        return errorMessage(err, 'Could not block connection');
      }
    },
    [authUser],
  );

  const value = useMemo<CourierStoreValue>(
    () => ({
      screen,
      setScreen,
      pillMode,
      setPillMode,
      dragActive,
      setDragActive,
      selectedFile,
      recipient,
      setRecipient,
      connections,
      inbox,
      transfers,
      incoming,
      activeTransfer,
      settledTransfer,
      theme,
      setTheme,
      notificationsEnabled,
      setNotificationsEnabled,
      usernameQuery,
      setUsernameQuery,
      dropFile,
      clearFile,
      startSend,
      sendTo,
      notice,
      cancelTransfer,
      takeBack,
      acceptIncoming,
      declineIncoming,
      simulateIncoming,
      simulateFailure,
      verdict,
      soundsEnabled,
      setSoundsEnabled,
      isNew,
      welcoming,
      finishWelcome,
      replayWelcome,
      mode: isLive ? 'live' : 'demo',
      authUser,
      authBusy,
      authError,
      showAuth,
      setShowAuth,
      signIn,
      signUp,
      verifyEmail,
      signOut,
      pendingRequests,
      lookupState,
      foundUser,
      lookupError,
      runLookup,
      sendConnectionRequest,
      respondToConnection,
      removeConnection,
      blockConnection,
    }),
    [
      screen,
      pillMode,
      dragActive,
      selectedFile,
      recipient,
      connections,
      inbox,
      transfers,
      incoming,
      activeTransfer,
      settledTransfer,
      theme,
      setTheme,
      notificationsEnabled,
      setNotificationsEnabled,
      usernameQuery,
      dropFile,
      clearFile,
      startSend,
      sendTo,
      notice,
      cancelTransfer,
      takeBack,
      acceptIncoming,
      declineIncoming,
      simulateIncoming,
      simulateFailure,
      verdict,
      soundsEnabled,
      setSoundsEnabled,
      isNew,
      welcoming,
      finishWelcome,
      replayWelcome,
      isLive,
      authUser,
      authBusy,
      authError,
      showAuth,
      setShowAuth,
      signIn,
      signUp,
      verifyEmail,
      signOut,
      pendingRequests,
      lookupState,
      foundUser,
      lookupError,
      runLookup,
      sendConnectionRequest,
      respondToConnection,
      removeConnection,
      blockConnection,
    ],
  );

  return <CourierStoreContext.Provider value={value}>{children}</CourierStoreContext.Provider>;
}

export function useCourierStore(): CourierStoreValue {
  const value = useContext(CourierStoreContext);
  if (!value) {
    throw new Error('useCourierStore must be used within CourierProvider');
  }
  return value;
}
