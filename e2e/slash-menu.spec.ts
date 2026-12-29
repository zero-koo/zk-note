/** The basic blocks in the slash menu (zk-note#212), and moving through a list longer than its window. */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { allSent } from "./device-cache.ts";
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

  test("/ 로 시작하는 한 낱말은 전환 단축키를 눌러도 남고, 메뉴를 연 / 만 지워진다", async ({ page }) => {
    await page.keyboard.type("/usr");
    await page.keyboard.press("ControlOrMeta+Alt+Digit1");
    await expect(body(page).locator("h1")).toHaveText("/usr");
    // A list goes by this too, but nothing says it is not what was meant to be written.
    await page.keyboard.type("\n/list");
    await expect(options(page).filter({ hasText: "글머리 목록" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Shift+Digit8");
    await expect(menu(page)).toHaveCount(0);
    await expect(body(page).locator("li")).toHaveText("/list");
    await page.keyboard.type(" 화면\n/");
    await expect(menu(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Alt+Digit2");
    await expect(menu(page)).toHaveCount(0);
    await page.keyboard.type("끝");
    await expect(body(page).locator("li")).toHaveText("/list 화면");
    await expect(body(page).locator("h2")).toHaveText("끝");
  });

  test("/ 만 치고 누른 전환 단축키는 되돌리기 한 번에 / 로 돌아간다", async ({ page }) => {
    await page.keyboard.type("앞\n/");
    await expect(menu(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Alt+Digit1");
    await expect(body(page).locator("h1")).toHaveText("");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page).locator("h1")).toHaveCount(0);
    await expect(body(page).locator("p")).toHaveText(["앞", "/"]);

    await page.keyboard.press("ControlOrMeta+Shift+Digit0");
    await page.keyboard.type("컵");
    await expect(body(page).locator("li[data-check]")).toHaveText("컵");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page).locator("li[data-check]")).toHaveText("");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(body(page).locator("p")).toHaveText(["앞", "/"]);
  });

  test("표의 칸과 본문에서 번호 목록의 항목은 체크박스 단축키로 번호 목록에서 나온다", async ({ page }) => {
    const expectParted = async (place: Locator) => {
      await page.keyboard.type("1. 가\n나\n다");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("ControlOrMeta+Shift+Digit0");
      await page.keyboard.type("!");
      await expect(place.locator("ol li[data-check]")).toHaveCount(0);
      await expect(place.locator("ul > li[data-check]")).toHaveText("나!");
      await expect(place.locator("ol > li")).toHaveText(["가", "다"]);
      await expect(place.locator("ol").last()).toHaveAttribute("start", "3");
    };
    await expectParted(body(page));

    await openNewNote(page);
    await body(page).click();
    await insert(page, "표", "표");
    await expectParted(body(page).locator("th").first());
  });

  test("체크박스는 인용과 태스크 상세에서도 고른 그 줄에 생긴다", async ({ page }) => {
    await page.keyboard.type("> 가\n나");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await insert(page, "체크", "체크박스");
    await page.keyboard.type("컵");
    await expect(body(page).locator("blockquote > *")).toHaveText(["가", "컵", "나"]);
    await expect(body(page).locator("blockquote > ul > li[data-check]")).toHaveText("컵");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("End");
    await page.keyboard.type("\n/");
    await expect(menu(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Shift+Digit0");
    await page.keyboard.type("빵");
    await expect(body(page).locator("blockquote > *")).toHaveText(["가", "컵", "나", "빵"]);
    await expect(body(page).locator("blockquote li[data-check]")).toHaveText(["컵", "빵"]);

    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("[ ] 장보기");
    const task = body(page).locator("li[data-task-id]");
    await task.hover();
    await task.getByRole("button", { name: "상세 쓰기" }).click();
    await insert(page, "체크", "체크박스");
    await page.keyboard.type("우유");
    await expect(task.locator("li[data-check]")).toHaveText("우유");
    await task.getByText("우유", { exact: true }).hover();
    await page.getByRole("button", { name: "블록 넣기", exact: true }).click();
    await options(page).filter({ hasText: "체크박스" }).click();
    await page.keyboard.type("빵");
    await expect(task.locator("li[data-check]")).toHaveText(["우유", "빵"]);
    await expect(body(page).locator("li[data-check]")).toHaveCount(2);
  });

  test("인용 안의 / 줄에서 누른 인용과 본문 단축키는 그 줄만 인용에서 꺼낸다", async ({ page }) => {
    const blocks = body(page).locator(":scope > *");
    await page.keyboard.type("> 앞\n뒤");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("End");
    await page.keyboard.type("\n/");
    for (const key of ["ControlOrMeta+Shift+b", "ControlOrMeta+Alt+Digit0"]) {
      await expect(menu(page)).toBeVisible();
      await page.keyboard.press(key);
      await expect(menu(page)).toHaveCount(0);
      await expect(body(page).locator("blockquote")).toHaveText(["앞", "뒤"]);
      await page.keyboard.type("사이");
      await expect(body(page).locator("blockquote + p").first()).toHaveText("사이");
      await expect(blocks.first()).toHaveText("앞");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(body(page).locator("blockquote + p").first()).toHaveText("");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(body(page).locator("blockquote")).toHaveCount(1);
      await expect(body(page).locator("blockquote > p")).toHaveText(["앞", "/", "뒤"]);
      // The menu does not come back with the slash, so it is typed anew.
      await page.keyboard.press("Backspace");
      await page.keyboard.type("/");
    }
  });

  test("목록의 항목에서 메뉴로 고른 태스크와 코드블록은 그 항목을 바꾼다", async ({ page }) => {
    await page.keyboard.type("- 가\n/태스크");
    await expect(selected(page)).toContainText("태스크");
    await page.keyboard.press("Enter");
    await page.getByPlaceholder("태스크 찾기 또는 새로 만들기").fill("장보기");
    await page.keyboard.press("Enter");
    await expect(body(page).locator("li[data-task-id]")).toContainText("장보기");
    await expect(body(page).locator("ul:not([data-type]) > li")).toHaveText(["가"]);

    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("> - 가\n");
    await insert(page, "코드", "코드블록");
    await page.keyboard.type("x = 1");
    await expect(body(page).locator("blockquote pre")).toContainText("x = 1");
    await expect(body(page).locator("blockquote li")).toHaveText("가");
  });

  test("글이 딸린 항목에서 이미 있는 태스크를 고르면 그 글은 태스크의 상세에 덮이지 않고 아래에 남는다", async ({ page }) => {
    await page.keyboard.type("[ ] 장보기");
    const task = body(page).locator("li[data-task-id]");
    await task.hover();
    await task.getByRole("button", { name: "상세 쓰기" }).click();
    await page.keyboard.type("우유");
    await expect(task).toContainText("우유");
    await allSent(page);

    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("- 위\n");
    await page.keyboard.press("Tab");
    await page.keyboard.type("글");
    await expect(body(page).locator("li li")).toHaveText("글");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    await insert(page, "태스크", "태스크");
    await page.getByPlaceholder("태스크 찾기 또는 새로 만들기").fill("장보기");
    await expect(page.getByRole("option", { name: "장보기", exact: true })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(task).toContainText("우유");
    await expect(task).not.toContainText("글");
    await expect(body(page).locator("ul:not([data-type]) > li").filter({ hasText: "글" })).toHaveText("글");
  });

  test("표의 칸에서는 표가 나오지 않는다", async ({ page }) => {
    await insert(page, "표", "표");
    await expect(body(page).locator("table")).toHaveCount(1);
    await page.keyboard.type("/");
    await expect(options(page).filter({ hasText: "체크박스" })).toBeVisible();
    await expect(options(page).filter({ hasText: /^표/u })).toHaveCount(0);
    await page.keyboard.type("표");
    await expect(menu(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(body(page).locator("table")).toHaveCount(1);
    await expect(body(page).locator("th").first().locator("p")).toHaveText(["/표", ""]);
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
