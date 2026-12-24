/** What a screen reader is told, from Chromium's accessibility tree, and moving in the sidebar by keyboard alone (zk-note#54). */

import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { ask } from "./notes";
import { signIn } from "./sign-in";

type Said = { role: string; name: string };

/** Every named part of `selector`, in the order it is read. */
async function said(page: Page, selector: string): Promise<Said[]> {
  const cdp = await page.context().newCDPSession(page);
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { nodes } = await cdp.send("Accessibility.queryAXTree", { nodeId });
  await cdp.detach();
  return nodes
    .filter(({ ignored, name }) => !ignored && name?.value)
    .map(({ role, name }) => ({ role: String(role?.value), name: String(name?.value) }));
}

const list = (page: Page) => page.getByRole("list", { name: "노트와 폴더" });
const folder = (page: Page, name: string) => list(page).getByRole("button", { name, exact: true });
const picker = (page: Page) => page.getByRole("combobox", { name: "이동할 위치" });
const makeFolder = (page: Page, name: string, parentId?: string) =>
  ask(page, "mutation", "folders:create", { name, parentId }) as Promise<string>;

/** Presses Tab until the focus is on the button called `name`. */
async function tabTo(page: Page, name: string): Promise<void> {
  const button = page.getByRole("button", { name, exact: true });
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    if ((await button.count()) > 0 && (await button.evaluate((el) => el === document.activeElement))) return;
  }
  throw new Error(`Tab does not reach ${name}`);
}

test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("태스크 수와 완료 조건 수를 뜻이 통하게 읽고 짧은 표기는 읽지 않는다", async ({ page }) => {
  const parentId = await ask(page, "mutation", "tasks:create", { title: "출시", status: "in_progress" });
  await ask(page, "mutation", "tasks:create", { title: "문서", parentId });
  for (const text of ["하나", "둘", "셋"]) await ask(page, "mutation", "criteria:add", { taskId: parentId, text });
  await page.goto("/tasks");
  await expect(page.getByText("완료 조건 0/3")).toBeVisible();

  const row = await said(page, `li[data-task-id="${parentId}"]`);
  const texts = row.filter(({ role }) => role === "StaticText").map(({ name }) => name);
  expect(texts).toContain("완료 조건 3개 중 0개 체크");
  expect(texts).toContain("하위 태스크 1개 중 0개 닫힘");
  expect(texts.join(" ")).not.toContain("0/");

  expect(await said(page, 'nav[aria-label="주요 화면"]')).toContainEqual({ role: "link", name: "태스크 남은 태스크 1개" });
});

test("캘린더는 고른 날의 버튼이 포커스를 받고 화살표로 옮기며, 요일과 날과 태스크 수를 읽는다", async ({ page }) => {
  await ask(page, "mutation", "tasks:create", { title: "보고", dueDate: "2026-12-15" });
  await page.goto("/calendar?d=2026-12-14");
  const day = (name: string) => page.getByRole("button", { name });
  await expect(day("12월 15일 화요일, 태스크 1개 중 1개 남음")).toBeVisible();
  await day("12월 14일 월요일").focus();
  await page.keyboard.press("ArrowRight");
  await expect(day("12월 15일 화요일, 태스크 1개 중 1개 남음")).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(day("1월 15일 금요일")).toBeFocused();

  const grid = await said(page, "[role=grid]");
  expect(
    grid
      .filter(({ role }) => role === "columnheader")
      .map(({ name }) => name)
      .join(""),
  ).toBe("일월화수목금토");
  expect(grid).toContainEqual({ role: "gridcell", name: "1월 15일 금요일" });
});

test("좁은 화면의 서랍에서 옮기기를 취소해도 서랍은 남고, 옮긴 줄에 포커스가 간다", async ({ page }) => {
  await makeFolder(page, "work");
  await ask(page, "mutation", "notes:create", { title: "plan" });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole("button", { name: "메뉴", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "사이드바" });
  const move = async () => {
    await drawer.getByRole("button", { name: "plan 메뉴" }).press("Enter");
    await page.getByRole("menuitem", { name: "이동", exact: true }).press("Enter");
    await expect(picker(page)).toBeFocused();
  };

  await move();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(drawer.getByRole("link", { name: "plan" })).toBeFocused();
  await expect(drawer).not.toHaveAttribute("data-ending-style");

  await move();
  await page.keyboard.press("w");
  await page.keyboard.press("Enter");
  await expect(folder(page, "work").locator("xpath=ancestor::li[1]").getByRole("link", { name: "plan" })).toBeFocused();
});

test("좁은 화면의 서랍에서 이름 바꾸기를 Escape 로 취소해도 서랍은 남고, 다시 바꿀 수 있다", async ({ page }) => {
  await ask(page, "mutation", "notes:create", { title: "plan" });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole("button", { name: "메뉴", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "사이드바" });
  const input = drawer.getByRole("textbox", { name: "새 이름" });
  const rename = async (name: string) => {
    await drawer.getByRole("button", { name: "plan 메뉴" }).press("Enter");
    await page.getByRole("menuitem", { name: "이름 변경" }).press("Enter");
    await input.fill(name);
  };

  await rename("버린 이름");
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(drawer.getByRole("link", { name: "plan" })).toBeVisible();
  await expect(drawer).not.toHaveAttribute("data-ending-style");

  await rename("새 이름");
  await page.keyboard.press("Enter");
  await expect(drawer.getByRole("link", { name: "새 이름" })).toBeVisible();
});

test("노트와 폴더를 키보드만으로 옮기고, 포커스는 옮긴 것을 따라간다", async ({ page }) => {
  const work = await makeFolder(page, "work");
  await makeFolder(page, "inner", work);
  await makeFolder(page, "mine");
  await ask(page, "mutation", "notes:create", { title: "plan" });
  const note = list(page).getByRole("link", { name: "plan" });
  await expect(note).toBeVisible();
  await folder(page, "work").press("Enter");
  await expect(folder(page, "work, 노트 0개")).toHaveAttribute("aria-expanded", "false");

  await note.focus();
  await tabTo(page, "plan 메뉴");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "이름 변경" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker(page)).toBeFocused();
  // Typing on a closed select changes it at every letter. What it passes on the way is not where to move.
  await page.keyboard.press("m");
  await expect(picker(page).locator("option:checked")).toHaveText(/mine/);
  await expect(page.getByRole("button", { name: "옮기기", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toHaveCount(0);
  await expect(note).toBeFocused();

  await tabTo(page, "plan 메뉴");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "이름 변경" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker(page)).toBeFocused();
  await page.keyboard.type("in");
  await page.keyboard.press("Enter");
  await expect(note).toBeFocused();
  await expect(folder(page, "inner").locator("xpath=ancestor::li[1]").getByRole("link", { name: "plan" })).toBeVisible();

  await folder(page, "mine").focus();
  await tabTo(page, "mine 이동");
  await page.keyboard.press("Enter");
  await expect(picker(page)).toBeFocused();
  await page.keyboard.press("w");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "옮기기", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(folder(page, "mine")).toBeFocused();
  await expect(
    folder(page, "work").locator("xpath=ancestor::li[1]").getByRole("button", { name: "mine", exact: true }),
  ).toBeVisible();
});
