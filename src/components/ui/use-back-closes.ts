import { useCallback, useEffect, useRef, useState } from "react";
import { isAndroid } from "~/lib/android.ts";

/** Chromium only, and not in TypeScript's DOM types yet. */
declare class CloseWatcher extends EventTarget {
  onclose: (() => void) | null;
  destroy(): void;
}

/**
 * Has Android's back close what is open over the screen rather than leave the
 * screen under it. Base UI does this for a Drawer and for nothing else. Only
 * on Android: on a computer the browser takes Escape for the same request.
 */
export function useBackCloses(isOpen: boolean, close: () => void): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!(isOpen && isAndroid() && "CloseWatcher" in globalThis.window)) {
      return;
    }
    const watcher = new CloseWatcher();
    watcher.onclose = () => latest.current();
    return () => watcher.destroy();
  }, [isOpen]);
}

/** What closes each menu and popover open now, but for those that only their owner can close. */
const openPopups = new Set<() => void>();

/** Closes them. A shortcut that opens something else calls this first: focus that goes elsewhere may leave a menu open. */
export function closePopups(): void {
  for (const close of openPopups) {
    close();
  }
}

/** Has `closePopups` close what is open. */
export function useShortcutCloses(isOpen: boolean, close: () => void): void {
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    openPopups.add(close);
    return () => void openPopups.delete(close);
  }, [isOpen, close]);
}

/**
 * For a menu or a popover, which mostly keeps its own open state: spread over
 * its root, it has `useBackCloses` and `closePopups` close it.
 */
export function useBackClosesPopup<Details extends { isCanceled: boolean }>({
  open,
  onOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean, details: Details) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const actionsRef = useRef<{ unmount: () => void; close: () => void }>(null);
  // Without `onOpenChange` a popup held open cannot be closed from here, so back is left alone.
  const canClose = open === undefined ? isOpen : open && onOpenChange !== undefined;
  const close = useCallback(() => actionsRef.current?.close(), []);
  useBackCloses(canClose, close);
  useShortcutCloses(canClose, close);
  return {
    actionsRef,
    onOpenChange: (next: boolean, details: Details) => {
      onOpenChange?.(next, details);
      if (!details.isCanceled) {
        setIsOpen(next);
      }
    },
  };
}
