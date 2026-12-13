/**
 * Debounced saving of a 노트's edits (ARCHITECTURE §4.1: debounce 500ms).
 *
 * Edits arrive as patches — a new title, a new body document, or both — and
 * are merged into one pending patch, so a burst of typing becomes a single
 * save. At most one save is in flight; edits made while it runs are
 * held and sent after it, so a slow save never lets an older body overwrite a
 * newer one. A failed save keeps its patch pending and is retried on the next
 * edit or flush rather than dropped.
 *
 * Not here: what a refused save means. `save` decides that, and reports a
 * refusal it cannot get past (a body over the size limit) by throwing, which
 * keeps the patch pending like any other failure. A body saved from a stale
 * version is not one: it lands in a 충돌 사본 (ADR-0014).
 */

/** `doc` is the body as the ProseMirror JSON string it is stored as. */
export type NotePatch = { title?: string; doc?: string };

export type AutosaveStatus = "saved" | "pending" | "saving" | "error";

export interface Autosave {
  /** Record an edit. Starts (or restarts) the debounce. */
  change(patch: NotePatch): void;
  /** Save whatever is pending now. Resolves once nothing is pending or in flight. */
  flush(): Promise<void>;
  /** Stop the timer. Pending edits are not saved — call `flush` first for that. */
  dispose(): void;
  /** The edits not saved yet, in flight or pending; null when everything is saved. */
  unsaved(): NotePatch | null;
}

export interface AutosaveOptions {
  save: (patch: NotePatch) => Promise<unknown>;
  delayMs?: number;
  onStatus?: (status: AutosaveStatus) => void;
}

export const AUTOSAVE_DELAY_MS = 500;

export function createAutosave({
  save,
  delayMs = AUTOSAVE_DELAY_MS,
  onStatus,
}: AutosaveOptions): Autosave {
  /** Edits not yet handed to `save`. */
  let pending: NotePatch | null = null;
  /** Edits handed to the save in flight. */
  let sending: NotePatch | null = null;
  /** The save in flight, if any. */
  let active: Promise<void> | null = null;
  /** The debounce fired while a save was in flight; go again when it lands. */
  let rerun = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failed = false;

  const report = () => {
    if (active) onStatus?.("saving");
    else if (pending) onStatus?.(failed ? "error" : "pending");
    else onStatus?.("saved");
  };

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const saveOnce = async () => {
    const patch = pending!;
    pending = null;
    sending = patch;
    try {
      await save(patch);
      failed = false;
      sending = null;
    } catch {
      sending = null;
      // Edits made while this save was out are newer than `patch`. (The cast
      // undoes TS narrowing `pending` to null across the await.)
      pending = { ...patch, ...(pending as NotePatch | null) };
      failed = true;
    }
  };

  const run = (): Promise<void> => {
    if (active) {
      rerun = true;
      return active;
    }
    if (!pending) return Promise.resolve();

    active = saveOnce().finally(() => {
      active = null;
      const again = rerun && pending !== null && !failed;
      rerun = false;
      if (again) void run();
      else report();
    });
    report();
    return active;
  };

  return {
    change(patch) {
      pending = { ...pending, ...patch };
      failed = false;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, delayMs);
      report();
    },

    async flush() {
      clearTimer();
      failed = false;
      while (active || pending) {
        await (active ?? run());
        if (failed) return;
      }
    },

    dispose() {
      clearTimer();
    },

    unsaved() {
      return sending || pending ? { ...sending, ...pending } : null;
    },
  };
}
