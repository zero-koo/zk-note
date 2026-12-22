/**
 * Whether the window is narrow enough for the mobile shell (DESIGN.md
 * 「Layout › 반응형」). Styling alone uses the `mobile:` variant; this hook is
 * for the parts that mount differently, such as the sidebar drawer and tab bar.
 */
import { useCallback, useSyncExternalStore } from "react";

export const MOBILE_QUERY = "(width <= 760px)";

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const useIsMobile = (): boolean => useMediaQuery(MOBILE_QUERY);
