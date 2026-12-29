/** Writing 노트, and looking at what the backend has of them. */

import { randomUUID } from "node:crypto";
import { type Browser, expect, type Locator, type Page } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { localStack } from "./local-stack.ts";
import { signIn, type User } from "./sign-in.ts";

export const body = (page: Page) => page.getByLabel("노트 본문");

/** The checkboxes whose 태스크 the server has made. Until then they bear a `local-` id, which it does not know. */
export const withTask = (editor: Locator) => editor.locator('li[data-task-id]:not([data-task-id^="local-"])');

/** The menus of a 노트 with one checkbox, and how each is opened. */
export const NOTE_MENUS: readonly [name: string, open: (page: Page) => Promise<void>][] = [
  ["노트의 ⋯", (page) => page.getByRole("button", { name: "노트 메뉴" }).click()],
  ["체크박스 상태", (page) => body(page).getByRole("checkbox").click({ button: "right" })],
  ["블록", (page) => page.keyboard.press("ControlOrMeta+/")],
];

/** An editor that opens on what this device kept drops what is typed until it unlocks (ADR-0026). */
export async function untilWritable(page: Page, editor: Locator = body(page)): Promise<void> {
  await expect(editor).toHaveAttribute("contenteditable", "true");
}

/** Types at the end of the 노트's one line. */
export async function write(page: Page, text: string): Promise<void> {
  await untilWritable(page);
  await body(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

/** Makes a 노트 and waits until the editor takes what is typed, with the server there or not. */
export async function makeNote(page: Page): Promise<void> {
  // The 노트 open before stays for a moment, and may itself be called 제목 없음.
  const before = await body(page).elementHandles();
  await page.getByRole("button", { name: "새 노트", exact: true }).click();
  for (const old of before) {
    await old.waitForElementState("hidden");
  }
  await expect(page.getByLabel("노트 제목")).toHaveValue("제목 없음");
  await untilWritable(page);
}

/** The same with the server there: the 노트 has its real id. */
export async function openNewNote(page: Page): Promise<void> {
  await makeNote(page);
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
}

/**
 * The same 노트 on another device, which shows only what the backend holds.
 *
 * @param now  What its clock says, where `page` has one of its own. Signing in opens the 데일리 노트 of that day.
 */
export async function onAnotherDevice(browser: Browser, user: User, page: Page, now?: Date): Promise<Page> {
  const context = await browser.newContext();
  const other = await context.newPage();
  if (now) {
    await other.clock.setSystemTime(now);
  }
  await signIn(other, user);
  await other.goto(page.url());
  return other;
}

export const noteId = (page: Page) => page.url().split("/").at(-1)!;

/** Waits until this device keeps the open 노트, with `text` in its body: out of the server's reach it opens only with both. */
export async function untilNoteKept(page: Page, text = ""): Promise<void> {
  await untilKept(page, `notes:get",{"noteId":"${noteId(page)}"`, "");
  await untilKept(page, `notes:getBody",{"noteId":"${noteId(page)}"`, text);
}

/** Calls the backend past the app, as an agent would: on the open 노트, unless other `args` are given. */
export async function ask(
  page: Page,
  kind: "query" | "mutation" | "action",
  path: string,
  args: object = { noteId: noteId(page) },
): Promise<unknown> {
  const token = await page.evaluate(
    () => Object.entries(localStorage).find(([key]) => key.startsWith("__convexAuthJWT_"))![1],
  );
  const response = await fetch(`${localStack().convexUrl}/api/${kind}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path, args, format: "json" }),
  });
  const answer = (await response.json()) as { status: string; value: unknown };
  expect(answer.status).toBe("success");
  return answer.value;
}

/**
 * Deletes the 데일리 노트 that signing in made, for good, and waits until the
 * app knows. It is off the sidebar once in the 휴지통, where the app still finds it.
 */
export async function deleteToday(page: Page): Promise<void> {
  const [{ _id: today }] = (await ask(page, "query", "dailyNotes:list", {})) as { _id: string }[];
  await ask(page, "mutation", "notes:trash", { noteId: today });
  // Else the empty 휴지통 kept from before would do.
  await untilKept(page, "notes:trashed", today);
  await ask(page, "mutation", "notes:remove", { noteId: today });
  await untilKept(page, "notes:trashed", "[]");
  await untilKept(page, "dailyNotes:list", "[]");
}

/** Saves `doc` as the 노트's body, as another device would. */
export async function saveElsewhere(page: Page, id: string, doc: object): Promise<void> {
  const { version } = (await ask(page, "query", "notes:getBody", { noteId: id })) as { version: number };
  const saved = await ask(page, "mutation", "notes:saveBody", {
    noteId: id,
    baseVersion: version,
    doc: JSON.stringify(doc),
    saveKey: randomUUID(),
  });
  // Refused, it went into a 충돌 사본: the app was still saving the 노트.
  expect(saved).toMatchObject({ status: "saved" });
}
