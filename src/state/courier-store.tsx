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
  type ConnectionPerson,
  type InboxItem,
  type SelectedFile,
  type TransferItem,
} from '../lib/model';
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
  checkForUpdate as checkForUpdatePlatform,
  detectBrowserPlatform,
  getAppInfo,
  getHostPlatform,
  getShellWindow,
  installUpdate as installUpdatePlatform,
  isTauriRuntime,
  listenSync,
  listenUpdateProgress,
  notify,
  openWelcomeWindow,
  platformDeviceLabel,
  requestNotificationAccess,
  saveReceivedFile,
  setNativeTheme,
  setRememberPillPosition as setNativeRememberPillPosition,
} from '../lib/platform';
import { formatBytes } from '../lib/format';
import { detectUserLocation, isValidLocation, type UserLocation } from '../lib/location';
import { play, setSoundEnabled } from '../lib/sound';
import { loadPreferences, savePreferences, type FirewallPreference, type ThemePreference } from '../lib/prefs';
import {
  compressSourceGzip,
  recordRecipientChoice,
  suggestBatchArchiveName,
} from '../lib/ai';
import {
  buildZipFromFiles,
  scanFileMetadata,
  shouldBlockIncoming,
  withRenamedFile,
} from '../lib/transfer';
import type { UpdateInfo, UpdateProgress, UpdateStatus } from '../lib/updater';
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

/** What the pill must not be pulled away from by news of an older file. */
const BUSY_MODES: PillMode[] = ['compose', 'transferring', 'incoming'];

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
  selectedFiles: SelectedFile[];
  recipient: string | null;
  recipients: string[];
  setRecipient: (username: string | null) => void;
  toggleRecipient: (username: string) => void;
  connections: ConnectionPerson[];
  inbox: InboxItem[];
  transfers: TransferItem[];
  incoming: InboxItem | null;
  activeTransfer: TransferItem | null;
  /** What the pill is showing a postmark for. */
  settledTransfer: TransferItem | null;
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  firewallPolicy: FirewallPreference;
  setFirewallPolicy: (policy: FirewallPreference) => void;
  aiAssist: boolean;
  setAiAssist: (enabled: boolean) => void;
  notificationsEnabled: boolean;
  setNotificationsEnabled: (enabled: boolean) => void;
  usernameQuery: string;
  setUsernameQuery: (value: string) => void;
  dropFile: (file: SelectedFile) => void;
  dropFiles: (files: SelectedFile[]) => void;
  renameSelectedFile: (index: number, name: string) => void;
  removeSelectedFile: (index: number) => void;
  zipBatch: () => Promise<void>;
  compressSelectedFile: (index: number) => Promise<void>;
  sendFolder: (files: File[], folderName?: string) => Promise<void>;
  clearFile: () => void;
  startSend: () => void;
  /** Sends straight to someone, skipping the recipient step. */
  sendTo: (file: SelectedFile, username: string, swarmId?: string) => void;
  /** Retries an interrupted outgoing transfer from its cached source. */
  resumeTransfer: (item: TransferItem) => void;
  notice: Notice | null;
  cancelTransfer: () => void;
  /** Deletes a file that still waits for its recipient. */
  takeBack: (item: TransferItem) => void;
  acceptIncoming: (item?: InboxItem) => void;
  declineIncoming: (item?: InboxItem) => void;
  verdict: Verdict | null;
  soundsEnabled: boolean;
  setSoundsEnabled: (enabled: boolean) => void;
  alwaysAnimate: boolean;
  setAlwaysAnimate: (enabled: boolean) => void;
  uprightPill: boolean;
  /** Stands the resting pill on its end, or lays it flat again. */
  setUprightPill: (upright: boolean) => void;
  rememberPillPosition: boolean;
  setRememberPillPosition: (remember: boolean) => void;
  myLocation: UserLocation | null;
  autoUpdate: boolean;
  setAutoUpdate: (enabled: boolean) => void;
  currentVersion: string;
  updateStatus: UpdateStatus;
  availableUpdate: UpdateInfo | null;
  updateProgress: UpdateProgress | null;
  updateError: string | null;
  checkForUpdate: (options?: { silent?: boolean }) => Promise<void>;
  installUpdate: () => Promise<void>;

  /** Never been welcomed on this computer, so nothing else should show yet. */
  isNew: boolean;
  /** The welcome is on screen in this window. */
  welcoming: boolean;
  finishWelcome: () => void;
  replayWelcome: () => void;

  // Auth (gap item 3)
  authUser: ApiUser | null;
  authBusy: boolean;
  authError: string | null;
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
  const [selectedFiles, setSelectedFiles] = useState<SelectedFile[]>([]);
  const selectedFile = selectedFiles[0] ?? null;
  const [recipients, setRecipients] = useState<string[]>([]);
  const recipient = recipients[0] ?? null;
  const setRecipient = useCallback((username: string | null) => {
    setRecipients(username ? [username] : []);
  }, []);
  const toggleRecipient = useCallback((username: string) => {
    setRecipients((current) =>
      current.includes(username) ? current.filter((u) => u !== username) : [...current, username],
    );
  }, []);
  const resumeSourcesRef = useRef<Map<string, SelectedFile>>(new Map());
  const [connections, setConnections] = useState<ConnectionPerson[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [incoming, setIncoming] = useState<InboxItem | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [settledId, setSettledId] = useState<string | null>(null);
  const [prefs, setPrefs] = useState(loadPreferences);
  const {
    theme,
    notifications: notificationsEnabled,
    sounds: soundsEnabled,
    alwaysAnimate,
    uprightPill,
    rememberPillPosition,
    autoUpdate,
    firewallPolicy,
    aiAssist,
  } = prefs;
  const [myLocation, setMyLocation] = useState<UserLocation | null>(null);
  const [currentVersion, setCurrentVersion] = useState('0.1.0');
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>('idle');
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const updateBusyRef = useRef(false);
  const autoUpdateRef = useRef(autoUpdate);
  autoUpdateRef.current = autoUpdate;
  useEffect(() => {
    setSoundEnabled(soundsEnabled);
  }, [soundsEnabled]);
  // Someone already signed in has no need of a welcome.
  const [wasSignedIn] = useState(hasSession);
  const isNew = !prefs.onboarded && !wasSignedIn;
  // On the desktop the welcome has a window of its own, and only that shows it.
  const [welcoming, setWelcoming] = useState(
    isNew && (!isTauriRuntime() || detectBrowserPlatform() === 'android'),
  );
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const notificationsRef = useRef(notificationsEnabled);
  notificationsRef.current = notificationsEnabled;
  const [usernameQuery, setUsernameQuery] = useState('');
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

  // Connection management state.
  const [pendingRequests, setPendingRequests] = useState<PendingRequest[]>([]);
  const [lookupState, setLookupState] = useState<LookupState>('idle');
  const [foundUser, setFoundUser] = useState<LookupUser | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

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
      if (!settle('delivered', transferId)) setSelectedFiles([]);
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
  // Signed in: connect the real transfer controller + signaling, load the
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
                error: ev.state === 'failed' ? ev.error ?? 'The transfer stopped without a reason.' : undefined,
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
      } else if ((msg as { event: string }).event === 'presence:location') {
        const data = (msg as unknown as { data?: { user_id?: string; location?: unknown } }).data;
        if (data?.user_id && isValidLocation(data.location)) {
          const { user_id, location } = data as { user_id: string; location: UserLocation };
          setConnections((current) =>
            current.map((person) => (person.id === user_id ? { ...person, location } : person)),
          );
        }
      }
    });

    // Resolve and share the user's approximate location for the globe map.
    let locationActive = true;
    void detectUserLocation().then((loc) => {
      if (!locationActive) return;
      setMyLocation(loc);
      void api.updateLocation(loc).catch(() => undefined);
    });

    listed = (async () => {
      try {
        const lists = await api.listConnections();
        const people = lists.connections.map((c) => ({
          id: c.peer_id,
          username: c.peer_username ?? c.peer_id,
          online: presence.get(c.peer_id) ?? false,
          connectionId: c.id,
          location: isValidLocation(c.peer_location) ? c.peer_location : undefined,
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
      locationActive = false;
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

  const setAlwaysAnimate = useCallback((enabled: boolean) => updatePrefs({ alwaysAnimate: enabled }), [updatePrefs]);

  const setUprightPill = useCallback((upright: boolean) => updatePrefs({ uprightPill: upright }), [updatePrefs]);
  const setRememberPillPosition = useCallback(
    (remember: boolean) => {
      updatePrefs({ rememberPillPosition: remember });
      void setNativeRememberPillPosition(remember).catch(() => undefined);
    },
    [updatePrefs],
  );

  const setAutoUpdate = useCallback((enabled: boolean) => updatePrefs({ autoUpdate: enabled }), [updatePrefs]);
  const setFirewallPolicy = useCallback(
    (policy: FirewallPreference) => updatePrefs({ firewallPolicy: policy }),
    [updatePrefs],
  );
  const setAiAssist = useCallback(
    (enabled: boolean) => updatePrefs({ aiAssist: enabled }),
    [updatePrefs],
  );

  const installUpdate = useCallback(async () => {
    const info = availableUpdate;
    if (!info || updateBusyRef.current) return;
    updateBusyRef.current = true;
    setUpdateError(null);
    setUpdateProgress(null);
    const inPlace = isTauriRuntime() && detectBrowserPlatform() !== 'android';
    setUpdateStatus(inPlace ? 'downloading' : 'installing');
    try {
      await installUpdatePlatform(info);
      setUpdateStatus(inPlace ? 'installing' : 'available');
    } catch (err) {
      const detail = errorMessage(err, 'Could not install the update.');
      setUpdateError(detail);
      setUpdateStatus('error');
      judge('bad', 'Update failed', detail);
    } finally {
      updateBusyRef.current = false;
    }
  }, [availableUpdate, judge]);

  const checkForUpdate = useCallback(
    async (options?: { silent?: boolean }) => {
      if (updateBusyRef.current) return;
      const silent = options?.silent ?? false;
      updateBusyRef.current = true;
      setUpdateError(null);
      if (!silent) setUpdateStatus('checking');
      try {
        const next = await checkForUpdatePlatform();
        if (!next) {
          setAvailableUpdate(null);
          setUpdateStatus('up-to-date');
          return;
        }
        setAvailableUpdate(next);
        setUpdateStatus('available');

        // Auto-install only on desktop inside Tauri when no transfer is active.
        // Android opens the APK release link when the user taps the update button.
        if (
          silent &&
          isTauriRuntime() &&
          autoUpdateRef.current &&
          (await getHostPlatform()) !== 'android' &&
          !transfersRef.current.some(isRunning)
        ) {
          setUpdateStatus('downloading');
          await installUpdatePlatform(next);
          setUpdateStatus('installing');
        }
      } catch (err) {
        if (!silent) {
          const detail = errorMessage(err, 'Could not check for updates.');
          setUpdateError(detail);
          setUpdateStatus('error');
          judge('bad', 'Update check failed', detail);
        } else {
          setUpdateStatus('idle');
        }
      } finally {
        updateBusyRef.current = false;
      }
    },
    [judge],
  );

  useEffect(() => {
    let active = true;
    void getAppInfo()
      .then((info) => {
        if (active && info.version) setCurrentVersion(info.version);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Android 13+ requires a runtime prompt for POST_NOTIFICATIONS.
  useEffect(() => {
    if (!authUser || !notificationsEnabled || detectBrowserPlatform() !== 'android') return;
    void requestNotificationAccess().catch(() => undefined);
  }, [authUser, notificationsEnabled]);

  // Keep showing "Up to date" once verified instead of reverting to an unclear state.
  useEffect(() => {
    if (!isTauriRuntime()) return undefined;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenUpdateProgress((progress) => {
      if (active) setUpdateProgress(progress);
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    // Only the hidden/open main window runs background checks so both windows never race.
    if (!isTauriRuntime() || !autoUpdate) return undefined;
    let cancelled = false;
    let initialTimer: number | undefined;
    let intervalTimer: number | undefined;
    let lastCheck = 0;
    const runCheck = () => {
      const now = Date.now();
      if (now - lastCheck < 60_000) return;
      lastCheck = now;
      void checkForUpdate({ silent: true });
    };
    const onFocus = () => runCheck();
    void getShellWindow().then((label) => {
      if (cancelled || (label !== 'main' && label !== 'mobile')) return;
      initialTimer = window.setTimeout(runCheck, 800);
      intervalTimer = window.setInterval(runCheck, 5 * 60 * 1000);
      window.addEventListener('focus', onFocus);
    });
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      if (initialTimer !== undefined) window.clearTimeout(initialTimer);
      if (intervalTimer !== undefined) window.clearInterval(intervalTimer);
    };
  }, [autoUpdate, checkForUpdate]);

  const finishWelcome = useCallback(() => {
    setWelcoming(false);
    updatePrefs({ onboarded: true });
  }, [updatePrefs]);

  const replayWelcome = useCallback(() => {
    if (isTauriRuntime() && detectBrowserPlatform() !== 'android') {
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

  const dropFiles = useCallback(
    (files: SelectedFile[]) => {
      if (files.length === 0) return;
      setDragActive(false);
      if (!authUser) {
        // Nobody to send it to yet. Open, the pill asks them to sign in.
        setPillMode('expanded');
        return;
      }
      setSelectedFiles(files);
      setRecipients([]);
      setPillMode('compose');
    },
    [authUser],
  );

  const dropFile = useCallback(
    (file: SelectedFile) => {
      dropFiles([file]);
    },
    [dropFiles],
  );

  const renameSelectedFile = useCallback((index: number, newName: string) => {
    setSelectedFiles((current) =>
      current.map((entry, idx) => (idx === index ? { ...entry, renamedTo: newName } : entry)),
    );
  }, []);

  const removeSelectedFile = useCallback((index: number) => {
    setSelectedFiles((current) => {
      const next = current.filter((_, idx) => idx !== index);
      if (next.length === 0) setPillMode(incoming ? 'incoming' : 'idle');
      return next;
    });
  }, [incoming]);

  const zipBatch = useCallback(async () => {
    const entries = selectedFiles
      .filter((entry): entry is SelectedFile & { file: BinarySource } => Boolean(entry.file))
      .map((entry) => ({
        path: entry.renamedTo?.trim() ? entry.renamedTo.trim() : entry.name,
        source: entry.file,
      }));
    if (entries.length === 0) return;
    try {
      const archiveName = suggestBatchArchiveName(
        entries.map((e) => ({ name: e.path, type: e.source.type })),
      );
      const zipped = await buildZipFromFiles(entries, archiveName);
      setSelectedFiles([{ name: zipped.name, size: zipped.size, file: zipped }]);
    } catch (err) {
      showNotice('Could not zip files', errorMessage(err, 'Try sending them individually.'));
    }
  }, [selectedFiles, showNotice]);

  const compressSelectedFile = useCallback(
    async (index: number) => {
      const entry = selectedFiles[index];
      if (!entry?.file) return;
      try {
        const shrunk = await compressSourceGzip(entry.file);
        setSelectedFiles((current) =>
          current.map((item, idx) =>
            idx === index ? { ...item, name: shrunk.name, size: shrunk.size, renamedTo: undefined, file: shrunk } : item,
          ),
        );
      } catch (err) {
        showNotice('Could not compress', errorMessage(err, 'Try sending the file as-is.'));
      }
    },
    [selectedFiles, showNotice],
  );

  const sendFolder = useCallback(
    async (files: File[], folderName = 'folder') => {
      if (files.length === 0) return;
      const entries = files.map((file) => {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        return {
          path: rel,
          source: {
            name: file.name,
            size: file.size,
            type: file.type,
            slice: (start: number, end: number) => file.slice(start, end),
          },
        };
      });
      const firstRoot = entries[0]?.path.split('/')[0];
      const base = firstRoot || folderName;
      try {
        const zipped = await buildZipFromFiles(entries, `${base}.zip`);
        dropFiles([{ name: zipped.name, size: zipped.size, file: zipped }]);
      } catch (err) {
        showNotice('Could not archive folder', errorMessage(err, 'Check that the folder is readable.'));
      }
    },
    [dropFiles, showNotice],
  );

  const clearFile = useCallback(() => {
    setSelectedFiles([]);
    setRecipients([]);
    setPillMode(incoming ? 'incoming' : 'idle');
  }, [incoming]);

  const sendTo = useCallback((selected: SelectedFile, username: string, swarmId?: string) => {
    const person = connections.find((entry) => entry.username === username);
    const controller = liveRef.current?.controller;
    setDragActive(false);
    play('send');

    const file = selected.file;
    if (!controller || !person || !file) {
      showNotice('Not sent', 'Courier could not read that file. Drop it again or choose it from disk.');
      return;
    }
    const rawSource: BinarySource = {
      name: file.name,
      size: file.size,
      type: file.type,
      slice: (start, end) => file.slice(start, end),
    };
    const source = selected.renamedTo ? withRenamedFile(rawSource, selected.renamedTo) : rawSource;
    recordRecipientChoice(username, source.name);
    void controller
      .initiateTransfer({ toUserId: person.id, file: source })
      .then((snap) => {
        resumeSourcesRef.current.set(snap.transferId, { ...selected, name: source.name, file: source });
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
            swarmId,
            resumable: true,
          },
          ...current,
        ]);
        setPillMode('transferring');
        setSelectedFiles([]);
        setRecipients([]);
      })
      .catch((err) => {
        console.warn('[courier] failed to start transfer:', err);
        showNotice('Not sent', errorMessage(err, 'Courier could not reach the server.'));
      });
  }, [connections, showNotice]);

  const startSend = useCallback(() => {
    if (selectedFiles.length === 0 || recipients.length === 0) return;
    const filesToSend = [...selectedFiles];
    const targetUsers = [...recipients];
    const batchSwarmId =
      targetUsers.length > 1
        ? `swm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
        : undefined;
    for (const file of filesToSend) {
      for (const user of targetUsers) {
        sendTo(file, user, batchSwarmId);
      }
    }
  }, [recipients, selectedFiles, sendTo]);

  const resumeTransfer = useCallback(
    (item: TransferItem) => {
      const saved = resumeSourcesRef.current.get(item.id);
      if (!saved || !saved.file) {
        showNotice('Cannot resume', 'Re-select the original file to resume this transfer.');
        return;
      }
      sendTo(saved, item.peer, item.swarmId);
    },
    [sendTo, showNotice],
  );

  const cancelTransfer = useCallback(() => {
    const active = transfers.find(isRunning);
    if (active) {
      void liveRef.current?.controller.cancelTransfer(active.id).catch(() => undefined);
    }
    setTransfers((current) =>
      current.map((item) =>
        item.id === active?.id
          ? { ...item, state: 'cancelled' }
          : item,
      ),
    );
    setSelectedFiles([]);
    setRecipients([]);
    setPillMode(incoming ? 'incoming' : 'idle');
  }, [incoming, transfers]);

  const takeBack = useCallback((item: TransferItem) => {
    void liveRef.current?.controller.cancelTransfer(item.id).catch(() => undefined);
    setTransfers((current) =>
      current.map((entry) => (entry.id === item.id ? { ...entry, state: 'cancelled' } : entry)),
    );
  }, []);

  const acceptIncoming = useCallback(
    (item?: InboxItem) => {
      const accepted = item ?? incoming;
      const controller = liveRef.current?.controller;
      if (!accepted || !controller) return;
      const verdict = scanFileMetadata(accepted.fileName, accepted.fileSize, accepted.mimeType);
      if (shouldBlockIncoming(verdict, firewallPolicy)) {
        showNotice(
          'Blocked by firewall',
          verdict.reasons[0] ?? `${accepted.fileName} was blocked by your ${firewallPolicy} firewall policy.`,
        );
        return;
      }
      setInbox((current) => current.filter((entry) => entry.id !== accepted.id));
      setIncoming((current) => (current?.id === accepted.id ? null : current));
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
    },
    [firewallPolicy, incoming, showNotice],
  );

  const declineIncoming = useCallback(
    (item?: InboxItem) => {
      const declined = item ?? incoming;
      if (!declined) return;
      setInbox((current) => current.filter((entry) => entry.id !== declined.id));
      setIncoming((current) => (current?.id === declined.id ? null : current));
      void liveRef.current?.controller.declineTransfer(declined.id).catch(() => undefined);
      setPillMode('idle');
    },
    [incoming],
  );

  /** One account's people and files never carry over to the next. */
  const forgetAccount = useCallback(() => {
    setConnections([]);
    setInbox([]);
    setTransfers([]);
    setIncoming(null);
    setPendingRequests([]);
    setLookupState('idle');
    setFoundUser(null);
    setLookupError(null);
    setUsernameQuery('');
    setSelectedFiles([]);
    setRecipients([]);
    resumeSourcesRef.current.clear();
    setPillMode('idle');
  }, []);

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
      forgetAccount();
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [authUser?.id, forgetAccount]);

  // ---------------------------------------------------------------------
  // Auth actions
  // ---------------------------------------------------------------------
  const deviceName = useCallback(async () => {
    try {
      return platformDeviceLabel(await getHostPlatform());
    } catch {
      return 'Courier Web';
    }
  }, []);

  const signIn = useCallback(
    async (email: string, password: string): Promise<boolean> => {
      setAuthBusy(true);
      setAuthError(null);
      try {
        const session = await api.login({ email, password, device_name: await deviceName() });
        forgetAccount();
        setAuthUser(session.user);
        void broadcastSync();
        return true;
      } catch (err) {
        setAuthError(errorMessage(err, 'Sign in failed'));
        return false;
      } finally {
        setAuthBusy(false);
      }
    },
    [deviceName, forgetAccount],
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
    setAuthError(null);
    setScreen('Home');
    forgetAccount();
    void broadcastSync();
  }, [forgetAccount]);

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
  }, [usernameQuery]);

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
      if (!person.connectionId) return 'Connection id missing';
      try {
        await api.removeConnection(person.connectionId);
        setConnections((current) => current.filter((entry) => entry.id !== person.id));
        return null;
      } catch (err) {
        return errorMessage(err, 'Could not remove connection');
      }
    },
    [],
  );

  const blockConnection = useCallback(
    async (person: ConnectionPerson): Promise<string | null> => {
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
    [],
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
      selectedFiles,
      recipient,
      recipients,
      setRecipient,
      toggleRecipient,
      connections,
      inbox,
      transfers,
      incoming,
      activeTransfer,
      settledTransfer,
      theme,
      setTheme,
      firewallPolicy,
      setFirewallPolicy,
      aiAssist,
      setAiAssist,
      notificationsEnabled,
      setNotificationsEnabled,
      usernameQuery,
      setUsernameQuery,
      dropFile,
      dropFiles,
      renameSelectedFile,
      removeSelectedFile,
      zipBatch,
      compressSelectedFile,
      sendFolder,
      clearFile,
      startSend,
      sendTo,
      resumeTransfer,
      notice,
      cancelTransfer,
      takeBack,
      acceptIncoming,
      declineIncoming,
      verdict,
      soundsEnabled,
      setSoundsEnabled,
      alwaysAnimate,
      setAlwaysAnimate,
      uprightPill,
      setUprightPill,
      rememberPillPosition,
      setRememberPillPosition,
      myLocation,
      autoUpdate,
      setAutoUpdate,
      currentVersion,
      updateStatus,
      availableUpdate,
      updateProgress,
      updateError,
      checkForUpdate,
      installUpdate,
      isNew,
      welcoming,
      finishWelcome,
      replayWelcome,
      authUser,
      authBusy,
      authError,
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
      selectedFiles,
      recipient,
      recipients,
      setRecipient,
      toggleRecipient,
      connections,
      inbox,
      transfers,
      incoming,
      activeTransfer,
      settledTransfer,
      theme,
      setTheme,
      firewallPolicy,
      setFirewallPolicy,
      aiAssist,
      setAiAssist,
      notificationsEnabled,
      setNotificationsEnabled,
      usernameQuery,
      dropFile,
      dropFiles,
      renameSelectedFile,
      removeSelectedFile,
      zipBatch,
      compressSelectedFile,
      sendFolder,
      clearFile,
      startSend,
      sendTo,
      resumeTransfer,
      notice,
      cancelTransfer,
      takeBack,
      acceptIncoming,
      declineIncoming,
      verdict,
      soundsEnabled,
      setSoundsEnabled,
      alwaysAnimate,
      setAlwaysAnimate,
      uprightPill,
      setUprightPill,
      rememberPillPosition,
      setRememberPillPosition,
      myLocation,
      autoUpdate,
      setAutoUpdate,
      currentVersion,
      updateStatus,
      availableUpdate,
      updateProgress,
      updateError,
      checkForUpdate,
      installUpdate,
      isNew,
      welcoming,
      finishWelcome,
      replayWelcome,
      authUser,
      authBusy,
      authError,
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
