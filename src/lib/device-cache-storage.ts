/** Where `device-cache.ts` keeps its rows: IndexedDB, on the web and in the desktop app alike. */

export interface CacheRow {
  owner: string;
  key: string;
  json: string;
  bytes: number;
  /** When the 사용자 last had it on screen, or it last changed there. */
  usedAt: number;
}

export interface CacheStorage {
  /** The rows of `owner`. Deletes all others. */
  open(owner: string): Promise<CacheRow[]>;
  /** In call order: a later write or `clear` wins. */
  write(rows: CacheRow[], removed: Pick<CacheRow, "owner" | "key">[]): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = "zk-note-cache";
const STORE = "results";

/** Apart from the drafts' database: this one may be thrown away whole. */
export function indexedDbStorage(): CacheStorage {
  let opening: Promise<IDBDatabase> | undefined;
  const database = () =>
    (opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: ["owner", "key"] });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));

  const change = async <T>(act: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const request = act(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };

  return {
    async open(owner) {
      const rows = await change<CacheRow[]>((store) => {
        // In key order an array sorts after every string, so these bound the owner's rows.
        const [first, last] = [[owner], [owner, []]];
        store.delete(IDBKeyRange.upperBound(first));
        store.delete(IDBKeyRange.lowerBound(last));
        return store.getAll(IDBKeyRange.bound(first, last));
      });
      return rows ?? [];
    },
    async write(rows, removed) {
      await change((store) => {
        for (const row of rows) store.put(row);
        for (const { owner, key } of removed) store.delete([owner, key]);
      });
    },
    async clear() {
      await change((store) => store.clear());
    },
  };
}
