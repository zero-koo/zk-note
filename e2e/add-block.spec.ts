/** The + beside a block's handle (zk-note#208): a new block with the slash menu open, and no "/" in the text. */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { allSent } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, noteId, openNewNote, untilWritable } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const plus = (page: Page) => page.getByRole("button", { name: "블록 넣기", exact: true });
const slashMenu = (page: Page) => page.getByRole("listbox", { name: "블록 삽입" });
const saved = (page: Page) => expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
/** Every line, the empty ones too, but for the last, which is always there. */
const lines = (editor: Locator) =>
  editor
    .locator("p, h1, h2, h3, pre")
    .evaluateAll((all) =>
      all.map((el) => `${el.closest("li") ? "- " : ""}${el.textContent}`).filter((text, at) => text || at < all.length - 1),
    );

async function pressPlus(page: Page, text: string, options?: Parameters<Locator["click"]>[0]): Promise<void> {
  await body(page).getByText(text, { exact: true }).hover();
  await plus(page).click(options);
}

test.describe("마우스로", () => {
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await body(page).click();
  });

  test("글이 있는 블록이면 아래에 새 줄을 넣고 메뉴를 열며, 그냥 치면 친 글만 남는다", async ({ page }) => {
    await page.keyboard.type("가\n나");
    await pressPlus(page, "가");
    await expect(slashMenu(page)).toBeVisible();
    await expect(slashMenu(page).getByRole("option")).toHaveCount(9);
    expect(await lines(body(page))).toEqual(["가", "", "나"]);
    await page.keyboard.type("새 글");
    await expect(slashMenu(page)).toHaveCount(0);
    expect(await lines(body(page))).toEqual(["가", "새 글", "나"]);
    await saved(page);
    const stored = (await ask(page, "query", "notes:getBody", { noteId: noteId(page) })) as { doc: string };
    expect(stored.doc).toContain("새 글");
    expect(stored.doc).not.toContain('"text":"/');

    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => lines(body(page))).toEqual(["가", "", "나"]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => lines(body(page))).toEqual(["가", "나"]);
  });

  test("빈 블록이면 그 줄에 메뉴를 열고, 화살표와 Enter 로 고른다", async ({ page }) => {
    await page.keyboard.type("가\n\n나");
    await body(page).locator("p").nth(1).hover();
    await plus(page).click();
    await expect(slashMenu(page)).toBeVisible();
    expect(await lines(body(page))).toEqual(["가", "", "나"]);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(slashMenu(page)).toHaveCount(0);
    await page.keyboard.type("우유");
    await expect(body(page).getByRole("checkbox", { name: "우유" })).toBeVisible();
    expect(await lines(body(page))).toEqual(["가", "- 우유", "나"]);
  });

  test("Esc 와 바깥 누르기는 메뉴만 닫고, 되돌리기 한 번이면 새 줄이 사라진다", async ({ page }) => {
    await page.keyboard.type("가\n나");
    await pressPlus(page, "가");
    await expect(slashMenu(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(slashMenu(page)).toHaveCount(0);
    await expect(body(page)).toBeFocused();
    expect(await lines(body(page))).toEqual(["가", "", "나"]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => lines(body(page))).toEqual(["가", "나"]);

    await pressPlus(page, "가");
    await expect(slashMenu(page)).toBeVisible();
    await page.getByLabel("노트 제목").click();
    await expect(slashMenu(page)).toHaveCount(0);
    expect(await lines(body(page))).toEqual(["가", "", "나"]);
  });

  test("Alt 와 함께 누르면 위에 넣고, 두 번 눌러도 하나만 넣는다", async ({ page }) => {
    await page.keyboard.type("가\n나");
    await pressPlus(page, "가", { modifiers: ["Alt"] });
    await expect(slashMenu(page)).toBeVisible();
    await page.keyboard.type("앞");
    expect(await lines(body(page))).toEqual(["앞", "가", "나"]);
    await body(page).getByText("나", { exact: true }).hover();
    await plus(page).dblclick();
    await expect(slashMenu(page)).toBeVisible();
    await page.keyboard.type("뒤");
    expect(await lines(body(page))).toEqual(["앞", "가", "나", "뒤"]);
  });

  test("한글을 조합하는 중에 눌러도 글자가 남고, 새 줄에 처음 조합하는 글자도 온전하다", async ({ page }) => {
    const ime = await page.context().newCDPSession(page);
    await page.keyboard.type("가\n");
    await compose(ime, "한");
    await body(page).getByText("한", { exact: true }).hover();
    await plus(page).click();
    await expect(slashMenu(page)).toBeVisible();
    for (const text of ["ㄱ", "그", "글"]) {
      await compose(ime, text);
    }
    await expect(slashMenu(page)).toHaveCount(0);
    await ime.send("Input.insertText", { text: "글" });
    await page.keyboard.type("!");
    await expect.poll(() => lines(body(page))).toEqual(["가", "한", "글!"]);
  });

  test("목록의 가운데에서도 텍스트 줄이 되고, 표에서는 표 아래에 생긴다", async ({ page }) => {
    await page.keyboard.type("- 하나\n둘");
    await pressPlus(page, "하나");
    await page.keyboard.type("사이");
    expect(await lines(body(page))).toEqual(["- 하나", "사이", "- 둘"]);
    await pressPlus(page, "사이");
    await slashMenu(page).getByRole("option", { name: "표", exact: true }).click();
    await expect(body(page).getByRole("table")).toBeVisible();
    await page.keyboard.type("칸");
    await pressPlus(page, "칸");
    await page.keyboard.type("표 아래");
    await expect(body(page).locator("table + p, .tableWrapper + p")).toHaveText("표 아래");
  });

  test("키보드로는 블록 메뉴의 「블록 넣기」로 한다", async ({ page }) => {
    await page.keyboard.type("가\n나");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ControlOrMeta+/");
    await page.getByRole("menuitem", { name: "블록 넣기" }).press("Enter");
    await expect(slashMenu(page)).toBeVisible();
    await expect(body(page)).toBeFocused();
    await page.keyboard.type("새 글");
    expect(await lines(body(page))).toEqual(["가", "새 글", "나"]);
  });

  test("손잡이의 왼쪽에 서고, 좁은 창에서는 글과 손잡이를 가리지 않게 숨는다", async ({ page }) => {
    await page.keyboard.type("가\n[ ] 빵\n통밀");
    await page.keyboard.press("Tab");
    const grip = page.getByRole("button", { name: "블록 메뉴" });
    // Beside the outer 태스크 there is its fold button too, and no room for them whole.
    for (const [text, width] of [
      ["가", 18],
      ["빵", 12],
      ["통밀", 18],
    ] as const) {
      await body(page).getByText(text, { exact: true }).hover();
      const [at, beside] = [(await plus(page).boundingBox())!, (await grip.boundingBox())!];
      expect(at.x + at.width).toBeLessThanOrEqual(beside.x);
      expect(at.y).toBe(beside.y);
      expect([at.width, beside.width]).toEqual([width, width]);
      await plus(page).click({ trial: true });
      await grip.click({ trial: true });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await body(page).getByText("가", { exact: true }).hover();
    await expect(grip).toBeVisible();
    await expect(plus(page)).toBeHidden();
  });

  test("태스크 상세에서도 쓰고, 읽기만 하는 휴지통의 노트에는 없다", async ({ page }) => {
    await page.keyboard.type("버릴 글");
    await saved(page);
    const trashed = page.url();
    await page.getByRole("button", { name: "노트 메뉴" }).click();
    await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
    await allSent(page);
    await page.goto(trashed);
    await body(page).getByText("버릴 글").hover();
    await expect(plus(page)).toHaveCount(0);

    await page.goto(`/tasks/${await ask(page, "mutation", "tasks:create", { title: "여행" })}`);
    const detail = page.getByLabel("여행 상세");
    await untilWritable(page, detail);
    await detail.click();
    await page.keyboard.type("짐");
    await detail.getByText("짐", { exact: true }).hover();
    await plus(page).click();
    await expect(slashMenu(page).getByRole("option")).toHaveCount(4);
    await page.keyboard.type("표");
    expect(await lines(detail)).toEqual(["짐", "표"]);
  });
});

test.describe("손가락으로", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("블록 막대의 + 로 아래에 넣고, 메뉴를 누르거나 그냥 친다", async ({ network: _, page, user }) => {
    await signIn(page, user);
    await openNewNote(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await body(page).tap();
    await page.keyboard.type("가");
    const press = () => page.getByRole("toolbar", { name: "블록" }).getByRole("button", { name: "블록 넣기" }).tap();
    await press();
    await expect(slashMenu(page)).toBeVisible();
    await expect(body(page)).toBeFocused();
    await page.keyboard.type("나");
    expect(await lines(body(page))).toEqual(["가", "나"]);
    await press();
    await slashMenu(page).getByRole("option", { name: "코드블록" }).tap();
    await page.keyboard.type("다");
    await expect(body(page).locator("pre")).toHaveText("다");
  });
});
