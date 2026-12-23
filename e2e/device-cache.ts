/** What the browser kept of the screens it showed (ADR-0026). */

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

/** Results are written a moment after they are shown. */
export const untilKept = (page: Page, query: string, text: string) =>
  expect.poll(async () => (await kept(page)).some((row) => row.includes(query) && row.includes(text))).toBe(true);
