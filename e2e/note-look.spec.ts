/** How a 노트 is drawn, where it takes a real browser to tell (DESIGN.md 「에디터 본문」). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, noteId, openNewNote, saveElsewhere, withTask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const saveState = (page: Page) => page.getByRole("banner").getByRole("status");

test("상세를 키보드로 접고 펼친다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  await body(page).getByRole("button", { name: "상세 쓰기" }).press("Enter");
  await page.keyboard.type("우유 두 개");
  await body(page).getByRole("button", { name: "상세 접기" }).press("Enter");
  await expect(body(page).getByText("우유 두 개")).toBeHidden();
  await body(page).getByRole("button", { name: "상세 펼치기" }).press("Space");
  await expect(body(page).getByText("우유 두 개")).toBeVisible();
});

test("진행 중으로 바꾼 태스크는 노트에서도 진행 중 모양이다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  const line = withTask(body(page));
  await expect(line).toHaveCount(1);
  const look = () =>
    line.locator("input").evaluate((box) => {
      const mark = getComputedStyle(box, "::before");
      return { line: getComputedStyle(box).borderColor, mark: mark.backgroundColor, size: Number.parseFloat(mark.width) };
    });
  const todo = await look();
  await ask(page, "mutation", "tasks:updateStatus", {
    taskId: await line.getAttribute("data-task-id"),
    status: "in_progress",
  });
  await expect(line).toHaveAttribute("data-status", "in_progress");
  const running = await look();
  expect(running.line).not.toBe(todo.line);
  expect(running.mark).toBe(running.line);
  expect(running.size).toBeGreaterThan(5);
});

test("저장 상태는 휴대폰 폭에서도 위치 줄에 있고, 폭을 바꿔도 남는다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await expect(saveState(page)).toHaveText("저장됨");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(saveState(page)).toHaveText("저장됨");
  await expect(saveState(page)).toBeInViewport();
  await page.goto("/tasks");
  await expect(page.getByRole("heading", { name: "태스크", exact: true })).toBeVisible();
  await expect(saveState(page)).toHaveCount(0);
});

test("제목 아래 줄은 연결 없이 켜도 보인다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  const count = page.getByText("태스크 0/1 완료");
  await expect(count).toBeVisible();
  await untilKept(page, "tasks:forNote", "장보기");
  await untilKept(
    page,
    "notes:getBody",
    await withTask(body(page))
      .getAttribute("data-task-id")
      .then((id) => id!),
  );
  await network.cutBackend();
  await page.reload();
  await expect(count).toBeVisible();
  await expect(page.getByText(/^수정 \d\d:\d\d$/u)).toBeVisible();
});

test("표의 숫자 열은 오른쪽에 맞고, 코드블록 구석에 언어가 있고, 상세의 표는 상자 안에 든다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  const cell = (type: string, text: string, align: string | null = null) => ({
    type,
    attrs: { align },
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  const row = (...content: object[]) => ({ type: "tableRow", content });
  const table = {
    type: "table",
    content: [
      row(cell("tableHeader", "단계"), cell("tableHeader", "진행"), cell("tableHeader", "비용")),
      row(cell("tableCell", "백필"), cell("tableCell", "1,284"), cell("tableCell", "30", "center")),
    ],
  };
  const taskId = await ask(page, "mutation", "tasks:create", { title: "옮기기", detail: JSON.stringify([table]) });
  const doc = {
    type: "doc",
    content: [
      table,
      { type: "codeBlock", attrs: { language: "ts" }, content: [{ type: "text", text: "const a = 1;" }] },
      { type: "taskList", content: [{ type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] }] },
    ],
  };
  await saveElsewhere(page, noteId(page), doc);

  const cells = body(page).locator("table").first().locator("th, td");
  for (const [name, align] of [
    ["단계", "left"],
    ["진행", "right"],
    ["1,284", "right"],
    ["30", "center"],
  ]) {
    await expect(cells.filter({ hasText: name })).toHaveCSS("text-align", align);
  }
  const language = await body(page)
    .locator("pre")
    .evaluate((pre) => getComputedStyle(pre, "::after").content);
  expect(language).toBe('"ts"');

  const detail = body(page).locator("li > div");
  await expect(detail.locator("table")).toBeVisible();
  const right = async (part: typeof detail) => part.boundingBox().then((box) => box!.x + box!.width);
  expect(await right(detail.locator("table"))).toBeLessThan(await right(detail));
});

test("휴대폰 폭에서 코드블록의 언어는 오른쪽 위에 있고, 긴 줄을 스크롤해도 코드와 겹치지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("```ts ");
  await page.keyboard.insertText(`const long = "${"가나다 abc ".repeat(20)}";`);
  const pre = body(page).locator("pre");
  await expect(pre).toHaveAttribute("data-language", "ts");
  // The page asks for the code's font only now, and the lines move by 1px when it comes.
  await expect.poll(() => page.evaluate(() => document.fonts.check('13px "JetBrains Mono Variable"'))).toBe(true);
  const look = () =>
    pre.evaluate((block) => {
      const code = block.querySelector("code")!;
      const text = document.createRange();
      text.selectNodeContents(code);
      const label = getComputedStyle(block, "::after");
      const { top } = block.getBoundingClientRect();
      return {
        labelRight: Number.parseFloat(label.right),
        labelTop: Number.parseFloat(label.top),
        labelBottom: Number.parseFloat(label.top) + Number.parseFloat(label.height),
        codeTop: Math.min(...[...text.getClientRects()].map((rect) => rect.top)) - top,
        scrolled: code.scrollLeft,
        // The page itself must not grow sideways with the line.
        blockScrolls: block.scrollWidth > block.clientWidth,
      };
    });
  const desktop = await look();
  await page.setViewportSize({ width: 390, height: 844 });
  // Until the app hears of the new width, the sidebar is still there and leaves the 노트 none. That is never painted.
  await expect(page.getByRole("navigation", { name: "하단 탭" })).toBeVisible();
  const start = await look();
  expect(start).toMatchObject({ labelTop: desktop.labelTop, labelRight: desktop.labelRight, blockScrolls: false });
  expect(start.codeTop).toBeGreaterThanOrEqual(start.labelBottom);

  await pre.locator("code").evaluate((code) => code.scrollTo({ left: code.scrollWidth }));
  const end = await look();
  expect(end.scrolled).toBeGreaterThan(100);
  expect(end).toEqual({ ...start, scrolled: end.scrolled });
});
