/** The menu over picked text (zk-note#45): what it does, where it shows, and what is stored (ADR-0034). */

import { readFile } from "node:fs/promises";
import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { SCREEN_SIZES } from "./layout.ts";
import { ask, body, noteId, onAnotherDevice, openNewNote, saveElsewhere, untilWritable } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";

const menu = (page: Page) => page.getByRole("toolbar", { name: "글 모양" });
const button = (page: Page, name: string) => menu(page).getByRole("button", { name, exact: true });
const swatch = (page: Page, tone: string, name: string) =>
  page.getByRole("toolbar", { name: tone }).getByRole("button", { name, exact: true });
const saved = (page: Page) => expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
const picked = (page: Page) => page.evaluate(() => getSelection()!.toString());
const colorOf = (text: Locator) => text.evaluate((el) => getComputedStyle(el).color);

/** Picks the last `count` letters before the cursor. */
async function pickBack(page: Page, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("Shift+ArrowLeft");
  }
}

/** The bar for fingers is whole on every screen, and so is what there is to press in it. */
async function expectRoomToPress(page: Page): Promise<void> {
  const bar = page.locator('[data-slot="touch-bar"]');
  for (const [width, height] of SCREEN_SIZES) {
    await page.setViewportSize({ width, height });
    await expect(bar).toBeInViewport({ ratio: 1 });
    const sizes = await bar.locator("button:visible, input").evaluateAll((all) =>
      all.map((el) => {
        const area = el.getBoundingClientRect();
        return Math.min(area.width, area.height);
      }),
    );
    expect(Math.min(...sizes), `${width}x${height}`).toBeGreaterThanOrEqual(44);
  }
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
});

test("글을 고르면 뜨고, 켜진 것이 보이고, 다시 누르면 꺼진다", async ({ page }) => {
  await page.keyboard.type("오늘 회의");
  await expect(menu(page)).toHaveCount(0);
  await pickBack(page, 2);
  await expect(menu(page)).toBeVisible();

  for (const [name, tag] of [
    ["굵게", "strong"],
    ["기울임", "em"],
    ["밑줄", "u"],
    ["취소선", "s"],
    ["인라인 코드", "code"],
  ]) {
    await expect(button(page, name)).toHaveAttribute("aria-pressed", "false");
    await button(page, name).click();
    await expect(body(page).locator(tag)).toHaveText("회의");
    await expect(button(page, name)).toHaveAttribute("aria-pressed", "true");
    await button(page, name).click();
    await expect(body(page).locator(tag)).toHaveCount(0);
  }
  expect(await picked(page)).toBe("회의");

  await page.keyboard.press("ControlOrMeta+b");
  await expect(button(page, "굵게")).toHaveAttribute("aria-pressed", "true");
  await button(page, "굵게").hover();
  await expect(page.getByText(/^굵게(?:⌘B|Ctrl\+B)$/u)).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await expect(menu(page)).toHaveCount(0);
});

test("색과 음영을 이름으로 저장하고, 다른 기기에서도 보인다", async ({ browser, page, user }) => {
  await page.keyboard.type("오늘 회의");
  await pickBack(page, 2);
  const plain = await colorOf(body(page).getByText("오늘"));
  await button(page, "글자 색").click();
  await swatch(page, "글자 색", "빨강").click();
  await expect(swatch(page, "글자 색", "빨강")).toHaveAttribute("aria-pressed", "true");
  await button(page, "음영").click();
  await swatch(page, "음영", "노랑").click();
  expect(await picked(page)).toBe("회의");
  await saved(page);

  const { doc } = (await ask(page, "query", "notes:getBody")) as { doc: string };
  expect(JSON.parse(doc).content[0].content).toEqual([
    { type: "text", text: "오늘 " },
    { type: "text", text: "회의", color: "red", highlight: "yellow" },
  ]);

  const other = await onAnotherDevice(browser, user, page);
  const text = body(other).getByText("회의");
  await expect(text).toBeVisible();
  expect(await colorOf(text)).not.toBe(plain);
  await expect(body(other).locator("mark")).toHaveText("회의");

  await button(page, "글자 색").click();
  await swatch(page, "글자 색", "기본 색").click();
  await button(page, "음영").click();
  await swatch(page, "음영", "음영 없음").click();
  await saved(page);
  await expect(body(other).locator("mark")).toHaveCount(0);
  await expect.poll(() => colorOf(body(other).getByText("회의"))).toBe(plain);
});

test("연결 없이 바꾼 색이 껐다 켜도 남고, 연결되면 올라간다", async ({ browser, page, user, network }) => {
  await page.keyboard.type("오늘 회의");
  await saved(page);
  await untilKept(page, "notes:getBody", "오늘 회의");
  await network.cutBackend();
  await page.reload();
  await untilWritable(page);
  await body(page).click();
  await page.keyboard.press("End");
  await pickBack(page, 2);
  await button(page, "음영").click();
  await swatch(page, "음영", "초록").click();
  await expect.poll(async () => (await drafts(page)).some(({ value }) => value.includes("green"))).toBe(true);

  await page.reload();
  await expect(body(page).locator("mark")).toHaveText("회의");
  await network.restoreBackend();
  await saved(page);
  const other = await onAnotherDevice(browser, user, page);
  await expect(body(other).locator("mark")).toHaveText("회의");
});

test("마우스로 고르는 동안과 한글을 조합하는 동안에는 뜨지 않는다", async ({ page }) => {
  await page.keyboard.type("오늘 회의");
  const box = (await body(page).getByText("오늘 회의").boundingBox())!;
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 5 });
  await expect.poll(() => picked(page)).not.toBe("");
  await expect(menu(page)).toHaveCount(0);
  await page.mouse.up();
  await expect(menu(page)).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await pickBack(page, 2);
  await expect.poll(() => picked(page)).toBe("회의");
  await expect(menu(page)).toBeVisible();
  const ime = await page.context().newCDPSession(page);
  await compose(ime, "하");
  await expect(menu(page)).toHaveCount(0);
  await compose(ime, "한");
  await ime.send("Input.insertText", { text: "한" });
  await expect(body(page)).toHaveText("오늘 한");
  await expect(menu(page)).toHaveCount(0);
});

test("고른 글을 끌어 옮긴 뒤에도 뜬다", async ({ page }) => {
  await page.keyboard.type("오늘 회의");
  // What a drag leaves behind: a press with no release. The headless browser starts none itself.
  await body(page).evaluate((el) => {
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
  });
  await pickBack(page, 2);
  await expect(menu(page)).toBeVisible();
});

test("키보드만으로 메뉴에 들어가 고르고 돌아온다", async ({ page }) => {
  await page.keyboard.type("오늘 회의");
  await pickBack(page, 2);
  await page.keyboard.press("ControlOrMeta+/");
  await expect(button(page, "굵게")).toBeFocused();
  await expect(body(page).locator(".kept-selection")).toHaveText("회의");
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("ArrowRight");
  }
  await expect(button(page, "글자 색")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(swatch(page, "글자 색", "기본 색")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(body(page).locator("[data-color]")).toHaveText("회의");

  await page.keyboard.press("Escape");
  await expect(button(page, "글자 색")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  expect(await picked(page)).toBe("회의");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  expect(await picked(page)).toBe("회의");
  await page.keyboard.type("산책");
  await expect(body(page)).toHaveText("오늘 산책");
});

test("링크를 넣고, 바꾸고, 지운다", async ({ page }) => {
  await page.keyboard.type("오늘 회의");
  await pickBack(page, 2);
  await button(page, "링크").click();
  const address = page.getByLabel("링크 주소");
  await expect(address).toBeFocused();
  await expect(menu(page)).toBeVisible();
  await address.fill("javascript:alert(1)");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("웹, 메일, 전화 주소만");
  await address.fill("example.com/a");
  await page.keyboard.press("Enter");
  const link = body(page).locator("a");
  await expect(link).toHaveAttribute("href", "https://example.com/a");
  await expect(link).toHaveText("회의");
  await expect(body(page)).toBeFocused();
  expect(await picked(page)).toBe("회의");

  await button(page, "링크").click();
  await expect(address).toHaveValue("https://example.com/a");
  await address.fill("mailto:a@example.com");
  await page.getByRole("button", { name: "바꾸기", exact: true }).click();
  await expect(link).toHaveAttribute("href", "mailto:a@example.com");
  await button(page, "링크").click();
  await page.getByRole("button", { name: "지우기", exact: true }).click();
  await expect(link).toHaveCount(0);
  await expect(body(page)).toHaveText("오늘 회의");
});

test("다른 메뉴와 함께 뜨지 않고, 태스크 제목에는 뜨지 않는다", async ({ page }) => {
  await page.keyboard.type("[ ] 환전하기\n\n( ) 여권");
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  await pickBack(page, 2);
  await expect(menu(page)).toBeVisible();
  await body(page).getByRole("checkbox", { name: "체크박스 여권" }).click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  await body(page).click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("\n/");
  await expect(page.getByRole("listbox")).toBeVisible();
  await pickBack(page, 1);
  await expect(menu(page)).toBeVisible();
  await expect(page.getByRole("listbox")).toHaveCount(0);

  await body(page).getByText("환전하기").dblclick();
  await expect.poll(() => picked(page)).toContain("환전하기");
  // The menu shows a moment after a pick, and this one must not.
  await letPass(page, 300);
  await expect(menu(page)).toHaveCount(0);
});

test("태스크 상세에서도 쓴다", async ({ browser, page, user }) => {
  const taskId = await ask(page, "mutation", "tasks:create", { title: "여행" });
  await page.goto(`/tasks/${taskId}`);
  const detail = page.getByLabel("여행 상세");
  await untilWritable(page, detail);
  await detail.click();
  await page.keyboard.type("여권 챙기기");
  await pickBack(page, 3);
  await button(page, "음영").click();
  await swatch(page, "음영", "보라").click();
  await expect(detail.locator("mark")).toHaveText("챙기기");
  await expect
    .poll(async () => ((await ask(page, "query", "tasks:get", { taskId })) as { task: { detail?: string } }).task.detail)
    .toContain('"highlight":"purple"');
  const other = await onAnotherDevice(browser, user, page);
  await expect(other.getByLabel("여행 상세").locator("mark")).toHaveText("챙기기");
});

test("내보낸 .md 에는 색과 음영 없이 글이 남고, 밑줄은 <u> 로 남는다", async ({ page }) => {
  await saveElsewhere(page, noteId(page), {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "오늘 ", highlight: "yellow" },
          { type: "text", text: "회의", color: "red", marks: [{ type: "bold" }] },
          { type: "text", text: " 밑줄", marks: [{ type: "underline" }] },
        ],
      },
    ],
  });
  await expect(body(page).locator("mark")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByLabel("노트 메뉴", { exact: true }).click();
  await page.getByRole("menuitem", { name: "마크다운으로 내보내기" }).click();
  expect(await readFile(await (await download).path(), "utf8")).toBe("오늘 **회의**<u> 밑줄</u>\n");
});

test("이 버전이 모르는 내용이 있는 노트는 읽기만 하고 저장하지 않는다", async ({ page, network }) => {
  const doc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "앞 글", marks: [{ type: "sparkle" }] }] },
      { type: "callout", content: [{ type: "paragraph", content: [{ type: "text", text: "상자 속 글" }] }] },
      { type: "paragraph", content: [{ type: "text", text: "뒤 글" }] },
    ],
  };
  await saveElsewhere(page, noteId(page), doc);
  const notice = page.getByText("새 버전에서 쓴 내용이 있어 여기서는 읽기만 할 수 있습니다");
  await expect(notice).toBeVisible();
  const saves = network.mutations.filter((name) => name === "notes:saveBody").length;
  await page.reload();
  await expect(notice).toBeVisible();
  for (const text of ["앞 글", "상자 속 글", "뒤 글"]) {
    await expect(body(page)).toContainText(text);
  }
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  await body(page).click();
  await page.keyboard.type("덮어쓰기");
  await page.goto("/tasks");
  await expect(page.getByRole("heading", { name: "태스크", exact: true })).toBeVisible();
  await page.goBack();
  await expect(notice).toBeVisible();
  expect(network.mutations.filter((name) => name === "notes:saveBody")).toHaveLength(saves);
  const stored = (await ask(page, "query", "notes:getBody")) as { doc: string };
  expect(JSON.parse(stored.doc)).toEqual(doc);
});

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("메뉴가 글 곁이 아니라 화면 아래에 있고, 누르기에 넉넉하다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.type("오늘 회의");
    await pickBack(page, 2);
    await expect(menu(page)).toBeVisible();
    const bar = (await page.locator('[data-slot="touch-bar"]').boundingBox())!;
    const tabs = (await page.getByLabel("하단 탭").boundingBox())!;
    expect(bar.y + bar.height).toBeLessThanOrEqual(tabs.y);
    expect(bar.y).toBeGreaterThan(600);

    await button(page, "음영").tap();
    await swatch(page, "음영", "분홍").tap();
    await expect(body(page).locator("mark")).toHaveText("회의");
    expect(await picked(page)).toBe("회의");
    await expectRoomToPress(page);
    await button(page, "링크").tap();
    await expectRoomToPress(page);
  });

  test("화면 키보드가 페이지를 덮으면 그 위에 있고, 고른 글을 가리지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.keyboard.type(`${"줄\n".repeat(30)}고를 글`);
    // As on an iPhone, where the page stays as tall as it was.
    const KEYBOARD_TOP = 480;
    await page.evaluate((top) => {
      Object.defineProperty(visualViewport!, "height", { configurable: true, get: () => top });
      visualViewport!.dispatchEvent(new Event("resize"));
    }, KEYBOARD_TOP);
    await pickBack(page, 1);
    // It takes the place of the bar for blocks.
    await expect(menu(page)).toBeVisible();
    const bar = page.locator('[data-slot="touch-bar"]');
    const gaps = async () => {
      const { y, height } = (await bar.boundingBox())!;
      const text = (await body(page).getByText("고를 글").boundingBox())!;
      return { toKeyboard: KEYBOARD_TOP - (y + height), toText: y - (text.y + text.height) };
    };
    await expect.poll(async () => (await gaps()).toText).toBeGreaterThan(0);
    expect((await gaps()).toKeyboard).toBe(8);
    await button(page, "글자 색").tap();
    await expect(swatch(page, "글자 색", "빨강")).toBeVisible();
    await expect.poll(async () => (await gaps()).toText).toBeGreaterThan(0);
    expect((await gaps()).toKeyboard).toBe(8);
  });
});
