import { useEffect } from 'react';
import { useCourierStore } from '../state/courier-store';
import type { SelectedFile } from './model';
import { bridgeNativeDrops, readBrowserDrop } from './platform';

const carriesFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files');

/** All files dropped at once, supporting batch sending. */
export function pickFiles(event: { dataTransfer?: DataTransfer | null }): SelectedFile[] {
  return readBrowserDrop(event);
}

/** The first file Courier will send from a drop, noting how many it leaves out. */
export function pickFile(event: { dataTransfer?: DataTransfer | null }): SelectedFile | null {
  const files = readBrowserDrop(event);
  if (!files[0]) return null;
  return { ...files[0], skipped: files.length - 1 };
}

/**
 * Window-wide file dragging. Files dropped anywhere that nobody claimed are
 * staged in the pill (supporting multi-file batches), and never navigate the webview.
 */
export function useFileDrag(): void {
  const { dropFiles, setDragActive } = useCourierStore();

  useEffect(() => {
    let stopped = false;
    let stop: (() => void) | undefined;
    void bridgeNativeDrops().then((unlisten) => {
      if (stopped) unlisten();
      else stop = unlisten;
    });
    return () => {
      stopped = true;
      stop?.();
    };
  }, []);

  useEffect(() => {
    let leaving: number | undefined;
    const onOver = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      window.clearTimeout(leaving);
      setDragActive(true);
    };
    const onLeave = (event: DragEvent) => {
      if (event.relatedTarget !== null) return;
      // Left the window, or a mid-drag pill resize briefly interrupted WebView2.
      window.clearTimeout(leaving);
      leaving = window.setTimeout(() => setDragActive(false), 260);
    };
    const onDrop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      window.clearTimeout(leaving);
      setDragActive(false);
      const files = pickFiles(event);
      if (files.length > 0) dropFiles(files);
    };
    window.addEventListener('dragenter', onOver);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.clearTimeout(leaving);
      window.removeEventListener('dragenter', onOver);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [dropFiles, setDragActive]);
}
