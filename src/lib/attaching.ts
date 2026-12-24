/**
 * Files on their way into a 노트. Until one is in a body, that it is to go
 * into one is known to this page alone, and goes with the page (ADR-0026). Its
 * name is kept from before that starts, for the app to say next time what did
 * not make it.
 */

import { forgetAtOnce, keepAtOnce, keysUnder } from "./kept-at-once";

const prefixOf = (userId: string) => `zk-note.attaching.${userId}.`;
const running = new Set<Promise<void>>();

/** Why a file did not go in is on the screen. A page gone sooner than this may not have shown it. */
const TOLD_MS = 3_000;

export interface AttachingFile {
  file: File;
  /** Of the 첨부 it is made. */
  id: Promise<string>;
  /** To be called once it is in a body, or the 사용자 knows why it is not. */
  end(): void;
}

/** Has `attach` make `file` an 첨부. */
export function startAttaching(userId: string, file: File, attach: (file: File) => Promise<string>): AttachingFile {
  const key = prefixOf(userId) + crypto.randomUUID();
  try {
    keepAtOnce(key, file.name);
  } catch (error) {
    console.error("넣는 중인 파일의 이름을 적지 못했습니다:", error);
  }
  let end = () => {};
  const ended = new Promise<void>((resolve) => (end = resolve));
  const id = attach(file);
  running.add(ended);
  void ended.then(() => running.delete(ended));
  // Held as long as this page is there to finish it.
  void navigator.locks.request(key, async () => {
    await ended;
    await id.catch(() => new Promise((resolve) => setTimeout(resolve, TOLD_MS)));
    forgetAtOnce(key);
  });
  return { file, id, end };
}

export const isAttaching = (): boolean => running.size > 0;

/** Resolves once the files on their way are in their 노트, or could not be put there. */
export async function untilAttached(): Promise<void> {
  await Promise.all(running);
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
