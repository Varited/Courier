import { useEffect } from 'react';
import { useCourierStore } from '../state/courier-store';
import type { SelectedFile } from './model';
import { bridgeNativeDrops, readBrowserDrop } from './platform';

const carriesFiles = (event: DragEvent) =>
  Array.from(event.dataTransfer?.types ?? []).includes('Files');

/** The one file Courier will send from a drop, noting how many it leaves out. */
export function pickFile(event: { dataTransfer?: DataTransfer | null }): SelectedFile | null {
  const files = readBrowserDrop(event);
  if (!files[0]) return null;
  return { ...files[0], skipped: files.length - 1 };
}

/**
 * Window-wide file dragging. A file dropped anywhere that nobody claimed is
 * staged in the pill, and never makes the webview navigate to it.
 */
export function useFileDrag(): void {
  const { dropFile, setDragActive } = useCourierStore();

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
      window.clearTimeout(leaving);
      setDragActive(true);
    };
    const onLeave = (event: DragEvent) => {
      if (event.relatedTarget !== null) return;
      // Left the window, or so WebKit says: it also omits the related target
      // between two elements, and then the next dragover follows at once.
      window.clearTimeout(leaving);
      leaving = window.setTimeout(() => setDragActive(false), 120);
    };
    const onDrop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      window.clearTimeout(leaving);
      setDragActive(false);
      const file = pickFile(event);
      if (file) dropFile(file);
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
  }, [dropFile, setDragActive]);
}
