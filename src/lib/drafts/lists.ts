/**
 * Which tab sends which list of edits (ADR-0026). Each tab has a list of its
 * own. A Web Lock held as long as the tab lives says the list is taken; the
 * lists of closed tabs are taken over, on opening or as the tab that held them
 * closes. An edit is only ever changed and sent by one tab at a time.
 */

/** Stands for the drafts of an app from before there were lists. */
export const LEGACY = "legacy";

/**
 * Hold `own`, and hand `adopt` the lists no living tab holds: those of `found`
 * that are free before this resolves, others as they come free. All are held
 * until `signal` aborts.
 */
export async function claimLists(
  { userId, own, found, signal }: { userId: string; own: string; found: ReadonlySet<string>; signal: AbortSignal },
  adopt: (lists: ReadonlySet<string>) => Promise<void>,
): Promise<void> {
  const { locks } = navigator;
  const prefix = `zk-note.edits.${userId}.`;
  const closed = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
  const logFailure = (error: unknown) => {
    if (!signal.aborted) {
      console.error("다른 탭의 편집을 넘겨받지 못했습니다:", error);
    }
  };

  const awaited = new Set([own]);
  /** Held by a living tab: next in line for when it closes. */
  const succeed = (list: string) => {
    if (awaited.has(list)) {
      return;
    }
    awaited.add(list);
    locks
      .request(prefix + list, { signal }, async () => {
        await adopt(new Set([list]));
        await closed;
      })
      .catch(logFailure);
  };

  // A tab opened later says so, as it has no edits yet to be found by.
  const tabs = new BroadcastChannel(`${prefix}tabs`);
  tabs.onmessage = ({ data }: MessageEvent<string>) => succeed(data);
  signal.addEventListener("abort", () => tabs.close());

  await hold(own);
  tabs.postMessage(own);
  for (const { name = "" } of (await locks.query()).held ?? []) {
    const list = name.slice(prefix.length);
    if (name.startsWith(prefix) && !found.has(list)) {
      succeed(list);
    }
  }
  const free = new Set<string>();
  await Promise.all(
    [...found].map(async (list) => {
      if (await hold(list, { ifAvailable: true })) {
        free.add(list);
      } else {
        succeed(list);
      }
    }),
  );
  await adopt(free);

  /** Whether the lock was given, which is then held until this tab closes. */
  function hold(list: string, options: LockOptions = {}): Promise<boolean> {
    return new Promise((resolve, reject) => {
      locks
        .request(prefix + list, options, (lock) => {
          resolve(lock !== null);
          return lock ? closed : undefined;
        })
        .catch(reject);
    });
  }
}
