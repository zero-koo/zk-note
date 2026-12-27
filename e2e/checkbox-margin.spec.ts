/** How little stands left of a checkbox under a finger, and that what stood there still works (DESIGN.md 「Layout › 터치」). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { untilLoaded } from "./layout-shift.ts";
import { ask, body, noteId, openNewNote, saveElsewhere } from "./notes.ts";
import { signIn } from "./sign-in.ts";

/** A phone, and a 갤럭시 Z Fold8 folded and unfolded. */
const SIZES = [
  [390, 844],
  [416, 657],
  [704, 933],
] as const;
/** From the edge of the screen to where the text of a page begins. */
const PAGE_MARGIN = 20;

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const task = (taskId: string, ...detail: object[]) => ({
  type: "taskItem",
  attrs: { taskId },
  content: [{ type: "paragraph" }, ...detail],
});
const item = (text: string, attrs: object = {}) => ({ type: "listItem", attrs, content: [paragraph(text)] });
const list = (type: string, ...content: object[]) => ({ type, content });

const left = async (part: Locator) => (await part.boundingBox())!.x;
const right = async (part: Locator) => part.boundingBox().then((box) => box!.x + box!.width);
const middle = async (part: Locator) => ((await left(part)) + (await right(part))) / 2;
const make = async (page: Page, args: object) => (await ask(page, "mutation", "tasks:create", args)) as string;

test.describe("터치", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("노트의 체크박스가 본문의 왼쪽 끝에 서고, 어느 목록이든 글이 같은 자리에서 시작한다", async ({ page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    const inner = await make(page, { title: "안쪽 태스크" });
    const detail = [
      paragraph("상세의 글"),
      list("taskList", task(inner)),
      list("bulletList", item("안쪽 글머리")),
      list("bulletList", item("안쪽 체크박스", { checked: false })),
    ];
    const outer = await make(page, { title: "바깥 태스크", detail: JSON.stringify(detail) });
    const content = [
      list("taskList", task(outer, ...detail)),
      list("bulletList", item("글머리")),
      list("orderedList", item("번호")),
      list("bulletList", item("체크박스", { checked: false })),
    ];
    await saveElsewhere(page, noteId(page), { type: "doc", content });

    const text = (name: string) => body(page).getByText(name, { exact: true });
    const box = (name: string) => body(page).getByRole("checkbox", { name, exact: true });
    await expect(text("안쪽 태스크")).toBeVisible();
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => left(box("태스크 바깥 태스크")), `${width}`).toBe(PAGE_MARGIN);
      expect(await left(box("체크박스 체크박스"))).toBe(PAGE_MARGIN);
      const start = await left(text("바깥 태스크"));
      for (const name of ["글머리", "번호", "체크박스"]) {
        expect(await left(text(name)), name).toBe(start);
      }
      expect(await left(box("태스크 안쪽 태스크"))).toBe(await left(text("상세의 글")));
      expect(await left(box("태스크 안쪽 태스크"))).toBeGreaterThan(start);
      const innerStart = await left(text("안쪽 태스크"));
      for (const name of ["안쪽 글머리", "안쪽 체크박스"]) {
        expect(await left(text(name)), name).toBe(innerStart);
      }
    }
    await expectNoFaults(page, "노트", SIZES);

    await body(page).getByRole("button", { name: "상세 접기" }).tap();
    await expect(text("상세의 글")).toBeHidden();
    await body(page).getByRole("button", { name: "상세 펼치기" }).tap();
    await expect(text("상세의 글")).toBeVisible();
    await expect(box("태스크 바깥 태스크")).not.toBeChecked();
  });

  test("상세가 없는 줄의 끝을 눌러도 상세가 생기지 않고, 그다음 나온 단추로 쓴다", async ({ page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await body(page).tap();
    await page.keyboard.type("[ ] 장보기");
    const line = body(page).locator("li[data-task-id]");
    await expect(line).toHaveCount(1);
    await page.getByLabel("노트 제목").tap();
    const fold = (await line.getByRole("button", { name: "상세 쓰기" }).boundingBox())!;
    const on = [fold.x + fold.width / 2, fold.y + fold.height / 2] as const;
    await page.touchscreen.tap(...on);
    await expect(body(page)).toBeFocused();
    await expect(line.locator("p")).toHaveCount(1);
    await expect(line.getByRole("button", { name: "상세 쓰기" })).toHaveCSS("opacity", "1");
    await page.keyboard.type(" 목록");
    await expect(line).toHaveText("장보기 목록");
    await page.touchscreen.tap(...on);
    await expect(line.locator("p")).toHaveCount(2);
  });

  test("블록 메뉴는 태스크의 왼쪽에 열린다", async ({ page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await body(page).tap();
    await page.keyboard.type("[ ] 장보기");
    await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
    await page.getByRole("toolbar", { name: "블록" }).getByRole("button", { name: "블록 메뉴" }).tap();
    await expect(page.getByRole("menu", { name: "블록 메뉴" })).toBeVisible();
    const grip = page.locator("button[aria-haspopup=menu][aria-label='블록 메뉴']");
    expect(await right(grip)).toBeLessThanOrEqual(await left(body(page).getByText("장보기")));
  });

  test("표 칸의 태스크가 표를 옆으로 넘치게 하지 않는다", async ({ page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    const taskId = await make(page, { title: "칸의 태스크", detail: JSON.stringify([paragraph("칸의 상세")]) });
    const cell = (...content: object[]) => ({ type: "tableCell", content });
    const row = {
      type: "tableRow",
      content: [cell(paragraph("앞")), cell(list("taskList", task(taskId, paragraph("칸의 상세"))))],
    };
    await saveElsewhere(page, noteId(page), { type: "doc", content: [{ type: "table", content: [row] }] });
    await expect(body(page).getByText("칸의 상세")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const table = body(page).locator(".tableWrapper");
    await expect.poll(() => table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });

  test("태스크 목록의 체크박스가 상자의 왼쪽 끝에 서고, 펼치기와 상세 쓰기와 고르기가 된다", async ({ page, user }) => {
    await signIn(page, user);
    const projectId = (await ask(page, "mutation", "projects:create", { name: "집 고치기" })) as string;
    // Of several lines, for what narrows or widens it to show.
    const upper = "상위 태스크의 제목이 길어서 휴대폰에서는 여러 줄로 넘어간다";
    const parentId = await make(page, { title: upper, projectId, detail: JSON.stringify([paragraph("상위의 상세")]) });
    await make(page, { title: "하위", projectId, parentId });
    const row = (title: string) => page.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: title }) });
    const status = (title: string) => page.getByRole("checkbox", { name: title, exact: true });
    const titleOf = (title: string) => page.getByRole("main").getByRole("button", { name: title, exact: true });

    for (const path of ["/tasks", `/projects/${projectId}`]) {
      await page.goto(path);
      await expect(status("하위")).toBeVisible();
      await untilLoaded(page);
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => left(status(upper)), `${path} ${width}`).toBeLessThanOrEqual(PAGE_MARGIN + 14);
        expect((await left(status("하위"))) - (await left(status(upper)))).toBe(24);
        const plus = page
          .locator("label")
          .filter({ has: page.getByLabel("새 태스크", { exact: true }) })
          .locator("svg")
          .first();
        expect(await middle(plus)).toBe(await middle(status(upper)));
      }
      await page.setViewportSize({ width: 390, height: 844 });
      const [before, end] = [await titleOf(upper).boundingBox(), await right(row(upper))];
      const open = page.getByRole("button", { name: `${upper} 상세`, exact: true });
      expect(await left(open)).toBeGreaterThan(await right(titleOf(upper)));
      await open.tap();
      await expect(page.getByText("상위의 상세")).toBeVisible();
      await open.tap();
      await expect(page.getByText("상위의 상세")).toHaveCount(0);

      await expect(page.getByRole("button", { name: "하위 상세", exact: true })).toBeHidden();
      await page.getByRole("button", { name: "하위 메뉴" }).tap();
      await page.getByRole("menuitem", { name: "상세 쓰기" }).tap();
      await expect(row("하위").locator(".task-detail-body")).toBeVisible();
      await page.getByRole("button", { name: "하위 상세", exact: true }).tap();
      await expect(row("하위").locator(".task-detail-body")).toHaveCount(0);

      await page.getByRole("button", { name: `${upper} 메뉴` }).tap();
      await page.getByRole("menuitem", { name: "고르기" }).tap();
      const pick = page.getByRole("checkbox", { name: `${upper} 고르기` });
      await expect(pick).toBeChecked();
      expect(await titleOf(upper).boundingBox()).toEqual(before);
      expect(end - (await right(pick))).toBeLessThan(20);
      await pick.tap();
      await expect(pick).toHaveCount(0);

      // One without the button keeps the focus as well.
      await page.getByRole("button", { name: "하위 메뉴" }).tap();
      await page.getByRole("menuitem", { name: "고르기" }).tap();
      await expect(page.getByRole("checkbox", { name: "하위 고르기" })).toBeFocused();
      // While it is open, Escape is for the menu.
      await expect(page.getByRole("menu")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("checkbox", { name: "하위 고르기" })).toHaveCount(0);
      await expect(row("하위").locator(":focus")).toHaveCount(1);
    }
  });
});

test("마우스를 쓰면 펼치기 단추가 그대로 체크박스 왼쪽에 있다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  const detail = [paragraph("상세의 글")];
  const taskId = await make(page, { title: "장보기", detail: JSON.stringify(detail) });
  await saveElsewhere(page, noteId(page), { type: "doc", content: [list("taskList", task(taskId, ...detail))] });
  const fold = body(page).getByRole("button", { name: "상세 접기" });
  await expect(fold).toBeVisible();
  for (const [width, away] of [
    [1280, 28],
    [390, 22],
  ]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(async () => (await left(body(page).getByRole("checkbox"))) - (await left(fold)), `${width}`).toBe(away);
  }
  await page.goto("/tasks");
  const open = page.getByRole("button", { name: "장보기 상세", exact: true });
  await expect(open).toBeVisible();
  expect(await right(open)).toBeLessThan(await left(page.getByRole("checkbox", { name: "장보기" })));
});
