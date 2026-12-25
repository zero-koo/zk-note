import type { FileEntry, FileStorage } from "~/lib/attachment-files-storage.ts";
import type { CacheRow, CacheStorage } from "~/lib/device-cache-storage.ts";

/** The device cache's storage in memory, which happy-dom has no IndexedDB for. `rows` outlive the app a test closes. */
export function memoryCacheStorage(): CacheStorage & { rows: CacheRow[] } {
  const storage = {
    rows: [] as CacheRow[],
    async open(owner: string) {
      storage.rows = storage.rows.filter((row) => row.owner === owner);
      return [...storage.rows];
    },
    async write(rows: CacheRow[], removed: { owner: string; key: string }[]) {
      const replaced = [...rows, ...removed];
      storage.rows = storage.rows.filter((row) => !replaced.some((r) => r.owner === row.owner && r.key === row.key));
      storage.rows.push(...rows);
    },
    async clear() {
      storage.rows = [];
    },
  };
  return storage;
}

/** The same for the files of 첨부. */
export function memoryFileStorage(): FileStorage & { files: (FileEntry & { blob: Blob })[] } {
  const without = (owner: string, ids: string[]) =>
    storage.files.filter((file) => file.owner !== owner || !ids.includes(file.id));
  const storage = {
    files: [] as (FileEntry & { blob: Blob })[],
    async open(owner: string) {
      storage.files = storage.files.filter((file) => file.owner === owner);
    },
    async read(owner: string, id: string, usedAt: number) {
      const file = storage.files.find((each) => each.owner === owner && each.id === id);
      if (file) {
        file.usedAt = usedAt;
      }
      return file?.blob;
    },
    async has(owner: string, id: string) {
      return storage.files.some((file) => file.owner === owner && file.id === id);
    },
    async put(entry: FileEntry, blob: Blob, makeRoom: (others: FileEntry[]) => string[]) {
      storage.files = without(entry.owner, [entry.id]);
      storage.files = without(entry.owner, makeRoom(storage.files));
      storage.files.push({ ...entry, blob });
    },
    async trim(owner: string, choose: (entries: FileEntry[]) => string[]) {
      storage.files = without(owner, choose(storage.files));
    },
    async remove(owner: string, id: string) {
      storage.files = without(owner, [id]);
    },
    async clear() {
      storage.files = [];
    },
  };
  return storage;
}
