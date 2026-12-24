/**
 * Drafts in IndexedDB (ADR-0015): one record per draft, keyed by 사용자 and
 * draft key, so two tabs writing different drafts do not overwrite each other.
 */

import type { DraftStorage } from "../drafts/storage";

const DB_NAME = "zk-note";
const STORE = "drafts";

interface Row {
  userId: string;
  key: string;
  value: string;
}

let opening: Promise<IDBDatabase> | null = null;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: ["userId", "key"] });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    opening = null;
    throw error;
  });
  return opening;
}

async function run<T>(
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = act(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function createWebDraftStorage(): DraftStorage {
  return {
    async list(userId) {
      const range = IDBKeyRange.bound([userId, ""], [userId, "￿"]);
      const rows = await run("readonly", (s) => s.getAll(range) as IDBRequest<Row[]>);
      return rows.map((row) => [row.key, row.value]);
    },
    async put(userId, key, value) {
      await run("readwrite", (s) => s.put({ userId, key, value } satisfies Row));
    },
    async remove(userId, key) {
      await run("readwrite", (s) => s.delete([userId, key]));
    },
  };
}
