/**
 * Whether a collapsible part of the shell is open, remembered per device in
 * localStorage. Until the 사용자 toggles it, it follows `fallback`. Storage can
 * be missing or refuse writes (private windows, a locked-down WebView); the
 * toggle still works for the session then.
 */
import { useCallback, useState } from "react";

function read(key: string): boolean | null {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? null : value === "open";
  } catch {
    return null;
  }
}

function write(key: string, open: boolean): void {
  try {
    window.localStorage.setItem(key, open ? "open" : "closed");
  } catch {
    // Not remembered on this device; the current session still has it.
  }
}

export function useStoredOpen(
  key: string,
  fallback: boolean,
): [open: boolean, toggle: () => void] {
  const [chosen, setChosen] = useState(() => read(key));
  const open = chosen ?? fallback;
  const toggle = useCallback(() => {
    write(key, !open);
    setChosen(!open);
  }, [key, open]);
  return [open, toggle];
}
