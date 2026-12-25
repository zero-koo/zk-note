const SCROLLS = /auto|scroll/u;

/** What scrolls `element`, or null when nothing around it does. */
export function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let at = element?.parentElement ?? null; at !== null; at = at.parentElement) {
    if (SCROLLS.test(getComputedStyle(at).overflowY)) {
      return at;
    }
  }
  return null;
}
