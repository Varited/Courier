import { invoke } from '@tauri-apps/api/core';

export interface AppInfo {
  name: string;
  version: string;
}

/**
 * Returns true when running inside the Tauri desktop shell.
 */
export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    '__TAURI_INTERNALS__' in window
  );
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
