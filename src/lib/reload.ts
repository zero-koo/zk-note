/** Reloading the app without losing what the 사용자 wrote. */

import { writeTyped } from "~/lib/leaving";

type Guard = () => Promise<boolean>;
const guards = new Set<Guard>();

/** Has `isSafeToReload` ask `guard`, which may take a moment to save things, until the returned function is called. */
export function guardReload(guard: Guard): () => void {
  guards.add(guard);
  return () => guards.delete(guard);
}

let holds = 0;

/** Not safe to reload until `work` is over. */
export async function holdReload<T>(work: Promise<T>): Promise<T> {
  holds++;
  try {
    return await work;
  } finally {
    holds--;
  }
}

/** Whether work is under way that a reload would lose. */
export const isReloadHeld = (): boolean => holds > 0;

/**
 * Spread on a field whose text is kept nowhere until the 사용자 submits it.
 * @param saved  What it starts with, which is no loss.
 */
export const lostOnReload = (saved: string) => ({ "data-lost-on-reload": saved });
export const LOST_ON_RELOAD = lostOnReload("");

/** Whether there is text only submitting would save. */
export function hasUnsubmitted(): boolean {
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-lost-on-reload]");
  return [...fields].some(({ value, dataset }) => value.trim() !== "" && value !== dataset.lostOnReload);
}

/** Saves what can be saved. False when a reload would still lose something. */
export async function isSafeToReload(): Promise<boolean> {
  // Titles and names are saved as their fields lose focus.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  writeTyped();
  // Read before the guards save things: work that ends while they do may leave more to save.
  const wasHeld = isReloadHeld();
  const answers = await Promise.all([...guards].map((guard) => guard()));
  return !wasHeld && answers.every(Boolean) && !hasUnsubmitted();
}

/** Does `work` with the screen taking no input: what is written meanwhile would go with the app `work` replaces. */
export async function withoutInput<T>(work: () => Promise<T>): Promise<T> {
  // `work` starts first: a field saves what is in it as it loses focus, which being inert would do too late.
  const working = work();
  document.body.inert = true;
  try {
    return await working;
  } finally {
    document.body.inert = false;
  }
}

/** Reloads without the browser asking whether to leave. */
export function reload(): void {
  window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true });
  window.location.reload();
}
