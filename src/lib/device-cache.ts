/**
 * What the 사용자 last saw, kept on this device so the app opens with it
 * before the server answers (ADR-0026). `useQuery` writes every live result
 * here and reads it back until the next live one; no screen does either.
 *
 * Rows belong to one session of one 사용자 and to one version of `convex/`.
 * Opening for an owner deletes everyone else's rows, so another 사용자 or a
 * version whose results have another shape never reads them. All of them are
 * read into memory at once, because a screen needs its value on its first
 * render.
 *
 * Losing rows costs a wait for the server and nothing else: a failed write is
 * logged and forgotten. What must not be lost is a draft (ADR-0015).
 */

import { convexToJson, jsonToConvex, type Value } from "convex/values";
import type { CacheRow, CacheStorage } from "./device-cache-storage.ts";
import { known } from "./known.ts";

export const DEVICE_CACHE_MAX_BYTES = 50 * 1024 * 1024;

/** How long results are gathered before one write takes them all. */
export const WRITE_DELAY_MS = 250;

export interface DeviceCache {
  /** Settles once stored rows can be read, or cannot be had. Never rejects. */
  readonly ready: Promise<void>;
  /** The same object each time, until a new value is put. */
  get: (key: string) => Value | undefined;
  /** Every value whose key starts with one of `starts`, the last put first. One only expected is after them all. */
  all: (...starts: string[]) => { key: string; value: Value; isExpected: boolean }[];
  put: (key: string, value: Value) => void;
  /** Puts what this device expects the server to say. Any answer is newer. */
  expect: (key: string, value: Value) => void;
  /** Counts as seen, so it outlives what was not. */
  touch: (key: string) => void;
  remove: (key: string) => void;
  /** `bytes` of the room are the unsent edits', which are kept elsewhere and never dropped for these. */
  leaveRoom: (bytes: number) => void;
  /** Nothing is written from here on. */
  close: () => void;
}

/** A result as stored, with its value once read, or one not written out yet. */
type Entry = ({ json: string; value?: Value } | { json: null; value: Value }) & {
  bytes: number;
  usedAt: number;
  receivedAt: number;
  /** Whether `usedAt` is from this run. One write a run says so. */
  seen: boolean;
};

export function createDeviceCache(
  owner: string,
  storage: CacheStorage,
  { maxBytes = DEVICE_CACHE_MAX_BYTES, now = Date.now }: { maxBytes?: number; now?: () => number } = {},
): DeviceCache {
  const entries = new Map<string, Entry>();
  const changed = new Set<string>();
  const removed = new Set<string>();
  let total = 0;
  let others = 0;
  let lastUse = 0;
  let isClosed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // Two results in one millisecond, or a clock set back, still keep their order.
  const nextUse = () => {
    lastUse = Math.max(now(), lastUse + 1);
    return lastUse;
  };

  const schedule = () => {
    timer ??= setTimeout(flush, WRITE_DELAY_MS);
  };

  const drop = (key: string) => {
    total -= entries.get(key)?.bytes ?? 0;
    entries.delete(key);
    changed.delete(key);
    removed.add(key);
  };

  function flush() {
    timer = undefined;
    const written: CacheRow[] = [];
    for (const key of changed) {
      const entry = known(entries.get(key), "a changed entry");
      let json: string;
      if (entry.json === null) {
        try {
          json = JSON.stringify(convexToJson(entry.value));
        } catch {
          // Such as an optimistic update's `undefined` in a list.
          drop(key);
          continue;
        }
        const bytes = new TextEncoder().encode(json).length;
        total += bytes - entry.bytes;
        Object.assign(entry, { json, bytes });
      } else {
        ({ json } = entry);
      }
      written.push({ owner, key, json, bytes: entry.bytes, usedAt: entry.usedAt, receivedAt: entry.receivedAt });
    }
    changed.clear();
    const room = maxBytes - others;
    if (total > room) {
      for (const [key] of [...entries].sort(([, a], [, b]) => a.usedAt - b.usedAt)) {
        if (total <= room) {
          break;
        }
        drop(key);
      }
    }
    const kept = written.filter(({ key }) => entries.has(key));
    const gone = [...removed].map((key) => ({ owner, key }));
    removed.clear();
    if (kept.length + gone.length > 0) {
      storage.write(kept, gone).catch(logFailure);
    }
  }

  const set = (key: string, value: Value, usedAt: number, receivedAt: number) => {
    entries.set(key, { value, json: null, bytes: entries.get(key)?.bytes ?? 0, usedAt, receivedAt, seen: true });
    removed.delete(key);
    changed.add(key);
    schedule();
  };

  const ready = storage.open(owner).then((rows) => {
    for (const { key, json, bytes, usedAt, receivedAt = usedAt } of rows) {
      // What arrived while opening is newer.
      if (entries.has(key) || removed.has(key)) {
        continue;
      }
      entries.set(key, { json, bytes, usedAt, receivedAt, seen: false });
      total += bytes;
      lastUse = Math.max(lastUse, usedAt);
    }
  }, logFailure);

  const readValue = (entry: Entry): Value => {
    if (entry.json === null) {
      return entry.value;
    }
    entry.value ??= jsonToConvex(JSON.parse(entry.json));
    return entry.value;
  };

  return {
    ready,
    get(key) {
      const entry = entries.get(key);
      return entry && readValue(entry);
    },
    all(...starts) {
      return [...entries]
        .filter(([key]) => starts.some((start) => key.startsWith(start)))
        .sort(([, a], [, b]) => b.receivedAt - a.receivedAt)
        .map(([key, entry]) => ({ key, value: readValue(entry), isExpected: entry.receivedAt === 0 }));
    },
    put(key, value) {
      if (isClosed) {
        return;
      }
      const entry = entries.get(key);
      if (entry?.seen && entry.value === value) {
        return;
      }
      const at = nextUse();
      set(key, value, at, at);
    },
    expect(key, value) {
      if (!(isClosed || entries.has(key))) {
        set(key, value, nextUse(), 0);
      }
    },
    touch(key) {
      const entry = entries.get(key);
      if (isClosed || entry === undefined || entry.seen) {
        return;
      }
      entry.seen = true;
      entry.usedAt = nextUse();
      changed.add(key);
      schedule();
    },
    remove(key) {
      if (isClosed) {
        return;
      }
      drop(key);
      schedule();
    },
    leaveRoom(bytes) {
      if (isClosed || bytes === others) {
        return;
      }
      others = bytes;
      schedule();
    },
    close() {
      isClosed = true;
      clearTimeout(timer);
    },
  };
}

function logFailure(error: unknown): void {
  console.error("본 내용을 이 기기에 저장하지 못했습니다:", error);
}
