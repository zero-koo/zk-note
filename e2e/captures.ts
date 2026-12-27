/** What 적기 saved and is in no 노트 yet (src/lib/kept-captures.ts). */

import { expect, type Page } from "@playwright/test";
import { ask, openNewNote } from "./notes.ts";
import { signIn, type User } from "./sign-in.ts";

/** Says that it could not go in. */
export const heldNotice = (page: Page) => page.getByText(/1개를 이 기기에 두었습니다/u);

/** The texts still on this device, whoever's. */
export const textsKept = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note-captures");
        // Not there yet: made here, it would lack what the app puts in it.
        request.onupgradeneeded = () => request.transaction?.abort();
        request.onerror = () => (request.error?.name === "AbortError" ? resolve([]) : reject(request.error));
        request.onsuccess = () => {
          const rows = request.result.transaction("captures").objectStore("captures").getAll();
          rows.onsuccess = () => {
            request.result.close();
            resolve(rows.result.map(({ text }) => text));
          };
        };
      }),
  );

/** Signs in and has today's 노트 in the 휴지통, where nothing goes in. */
export async function withTodayInTrash(page: Page, user: User): Promise<void> {
  await signIn(page, user);
  const [{ _id: noteId }] = (await ask(page, "query", "dailyNotes:list", {})) as { _id: string }[];
  await openNewNote(page);
  await ask(page, "mutation", "notes:trash", { noteId });
  await expect(page.locator(`a[href$="${noteId}"]`)).toHaveCount(0);
}

export async function saveInWrite(page: Page, text: string): Promise<void> {
  await page.goto("/write?to=daily");
  await expect(page.getByLabel("적을 글")).toBeFocused();
  await page.getByLabel("적을 글").fill(text);
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(heldNotice(page)).toBeVisible();
}
