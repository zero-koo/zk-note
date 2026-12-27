/** Where `device-cache.ts` keeps its rows: IndexedDB, on the web and in the desktop app alike. */

import { deviceDatabase, dropOthers, keysOf } from "./device-db.ts";

export interface CacheRow {
  owner: string;
  key: string;
  json: string;
  bytes: number;
  /** When the 사용자 last had it on screen, or it last changed there. */
  usedAt: number;
  /** When the server said it, which seeing it again does not change: 0 where it has yet to. Rows from before zk-note#134 have none. */
  receivedAt?: number;
}

export interface CacheStorage {
  /** The rows of `owner`. Deletes all others. */
  open: (owner: string) => Promise<CacheRow[]>;
  /** In call order: a later write or `clear` wins. */
  write: (rows: CacheRow[], removed: Pick<CacheRow, "owner" | "key">[]) => Promise<void>;
  clear: () => Promise<void>;
}

const STORE = "results";

/** Apart from the drafts' database: one of these may be thrown away whole. */
export function indexedDbStorage(name: "zk-note-cache" | "zk-note-tasks"): CacheStorage {
  const change = deviceDatabase(name, { [STORE]: ["owner", "key"] });
  return {
    async open(owner) {
      const rows = await change<CacheRow[]>((tx) => {
        const store = tx.objectStore(STORE);
        dropOthers(store, owner);
        return store.getAll(keysOf(owner));
      });
      return rows ?? [];
    },
    async write(rows, removed) {
      await change((tx) => {
        const store = tx.objectStore(STORE);
        for (const row of rows) {
          store.put(row);
        }
        for (const { owner, key } of removed) {
          store.delete([owner, key]);
        }
      });
    },
    async clear() {
      await change((tx) => void tx.objectStore(STORE).clear());
    },
  };
}
