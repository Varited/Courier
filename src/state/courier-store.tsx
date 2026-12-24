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
import { canTransition } from '../lib/transfer/stateMachine';
import { createLiveTransferController, type LiveTransferHandle } from '../lib/transfer/live';

export type Screen = 'Home' | 'Connections' | 'Inbox' | 'Transfers' | 'Settings';
export type PillMode =
  | 'idle'
  | 'expanded'
  | 'drop'
  | 'compose'
  | 'transferring'
  | 'incoming'
  | 'delivered';
export type ThemePreference = 'system' | 'dark' | 'light';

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
  theme: ThemePreference;
  setTheme: (theme: ThemePreference) => void;
  notificationsEnabled: boolean;
  setNotificationsEnabled: (enabled: boolean) => void;
  usernameQuery: string;
  setUsernameQuery: (value: string) => void;
  dropFile: (file: SelectedFile) => void;
  clearFile: () => void;
  startSend: () => void;
  cancelTransfer: () => void;
  acceptIncoming: (item?: InboxItem) => void;
  declineIncoming: (item?: InboxItem) => void;
  simulateIncoming: () => void;
  lookupConnection: () => ConnectionPerson | null;
}

const CourierStoreContext = createContext<CourierStoreValue | null>(null);

function applyResolvedTheme(theme: ThemePreference) {
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const resolved = theme === 'system' ? (prefersDark ? 'dark' : 'light') : theme;
  document.documentElement.classList.toggle('theme-light', resolved === 'light');
}

export function CourierProvider({ children }: { children: ReactNode }) {
  const [screen, setScreen] = useState<Screen>('Home');
  const [pillMode, setPillMode] = useState<PillMode>('idle');
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<SelectedFile | null>(null);
  const [recipient, setRecipient] = useState<string | null>(null);
  const [connections] = useState(DEMO_CONNECTIONS);
  const [inbox, setInbox] = useState(DEMO_INBOX);
  const [transfers, setTransfers] = useState(DEMO_TRANSFERS);
  const [incoming, setIncoming] = useState<InboxItem | null>(null);
  const [theme, setThemeState] = useState<ThemePreference>('system');
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [usernameQuery, setUsernameQuery] = useState('');
  const timerRef = useRef<number | null>(null);
  const liveRef = useRef<LiveTransferHandle | null>(null);

  useEffect(() => {
    const handle = createLiveTransferController();
    if (!handle) return undefined;
    liveRef.current = handle;

    const unsubProgress = handle.controller.on('progress', (snap) => {
      setTransfers((current) =>
        current.map((item) =>
          item.id === snap.transferId
            ? { ...item, bytesTransferred: snap.bytesTransferred, state: 'transferring' }
            : item,
        ),
      );
    });

    const unsubState = handle.controller.on('state', (snap) => {
      if (snap.state === 'completed') {
        setTransfers((current) =>
          current.map((item) =>
            item.id === snap.transferId
              ? { ...item, bytesTransferred: item.fileSize, state: 'completed' }
              : item,
          ),
        );
        setPillMode('delivered');
      }
    });

    return () => {
      unsubProgress();
      unsubState();
      handle.dispose();
      liveRef.current = null;
    };
  }, []);

  const activeTransfer = useMemo(
    () => transfers.find((item) => item.state === 'transferring' || item.state === 'accepted') ?? null,
    [transfers],
  );

  const setTheme = useCallback((next: ThemePreference) => {
    setThemeState(next);
    applyResolvedTheme(next);
  }, []);

  useEffect(() => {
    applyResolvedTheme(theme);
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

  const startSend = useCallback(() => {
    if (!selectedFile || !recipient) return;
    const transfer: TransferItem = {
      id: `tx-${Date.now()}`,
      peer: recipient,
      fileName: selectedFile.name,
      fileSize: selectedFile.size || 4_200_000,
      direction: 'outgoing',
      state: 'accepted',
      route: connections.find((person) => person.username === recipient)?.online ? 'direct' : 'offline',
      bytesTransferred: 0,
      path: selectedFile.path,
    };

    if (!canTransition('pending', 'accepted')) return;

    setTransfers((current) => [transfer, ...current]);
    setPillMode('transferring');

    stopTicker();
    timerRef.current = window.setInterval(() => {
      setTransfers((current) =>
        current.map((item) => {
          if (item.id !== transfer.id) return item;
          const nextBytes = Math.min(item.fileSize, item.bytesTransferred + Math.max(item.fileSize / 18, 180_000));
          if (nextBytes >= item.fileSize) {
            stopTicker();
            setPillMode('delivered');
            setSelectedFile(null);
            return { ...item, bytesTransferred: item.fileSize, state: 'completed' };
          }
          return {
            ...item,
            bytesTransferred: nextBytes,
            state: item.state === 'accepted' ? 'transferring' : item.state,
          };
        }),
      );
    }, 280);
  }, [connections, recipient, selectedFile, stopTicker]);

  const cancelTransfer = useCallback(() => {
    stopTicker();
    setTransfers((current) =>
      current.map((item) =>
        item.state === 'transferring' || item.state === 'accepted'
          ? { ...item, state: 'cancelled' }
          : item,
      ),
    );
    setSelectedFile(null);
    setRecipient(null);
    setPillMode(incoming ? 'incoming' : 'idle');
  }, [incoming, stopTicker]);

  const acceptIncoming = useCallback((item?: InboxItem) => {
    const accepted = item ?? incoming;
    if (!accepted) return;
    setInbox((current) => current.filter((entry) => entry.id !== accepted.id));
    setIncoming((current) => (current?.id === accepted.id ? null : current));
    const transfer: TransferItem = {
      id: `rx-${accepted.id}`,
      peer: accepted.from,
      fileName: accepted.fileName,
      fileSize: accepted.fileSize,
      direction: 'incoming',
      state: 'transferring',
      route: accepted.route,
      bytesTransferred: 0,
      path: `/Users/demo/Downloads/${accepted.fileName}`,
    };
    setTransfers((current) => [transfer, ...current]);
    setPillMode('transferring');
    stopTicker();
    timerRef.current = window.setInterval(() => {
      setTransfers((current) =>
        current.map((item) => {
          if (item.id !== transfer.id) return item;
          const nextBytes = Math.min(item.fileSize, item.bytesTransferred + item.fileSize / 16);
          if (nextBytes >= item.fileSize) {
            stopTicker();
            setPillMode('delivered');
            return { ...item, bytesTransferred: item.fileSize, state: 'completed' };
          }
          return { ...item, bytesTransferred: nextBytes };
        }),
      );
    }, 260);
  }, [incoming, stopTicker]);

  const declineIncoming = useCallback((item?: InboxItem) => {
    const declined = item ?? incoming;
    if (!declined) return;
    setInbox((current) => current.filter((entry) => entry.id !== declined.id));
    setIncoming((current) => (current?.id === declined.id ? null : current));
    setPillMode('idle');
  }, [incoming]);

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
  }, []);

  const lookupConnection = useCallback(() => {
    const exact = usernameQuery.trim();
    return connections.find((person) => person.username === exact) ?? null;
  }, [connections, usernameQuery]);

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
      theme,
      setTheme,
      notificationsEnabled,
      setNotificationsEnabled,
      usernameQuery,
      setUsernameQuery,
      dropFile,
      clearFile,
      startSend,
      cancelTransfer,
      acceptIncoming,
      declineIncoming,
      simulateIncoming,
      lookupConnection,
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
      theme,
      setTheme,
      notificationsEnabled,
      usernameQuery,
      dropFile,
      clearFile,
      startSend,
      cancelTransfer,
      acceptIncoming,
      declineIncoming,
      simulateIncoming,
      lookupConnection,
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
