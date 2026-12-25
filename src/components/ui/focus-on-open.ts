import { useRef } from "react";

/**
 * Base UI moves focus into an open popup a frame late. Until then a key goes to
 * what had focus: the trigger drops End and the first item runs, or the editor
 * takes what was meant for the search. So they take focus as they open, on the
 * first element `first` finds in them, or on the popup itself.
 */
export function useFocusOnOpen(first = "input") {
  const ref = useRef<HTMLDivElement>(null);
  const initialFocus = () => {
    const popup = ref.current;
    if (popup && !popup.contains(document.activeElement)) {
      (popup.querySelector<HTMLElement>(first) ?? popup).focus({ preventScroll: true });
    }
    // Base UI then queues no focus of its own.
    return false;
  };
  return { ref, initialFocus };
}

/** What a dialog gives focus to: its first control, as Base UI does. */
export const FIRST_CONTROL = "input:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href]";

/** A menu opened by a key highlights its first item. Arrows count from the item that has focus. */
export const focusHighlighted = (item: HTMLElement | undefined) => item?.focus({ preventScroll: true });
