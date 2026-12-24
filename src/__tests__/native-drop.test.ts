import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type DropEvent = { payload: { type: string; paths?: string[]; position?: { x: number; y: number } } };
const native = vi.hoisted(() => ({ handler: null as ((event: DropEvent) => void) | null, invoke: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: native.invoke }));
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: (event: DropEvent) => void) => {
      native.handler = handler;
      return () => {
        native.handler = null;
      };
    },
  }),
}));

import { bridgeNativeDrops } from '../lib/platform';
import { pickFile } from '../lib/useFileDrag';

const position = { x: 5, y: 5 };

describe('native drops on Linux', () => {
  let target: HTMLElement;

  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    target = document.body.appendChild(document.createElement('button'));
    document.elementFromPoint = () => target;
    native.invoke.mockReset();
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    target.remove();
  });

  it('reach the element under the pointer as an ordinary file drop', async () => {
    native.invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => {
      if (command === 'get_file_meta') return { path: args.path, name: 'photo.jpg', size: 6 };
      return new Uint8Array([3, 4]).buffer;
    });
    const seen: string[] = [];
    for (const type of ['dragenter', 'dragover', 'dragleave']) target.addEventListener(type, () => seen.push(type));
    const dropped = new Promise<DragEvent>((resolve) => target.addEventListener('drop', resolve as never));

    const stop = await bridgeNativeDrops();
    native.handler!({ payload: { type: 'enter', paths: ['/a/photo.jpg', '/a/b.txt'], position } });
    native.handler!({ payload: { type: 'over', position } });
    native.handler!({ payload: { type: 'drop', paths: ['/a/photo.jpg', '/a/b.txt'], position } });

    const file = pickFile(await dropped)!;
    expect(seen).toEqual(['dragenter', 'dragover', 'dragover']);
    expect(file).toMatchObject({ name: 'photo.jpg', size: 6, skipped: 1 });

    // Bytes come off the disk one slice at a time.
    const bytes = await file.file!.slice(2, 4).arrayBuffer();
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array([3, 4]));
    expect(native.invoke).toHaveBeenLastCalledWith('read_dropped_file', { path: '/a/photo.jpg', start: 2, end: 4 });
    stop();
    expect(native.handler).toBeNull();
  });

  it('still end the drag when the file cannot be read', async () => {
    native.invoke.mockRejectedValue('not a file');
    const dropped = new Promise<DragEvent>((resolve) => target.addEventListener('drop', resolve as never));
    await bridgeNativeDrops();
    native.handler!({ payload: { type: 'drop', paths: ['/a/folder'], position } });
    expect(pickFile(await dropped)).toBeNull();
  });
});
