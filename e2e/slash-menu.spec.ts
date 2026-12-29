/** The basic blocks in the slash menu (zk-note#212), and moving through a list longer than its window. */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { finger } from "./finger.ts";
import { test } from "./fixtures.ts";
import { ask, body, noteId, openNewNote } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const menu = (page: Page) => page.getByRole("listbox", { name: "블록 삽입" });
const options = (page: Page) => menu(page).getByRole("option");
const selected = (page: Page) => menu(page).getByRole("option", { selected: true });

interface Block {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Block[];
  text?: string;
}
const storedBlocks = async (page: Page) =>
  (JSON.parse(((await ask(page, "query", "notes:getBody", { noteId: noteId(page) })) as { doc: string }).doc) as Block)
    .content;

/** Types `query` after a "/" and takes what it finds first. */
async function insert(page: Page, query: string, name: string): Promise<void> {
  await page.keyboard.type(`/${query}`);
  await expect(selected(page)).toContainText(name);
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
}

/** The whole of an option can be seen in the list, and the list in the window. */
async function expectInView(page: Page, option: Locator, timeout?: number): Promise<void> {
  await expect(option).toBeInViewport({ ratio: 0.99, timeout });
  const [box, list] = [(await option.boundingBox())!, (await menu(page).boundingBox())!];
  expect(box.y).toBeGreaterThanOrEqual(list.y - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(list.y + list.height + 1);
}

test.describe("마우스와 키보드로", () => {
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await body(page).click();
  });

  test("제목, 목록, 인용, 구분선을 넣으면 쳐서 만든 것과 같게 저장된다", async ({ page }) => {
    await insert(page, "제목 1", "제목 1");
    await page.keyboard.type("큰\n");
    await insert(page, "h2", "제목 2");
    await page.keyboard.type("중간\n");
    await insert(page, "heading3", "제목 3");
    await page.keyboard.type("작은\n");
    await insert(page, "bullet", "글머리 목록");
    await page.keyboard.type("점\n\n");
    await insert(page, "번호", "번호 목록");
    await page.keyboard.type("하나\n\n");
    await insert(page, "구분", "구분선");
    await insert(page, "quote", "인용");
    await page.keyboard.type("말");
    await expect(body(page).locator("blockquote")).toHaveText("말");
    const made = async () => JSON.stringify(await storedBlocks(page));
    await expect.poll(made).toContain("말");
    const picked = await storedBlocks(page);
    expect(picked?.map(({ type }) => type).slice(0, 7)).toEqual([
      "heading",
      "heading",
      "heading",
      "bulletList",
      "orderedList",
      "horizontalRule",
      "blockquote",
    ]);

    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("# 큰\n## 중간\n### 작은\n- 점\n\n1. 하나\n\n---> 말");
    await expect.poll(made).toContain("말");
    expect(await storedBlocks(page)).toEqual(picked);
  });

  test("이름대로 빈칸까지 치면 찾고, / 뒤에 바로 빈칸을 치면 글이다", async ({ page }) => {
    await page.keyboard.type("/노트 링");
    await expect(options(page)).toHaveText([/^데일리 노트 링크/u, /^노트 링크/u]);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("/");
    await expect(menu(page)).toBeVisible();
    await page.keyboard.type(" ");
    await expect(menu(page)).toHaveCount(0);
    await page.keyboard.type("표\n끝");
    await expect(body(page).locator("p")).toHaveText(["/ 표", "끝"]);
    await page.keyboard.type("\n/usr/local bin 정리");
    await page.keyboard.press("ControlOrMeta+Alt+Digit1");
    await expect(body(page).locator("h1")).toHaveText("/usr/local bin 정리");
  });

  test("+ 로 연 메뉴에서 골라도 이어 쓸 자리에 커서가 있고, 되돌리면 빈 줄이 된다", async ({ page }) => {
    await page.keyboard.type("가\n나");
    await body(page).getByText("가", { exact: true }).hover();
    await page.getByRole("button", { name: "블록 넣기", exact: true }).click();
    await options(page).filter({ hasText: "구분선" }).click();
    await page.keyboard.type("사이");
    await expect(body(page).locator("hr + p")).toHaveText("사이");
    await expect(body(page).locator("p")).toHaveText(["가", "사이", "나"]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page).locator("hr + p")).toHaveText("");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page).locator("hr")).toHaveCount(0);
    await expect(body(page).locator("p")).toHaveText(["가", "", "나"]);
  });

  test("인용과 목록에서는 넣을 수 없는 것이 없고, 고르면 그 줄만 바뀐다", async ({ page }) => {
    await page.keyboard.type("> 가\n/");
    await expect(options(page).filter({ hasText: "제목 2" })).toBeVisible();
    await expect(options(page).filter({ hasText: "인용" })).toHaveCount(0);
    await page.keyboard.type("제목 2");
    await page.keyboard.press("Enter");
    await page.keyboard.type("나");
    await expect(body(page).locator("blockquote > p")).toHaveText("가");
    await expect(body(page).locator("blockquote > h2")).toHaveText("나");

    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("- 가\n/");
    await expect(options(page).filter({ hasText: "번호 목록" })).toBeVisible();
    await expect(options(page).filter({ hasText: /글머리 목록|구분선/u })).toHaveCount(0);
  });

  test("낮은 창에서도 화살표로 고른 항목이 늘 보이고, 스크롤한 뒤에도 키를 듣는다", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 420 });
    await page.keyboard.type("/");
    await expect(menu(page)).toBeVisible();
    const count = await options(page).count();
    for (let at = 0; at < count; at++) {
      await expect(options(page).nth(at)).toHaveAttribute("aria-selected", "true");
      await expectInView(page, options(page).nth(at));
      await page.keyboard.press("ArrowDown");
    }
    await expectInView(page, options(page).first());
    await expect(menu(page).getByText("기본 블록")).toBeInViewport({ ratio: 0.9 });
    await page.keyboard.press("ArrowUp");
    await expectInView(page, options(page).last());

    await menu(page).getByText("삽입", { exact: true }).click();
    await expect(body(page)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(selected(page)).toContainText("이미지·파일");
  });
});

test.describe("손가락으로", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("화면 키보드가 열린 만큼 낮은 휴대폰에서 목록을 끌어 맨 아래 것을 고른다", async ({ network: _, page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await page.setViewportSize({ width: 390, height: 460 });
    await body(page).tap();
    await page.getByRole("toolbar", { name: "블록" }).getByRole("button", { name: "블록 넣기" }).tap();
    await expect(menu(page)).toBeVisible();
    const list = (await menu(page).boundingBox())!;
    expect(list.y).toBeGreaterThanOrEqual(0);
    expect(list.y + list.height).toBeLessThanOrEqual(460);
    expect(list.height).toBeGreaterThan(44 * 2);

    const divider = options(page).filter({ hasText: "구분선" });
    const x = list.x + list.width / 2;
    await expect(async () => {
      const touch = await finger(page, { x, y: list.y + list.height - 10 });
      await touch.moveTo({ x, y: list.y + list.height - 110 });
      await touch.lift();
      await expectInView(page, divider, 500);
    }).toPass();
    await expect(menu(page)).toBeVisible();
    await divider.tap();
    await page.keyboard.type("아래");
    await expect(body(page).locator("hr + p")).toHaveText("아래");
  });
});
