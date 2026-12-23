/** Writing 노트, and looking at what the backend has of them. */

import { expect, type Browser, type Page } from "@playwright/test";
import { signIn, type User } from "./sign-in";

export const body = (page: Page) => page.getByLabel("노트 본문");

/** Types at the end of the 노트's one line. */
export async function write(page: Page, text: string): Promise<void> {
  await body(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

export async function openNewNote(page: Page): Promise<void> {
  await page.getByRole("button", { name: "새 노트", exact: true }).click();
  // The 데일리 노트 stays on screen, with a body of its own, until this one has loaded.
  await expect(page.getByLabel("노트 제목")).toHaveValue("제목 없음");
}

/** The same 노트 on another device, which shows only what the backend holds. */
export async function onAnotherDevice(browser: Browser, user: User, page: Page): Promise<Page> {
  const context = await browser.newContext();
  const other = await context.newPage();
  await signIn(other, user);
  await other.goto(page.url());
  return other;
}
