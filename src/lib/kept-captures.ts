/**
 * What was written in 적기 and is not in its 노트 or 태스크 yet, on a device without the 빠른 캡처 window (ADR-0056).
 * The window's own are files of the desktop app (tauri-capture.ts). `PutCapturesIn` puts both in.
 *
 * They are in IndexedDB: Chrome writes localStorage down up to a minute later, and killed before that it forgets.
 *
 * Any tab may put them in, but only one: the tab that has the lock of a capture, which goes with the tab.
 */

import { deviceDatabase, keysOf } from "./device-db.ts";
import { forgetAtOnce, keysUnder } from "./kept-at-once.ts";
import { known } from "./known.ts";
import { noop } from "./noop.ts";
import type { Capture, WaitingCaptures } from "./platform/types.ts";

const STORE = "captures";
interface Row extends Capture {
  owner: string;
}
const store = deviceDatabase("zk-note-captures", { [STORE]: ["owner", "id"] });

/** Begins the name of the lock of each. Versions before kept it under that in localStorage, and a tab still open on one does. */
const PREFIX = "zk-note.captures.";
const ofUser = (userId: string) => `${PREFIX}${userId}.`;

const listeners = new Set<() => void>();
/** Tells the tabs of one removed: discarded in another, it must not go in from here. */
const removals = () => new BroadcastChannel(`${PREFIX}removed`);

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

const put = (owner: string, capture: Capture) =>
  store((tx) => void tx.objectStore(STORE).put({ ...capture, owner } satisfies Row));

/** Resolves once it is on this device, whatever happens to the browser. Rejects where there is no room. */
export async function keepCapture(userId: string, capture: Capture): Promise<void> {
  await put(userId, capture);
  for (const listener of listeners) {
    listener();
  }
}

const inLocalStorage = (userId: string): Capture[] =>
  keysUnder(ofUser(userId)).map((key) => JSON.parse(known(localStorage.getItem(key), "a key just listed")) as Capture);

async function read(userId: string): Promise<Capture[]> {
  // This first: one being moved is in both, and must not be missed in either.
  const old = inLocalStorage(userId);
  const rows = await store((tx) => tx.objectStore(STORE).getAll(keysOf(userId)) as IDBRequest<Row[]>, "readonly");
  const kept = [...old, ...(rows ?? []).map(({ owner: _, ...capture }) => capture)];
  return [...new Map(kept.map((capture) => [capture.id, capture])).values()].sort((a, b) => a.at - b.at);
}

export const keptCaptures: WaitingCaptures = {
  async waiting(userId) {
    const claimed = async ({ id }: Capture) => ((await claim(ofUser(userId) + id)) ? [id] : []);
    const ours = new Set((await Promise.all((await read(userId)).map(claimed))).flat());
    const move = async (capture: Capture) => {
      try {
        await put(userId, capture);
        forgetAtOnce(ofUser(userId) + capture.id);
      } catch (error) {
        console.error("전에 적은 글을 옮기지 못해 그 자리에서 읽습니다:", error);
      }
    };
    await Promise.all(
      inLocalStorage(userId)
        .filter(({ id }) => ours.has(id))
        .map(move),
    );
    // Another tab may have put one in before it was claimed here.
    return (await read(userId)).filter(({ id }) => ours.has(id));
  },
  all: read,
  async remove(userId, id) {
    const key = ofUser(userId) + id;
    // From here first: what is being moved then goes before it is deleted there, and not after.
    forgetAtOnce(key);
    await store((tx) => void tx.objectStore(STORE).delete([userId, id]));
    claims.get(key)?.release();
    claims.delete(key);
    const tabs = removals();
    tabs.postMessage(null);
    tabs.close();
  },
  onChanged(listener) {
    const tabs = removals();
    tabs.addEventListener("message", listener);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      tabs.close();
    };
  },
};
