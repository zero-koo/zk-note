/**
 * What was written in 적기 and is not in its 노트 or 태스크 yet, on a device without the 빠른 캡처 window (ADR-0056).
 * The window's own are files of the desktop app (tauri-capture.ts). `PutCapturesIn` puts both in.
 *
 * Any tab may put them in, but only one: the tab that has the lock of a capture, which goes with the tab.
 */

import { forgetAtOnce, keepAtOnce, keysUnder } from "./kept-at-once.ts";
import { noop } from "./noop.ts";
import type { Capture, WaitingCaptures } from "./platform/types.ts";

const PREFIX = "zk-note.captures.";
const ofUser = (userId: string) => `${PREFIX}${userId}.`;

const listeners = new Set<() => void>();
/** Whether this tab has each, and what lets go of it. */
const claims = new Map<string, { isOurs: Promise<boolean>; release: () => void }>();

function claim(key: string): Promise<boolean> {
  const before = claims.get(key);
  if (before) {
    return before.isOurs;
  }
  let release: () => void = noop;
  const isOver = new Promise<void>((resolve) => {
    release = resolve;
  });
  const isOurs = new Promise<boolean>((resolve, reject) => {
    navigator.locks
      .request(key, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        return lock === null ? undefined : isOver;
      })
      .catch(reject);
  });
  claims.set(key, { isOurs, release });
  // Asked for again the next time: the tab that has it may close before it is done.
  const forget = () => claims.delete(key);
  void isOurs.then((ours) => ours || forget(), forget);
  return isOurs;
}

/** Throws where there is no room. */
export function keepCapture(userId: string, capture: Capture): void {
  keepAtOnce(ofUser(userId) + capture.id, JSON.stringify(capture));
  for (const listener of listeners) {
    listener();
  }
}

const read = (keys: string[]): Capture[] =>
  keys
    .flatMap((key) => {
      // Another tab may have put it in since.
      const value = localStorage.getItem(key);
      return value === null ? [] : [JSON.parse(value) as Capture];
    })
    .sort((a, b) => a.at - b.at);

export const keptCaptures: WaitingCaptures = {
  async waiting(userId) {
    const keys = keysUnder(ofUser(userId));
    const ours = await Promise.all(keys.map(claim));
    return read(keys.filter((_, i) => ours[i]));
  },
  all: async (userId) => read(keysUnder(ofUser(userId))),
  async remove(userId, id) {
    const key = ofUser(userId) + id;
    forgetAtOnce(key);
    claims.get(key)?.release();
    claims.delete(key);
  },
  onChanged(listener) {
    // Discarded in another tab, one must not go in from here.
    const onStorage = ({ key, newValue }: StorageEvent) => {
      if (key?.startsWith(PREFIX) && newValue === null) {
        listener();
      }
    };
    listeners.add(listener);
    globalThis.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      globalThis.removeEventListener("storage", onStorage);
    };
  },
};
