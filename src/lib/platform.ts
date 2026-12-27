import { invoke } from '@tauri-apps/api/core';
import type { BinarySource } from './transfer/types';
import {
  GITHUB_LATEST_RELEASE_URL,
  parseGitHubRelease,
  type GitHubReleaseResponse,
  type UpdateInfo,
  type UpdateProgress,
} from './updater';

export interface AppInfo {
  name: string;
  version: string;
}

export interface PillPosition {
  x: number;
  y: number;
}

export interface FileMeta {
  path: string;
  name: string;
  size: number;
}

/** `welcome` is the see-through window the first run plays in; `mobile` is the single Android/iOS activity. */
export type ShellWindow = 'browser' | 'pill' | 'main' | 'welcome' | 'mobile';
export type HostPlatform = 'macos' | 'windows' | 'linux' | 'android' | 'browser';

export interface DroppedFile {
  name: string;
  size: number;
  path?: string;
  /** The real file. Live sends read their bytes from it, a slice at a time. */
  file?: BinarySource;
}

/**
 * Returns true when running inside the Tauri desktop shell.
 */
export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Fetches app metadata via Tauri IPC, falling back gracefully in browser mode.
 */
export async function getAppInfo(): Promise<AppInfo> {
  if (isTauriRuntime()) {
    return invoke<AppInfo>('get_app_info');
  }
  return { name: 'Courier', version: '0.1.0' };
}

export function detectBrowserPlatform(): HostPlatform {
  if (typeof navigator === 'undefined') return 'browser';
  const value = `${navigator.userAgent} ${navigator.platform}`.toLowerCase();
  if (value.includes('android')) return 'android';
  if (value.includes('mac')) return 'macos';
  if (value.includes('win')) return 'windows';
  if (value.includes('linux')) return 'linux';
  return 'browser';
}

export async function getHostPlatform(): Promise<HostPlatform> {
  if (isTauriRuntime()) {
    const platform = await invoke<string>('get_platform');
    if (
      platform === 'macos' ||
      platform === 'windows' ||
      platform === 'linux' ||
      platform === 'android'
    ) {
      return platform;
    }
  }
  return detectBrowserPlatform();
}

export function platformDeviceLabel(platform: HostPlatform): string {
  if (platform === 'macos') return 'This Mac';
  if (platform === 'windows') return 'This PC';
  if (platform === 'linux') return 'This Linux device';
  if (platform === 'android') return 'This phone';
  return 'This device';
}

export async function getShellWindow(): Promise<ShellWindow> {
  if (!isTauriRuntime()) return 'browser';
  const platform = await getHostPlatform();
  if (platform === 'android') return 'mobile';
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const { label } = getCurrentWindow();
  return label === 'pill' || label === 'welcome' ? label : 'main';
}

export async function toggleMainWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('toggle_main_window');
  }
}

/** Opens the see-through window the welcome plays in, over the whole desktop. */
export async function openWelcomeWindow(): Promise<void> {
  if (isTauriRuntime()) await invoke('open_welcome');
}

/** Ends the welcome and opens the app proper. */
export async function closeWelcomeWindow(): Promise<void> {
  if (isTauriRuntime()) await invoke('close_welcome');
}

/** Shows this window, once there is something in it to see. */
export async function showOwnWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().show();
  await getCurrentWindow().setFocus();
}

/**
 * Linux keeps the pill's window back until its page has loaded, because an
 * empty see-through window shows whatever was in memory. Never takes focus.
 */
export async function showPillWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  if (!(await getCurrentWindow().isVisible())) await getCurrentWindow().show();
}

/** The middle of the resting pill, measured in the welcome window. */
export async function getPillSpot(): Promise<PillPosition | null> {
  return isTauriRuntime() ? invoke<PillPosition>('pill_spot') : null;
}

async function listenPlain(name: string, onEvent: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen(name, onEvent);
}

/** Fires when the welcome window goes, however it was closed. */
export const listenWelcomeClosed = (onClosed: () => void) => listenPlain('welcome:closed', onClosed);

/** Fires just before the main window appears. */
export const listenMainShown = (onShown: () => void) => listenPlain('main:shown', onShown);

/** What the title bar buttons do, where Courier draws its own. */
export async function windowAction(action: 'minimize' | 'maximize' | 'close'): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const own = getCurrentWindow();
  if (action === 'minimize') await own.minimize();
  else if (action === 'maximize') await own.toggleMaximize();
  else await own.close();
}

/** Reports whether this window is maximised, now and whenever that changes. */
export async function listenMaximized(onChange: (maximized: boolean) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const own = getCurrentWindow();
  const report = async () => onChange(await own.isMaximized());
  await report();
  return own.onResized(() => void report());
}

/** Lets clicks fall through the pill window while there is no pill in it. */
export async function setPillClickThrough(through: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setIgnoreCursorEvents(through);
}

export async function getPillPosition(): Promise<PillPosition | null> {
  if (isTauriRuntime()) {
    return invoke<PillPosition | null>('get_pill_position');
  }
  return null;
}

export async function setPillPosition(position: PillPosition): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('set_pill_position', { x: position.x, y: position.y });
  }
}

export async function getRememberPillPosition(): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>('get_remember_pill_position');
  }
  return false;
}

export async function setRememberPillPosition(enabled: boolean): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('set_remember_pill_position', { enabled });
  }
}

export async function resizePillWindow(width: number, height: number): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('resize_pill', { width, height });
  }
}

/** Takes the pill off the Windows taskbar, where it has no room to stand upright. */
export async function liftPill(): Promise<void> {
  if (isTauriRuntime()) await invoke('lift_pill');
}

export interface PillGlassShape {
  width: number;
  height: number;
  radius: number;
  durationMs: number;
}

/** Morphs the native Liquid Glass view that sits behind the pill (macOS only). */
export async function shapePillGlass(shape: PillGlassShape): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('shape_pill_glass', { ...shape });
  }
}

/** How the pill sits on screen. See `docs/contracts.md`. */
export type PillStyle = 'notch' | 'glass' | 'taskbar' | 'floating' | 'mobile';

/** What the OS paints behind the web content, if anything. */
export type ShellMaterial = 'liquid-glass' | 'vibrancy' | 'mica' | 'none';

export interface ShellInfo {
  os: HostPlatform;
  material: ShellMaterial;
  /** Whether windows can be see-through. False on Linux without a compositor. */
  seeThrough: boolean;
  pill: {
    style: PillStyle;
    /** Physical notch size in points. Zero when there is no notch. */
    notchWidth: number;
    notchHeight: number;
    /** Taskbar thickness in logical pixels. Zero when the pill is not on one. */
    dockHeight: number;
    /** The edges that stay planted while the pill grows. */
    anchor: 'top' | 'bottom';
    side: 'left' | 'center' | 'right';
  };
}

const PILL_STYLES: PillStyle[] = ['notch', 'glass', 'taskbar', 'floating', 'mobile'];

/**
 * Browsers cannot see a notch, so Macs get the notch island, Android gets the
 * mobile pill, and everyone else the floating pill. `?pill=...` previews the other shells.
 */
export function browserShellInfo(
  os: HostPlatform = detectBrowserPlatform(),
  search: string = typeof window === 'undefined' ? '' : window.location.search,
): ShellInfo {
  const requested = new URLSearchParams(search).get('pill') as PillStyle | null;
  const style =
    requested && PILL_STYLES.includes(requested)
      ? requested
      : os === 'macos'
        ? 'notch'
        : os === 'android'
          ? 'mobile'
          : 'floating';
  return {
    os,
    material: 'none',
    seeThrough: false,
    pill: {
      style,
      notchWidth: style === 'notch' ? 172 : 0,
      notchHeight: style === 'notch' ? 34 : 0,
      dockHeight: style === 'taskbar' ? 48 : 0,
      anchor: style === 'taskbar' || style === 'mobile' ? 'bottom' : 'top',
      side: 'center',
    },
  };
}

export async function getShellInfo(): Promise<ShellInfo> {
  if (!isTauriRuntime()) return browserShellInfo();
  return invoke<ShellInfo>('get_shell_info');
}

/** Fires when the pill changes screens or crosses the middle of one. */
export async function listenShellInfo(onChange: (info: ShellInfo) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<ShellInfo>('shell:changed', (event) => onChange(event.payload));
}

const SYNC_EVENT = 'courier:sync';

/** Tells the other Courier window that stored preferences or the session changed. */
export async function broadcastSync(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { emit } = await import('@tauri-apps/api/event');
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await emit(SYNC_EVENT, { from: getCurrentWindow().label });
}

export async function listenSync(onSync: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const own = getCurrentWindow().label;
  const unlisten = await listen<{ from: string }>(SYNC_EVENT, (event) => {
    if (event.payload.from !== own) onSync();
  });
  // The nudge can outrun the write it is about, because each window has its own
  // process. The storage event only fires once the new value can be read here.
  window.addEventListener('storage', onSync);
  return () => {
    unlisten();
    window.removeEventListener('storage', onSync);
  };
}

/** Native window materials follow the app's theme rather than the page's. */
export async function setNativeTheme(theme: 'system' | 'dark' | 'light'): Promise<void> {
  if (isTauriRuntime()) await invoke('set_app_theme', { theme });
}

/** Shows an OS notification. In a browser this needs permission already granted. */
export async function notify(title: string, body: string): Promise<void> {
  if (isTauriRuntime()) {
    // Desktop runs the store in both windows (only pill speaks up); mobile has one window.
    const win = await getShellWindow();
    if (win === 'pill' || win === 'mobile') await invoke('notify', { title, body });
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(title, { body });
  }
}

/** Native Android bridge attached by `MainActivity.kt` when running in the APK. */
interface CourierAndroidBridge {
  openUrl(url: string): boolean;
  requestNotificationPermission(): void;
  openDownloads(): boolean;
  beginSave(name: string, mimeType: string): string;
  writeChunk(handle: string, base64Chunk: string): void;
  finishSave(handle: string): string;
  abortSave(handle: string): void;
}

function getAndroidBridge(): CourierAndroidBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { CourierAndroid?: CourierAndroidBridge }).CourierAndroid;
  return bridge && typeof bridge.openUrl === 'function' ? bridge : null;
}

const SAVE_CHUNK_BYTES = 256 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)));
  }
  return btoa(binary);
}

export async function requestNotificationAccess(): Promise<void> {
  if (isTauriRuntime()) {
    const bridge = getAndroidBridge();
    if (bridge) bridge.requestNotificationPermission();
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    await Notification.requestPermission();
  }
}

/** `null` when the platform has no launch-at-login setting (browsers / mobile). */
export async function getLaunchAtLogin(): Promise<boolean | null> {
  if (!isTauriRuntime()) return null;
  if ((await getHostPlatform()) === 'android') return null;
  return invoke<boolean>('get_launch_at_login');
}

export async function setLaunchAtLogin(enabled: boolean): Promise<void> {
  if (isTauriRuntime()) await invoke('set_launch_at_login', { enabled });
}

/**
 * Saves a received file. The desktop app writes to Downloads and returns the
 * path; a browser starts a normal download and has no path to give back.
 */
export async function saveReceivedFile(
  name: string,
  data: Uint8Array,
  mimeType: string,
): Promise<string | null> {
  if (isTauriRuntime()) {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.beginSave === 'function') {
      let handle: string | null = null;
      try {
        handle = bridge.beginSave(name, mimeType || 'application/octet-stream');
        for (let offset = 0; offset < data.byteLength; offset += SAVE_CHUNK_BYTES) {
          const slice = data.subarray(offset, Math.min(offset + SAVE_CHUNK_BYTES, data.byteLength));
          bridge.writeChunk(handle, bytesToBase64(slice));
        }
        return bridge.finishSave(handle);
      } catch (err) {
        if (handle) {
          try {
            bridge.abortSave(handle);
          } catch {
            // Ignore abort failures before falling back
          }
        }
        console.warn('[courier] Android MediaStore save failed, falling back to app storage:', err);
      }
    }
    return invoke<string>('save_received_file', data, {
      headers: { 'x-file-name': encodeURIComponent(name) },
    });
  }
  const url = URL.createObjectURL(
    new Blob([data as BlobPart], { type: mimeType || 'application/octet-stream' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return null;
}

export async function startWindowDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  // The pill's shell has to know a drag from its own moves, to dock it again.
  if ((await getShellWindow()) === 'pill') {
    await invoke('drag_pill');
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().startDragging();
}

export async function openFileLocation(path: string): Promise<void> {
  if (isTauriRuntime()) {
    const bridge = getAndroidBridge();
    if (bridge && typeof bridge.openDownloads === 'function') {
      bridge.openDownloads();
      return;
    }
    await invoke('open_file_location', { path });
  }
}

export async function getFileMeta(path: string): Promise<FileMeta | null> {
  if (!isTauriRuntime()) return null;
  return invoke<FileMeta>('get_file_meta', { path });
}

/**
 * Checks GitHub Releases for a newer Courier version. Uses the native Rust
 * updater inside Tauri and falls back to `fetch` in browser preview mode.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (isTauriRuntime()) {
    return invoke<UpdateInfo | null>('check_for_update');
  }
  const info = await getAppInfo();
  const response = await fetch(GITHUB_LATEST_RELEASE_URL, {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) {
    throw new Error(`Update check failed with HTTP ${response.status}.`);
  }
  const release = (await response.json()) as GitHubReleaseResponse;
  return parseGitHubRelease(release, info.version, detectBrowserPlatform());
}

/**
 * Downloads, verifies SHA-256, replaces the app directory in place, and
 * relaunches inside Tauri. In browser mode, opens the release download page.
 */
export async function installUpdate(update: UpdateInfo): Promise<void> {
  if (isTauriRuntime()) {
    if ((await getHostPlatform()) === 'android') {
      const target = update.downloadUrl || update.releaseUrl;
      const bridge = getAndroidBridge();
      if (bridge && bridge.openUrl(target)) {
        return;
      }
      if (typeof window !== 'undefined') {
        window.open(target, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    await invoke('install_update', { update });
    return;
  }
  if (typeof window !== 'undefined') {
    window.open(update.releaseUrl, '_blank', 'noopener,noreferrer');
  }
}

export async function listenUpdateProgress(
  onProgress: (progress: UpdateProgress) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => undefined;
  const { listen } = await import('@tauri-apps/api/event');
  return listen<UpdateProgress>('update:progress', (event) => onProgress(event.payload));
}

export function readBrowserDrop(event: { dataTransfer?: DataTransfer | null }): DroppedFile[] {
  const list = event.dataTransfer?.files;
  if (!list || list.length === 0) return [];
  return Array.from(list).map((file) => ({
    name: file.name,
    size: file.size,
    file,
  }));
}

/** A dropped file on disk, read through the shell only as slices are needed. */
async function openDroppedFile(path: string): Promise<BinarySource> {
  const { name, size } = await invoke<FileMeta>('get_file_meta', { path });
  return {
    name,
    size,
    slice: (start, end) => ({
      arrayBuffer: () => invoke<ArrayBuffer>('read_dropped_file', { path, start, end }),
    }),
  };
}

/**
 * WebKitGTK tells a page that something is being dragged but never hands over
 * the files, so on Linux the shell catches drops itself. This replays them as
 * the DOM drag events every other platform sends. Elsewhere the shell leaves
 * drops to the webview (`dragDropEnabled: false`) and this never fires.
 */
export async function bridgeNativeDrops(): Promise<() => void> {
  if (!isTauriRuntime() || detectBrowserPlatform() === 'android') return () => {};
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  let over: Element | null = null;

  const fire = (type: string, target: Element, related: Element | null = null, files: BinarySource[] = []) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, relatedTarget: related });
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files } });
    target.dispatchEvent(event);
  };
  // GTK reports logical pixels, which are CSS pixels, whatever the type says.
  const under = ({ x, y }: { x: number; y: number }) =>
    document.elementFromPoint(x, y) ?? document.documentElement;

  return getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === 'leave') {
      if (over) fire('dragleave', over);
      over = null;
      return;
    }
    if (payload.type === 'drop') {
      over = null;
      void Promise.all(payload.paths.map(openDroppedFile))
        .catch(() => [])
        .then((files) => fire('drop', under(payload.position), null, files));
      return;
    }
    const next = under(payload.position);
    if (next !== over) {
      fire('dragenter', next, over);
      if (over) fire('dragleave', over, next);
      over = next;
    }
    fire('dragover', next);
  });
}
