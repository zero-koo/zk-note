/** The icon before the name of a 노트 link, which is only looked at (zk-note#82). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, noteId, openNewNote, saveElsewhere } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const text = (words: string) => ({ type: "text", text: words });
const link = (target: string, id: string | null) => ({ type: "wikiLink", attrs: { target, noteId: id } });
const line = (...content: object[]) => ({ type: "paragraph", content });

/** Opens a 노트 with `content(links)`, the links being one to each kind of 노트. */
async function openWith(page: Page, content: (links: ReturnType<typeof link>[]) => object[]): Promise<void> {
  const make = (title: string) => ask(page, "mutation", "notes:create", { title }) as Promise<string>;
  const [plain, gone] = [await make("여행 계획"), await make("지운 노트")];
  const day = (await ask(page, "mutation", "dailyNotes:open", { date: "2026-12-24" })) as string;
  await ask(page, "mutation", "notes:remove", { noteId: gone });
  await openNewNote(page);
  const links = [link("여행 계획", plain), link("2026-12-24", day), link("없는 노트", null), link("지운 노트", gone)];
  await saveElsewhere(page, noteId(page), { type: "doc", content: content(links) });
  await expect(body(page).locator('.wiki-link[data-link-state="linked"]').first()).toBeVisible();
}

const wikiLinks = (page: Page) => body(page).locator(".wiki-link");
const height = (block: Locator) => block.evaluate((el) => el.getBoundingClientRect().height);

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => await signIn(page, user));

test("노트, 데일리 노트, 없는 노트, 깨진 링크의 아이콘이 다르고 화면 낭독기는 읽지 않는다", async ({ page }) => {
  await openWith(page, (links) => links.map((each) => line(each)));
  const icons = wikiLinks(page).locator("svg");
  await expect(icons).toHaveCount(4);
  const drawing = (icon: Locator) => icon.evaluate((svg) => svg.innerHTML);
  const inSidebar = (name: string | RegExp) =>
    page
      .locator("li", { has: page.getByRole("link", { name }) })
      .last()
      .locator("svg")
      .first();
  await expect(icons.nth(1)).toHaveJSProperty("innerHTML", await drawing(inSidebar(/12월 24일/u)));
  await expect(icons.nth(0)).toHaveJSProperty("innerHTML", await drawing(inSidebar("여행 계획")));
  await expect(icons.nth(2).locator("[stroke-dasharray]")).toHaveCount(1);
  expect(new Set(await Promise.all((await icons.all()).map(drawing))).size).toBe(4);
  for (const icon of await icons.all()) {
    await expect(icon).toHaveAttribute("aria-hidden", "true");
  }
});

test("제목, 문단, 태스크 상세, 표의 줄 높이가 그대로고, 줄 끝에서 아이콘과 이름이 떨어지지 않는다", async ({ page }) => {
  const cell = (...content: object[]) => ({ type: "tableCell", content: [line(...content)] });
  const makeTask = () => ask(page, "mutation", "tasks:create", { title: "할 일" });
  const tasks = [await makeTask(), await makeTask()];
  await openWith(page, ([plain]) => [
    { type: "heading", attrs: { level: 2 }, content: [text("글")] },
    { type: "heading", attrs: { level: 2 }, content: [plain] },
    line(text("글")),
    line(plain),
    ...[text("글"), plain].map((content, i) => ({
      type: "taskList",
      content: [{ type: "taskItem", attrs: { taskId: tasks[i] }, content: [line(text("할 일")), line(content)] }],
    })),
    {
      type: "table",
      content: [
        { type: "tableRow", content: [cell(text("글"))] },
        { type: "tableRow", content: [cell(text("글"))] },
        { type: "tableRow", content: [cell(plain)] },
      ],
    },
    ...Array.from({ length: 30 }, (_, i) => line(text("가".repeat(i + 1)), plain)),
  ]);
  const root = body(page);
  expect(await height(root.locator("h2").nth(1))).toBe(await height(root.locator("h2").nth(0)));
  expect(await height(root.locator(":scope > p").nth(1))).toBe(await height(root.locator(":scope > p").nth(0)));
  expect(await height(root.locator("tr").nth(2))).toBe(await height(root.locator("tr").nth(1)));

  const details = root.locator("li[data-task-id] p", { hasNotText: "할 일" });
  await expect(details).toHaveCount(2);
  expect(await height(details.nth(1))).toBe(await height(details.nth(0)));

  await page.setViewportSize({ width: 390, height: 844 });
  const gaps = await wikiLinks(page).evaluateAll((links) =>
    links.map((anchor) => {
      const name = document.createRange();
      const letters = anchor.lastChild!;
      name.setStart(letters, 0);
      name.setEnd(letters, 1);
      const [icon, first] = [anchor.querySelector("svg")!.getBoundingClientRect(), name.getBoundingClientRect()];
      return { across: first.left - icon.right, down: Math.abs((first.top + first.bottom - icon.top - icon.bottom) / 2) };
    }),
  );
  expect(gaps).toHaveLength(34);
  for (const { across, down } of gaps) {
    expect(across).toBeGreaterThan(0);
    expect(across).toBeLessThan(8);
    expect(down).toBeLessThan(3);
  }
});

test("복사한 글에 아이콘이 없고, 링크 앞뒤에서 쓰고 지우는 것이 그대로다", async ({ page }) => {
  await openWith(page, ([plain]) => [line(text("앞"), plain, text("뒤"))]);
  await body(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  const copied = await body(page).evaluate((root) => {
    const clipboardData = new DataTransfer();
    root.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
    return clipboardData.getData("text/html");
  });
  expect(copied).toContain("[[여행 계획]]");
  expect(copied).not.toContain("svg");

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  const ime = await page.context().newCDPSession(page);
  for (const typed of ["ㅎ", "하", "한"]) {
    await compose(ime, typed);
  }
  await ime.send("Input.insertText", { text: "한" });
  await expect(body(page)).toHaveText("앞여행 계획한뒤");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(wikiLinks(page)).toHaveCount(0);
  await expect(body(page)).toHaveText("앞뒤");
});
