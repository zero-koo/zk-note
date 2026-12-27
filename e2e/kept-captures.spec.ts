/** What 적기 saved is on this device before it says so, and stays until it is in its 노트 (ADR-0056, zk-note#199). */

import { expect, type Page } from "@playwright/test";
import { heldNotice, saveInWrite, textsKept, withTodayInTrash } from "./captures.ts";
import { userIdOf } from "./chats.ts";
import { test } from "./fixtures.ts";
import { body } from "./notes.ts";
import { chooseLogout, comeBackSignedIn, logOut } from "./sign-in.ts";

/** As a version before kept it. */
async function keepAsBefore(page: Page, id: string, text: string): Promise<string> {
  const key = `zk-note.captures.${await userIdOf(page)}.${id}`;
  await page.evaluate(
    ([name, captureId, written]) => {
      const now = new Date();
      const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => `${n}`.padStart(2, "0")).join("-");
      localStorage.setItem(name, JSON.stringify({ id: captureId, text: written, to: "daily", date, at: now.getTime() }));
    },
    [key, id, text],
  );
  return key;
}
const inLocalStorage = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("zk-note.captures.")));

test("저장하자마자 브라우저가 죽어도 글이 남는다", async ({ baseURL, playwright, user }, testInfo) => {
  const open = () => playwright.chromium.launchPersistentContext(testInfo.outputPath("profile"), { baseURL });
  let context = await open();
  let page = await context.newPage();
  await withTodayInTrash(page, user);
  await saveInWrite(page, "우유");
  const isGone = context.waitForEvent("close");
  const cdp = await context.newCDPSession(page);
  await Promise.all([isGone, cdp.send("Browser.crash").catch(() => {})]);

  context = await open();
  page = await context.newPage();
  await comeBackSignedIn(page, user);
  await expect(heldNotice(page)).toBeVisible();
  expect(await textsKept(page)).toEqual(["우유"]);
  await context.close();
});

test("전에 localStorage 에 둔 글도 옮겨 두었다가 한 번만 들어간다", async ({ page, user }) => {
  await withTodayInTrash(page, user);
  await keepAsBefore(page, "old", "우유");
  await page.reload();
  await expect(heldNotice(page)).toBeVisible();
  await expect.poll(() => inLocalStorage(page)).toEqual([]);
  expect(await textsKept(page)).toEqual(["우유"]);

  await page.getByRole("link", { name: "노트 열기", exact: true }).click();
  await page.getByRole("button", { name: "복원" }).click();
  await expect(body(page).locator("p")).toHaveText(["우유", ""]);
  await expect.poll(() => textsKept(page)).toEqual([]);
  await page.reload();
  await expect(body(page).locator("p")).toHaveText(["우유", ""]);
});

test("옛 버전의 탭이 맡은 글은 넣지 않고, 로그아웃할 때 보이고 버린다", async ({ context, page, user }) => {
  await withTodayInTrash(page, user);
  const old = await context.newPage();
  await old.goto("/favicon.ico");
  const key = await keepAsBefore(old, "old", "우유");
  await old.evaluate(
    (name) => new Promise<void>((held) => void navigator.locks.request(name, () => new Promise(() => held()))),
    key,
  );
  await page.reload();
  await chooseLogout(page);
  const dialog = page.getByRole("alertdialog", { name: "아직 노트에 넣지 못한 글이 있습니다" });
  await expect(dialog.getByRole("listitem")).toContainText("우유");
  await expect(heldNotice(page)).toHaveCount(0);
  await logOut(page, () => dialog.getByRole("button", { name: "버리고 로그아웃" }).click());
  expect(await inLocalStorage(page)).toEqual([]);
  expect(await textsKept(page)).toEqual([]);
});
