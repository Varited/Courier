import { invoke } from '@tauri-apps/api/core';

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

export type ShellWindow = 'browser' | 'pill' | 'main';
export type HostPlatform = 'macos' | 'windows' | 'linux' | 'browser';

export interface DroppedFile {
  name: string;
  size: number;
  path?: string;
  /** The real browser `File`, present for HTML5 drops (not native Tauri drops). */
  file?: File;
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
  if (value.includes('mac')) return 'macos';
  if (value.includes('win')) return 'windows';
  if (value.includes('linux')) return 'linux';
  return 'browser';
}

export async function getHostPlatform(): Promise<HostPlatform> {
  if (isTauriRuntime()) {
    const platform = await invoke<string>('get_platform');
    if (platform === 'macos' || platform === 'windows' || platform === 'linux') {
      return platform;
    }
  }
  return detectBrowserPlatform();
}

export function platformDeviceLabel(platform: HostPlatform): string {
  if (platform === 'macos') return 'This Mac';
  if (platform === 'windows') return 'This PC';
  if (platform === 'linux') return 'This Linux device';
  return 'This device';
}

export async function getShellWindow(): Promise<ShellWindow> {
  if (!isTauriRuntime()) return 'browser';
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow().label === 'pill' ? 'pill' : 'main';
}

export async function toggleMainWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('toggle_main_window');
  }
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

export async function resizePillWindow(width: number, height: number): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('resize_pill', { width, height });
  }
}

export async function startWindowDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().startDragging();
}

export async function openFileLocation(path: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('open_file_location', { path });
  }
}

export async function getFileMeta(path: string): Promise<FileMeta | null> {
  if (!isTauriRuntime()) return null;
  return invoke<FileMeta>('get_file_meta', { path });
}

export async function listenNativeFileDrop(
  onDrop: (files: DroppedFile[]) => void,
  onHover?: (hovering: boolean) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => undefined;
  }

  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  const unlisten = await getCurrentWindow().onDragDropEvent(async (event) => {
    if (event.payload.type === 'over' || event.payload.type === 'enter') {
      onHover?.(true);
      return;
    }
    if (event.payload.type === 'leave') {
      onHover?.(false);
      return;
    }
    if (event.payload.type === 'drop') {
      onHover?.(false);
      const files: DroppedFile[] = [];
      for (const path of event.payload.paths) {
        const meta = await getFileMeta(path);
        files.push(
          meta ?? {
            name: path.split(/[/\\]/).pop() || path,
            size: 0,
            path,
          },
        );
      }
      if (files.length > 0) onDrop(files);
    }
  });

  return unlisten;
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
