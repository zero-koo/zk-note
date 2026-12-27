/**
 * What this device keeps of the session it holds a token for (ADR-0026): the
 * query results, the 태스크 their list is made of and the files of 첨부. They open and go together.
 */

import type { Value } from "convex/values";
import { type AttachmentFiles, createAttachmentFiles } from "./attachment-files.ts";
import { indexedDbFileStorage } from "./attachment-files-storage.ts";
import { createDeviceCache, type DeviceCache } from "./device-cache.ts";
import { indexedDbStorage } from "./device-cache-storage.ts";
import type { Base, BaseStore } from "./synced-tasks.ts";

export interface Device {
  readonly session: string;
  results: DeviceCache;
  tasks: BaseStore;
  files: AttachmentFiles;
}

/** Set at build time from the contents of `convex/` (vite.config.ts). */
declare const __CONVEX_VERSION__: string | undefined;
const VERSION = typeof __CONVEX_VERSION__ === "undefined" ? "unbuilt" : __CONVEX_VERSION__;

const resultStorage = indexedDbStorage("zk-note-cache");
const taskStorage = indexedDbStorage("zk-note-tasks");
const fileStorage = indexedDbFileStorage();
let current: Device | null = null;
let tasksKept: DeviceCache | null = null;

/**
 * What `Base` looks like. Apart from the results, which every change of
 * `convex/` throws away: its 태스크 are the documents as they are on the
 * server, whatever version answers, and reading them all is what it saves
 * (ADR-0059). Raise it when `Base`, or what `taskChanges` gives of a 태스크, changes.
 */
const BASE_SHAPE = 1;
const BASE_KEY = "base";

export function baseStore(kept: DeviceCache): BaseStore {
  return {
    ready: kept.ready,
    get: () => kept.get(BASE_KEY) as unknown as Base | undefined,
    put: (base) => kept.put(BASE_KEY, base as unknown as Value),
    remove: () => kept.remove(BASE_KEY),
  };
}

/** What is kept of `session`, one per page however often it is asked for. Deletes what is another's. */
export function openDevice(session: string): Device {
  if (current?.session === session) {
    return current;
  }
  close();
  tasksKept = createDeviceCache(`${BASE_SHAPE}|${session}`, taskStorage);
  current = {
    session,
    tasks: baseStore(tasksKept),
    results: createDeviceCache(`${VERSION}|${session}`, resultStorage),
    // A file has no shape for another version to change.
    files: createAttachmentFiles(session, fileStorage),
  };
  return current;
}

/** Delete everything kept, whoever's it is, and keep nothing more from this page. Never rejects. */
export async function wipeDevice(): Promise<void> {
  close();
  const logFailure = (error: unknown) => console.error("이 기기에 남은 내용을 지우지 못했습니다:", error);
  await Promise.all([resultStorage, taskStorage, fileStorage].map((storage) => storage.clear().catch(logFailure)));
}

function close(): void {
  current?.results.close();
  tasksKept?.close();
  current?.files.close();
}
