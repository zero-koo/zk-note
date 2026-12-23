/**
 * Where `attachment-files.ts` keeps the files: IndexedDB, on the web and in
 * the desktop app alike. Sizes and times are in a store of their own, so that
 * choosing what to drop reads no file.
 */

import { deviceDatabase, dropOthers, keysOf } from "./device-db";

export interface FileEntry {
  owner: string;
  id: string;
  bytes: number;
  /** When the 사용자 last had it on screen or opened it. */
  usedAt: number;
}

export interface FileStorage {
  /** Deletes the files of everyone but `owner`. */
  open(owner: string): Promise<void>;
  /** The file, seen at `usedAt`. */
  read(owner: string, id: string, usedAt: number): Promise<Blob | undefined>;
  has(owner: string, id: string): Promise<boolean>;
  /** Puts the file in and takes out what `makeRoom` names of the others, or changes nothing. */
  put(entry: FileEntry, blob: Blob, makeRoom: (others: FileEntry[]) => string[]): Promise<void>;
  remove(owner: string, id: string): Promise<void>;
  clear(): Promise<void>;
}

const FILES = "files";
const ENTRIES = "entries";
const BOTH = [FILES, ENTRIES];

export function indexedDbFileStorage(): FileStorage {
  const change = deviceDatabase("zk-note-files", { [FILES]: ["owner", "id"], [ENTRIES]: ["owner", "id"] });
  return {
    async open(owner) {
      await change((tx) => {
        for (const name of BOTH) dropOthers(tx.objectStore(name), owner);
      });
    },
    async read(owner, id, usedAt) {
      const row = await change<{ blob: Blob } | undefined>(
        (tx) => tx.objectStore(FILES).get([owner, id]),
        "readonly",
      );
      // Apart from the read, which must do on a full disk too. There even this write is refused.
      if (row) {
        change((tx) => {
          const entries = tx.objectStore(ENTRIES);
          const entry = entries.get([owner, id]) as IDBRequest<FileEntry | undefined>;
          entry.onsuccess = () => entry.result && entries.put({ ...entry.result, usedAt });
        }).catch(() => {});
      }
      return row?.blob;
    },
    async has(owner, id) {
      return (await change((tx) => tx.objectStore(ENTRIES).count([owner, id]), "readonly")) === 1;
    },
    async put(entry, blob, makeRoom) {
      const { owner, id } = entry;
      await change((tx) => {
        const entries = tx.objectStore(ENTRIES);
        // Read here rather than remembered: another tab may have put more in.
        const all = entries.getAll(keysOf(owner)) as IDBRequest<FileEntry[]>;
        all.onsuccess = () => {
          for (const dropped of makeRoom(all.result.filter((other) => other.id !== id))) {
            for (const name of BOTH) tx.objectStore(name).delete([owner, dropped]);
          }
          entries.put(entry);
          tx.objectStore(FILES).put({ owner, id, blob });
        };
      });
    },
    async remove(owner, id) {
      await change((tx) => {
        for (const name of BOTH) tx.objectStore(name).delete([owner, id]);
      });
    },
    async clear() {
      await change((tx) => {
        for (const name of BOTH) tx.objectStore(name).clear();
      });
    },
  };
}
