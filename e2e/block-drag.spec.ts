/** Moving blocks by their handle, and by a finger with the bar at the foot of the screen (zk-note#44). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { SCREEN_SIZES } from "./layout.ts";
import { ask, body, noteId, openNewNote, saveElsewhere, untilWritable } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const handle = (page: Page) => page.getByRole("button", { name: "블록 메뉴" });
const line = (page: Page) => page.locator('[data-slot="drop-line"]');
const menu = (page: Page) => page.getByRole("menu", { name: "블록 메뉴" });
const saved = (page: Page) => expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
const lines = (editor: Locator) =>
  editor.locator("p, h1, h2, h3, pre").evaluateAll((all) => all.map((el) => el.textContent).filter(Boolean));
/** The text of each item with that of the item it is under. */
const nesting = (editor: Locator) =>
  editor.locator("li").evaluateAll((all) =>
    all.map((li) => {
      const say = (item: Element | null | undefined) => item?.querySelector("p")?.textContent ?? null;
      return [say(li), say(li.parentElement?.closest("li"))];
    }),
  );

interface Place {
  over: string;
  half: "top" | "bottom";
  editor?: Locator;
  dx?: number;
}

/** Takes the block that says `text` by its handle and holds it over the block that says `over`. */
async function drag(page: Page, text: string, { over, half, editor = body(page), dx = 4 }: Place) {
  await editor.getByText(text, { exact: true }).hover();
  await handle(page).hover();
  await page.mouse.down();
  const to = (await editor.getByText(over, { exact: true }).boundingBox())!;
  await page.mouse.move(to.x + dx, half === "top" ? to.y + 3 : to.y + to.height - 3, { steps: 6 });
}

test.describe("마우스로", () => {
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await body(page).click();
  });

  test("끌면 놓일 자리에 선이 보이고, 놓으면 옮겨지고, 되돌리기 한 번으로 돌아온다", async ({ page }) => {
    await page.keyboard.type("가\n나\n다");
    await drag(page, "가", { over: "다", half: "top" });
    await expect(line(page)).toBeVisible();
    await page.mouse.up();
    await expect.poll(() => lines(body(page))).toEqual(["나", "가", "다"]);
    await expect(line(page)).toHaveCount(0);
    await expect(menu(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => lines(body(page))).toEqual(["가", "나", "다"]);
    // The handle still opens the menu.
    await body(page).getByText("나", { exact: true }).hover();
    await handle(page).click();
    await expect(menu(page)).toBeVisible();
  });

  test("목록 항목은 딸린 줄과 함께 가고, 다른 항목 아래로도 들어간다", async ({ page }) => {
    await page.keyboard.type("- 가\n가-1");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("나\n다");
    await drag(page, "가", { over: "다", half: "bottom" });
    await page.mouse.up();
    await expect
      .poll(() => nesting(body(page)))
      .toEqual([
        ["나", null],
        ["다", null],
        ["가", null],
        ["가-1", "가"],
      ]);
    // In the lower half of a line with something under it: the first under it.
    await drag(page, "나", { over: "가", half: "bottom" });
    await page.mouse.up();
    await expect
      .poll(() => nesting(body(page)))
      .toEqual([
        ["다", null],
        ["가", null],
        ["나", "가"],
        ["가-1", "가"],
      ]);
    // After the last under it, and far to the left: after the item itself.
    await drag(page, "다", { over: "가-1", half: "bottom", dx: -80 });
    await page.mouse.up();
    await expect
      .poll(() => nesting(body(page)))
      .toEqual([
        ["가", null],
        ["나", "가"],
        ["가-1", "가"],
        ["다", null],
      ]);
  });

  test("Esc 로 그만두면 그대로다", async ({ page }) => {
    await page.keyboard.type("가\n나");
    await drag(page, "나", { over: "가", half: "top" });
    await expect(line(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(line(page)).toHaveCount(0);
    await page.mouse.up();
    expect(await lines(body(page))).toEqual(["가", "나"]);
    await expect(menu(page)).toHaveCount(0);
  });

  test("끄는 중에 다른 기기의 변경이 와도 글을 잃지 않고 그 블록을 옮긴다", async ({ page }) => {
    await page.keyboard.type("가\n나\n다");
    await saved(page);
    await drag(page, "다", { over: "가", half: "top" });
    const block = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    await saveElsewhere(page, noteId(page), { type: "doc", content: ["가", "나 고침", "다"].map(block) });
    await expect.poll(() => lines(body(page))).toEqual(["가", "나 고침", "다"]);
    await page.mouse.up();
    await expect.poll(() => lines(body(page))).toEqual(["다", "가", "나 고침"]);
    await saved(page);
  });

  test("끄는 중에 블록이 다른 곳에서 지워지면 그만둔다", async ({ page }) => {
    await page.keyboard.type("가\n나\n다");
    await saved(page);
    await drag(page, "다", { over: "가", half: "top" });
    await expect(line(page)).toBeVisible();
    const block = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    await saveElsewhere(page, noteId(page), { type: "doc", content: ["가", "나"].map(block) });
    await expect(line(page)).toHaveCount(0);
    await page.mouse.up();
    expect(await lines(body(page))).toEqual(["가", "나"]);
  });

  test("한글을 조합하는 중에 끌어도 글자가 남는다", async ({ page }) => {
    await page.keyboard.type("가\n");
    await compose(await page.context().newCDPSession(page), "한");
    await drag(page, "한", { over: "가", half: "top" });
    await page.mouse.up();
    await expect.poll(() => lines(body(page))).toEqual(["한", "가"]);
  });

  test("화면 끝으로 끌면 스크롤된다", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 500 });
    await page.keyboard.type(`첫 줄\n${"줄\n".repeat(40)}끝 줄`);
    await body(page).getByText("끝 줄").hover();
    await handle(page).hover();
    await page.mouse.down();
    await page.mouse.move(400, 60, { steps: 6 });
    await expect(body(page).getByText("첫 줄")).toBeInViewport();
    const first = async () => (await body(page).getByText("첫 줄").boundingBox())!;
    await expect.poll(async () => (await first()).y).toBeGreaterThan(90);
    await page.mouse.move(400, (await first()).y + 2);
    await page.mouse.up();
    await expect.poll(async () => (await lines(body(page))).slice(0, 2)).toEqual(["끝 줄", "첫 줄"]);
  });

  test("펼친 상세의 맨 아래 여백에 놓으면 상세의 끝에 선다", async ({ page }) => {
    await page.keyboard.type("가\n[ ] 빵\n통밀");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.type("우유");
    await saved(page);
    await drag(page, "가", { over: "우유", half: "bottom" });
    const last = (await body(page).getByText("우유", { exact: true }).boundingBox())!;
    await page.mouse.move(last.x + 4, last.y + last.height + 6);
    expect((await line(page).boundingBox())!.y).toBeGreaterThan(last.y + last.height - 1);
    await page.mouse.up();
    await expect.poll(() => lines(body(page))).toEqual(["빵", "통밀", "우유", "가"]);
  });

  test("끄는 중에 휠로 스크롤하면 선이 마우스 자리를 따라간다", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 500 });
    await page.keyboard.type(`첫 줄\n${Array.from({ length: 40 }, (_, index) => `줄 ${index}`).join("\n")}`);
    await body(page).getByText("줄 39", { exact: true }).hover();
    await handle(page).hover();
    await page.mouse.down();
    await page.mouse.move(400, 250, { steps: 4 });
    await page.mouse.wheel(0, -400);
    await expect(body(page).getByText("줄 39", { exact: true })).not.toBeInViewport();
    const at = (await line(page).boundingBox())!;
    expect(Math.abs(at.y - 250)).toBeLessThan(40);
    await page.mouse.up();
    const moved = (await body(page).getByText("줄 39", { exact: true }).boundingBox())!;
    expect(Math.abs(moved.y - at.y)).toBeLessThan(60);
  });

  test("태스크 상세에서도 끈다", async ({ page }) => {
    const taskId = await ask(page, "mutation", "tasks:create", { title: "여행" });
    await page.goto(`/tasks/${taskId}`);
    const detail = page.getByLabel("여행 상세");
    await untilWritable(page, detail);
    await detail.click();
    await page.keyboard.type("가\n나");
    await drag(page, "나", { over: "가", half: "top", editor: detail });
    await page.mouse.up();
    await expect.poll(() => lines(detail)).toEqual(["나", "가"]);
  });
});

test.describe("손가락으로", () => {
  test.use({ hasTouch: true, isMobile: true });
  const bar = (page: Page) => page.getByRole("toolbar", { name: "블록" });
  const press = (page: Page, name: string) => bar(page).getByRole("button", { name }).tap();

  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/tasks/${await ask(page, "mutation", "tasks:create", { title: "여행" })}`);
    await untilWritable(page, page.getByLabel("여행 상세"));
    await page.getByLabel("여행 상세").tap();
  });

  test("커서가 있는 동안 아래 막대로 옮기고 메뉴를 연다", async ({ page }) => {
    const detail = page.getByLabel("여행 상세");
    await page.keyboard.type("가\n나\n다");
    await press(page, "위로 옮기기");
    await expect.poll(() => lines(detail)).toEqual(["가", "다", "나"]);
    await press(page, "위로 옮기기");
    await expect.poll(() => lines(detail)).toEqual(["다", "가", "나"]);
    await expect(bar(page).getByRole("button", { name: "위로 옮기기" })).toHaveAttribute("aria-disabled", "true");
    await expect(detail).toBeFocused();

    await press(page, "블록 메뉴");
    await expect(bar(page)).toHaveCount(0);
    await page.getByRole("menuitem", { name: "삭제" }).tap();
    await expect.poll(() => lines(detail)).toEqual(["가", "나"]);
    await expect(detail).toBeFocused();
  });

  test("한글을 조합하는 중에 눌러도 글자가 남고 함께 옮겨진다", async ({ page }) => {
    const detail = page.getByLabel("여행 상세");
    await page.keyboard.type("가\n");
    await compose(await page.context().newCDPSession(page), "한");
    await press(page, "위로 옮기기");
    await expect.poll(() => lines(detail)).toEqual(["한", "가"]);
    await expect(detail).toBeFocused();
  });

  test("고른 블록 여럿을 함께 옮기고, 어느 화면에서나 누르기에 넉넉하다", async ({ page }) => {
    const detail = page.getByLabel("여행 상세");
    await page.keyboard.type("가\n나\n다");
    await page.keyboard.press("Shift+ArrowUp");
    await expect(page.getByRole("toolbar", { name: "글 모양" })).toBeVisible();
    await press(page, "위로 옮기기");
    await expect.poll(() => lines(detail)).toEqual(["나", "다", "가"]);
    await page.keyboard.press("ArrowRight");
    for (const [width, height] of SCREEN_SIZES) {
      await page.setViewportSize({ width, height });
      await expect(bar(page)).toBeInViewport({ ratio: 1 });
      const sizes = await bar(page)
        .getByRole("button")
        .evaluateAll((all) => all.map((el) => Math.min(el.clientWidth, el.clientHeight)));
      expect(Math.min(...sizes), `${width}x${height}`).toBeGreaterThanOrEqual(44);
    }
  });

  test("긴 글을 쓰는 동안 커서가 막대에 가리지 않는다", async ({ page }) => {
    await page.keyboard.type(`${"줄\n".repeat(40)}끝`);
    const end = (await page.getByLabel("여행 상세").getByText("끝", { exact: true }).boundingBox())!;
    expect(end.y + end.height).toBeLessThanOrEqual((await bar(page).boundingBox())!.y);
  });
});
