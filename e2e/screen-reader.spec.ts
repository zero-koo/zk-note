/** What a screen reader is told, from Chromium's accessibility tree (zk-note#54). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { ask, body, openNewNote, withTask, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

interface Said {
  role: string;
  name: string;
}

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

test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("태스크 수와 완료 조건 수를 뜻이 통하게 읽고 짧은 표기는 읽지 않는다", async ({ page }) => {
  const parentId = await ask(page, "mutation", "tasks:create", { title: "출시", status: "in_progress" });
  await ask(page, "mutation", "tasks:create", { title: "문서", parentId });
  for (const text of ["하나", "둘", "셋"]) {
    await ask(page, "mutation", "criteria:add", { taskId: parentId, text });
  }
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

test("노트 본문의 진행 중인 태스크를 반쯤 선택된 것으로 읽는다 (zk-note#157)", async ({ page }) => {
  const checked = async () => {
    const cdp = await page.context().newCDPSession(page);
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: '[aria-label="노트 본문"]' });
    const { nodes } = await cdp.send("Accessibility.queryAXTree", { nodeId, role: "checkbox" });
    await cdp.detach();
    return nodes.map(({ properties }) => properties?.find(({ name }) => name === "checked")?.value.value);
  };
  await openNewNote(page);
  await write(page, "[ ] 장보기");
  await expect(withTask(body(page))).toHaveCount(1);
  await expect.poll(checked).toEqual(["false"]);

  await page.keyboard.press("ControlOrMeta+Shift+Enter");
  await expect.poll(checked).toEqual(["mixed"]);
  await page.reload();
  await expect.poll(checked).toEqual(["mixed"]);

  const box = body(page).getByRole("checkbox");
  await box.click();
  await expect.poll(checked).toEqual(["true"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(checked).toEqual(["mixed"]);
});
