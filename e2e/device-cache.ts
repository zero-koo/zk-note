/** What the browser kept of the screens it showed, and of the edits not sent yet (ADR-0026). */

import { expect, type Page } from "@playwright/test";

/** The queries this browser keeps results of, whoever's they are. Read past the app, which may not be open. */
export const kept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note-cache");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const rows = request.result.transaction("results").objectStore("results").getAll();
          rows.onsuccess = () => {
            request.result.close();
            resolve(rows.result.map(({ key, json }) => `${key} ${json}`));
          };
        };
      }),
  );

/** The edits this browser still keeps, whoever's they are. */
export const unsent = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const rows = request.result.transaction("drafts").objectStore("drafts").getAll();
          rows.onsuccess = () => {
            request.result.close();
            resolve(rows.result.map(({ value }) => value));
          };
        };
      }),
  );

/** Results are written a moment after they are shown. */
export const untilKept = (page: Page, query: string, text: string) =>
  expect.poll(async () => (await kept(page)).some((row) => row.includes(query) && row.includes(text))).toBe(true);

/** Empties that, as on a device that never opened the app. */
export const forgetKept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("zk-note-cache");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("results", "readwrite");
          tx.objectStore("results").clear();
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };
        };
      }),
  );

/** What this browser keeps of unsent edits, read past the app, after putting `more` there. */
export const drafts = (page: Page, more: { key: string; value: object }[] = []) =>
  page.evaluate(
    (more) =>
      new Promise<{ userId: string; key: string; value: string }[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("drafts", "readwrite");
          const store = tx.objectStore("drafts");
          const rows = store.getAll();
          const claims = Object.entries(localStorage).find(([key]) => key.startsWith("__convexAuthJWT_"))![1];
          const [userId] = JSON.parse(atob(claims.split(".")[1])).sub.split("|");
          for (const { key, value } of more) store.put({ userId, key, value: JSON.stringify(value) });
          tx.oncomplete = () => {
            request.result.close();
            resolve(rows.result);
          };
        };
      }),
    more,
  );
