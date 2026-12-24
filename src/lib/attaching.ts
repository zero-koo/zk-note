/**
 * Files on their way into a 노트. Until one is kept on this device, or is
 * uploaded where it is too large for that, only this page has it, and it goes
 * with the page (ADR-0026). Its name is kept from before that starts, for the
 * app to say next time what did not make it.
 */

import { forgetAtOnce, keepAtOnce, keysUnder } from "./kept-at-once";

const prefixOf = (userId: string) => `zk-note.attaching.${userId}.`;
const running = new Set<Promise<unknown>>();

/** Why a file did not go in is on the screen. A page gone sooner than this may not have shown it. */
const TOLD_MS = 3_000;

/** Does `attach`, which puts the file `name` into a 노트. */
export async function whileAttaching<T>(userId: string, name: string, attach: () => Promise<T>): Promise<T> {
  const key = prefixOf(userId) + crypto.randomUUID();
  try {
    keepAtOnce(key, name);
  } catch (error) {
    console.error("넣는 중인 파일의 이름을 적지 못했습니다:", error);
  }
  const work = attach();
  running.add(work);
  // Held as long as this page is there to finish it.
  void navigator.locks.request(key, async () => {
    await work.catch(() => new Promise((resolve) => setTimeout(resolve, TOLD_MS)));
    forgetAtOnce(key);
  });
  try {
    return await work;
  } finally {
    running.delete(work);
  }
}

export const isAttaching = (): boolean => running.size > 0;

/** Resolves once the files on their way are in their 노트, or could not be put there. */
export async function untilAttached(): Promise<void> {
  await Promise.allSettled(running);
  // The editor puts the 첨부 in once it has the answer.
  await new Promise((resolve) => setTimeout(resolve));
}

export interface LostFile {
  key: string;
  name: string;
}

/**
 * Calls `onLost` for each file begun before this whose page is gone without
 * it, or goes while `signal` lasts. It is told again next time, until `forgetLost`.
 */
export function watchLostFiles(userId: string, onLost: (file: LostFile) => void, signal: AbortSignal): void {
  for (const key of keysUnder(prefixOf(userId))) {
    navigator.locks
      .request(key, { signal }, () => {
        const name = localStorage.getItem(key);
        if (name !== null) onLost({ key, name });
      })
      .catch((error: unknown) => {
        if (!signal.aborted) console.error("넣지 못한 파일을 확인하지 못했습니다:", error);
      });
  }
}

export function forgetLost(files: readonly LostFile[]): void {
  for (const { key } of files) forgetAtOnce(key);
}
