/**
 * How the 사용자 came to the 노트 on screen, which decides where it opens with a
 * cursor, if at all (`useOpeningCursor`):
 *  - `made`: by making it just now
 *  - `opened`: by going to it
 *  - `looking`: by going back or forward to it, or straight to one place in it.
 *    They are there for what it shows there, not to go on writing
 */
import { type RouterHistory, useRouterState } from "@tanstack/react-router";

export type NoteArrival = "made" | "opened" | "looking";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The 노트 was made to be opened by this navigation. */
    isNewNote?: true;
  }
}

let wentBackOrForward = false;
let hasTabbed = false;

/** Must be called before the first navigation: a history entry does not say how it was come to. */
export function watchArrivals(history: RouterHistory): void {
  // Back from another site loads the app anew.
  const [load] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  wentBackOrForward = load?.type === "back_forward";
  history.subscribe(({ action }) => {
    // A replaced address, as when a new 노트 gets its real id, is no new arrival.
    if (action.type === "REPLACE") {
      return;
    }
    wentBackOrForward = action.type !== "PUSH";
    hasTabbed = false;
  });
  const onKeyDown = ({ key }: KeyboardEvent) => {
    if (key === "Tab") {
      hasTabbed = true;
    }
  };
  globalThis.addEventListener("keydown", onKeyDown, { capture: true });
}

/**
 * Whether the 사용자 has moved the focus by keyboard since they came. Where the
 * focus is does not tell: the link that opened the 노트 has it too, and so does
 * the button a closing menu gives it back to.
 */
export const hasTabbedSinceArrival = (): boolean => hasTabbed;

export function useNoteArrival(): NoteArrival {
  const { hash, isNewNote } = useRouterState({
    select: ({ location }) => ({ hash: location.hash, isNewNote: location.state.isNewNote }),
  });
  if (wentBackOrForward || hash !== "") {
    return "looking";
  }
  return isNewNote ? "made" : "opened";
}
