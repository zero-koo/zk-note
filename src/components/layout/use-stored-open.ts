/**
 * Whether a collapsible part of the shell is open, remembered per device in
 * localStorage. Until the 사용자 toggles it, it follows `fallback`. Storage can
 * be missing or refuse writes (private windows, a locked-down WebView); the
 * toggle still works for the session then.
 */
import { useCallback, useState } from "react";

export function readStored(key: string): string | null {
  try {
    return globalThis.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    globalThis.localStorage.setItem(key, value);
  } catch {
    // Not remembered on this device; the current session still has it.
  }
}

export function useStoredOpen(key: string, fallback: boolean): [open: boolean, toggle: () => void] {
  const [chosen, setChosen] = useState(() => {
    const value = readStored(key);
    return value === null ? null : value === "open";
  });
  const open = chosen ?? fallback;
  const toggle = useCallback(() => {
    writeStored(key, open ? "closed" : "open");
    setChosen(!open);
  }, [key, open]);
  return [open, toggle];
}
