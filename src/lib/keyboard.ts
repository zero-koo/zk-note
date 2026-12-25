/** Whether shortcuts here are pressed with ⌘, not Ctrl. */
export const IS_APPLE =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/u.test(navigator.platform || navigator.userAgent);

/** How long after a press that ends a syllable another may still be the same one. */
export const COMPOSED_MS = 50;

/** Whether a press comes while a syllable is being composed. */
export const isComposing = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === 229;

/** Whether a press at `target` types there, where ⌘Z and letters are the field's own. */
export const isTextField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));

/**
 * Tells a press from the same one sent again: by a key held down, or by Chrome
 * on macOS, which sends the press that ends a syllable a second time, as a
 * plain one.
 */
export function newPresses(): (event: KeyboardEvent, isComposed?: boolean) => boolean {
  let composedAt = Number.NEGATIVE_INFINITY;
  return (event, isComposed = isComposing(event)) => {
    if (event.repeat || event.timeStamp - composedAt < COMPOSED_MS) {
      return false;
    }
    if (isComposed) {
      composedAt = event.timeStamp;
    }
    return true;
  };
}
