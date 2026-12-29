/** What the browser kept of the screens it showed, and of the edits not sent yet (ADR-0026). */

import process from "node:process";
import { type BrowserContext, expect, type Page } from "@playwright/test";

/** How much later than it should the browser keeps a result the test does not wait for, to find a test that cuts and reopens too soon (docs/agents/e2e.md). */
export const KEEP_LATE_MS = Number(process.env.E2E_KEEP_LATE_MS ?? 0);

/** Must be called before the browser opens the app. */
export const keepLate = (context: BrowserContext) =>
  context.addInitScript((ms) => {
    interface Late {
      row: { owner: string; key: string; json: string };
      db: IDBDatabase;
    }
    const { put, delete: remove, clear } = IDBObjectStore.prototype;
    const late = new Map<string, Late>();
    const write = (id: string, { row, db }: Late) => {
      late.delete(id);
      put.call(db.transaction("results", "readwrite").objectStore("results"), row);
    };
    IDBObjectStore.prototype.put = function (...args) {
      const { db } = this.transaction;
      if (db.name !== "zk-note-cache") {
        return put.apply(this, args);
      }
      const [row] = args;
      const id = JSON.stringify([row.owner, row.key]);
      const entry = { row, db };
      late.set(id, entry);
      setTimeout(() => late.get(id) === entry && write(id, entry), ms);
      return this.count() as IDBRequest;
    };
    IDBObjectStore.prototype.delete = function (key) {
      late.delete(JSON.stringify(key));
      return remove.call(this, key);
    };
    IDBObjectStore.prototype.clear = function () {
      if (this.transaction.db.name === "zk-note-cache") {
        late.clear();
      }
      return clear.call(this);
    };
    addEventListener("keep-now", (event) => {
      const [query, text] = (event as CustomEvent<[string, string]>).detail;
      for (const [id, entry] of late) {
        const { owner, key, json } = entry.row;
        const row = `${owner} ${key} ${json}`;
        if (row.includes(query) && row.includes(text)) {
          write(id, entry);
        }
      }
    });
  }, KEEP_LATE_MS);

const rowsOf = (page: Page, database: "zk-note-cache" | "zk-note-tasks") =>
  page.evaluate(
    (name) =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const rows = request.result.transaction("results").objectStore("results").getAll();
          rows.onsuccess = () => {
            request.result.close();
            resolve(rows.result.map(({ owner, key, json }) => `${owner} ${key} ${json}`));
          };
        };
      }),
    database,
  );

/** The queries this browser keeps results of, each after its owner, which starts with the version of `convex/`. Read past the app, which may not be open. */
export const kept = (page: Page) => rowsOf(page, "zk-note-cache");

/** The 태스크 that changes are read on top of (ADR-0059), in one row. */
export const tasksKept = (page: Page) => rowsOf(page, "zk-note-tasks");

/**
 * Waits until those are kept, with `title` among them if given. The last two
 * changes may stay out of them for good: give one with more made after it.
 */
export const untilTasksKept = (page: Page, title = "") =>
  expect.poll(async () => (await tasksKept(page)).some((row) => row.includes(title))).toBe(true);

/** Results are written a moment after they are shown. */
export const untilKept = (page: Page, query: string, text: string) =>
  expect
    .poll(async () => {
      if (KEEP_LATE_MS > 0) {
        await page.evaluate((detail) => void dispatchEvent(new CustomEvent("keep-now", { detail })), [query, text]);
      }
      return (await kept(page)).some((row) => row.includes(query) && row.includes(text));
    })
    .toBe(true);

/**
 * Empties that, as on a device that never opened the app. The open page keeps
 * nothing more: what it was about to write would be there when the next one opens.
 */
export const forgetKept = (page: Page) =>
  page.evaluate(async () => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...row) {
      return this.name === "results" ? (this.count() as IDBRequest) : put.apply(this, row);
    };
    const empty = (name: string) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("results", "readwrite");
          tx.objectStore("results").clear();
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
        };
      });
    await Promise.all(["zk-note-cache", "zk-note-tasks"].map(empty));
  });

/**
 * What this browser keeps of unsent edits, read past the app, after putting
 * `more` there. Without what it notes of the real ids of things made here,
 * which stays long after they are sent.
 */
export const drafts = (page: Page, more: { key: string; value: object }[] = []) =>
  page.evaluate(
    (added) =>
      new Promise<{ userId: string; key: string; value: string }[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("drafts", "readwrite");
          const store = tx.objectStore("drafts");
          const rows = store.getAll();
          const [, claims] = Object.entries(localStorage).find(([name]) => name.startsWith("__convexAuthJWT_"))!;
          const [userId] = JSON.parse(atob(claims.split(".")[1])).sub.split("|");
          for (const { key, value } of added) {
            store.put({ userId, key, value: JSON.stringify(value) });
          }
          tx.oncomplete = () => {
            request.result.close();
            resolve(rows.result.filter(({ key }) => !key.startsWith("made-")));
          };
        };
      }),
    more,
  );

/**
 * Waits until the app has heard that the server took all it sent. The server
 * has an edit before the app knows, and a cut in between leaves it unsent. An
 * edit is written here a moment after it is made, so first wait for a sign of
 * it on the server.
 */
export const allSent = (page: Page) => expect.poll(() => drafts(page)).toEqual([]);

/**
 * This device is still writing the next draft, or the next file on its way into a 노트, until `finishWriting`, and what
 * comes after waits behind it. The page closing ends that write undone.
 */
export const holdNextWrite = (page: Page, store: "drafts" | "files" = "drafts") =>
  page.evaluate((storeName) => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      const request = put.apply(this, args);
      if (this.name !== storeName) {
        return request;
      }
      IDBObjectStore.prototype.put = put;
      let isHeld = true;
      addEventListener("finish-writing", () => {
        isHeld = false;
      });
      const hold = () => {
        if (isHeld) {
          this.count().onsuccess = hold;
        }
      };
      hold();
      return request;
    };
  }, store);
export const finishWriting = (page: Page) => page.evaluate(() => void dispatchEvent(new Event("finish-writing")));
