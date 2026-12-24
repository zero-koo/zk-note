/**
 * Drafts in IndexedDB (ADR-0015): one record per draft, keyed by 사용자 and
 * draft key, so two tabs writing different drafts do not overwrite each other.
 *
 * Files not uploaded yet are in a database of their own. A new store in this
 * one would need a new version of it, which a tab still open on the old one
 * holds up.
 */

import { deviceDatabase, keysOf } from "../device-db";
import type { DraftFiles, DraftStorage } from "../drafts/storage";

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

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = act(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const FILES = "files";

function webDraftFiles(): DraftFiles {
  const change = deviceDatabase("zk-note-uploads", { [FILES]: ["owner", "id"] });
  return {
    async ids(userId) {
      const keys = await change((tx) => tx.objectStore(FILES).getAllKeys(keysOf(userId)), "readonly");
      return (keys as [string, string][]).map(([, id]) => id);
    },
    async put(userId, id, file) {
      await change((tx) => tx.objectStore(FILES).put({ owner: userId, id, blob: file }));
    },
    async read(userId, id) {
      const row = await change<{ blob: Blob } | undefined>((tx) => tx.objectStore(FILES).get([userId, id]), "readonly");
      return row?.blob;
    },
    async remove(userId, id) {
      await change((tx) => {
        tx.objectStore(FILES).delete([userId, id]);
      });
    },
  };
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
    files: webDraftFiles(),
  };
}
