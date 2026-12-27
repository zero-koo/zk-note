/** TRIAL for zk-note#195, not for main: 빠른 캡처 written in the Android app, over the port Chrome gives a page in a TWA. */

import { noop } from "../noop.ts";
import type { Capture, QuickCapture } from "./types.ts";

let waiting: Capture[] = [];
let port: MessagePort | null = null;
const listeners = new Set<() => void>();

/**
 * Those in the outbox already. The app may not have heard so the first time, and offers them again.
 * In IndexedDB, as the outbox is: Chrome writes localStorage down seconds later, and killed before that it has forgotten.
 */
const taken = new Promise<IDBDatabase>((resolve, reject) => {
  const opening = indexedDB.open("trial-captures-taken", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("ids");
  opening.onsuccess = () => resolve(opening.result);
  opening.onerror = () => reject(opening.error);
});

async function isTaken(id: string): Promise<boolean> {
  const asking = (await taken).transaction("ids").objectStore("ids").count(id);
  return new Promise((resolve, reject) => {
    asking.onsuccess = () => resolve(asking.result > 0);
    asking.onerror = () => reject(asking.error);
  });
}

async function markTaken(id: string): Promise<void> {
  const writing = (await taken).transaction("ids", "readwrite");
  writing.objectStore("ids").put(Date.now(), id);
  await new Promise<void>((resolve, reject) => {
    writing.oncomplete = () => resolve();
    writing.onerror = () => reject(writing.error);
  });
}

const tellTaken = (id: string) => port?.postMessage(JSON.stringify({ taken: id }));

async function hear({ data }: MessageEvent): Promise<void> {
  if (data === "") {
    return;
  }
  const { captures } = JSON.parse(data) as { captures: Capture[] };
  const fresh: Capture[] = [];
  for (const capture of captures) {
    if (await isTaken(capture.id)) {
      tellTaken(capture.id);
    } else {
      fresh.push(capture);
    }
  }
  waiting = fresh;
  for (const listener of listeners) {
    listener();
  }
}

globalThis.addEventListener("message", (event) => {
  if (!event.origin.startsWith("android-app://") || event.ports.length === 0) {
    return;
  }
  // biome-ignore lint/suspicious/noConsole: 시험에서 채널이 열린 것을 로그로 확인한다
  console.info("trial: port from", event.origin);
  [port] = event.ports;
  port.onmessage = hear;
  port.postMessage(JSON.stringify({ hello: true }));
});

const none = async () => undefined;

export const androidCapture: QuickCapture = {
  shortcut: async () => ({ keys: null, problem: null }),
  setShortcut: async () => null,
  pauseShortcut: none,
  resumeShortcut: none,
  waiting: async () => waiting,
  async remove(_userId, id) {
    waiting = waiting.filter((capture) => capture.id !== id);
    await markTaken(id);
    tellTaken(id);
  },
  onSaved(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  unsaved: async () => null,
  keepUnsaved: none,
  save: none,
  close: none,
  onOpened: () => noop,
  onOwnerChanged: () => noop,
};
