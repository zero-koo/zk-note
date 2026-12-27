/** Logging out with text saved in 빠른 캡처 or 적기 that could not go into its 노트 (ADR-0045, zk-note#197). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { heldNotice, saveInWrite, textsKept, withTodayInTrash } from "./captures.ts";
import { Desktop } from "./desktop.ts";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, openNewNote, untilWritable } from "./notes.ts";
import { letPass } from "./pause.ts";
import { accountRow, chooseLogout, comeBackSignedIn, loginButton, logOut, signIn } from "./sign-in.ts";

const dialog = (page: Page) => page.getByRole("alertdialog", { name: "아직 노트에 넣지 못한 글이 있습니다" });
const answer = (page: Page, name: string) => dialog(page).getByRole("button", { name }).click();

test("남겨 두고 로그아웃하면 다른 사용자에게는 보이지 않고, 다시 로그인하면 들어간다", async ({ page, user }) => {
  await withTodayInTrash(page, user);
  await saveInWrite(page, "우유\n달걀");
  await chooseLogout(page);
  await expect(dialog(page).getByRole("listitem")).toContainText("우유");
  await answer(page, "취소");
  await expect(accountRow(page)).toBeVisible();

  await chooseLogout(page);
  await logOut(page, () => answer(page, "남겨 두고 로그아웃"));
  await signIn(page, { id: crypto.randomUUID(), name: "밥" });
  await untilWritable(page);
  await expect(heldNotice(page)).toHaveCount(0);
  await expect(body(page)).not.toContainText("우유");
  // It is not the other 사용자's to be asked about.
  await logOut(page);

  await comeBackSignedIn(page, user);
  await expect(heldNotice(page)).toBeVisible();
  await page.getByRole("link", { name: "노트 열기", exact: true }).click();
  await page.getByRole("button", { name: "복원" }).click();
  await expect(body(page).locator("p")).toHaveText(["우유", "달걀", ""]);
  await expect.poll(() => textsKept(page)).toEqual([]);
});

test("버리고 로그아웃하면 다른 탭이 맡은 글도 기기에 남지 않는다", async ({ context, page, user }) => {
  await withTodayInTrash(page, user);
  const other = await context.newPage();
  await other.goto("/tasks");
  await saveInWrite(other, "우유");
  await expect(heldNotice(page)).toHaveCount(0);

  await chooseLogout(page);
  await expect(dialog(page).getByRole("listitem")).toContainText("우유");
  expect(await textsKept(page)).toEqual(["우유"]);
  await logOut(page, () => answer(page, "버리고 로그아웃"));
  await expect(loginButton(page)).toBeVisible();
  await expect(loginButton(other)).toBeVisible();
  expect(await textsKept(page)).toEqual([]);

  await comeBackSignedIn(page, user);
  await openNewNote(page);
  await expect(heldNotice(page)).toHaveCount(0);
});

test("맥 앱의 빠른 캡처도 묻고, 버리면 보인 글만 지운다. 묻는 동안 적은 글은 다시 로그인하면 들어간다", async ({
  context,
  network,
  page,
  user,
}) => {
  const desktop = await Desktop.of(context, { isMac: true });
  await withTodayInTrash(page, user);
  const window = await context.newPage();
  await window.goto("/capture");
  const field = window.getByLabel("적을 글");
  await field.fill("우유");
  await field.press("Enter");
  await expect(heldNotice(page)).toBeVisible();
  const texts = () => desktop.captures.map((value) => (JSON.parse(value) as { text: string }).text);
  const task = page.getByRole("link", { name: /장보기/u });

  await network.cutBackend();
  await chooseLogout(page);
  await expect(dialog(page).getByRole("listitem")).toContainText("우유");
  await field.press("Tab");
  await field.fill("장보기");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  // A 태스크 goes in at once, but for the question.
  await letPass(page, 500);
  expect(texts()).toEqual(["우유", "장보기"]);

  await answer(page, "취소");
  await expect.poll(texts).toEqual(["우유"]);
  await network.restoreBackend();
  await page.getByRole("link", { name: /^태스크/u }).click();
  await expect(task.first()).toBeVisible();
  await expect.poll(() => desktop.drafts).toEqual([]);

  await chooseLogout(page);
  await expect(dialog(page)).toBeVisible();
  await field.fill("빨래");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await logOut(page, () => answer(page, "버리고 로그아웃"));
  await expect(loginButton(page)).toBeVisible();
  expect(texts()).toEqual(["빨래"]);
  await comeBackSignedIn(page, user);
  await expect.poll(texts).toEqual([]);
  await page.getByRole("link", { name: /^태스크/u }).click();
  await expect(page.getByRole("link", { name: /빨래/u }).first()).toBeVisible();
});

test("세션이 저절로 끝나면 묻지도 지우지도 않는다", async ({ network, page, user }) => {
  await withTodayInTrash(page, user);
  await saveInWrite(page, "우유");
  await untilKept(page, "auth:currentUser", user.name);
  await ask(page, "action", "auth:signOut", {});
  network.expireNextTokens(1);
  await page.reload();
  await expect(loginButton(page)).toBeVisible();
  expect(await textsKept(page)).toEqual(["우유"]);
  await comeBackSignedIn(page, user);
  await expect(heldNotice(page)).toBeVisible();
});
