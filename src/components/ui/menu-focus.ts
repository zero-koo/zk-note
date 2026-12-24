import { useRef } from "react";

/**
 * Base UI moves focus into an open menu a frame late. Until then a key goes to
 * what had focus: the trigger drops End and the first item runs, or the editor
 * takes an Enter. So the menus take focus as they open.
 */
export function useFocusOnOpen() {
  const ref = useRef<HTMLDivElement>(null);
  const initialFocus = () => {
    const popup = ref.current;
    if (popup && !popup.contains(document.activeElement)) popup.focus({ preventScroll: true });
    // Base UI then queues no focus of its own.
    return false;
  };
  return { ref, initialFocus };
}

/** A menu opened by a key highlights its first item. Arrows count from the item that has focus. */
export const focusHighlighted = (item: HTMLElement | undefined) => item?.focus({ preventScroll: true });
