/**
 * Writes drafts through to this device as they change. Writes to one draft
 * are coalesced: while one is in flight, only the newest value waits behind it.
 */

import type { DraftHaste, DraftStorage } from "./storage.ts";

export interface DraftWriter {
  /** `null` deletes. */
  write: (key: string, value: string | null) => void;
  /** Have on disk all that is not, before this returns, as far as there is room. */
  keepNow: () => void;
  /** Whether the last write of some draft failed, so it is only in memory. */
  hasFailed: () => boolean;
  /** Whether the draft `key` is on disk as last written. */
  isKept: (key: string) => boolean;
  /**
   * Whether the disk may hold the draft `key` as it was before its last write.
   * Not once that has failed: no wait would help then.
   */
  isOutdated: (key: string) => boolean;
  /** Whether any draft is still on its way to disk. */
  isWriting: () => boolean;
  /** Resolves once every write made so far is over. */
  idle: () => Promise<void>;
  /** Nothing is written from here on, until `resume`. */
  stop: () => void;
  resume: () => void;
}

/** The writes of one draft that are not over. */
interface Slot {
  newest: string | null;
  /** Whether `newest` waits behind the write in flight. */
  isWaiting: boolean;
  running: Promise<void> | null;
  /** An older value was written before `newest`, and may be what is on disk. */
  hasOlder: boolean;
  /** `keepNow` has put `newest` on disk. */
  isKeptNow: boolean;
}

/** @param onWritten  Called when a draft is no longer being written. */
export function createDraftWriter(
  storage: DraftStorage,
  userId: string,
  { onHealth, onWritten }: { onHealth: () => void; onWritten: () => void },
): DraftWriter {
  const slots = new Map<string, Slot>();
  /** The drafts written and not deleted since. */
  const written = new Set<string>();
  /** What could not be written, by key. */
  const failed = new Map<string, string>();
  let stopped = false;

  /** @param value  What failed to be written, or null when nothing did. */
  const mark = (key: string, value: string | null) => {
    const hadFailed = failed.has(key);
    if (value === null) {
      failed.delete(key);
    } else {
      failed.set(key, value);
    }
    if (hadFailed !== failed.has(key)) {
      onHealth();
    }
  };
  /** Returns whether there was room. */
  const putNow = (haste: DraftHaste, key: string, value: string): boolean => {
    try {
      haste.put(userId, key, value);
      return true;
    } catch (error) {
      console.error("떠나기 전 임시 저장 실패:", error);
      return false;
    }
  };

  return {
    write(key, value) {
      if (stopped) {
        return;
      }
      const latest = { newest: value, isWaiting: true, hasOlder: written.has(key), isKeptNow: false };
      const slot: Slot = Object.assign(slots.get(key) ?? { running: null }, latest);
      slots.set(key, slot);
      if (value === null) {
        written.delete(key);
      } else {
        written.add(key);
      }
      if (slot.running !== null) {
        return;
      }
      const drain = async () => {
        while (slot.isWaiting) {
          const next = slot.newest;
          slot.isWaiting = false;
          try {
            if (next === null) {
              await storage.remove(userId, key);
            } else {
              await storage.put(userId, key, next);
            }
            mark(key, null);
          } catch (error) {
            console.error("임시 저장 실패:", error);
            // One that could not be deleted is sent again, and changes nothing.
            mark(key, next);
          }
        }
        slots.delete(key);
        onWritten();
      };
      slot.running = drain();
    },
    keepNow() {
      const { haste } = storage;
      if (stopped || !haste) {
        return;
      }
      for (const [key, slot] of slots) {
        if (slot.newest !== null && !slot.isKeptNow) {
          slot.isKeptNow = putNow(haste, key, slot.newest);
        }
      }
      for (const [key, value] of [...failed]) {
        const slot = slots.get(key);
        if (slot ? slot.isKeptNow : putNow(haste, key, value)) {
          mark(key, null);
        }
      }
    },
    hasFailed: () => failed.size > 0,
    isKept: (key) => !failed.has(key) && (slots.get(key)?.isKeptNow ?? true),
    isOutdated(key) {
      const slot = slots.get(key);
      return slot !== undefined && !slot.isKeptNow && slot.hasOlder;
    },
    isWriting: () => [...slots.values()].some((slot) => !slot.isKeptNow),
    async idle() {
      while (slots.size > 0) {
        await Promise.all([...slots.values()].map((slot) => slot.running));
      }
    },
    stop() {
      stopped = true;
    },
    resume() {
      stopped = false;
    },
  };
}
