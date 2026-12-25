/**
 * Files on their way into a 노트. Until one is in a body, that it is to go
 * into one is known to this page alone, and goes with the page (ADR-0026). Its
 * name is kept from before that starts, for the app to say next time what did
 * not make it.
 */

import { forgetAtOnce, keepAtOnce, keysUnder } from "./kept-at-once.ts";
import { noop } from "./noop.ts";

const prefixOf = (userId: string) => `zk-note.attaching.${userId}.`;
const running = new Set<Promise<AttachingEnd>>();

/** Why a file did not go in is on the screen. A page gone sooner than this may not have shown it. */
const TOLD_MS = 3000;

export interface AttachingFile {
  file: File;
  /** Of the 첨부 it is made. */
  id: Promise<string>;
  end: (how: AttachingEnd) => void;
}

/**
 * How a file stops being on its way. `done`: it is in a body, or the 사용자
 * deleted where it was to go. `told`: the screen says why it is not. `lost`:
 * neither, so the app is to say it next time.
 */
export type AttachingEnd = "done" | "told" | "lost";

/** Has `attach` make `file` an 첨부. */
export function startAttaching(userId: string, file: File, attach: (file: File) => Promise<string>): AttachingFile {
  const key = prefixOf(userId) + crypto.randomUUID();
  try {
    keepAtOnce(key, file.name);
  } catch (error) {
    console.error("넣는 중인 파일의 이름을 적지 못했습니다:", error);
  }
  let end: AttachingFile["end"] = noop;
  const ended = new Promise<AttachingEnd>((resolve) => {
    end = resolve;
  });
  const id = attach(file);
  running.add(ended);
  void ended.then(() => running.delete(ended));
  // Held as long as this page is there to finish it.
  void navigator.locks.request(key, async () => {
    const how = await ended;
    if (how === "told") {
      await new Promise((resolve) => setTimeout(resolve, TOLD_MS));
    }
    if (how !== "lost") {
      forgetAtOnce(key);
    }
  });
  return { file, id, end };
}

/** Whether this page has files on their way. */
export const isAttaching = (): boolean => running.size > 0;

/**
 * Whether any tab has, as logging out reloads them all. A file just `told` of
 * counts for `TOLD_MS` more, as the reload would take that message away.
 */
export async function isAnyTabAttaching(userId: string): Promise<boolean> {
  if (isAttaching()) {
    return true;
  }
  const { held = [] } = await navigator.locks.query();
  return held.some(({ name }) => name?.startsWith(prefixOf(userId)));
}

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
        if (name !== null) {
          onLost({ key, name });
        }
      })
      .catch((error: unknown) => {
        if (!signal.aborted) {
          console.error("넣지 못한 파일을 확인하지 못했습니다:", error);
        }
      });
  }
}

export function forgetLost(files: readonly LostFile[]): void {
  for (const { key } of files) {
    forgetAtOnce(key);
  }
}
