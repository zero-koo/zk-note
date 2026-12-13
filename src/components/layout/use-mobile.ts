/**
 * Whether the window is narrow enough for the mobile shell (DESIGN.md
 * 「Layout › 반응형」). Styling alone uses the `mobile:` variant; this hook is
 * for the parts that mount differently, such as the sidebar drawer and tab bar.
 */
import { useSyncExternalStore } from "react";

export const MOBILE_QUERY = "(width <= 760px)";

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  );
}
