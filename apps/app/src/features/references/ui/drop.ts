import { useEffect, useState, type RefObject } from 'react';
import { Platform } from 'react-native';

export interface Dropped {
  files: File[];
  /** Folders in the drop (their contents are not read). */
  folders: number;
}

/**
 * Files dragged onto `ref` (web and the desktop app; iOS has no drag and drop here): `drag` is true
 * while files hover over it, and `onDrop` gets the files plus how many folders were in the drop.
 * The same listener shape as the inbox page (A3), with folders told apart by webkitGetAsEntry.
 */
export function useFileDrop(ref: RefObject<unknown>, onDrop: (d: Dropped) => void, enabled = true): boolean {
  const [drag, setDrag] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || !enabled) return undefined;
    const el = ref.current as HTMLElement | null;
    if (!el?.addEventListener) return undefined;
    let depth = 0;
    const has = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth++;
      setDrag(true);
    };
    const over = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDrag(false);
    };
    const drop = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setDrag(false);
      const items = Array.from(e.dataTransfer?.items ?? []);
      const isDir = (i: DataTransferItem) => (i as DataTransferItem & { webkitGetAsEntry?: () => { isDirectory: boolean } | null }).webkitGetAsEntry?.()?.isDirectory === true;
      const folders = items.filter((i) => i.kind === 'file' && isDir(i)).length;
      const files = items.length
        ? items.filter((i) => i.kind === 'file' && !isDir(i)).map((i) => i.getAsFile()).filter((f): f is File => !!f)
        : Array.from(e.dataTransfer?.files ?? []);
      onDrop({ files, folders });
    };
    el.addEventListener('dragenter', enter);
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', drop);
    return () => {
      el.removeEventListener('dragenter', enter);
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop);
    };
  }, [ref, onDrop, enabled]);
  return drag;
}
