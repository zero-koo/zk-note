import type { CacheRow, CacheStorage } from "~/lib/device-cache-storage";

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
