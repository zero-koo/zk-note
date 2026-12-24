/**
 * Writes drafts through to this device as they change. Writes to one draft
 * are coalesced: while one is in flight, only the newest value waits behind it.
 */

import type { DraftStorage } from "./storage";

export interface DraftWriter {
  /** `null` deletes. */
  write(key: string, value: string | null): void;
  /** Whether the last write of some draft failed, so it is only in memory. */
  hasFailed(): boolean;
  /** Whether the draft `key` is on disk as last written. */
  isKept(key: string): boolean;
  /** Whether everything written is on disk now. */
  isIdle(): boolean;
  /** Resolves once every write made so far is over. */
  idle(): Promise<void>;
  /** Nothing is written from here on, until `resume`. */
  stop(): void;
  resume(): void;
}

export function createDraftWriter(storage: DraftStorage, userId: string, onHealth: () => void = () => {}): DraftWriter {
  /** Per key: the newest value not yet written, and the write in flight. */
  const slots = new Map<string, { next: string | null | undefined; running: Promise<void> | null }>();
  const failed = new Set<string>();
  let stopped = false;

  const mark = (key: string, isFailed: boolean) => {
    if (failed.has(key) === isFailed) return;
    if (isFailed) failed.add(key);
    else failed.delete(key);
    onHealth();
  };

  const isIdle = () => [...slots.values()].every((slot) => slot.running === null);

  return {
    write(key, value) {
      if (stopped) return;
      const slot = slots.get(key) ?? { next: undefined, running: null };
      slots.set(key, slot);
      slot.next = value;
      if (slot.running) return;
      const drain = async () => {
        while (slot.next !== undefined) {
          const value = slot.next;
          slot.next = undefined;
          try {
            if (value === null) await storage.remove(userId, key);
            else await storage.put(userId, key, value);
            mark(key, false);
          } catch (error) {
            console.error("임시 저장 실패:", error);
            // One that could not be deleted is sent again, and changes nothing.
            mark(key, value !== null);
          }
        }
        slots.delete(key);
      };
      slot.running = drain();
    },
    hasFailed: () => failed.size > 0,
    isKept: (key) => !failed.has(key) && !slots.has(key),
    isIdle,
    async idle() {
      while (!isIdle()) await Promise.all([...slots.values()].map((slot) => slot.running));
    },
    stop() {
      stopped = true;
    },
    resume() {
      stopped = false;
    },
  };
}
