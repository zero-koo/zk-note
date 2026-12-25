/**
 * Drafts in IndexedDB (ADR-0015): one record per draft, keyed by 사용자 and
 * draft key, so two tabs writing different drafts do not overwrite each other.
 *
 * A write there is not over when the page that asked for it closes, and may
 * then never be. What a closing page still has to write goes to localStorage
 * instead, which is written at once but has room for little. A draft there is
 * never older than the same one in IndexedDB, and stays only until that has it.
 *
 * Files not uploaded yet are in a database of their own. A new store in this
 * one would need a new version of it, which a tab still open on the old one
 * holds up.
 */

import { deviceDatabase, keysOf } from "../device-db.ts";
import type { DraftFiles, DraftStorage } from "../drafts/storage.ts";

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

const hastePrefix = (userId: string) => `zk-note.draft.${userId}.`;

/** Does `act` on IndexedDB, after which the draft `name` in localStorage, `inHaste`, is out of date, unless written since. */
async function inPlaceOf(name: string, inHaste: string | null, act: () => Promise<unknown>): Promise<void> {
  await act();
  if (inHaste !== null && localStorage.getItem(name) === inHaste) {
    localStorage.removeItem(name);
  }
}

export function createWebDraftStorage(): DraftStorage {
  const put = async (userId: string, key: string, value: string) => {
    const name = hastePrefix(userId) + key;
    let inHaste = localStorage.getItem(name);
    if (inHaste !== null) {
      try {
        localStorage.setItem(name, value);
        inHaste = value;
      } catch {
        // No room: the older one stays until IndexedDB has this.
      }
    }
    await inPlaceOf(name, inHaste, () => run("readwrite", (s) => s.put({ userId, key, value } satisfies Row)));
  };
  return {
    async list(userId) {
      const range = IDBKeyRange.bound([userId, ""], [userId, "￿"]);
      const rows = await run("readonly", (s) => s.getAll(range) as IDBRequest<Row[]>);
      const drafts = new Map(rows.map((row) => [row.key, row.value]));
      const prefix = hastePrefix(userId);
      for (const [name, value] of Object.entries(localStorage)) {
        if (name.startsWith(prefix)) {
          drafts.set(name.slice(prefix.length), value);
        }
      }
      return [...drafts];
    },
    put,
    haste: {
      put: (userId, key, value) => localStorage.setItem(hastePrefix(userId) + key, value),
      async settle(userId, key) {
        const value = localStorage.getItem(hastePrefix(userId) + key);
        if (value !== null) {
          await put(userId, key, value);
        }
      },
    },
    // IndexedDB first: should the page close in between, the newest is what comes back.
    async remove(userId, key) {
      const name = hastePrefix(userId) + key;
      await inPlaceOf(name, localStorage.getItem(name), () => run("readwrite", (s) => s.delete([userId, key])));
    },
    files: webDraftFiles(),
  };
}
