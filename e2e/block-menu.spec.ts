/** The block handle and its menu (zk-note#44): in the 노트 and the 태스크 상세, with undo, and without a connection. */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, noteId, openNewNote, saveElsewhere, untilWritable } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";
import { tabs } from "./tabs.ts";

const handle = (page: Page) => page.getByRole("button", { name: "블록 메뉴" });
const menu = (page: Page) => page.getByRole("menu", { name: "블록 메뉴" });
const item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name });
const taskBox = (page: Page, text: string) => body(page).getByRole("checkbox", { name: `태스크 ${text}`, exact: true });
const saved = (page: Page) => expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
const titles = async (page: Page, query = "tasks:list") =>
  ((await ask(page, "query", query, {})) as { title: string }[]).map(({ title }) => title).sort();
/** The lines as they are read from top to bottom. */
const lines = (editor: Locator) =>
  editor.locator("p, h1, h2, h3, pre").evaluateAll((all) => all.map((el) => el.textContent).filter(Boolean));

/** Opens the menu of the block that says `text` from its handle. */
async function openMenu(page: Page, text: string, editor = body(page)): Promise<void> {
  await editor.getByText(text, { exact: true }).hover();
  await handle(page).click();
  await expect(menu(page)).toBeVisible();
}

async function turnInto(page: Page, name: string): Promise<void> {
  await item(page, "전환").click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await body(page).click();
});

test("손잡이가 가리킨 줄 왼쪽에 나오고, 접기 단추와 글을 가리지 않는다", async ({ page }) => {
  await page.keyboard.type("첫 줄\n[ ] 빵\n통밀");
  await page.keyboard.press("Tab");
  await saved(page);
  for (const [width, text] of [
    [1280, "첫 줄"],
    [1280, "빵"],
    [1280, "통밀"],
    [390, "빵"],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    const line = body(page).getByText(text, { exact: true });
    await line.hover();
    const [at, beside] = [(await handle(page).boundingBox())!, (await line.boundingBox())!];
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(beside.x);
    expect(at.y).toBeLessThan(beside.y + beside.height);
    expect(at.y + at.height).toBeGreaterThan(beside.y);
    let clearOf = Number.POSITIVE_INFINITY;
    if (text === "빵") {
      const fold = (await body(page).getByRole("button", { name: "상세 접기" }).boundingBox())!;
      // A narrow page has no room for both whole. The mark in the middle of the button stays clear.
      clearOf = fold.x + (width === 390 ? fold.width / 2 - 2 : 1);
    }
    expect(at.x + at.width).toBeLessThanOrEqual(clearOf);
    // Nothing else is there to be pressed instead of it.
    await handle(page).click({ trial: true });
  }
  // Lines that come and go under a mouse at rest do not bring it back.
  for (const key of ["a", "Enter", "가", "Enter", "b", "Backspace"]) {
    await page.keyboard[key === "가" ? "type" : "press"](key);
    await expect(handle(page)).toHaveCount(0);
  }
  await letPass(page, 500);
  await expect(handle(page)).toHaveCount(0);
});

test("전환하고, 위아래로 옮기고, 지우고, 저마다 되돌리기 한 번으로 돌아온다", async ({ page }) => {
  await page.keyboard.type("가\n나\n다");
  await openMenu(page, "나");
  await item(page, "전환").click();
  await expect(page.getByRole("menuitemradio", { name: "본문", exact: true })).toBeChecked();
  await page.getByRole("menuitemradio", { name: "제목 2", exact: true }).click();
  await expect(body(page).getByRole("heading", { name: "나" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body(page).getByRole("heading")).toHaveCount(0);

  await openMenu(page, "나");
  await item(page, /위로 옮기기/u).click();
  await expect.poll(() => lines(body(page))).toEqual(["나", "가", "다"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => lines(body(page))).toEqual(["가", "나", "다"]);

  await openMenu(page, "나");
  await item(page, "삭제").click();
  await expect.poll(() => lines(body(page))).toEqual(["가", "다"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => lines(body(page))).toEqual(["가", "나", "다"]);
});

test("키보드만으로 옮기고 메뉴를 쓴다", async ({ page }) => {
  await page.keyboard.type("가\n나\n다");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  await expect.poll(() => lines(body(page))).toEqual(["가", "다", "나"]);
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await expect.poll(() => lines(body(page))).toEqual(["가", "나", "다"]);

  await page.keyboard.press("ControlOrMeta+/");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.type("!");
  await expect.poll(() => lines(body(page))).toEqual(["가", "나", "다!"]);

  // Several picked blocks go together.
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  await expect.poll(() => lines(body(page))).toEqual(["나", "다!", "가"]);
});

test("복사해 붙여 넣으면 같은 태스크이고, 복제하면 새 태스크다", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.keyboard.type("[ ] 빵\n\n끝");
  await expect.poll(() => titles(page)).toEqual(["빵"]);
  await openMenu(page, "빵");
  await item(page, "복사").click();
  await openMenu(page, "끝");
  await item(page, "아래에 붙여넣기").click();
  await expect(taskBox(page, "빵")).toHaveCount(2);
  await saved(page);
  expect(await titles(page)).toEqual(["빵"]);

  await body(page).getByText("빵", { exact: true }).first().hover();
  await handle(page).click();
  await item(page, /복제/u).click();
  await expect(taskBox(page, "빵")).toHaveCount(3);
  await expect.poll(() => titles(page)).toEqual(["빵", "빵"]);

  await openMenu(page, "끝");
  await item(page, "잘라내기").click();
  await expect(body(page).getByText("끝")).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("끝");
});

test("클립보드를 읽지 못하면 아무것도 잃지 않고 직접 붙여 넣는 법을 알린다", async ({ page }) => {
  await page.evaluate(() => {
    const refuse = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
    navigator.clipboard.read = refuse;
    navigator.clipboard.write = refuse;
  });
  await page.keyboard.type("가");
  await openMenu(page, "가");
  await item(page, "잘라내기").click();
  await expect(page.getByRole("alertdialog")).toContainText("복사하지 못했습니다");
  await page.getByRole("button", { name: "닫기" }).click();
  expect(await lines(body(page))).toEqual(["가"]);

  await openMenu(page, "가");
  await item(page, "아래에 붙여넣기").click();
  await expect(page.getByRole("alertdialog")).toContainText("클립보드를 읽지 못했습니다");
  await page.getByRole("button", { name: "닫기" }).click();
  await page.keyboard.type("나");
  await expect.poll(() => lines(body(page))).toEqual(["가", "나"]);
});

test("태스크 줄을 지워도 태스크는 남고, 다른 종류로 바꾼 태스크는 되돌리면 휴지통에서 돌아온다", async ({ page }) => {
  await page.keyboard.type("[ ] 빵\n우유");
  await expect.poll(() => titles(page)).toEqual(["빵", "우유"]);
  await saved(page);
  await openMenu(page, "우유");
  await expect(item(page, /삭제/u)).toContainText("태스크는 목록에 남음");
  await item(page, /삭제/u).click();
  await expect(taskBox(page, "우유")).toHaveCount(0);
  await saved(page);
  expect(await titles(page)).toEqual(["빵", "우유"]);

  await openMenu(page, "빵");
  await turnInto(page, "본문");
  await expect(taskBox(page, "빵")).toHaveCount(0);
  await expect.poll(() => titles(page, "tasks:trashed")).toEqual(["빵"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(taskBox(page, "빵")).toBeVisible();
  await expect.poll(() => titles(page, "tasks:trashed")).toEqual([]);
  await expect.poll(() => titles(page)).toEqual(["빵", "우유"]);
});

test("연결이 끊긴 뒤에 되돌려도 태스크가 돌아오고, 끊긴 채 태스크를 전환할 수는 없다", async ({ page, network }) => {
  await page.keyboard.type("[ ] 빵\n우유");
  await expect.poll(() => titles(page)).toEqual(["빵", "우유"]);
  await saved(page);
  await openMenu(page, "빵");
  await turnInto(page, "체크박스");
  await expect.poll(() => titles(page, "tasks:trashed")).toEqual(["빵"]);
  await saved(page);

  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(taskBox(page, "빵")).toBeVisible();
  await openMenu(page, "우유");
  await item(page, "전환").click();
  await expect(page.getByRole("menuitemradio", { name: "본문", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await openMenu(page, "우유");
  await item(page, /복제/u).click();
  await expect(taskBox(page, "우유")).toHaveCount(2);

  await network.restoreBackend();
  await expect.poll(() => titles(page)).toEqual(["빵", "우유", "우유"]);
  expect(await titles(page, "tasks:trashed")).toEqual([]);
});

test("메뉴가 열린 동안 다른 기기가 고쳐도 그 블록에 적용하고, 그 글은 남는다", async ({ page }) => {
  await page.keyboard.type("가\n나");
  await saved(page);
  await openMenu(page, "나");
  const line = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  await saveElsewhere(page, noteId(page), { type: "doc", content: ["위", "가", "나"].map(line) });
  await expect.poll(() => lines(body(page))).toEqual(["위", "가", "나"]);
  await expect(menu(page)).toBeVisible();
  await item(page, /위로 옮기기/u).click();
  await expect.poll(() => lines(body(page))).toEqual(["위", "나", "가"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => lines(body(page))).toEqual(["위", "가", "나"]);
});

test("전환한 뒤 다른 기기가 고친 글은 되돌려도 남는다", async ({ page }) => {
  await page.keyboard.type("가");
  await openMenu(page, "가");
  await turnInto(page, "제목 1");
  await saved(page);
  const heading = { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "가 원격" }] };
  await saveElsewhere(page, noteId(page), { type: "doc", content: [heading, { type: "paragraph" }] });
  await expect(body(page).getByRole("heading", { name: "가 원격" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body(page).getByRole("heading")).toHaveCount(0);
  await expect.poll(() => lines(body(page))).toEqual(["가 원격"]);
});

test("클립보드를 읽는 동안 글이 바뀌어도 그 블록 아래에 붙인다", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.keyboard.type("가\n나");
  await saved(page);
  await page.evaluate(() => {
    const read = navigator.clipboard.read.bind(navigator.clipboard);
    navigator.clipboard.read = async () => {
      await new Promise<void>((resolve) => Object.assign(globalThis.window, { allowRead: resolve }));
      return read();
    };
    return navigator.clipboard.writeText("a   b");
  });
  await openMenu(page, "가");
  await item(page, "아래에 붙여넣기").click();
  const line = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  await saveElsewhere(page, noteId(page), { type: "doc", content: ["위", "가", "나"].map(line) });
  await expect.poll(() => lines(body(page))).toEqual(["위", "가", "나"]);
  await page.evaluate(() => (globalThis.window as unknown as { allowRead: () => void }).allowRead());
  await expect.poll(() => lines(body(page))).toEqual(["위", "가", "a   b", "나"]);
});

test("인용은 문단이 여럿이어도 손잡이가 하나다", async ({ page }) => {
  await page.keyboard.type("> 하나\n둘");
  await body(page).getByText("하나", { exact: true }).hover();
  const first = await handle(page).boundingBox();
  await body(page).getByText("둘", { exact: true }).hover();
  expect(await handle(page).boundingBox()).toEqual(first);
});

test("한글을 조합하는 중에 손잡이를 눌러도 글자가 남는다", async ({ page }) => {
  await page.keyboard.type("가\n");
  const ime = await page.context().newCDPSession(page);
  await compose(ime, "한");
  await body(page).getByText("가", { exact: true }).hover();
  await handle(page).click();
  await item(page, /아래로 옮기기/u).click();
  await expect.poll(() => lines(body(page))).toEqual(["한", "가"]);
});

test("태스크 상세에서도 쓰고, 태스크 줄에서 태스크를 연다", async ({ page }) => {
  const taskId = await ask(page, "mutation", "tasks:create", { title: "여행" });
  await page.goto(`/tasks/${taskId}`);
  const detail = page.getByLabel("여행 상세");
  await untilWritable(page, detail);
  await detail.click();
  await page.keyboard.type("가\n나\n[ ] 표 사기");
  await openMenu(page, "나", detail);
  await item(page, /위로 옮기기/u).click();
  await expect.poll(() => lines(detail)).toEqual(["나", "가", "표 사기"]);
  await expect.poll(() => titles(page)).toEqual(["여행", "표 사기"]);
  await openMenu(page, "표 사기", detail);
  await item(page, "태스크 열기").click();
  await expect(page.getByLabel("표 사기 상세")).toBeVisible();
});

test("태스크가 만들어지기 전에 연 메뉴는 만들어져도 줄이 밀리지 않아, 누른 「전환」이 열린다", async ({ page }) => {
  // Held still, so that the 태스크 is not made until the menu is open, however slow the machine.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.keyboard.type("[ ] 우유");
  await page.keyboard.press("ControlOrMeta+/");
  await expect(item(page, "전환")).toBeVisible();
  const place = await item(page, "전환").boundingBox();
  await expect(body(page).locator("li[data-checked]")).not.toHaveAttribute("data-task-id");
  await expect(item(page, "태스크 열기")).toBeDisabled();
  await item(page, "전환").click();

  await page.clock.resume();
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  await expect(page.getByRole("menuitemradio", { name: "태스크", exact: true })).toBeChecked();
  expect(await item(page, "전환").boundingBox()).toEqual(place);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);
  await item(page, "태스크 열기").click();
  await expect(page.getByLabel("우유 상세")).toBeVisible();
});

/** Leaves the cursor in 「쓰던 글」, before its last letter. */
async function beWriting(page: Page): Promise<void> {
  await page.keyboard.type("쓰던 글\n다음 줄");
  for (const key of ["ArrowUp", "End", "ArrowLeft"]) {
    await page.keyboard.press(key);
  }
}

/** What is typed next goes where the cursor was. */
async function expectCursorBack(page: Page): Promise<void> {
  await page.keyboard.type("큰 ");
  await expect(body(page).locator("p").first()).toHaveText("쓰던 큰 글");
}

test("블록 메뉴는 어디를 눌러 닫아도 커서가 있던 곳으로 돌아온다", async ({ page }) => {
  await beWriting(page);
  // A slow machine once let the press through to what is under a menu.
  await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 10 });
  const title = (await page.getByLabel("노트 제목").boundingBox())!;
  const text = (await body(page).boundingBox())!;
  for (const [x, y] of [
    [title.x + 20, title.y + title.height / 2],
    [text.x + 20, text.y + text.height - 20],
    [text.x - 20, text.y + text.height + 40],
  ]) {
    await page.keyboard.press("ControlOrMeta+/");
    await expect(menu(page)).toBeVisible();
    await page.mouse.click(x, y);
    await expect(menu(page)).toHaveCount(0);
    await expect(body(page)).toBeFocused();
  }
  await expectCursorBack(page);
});

test("블록 메뉴를 연 채 오른쪽 클릭하면, 체크박스는 메뉴를 열고 닫을 때 커서를 돌려주고 제목은 커서를 받는다", async ({
  page,
}) => {
  // The menu opens below the line, clear of the checkbox.
  await page.keyboard.type("[ ] 장보기\n\n쓰던 글");
  await saved(page);
  await page.keyboard.press("ArrowLeft");
  const rightClick = async (on: Locator) => {
    await page.keyboard.press("ControlOrMeta+/");
    await expect(menu(page)).toBeVisible();
    const box = (await on.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
    await expect(menu(page)).toHaveCount(0);
  };
  await rightClick(taskBox(page, "장보기"));
  await expect(page.getByRole("menuitemradio", { name: "진행 중" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(body(page)).toBeFocused();
  await page.keyboard.type("큰 ");
  await expect(body(page).getByText("쓰던 큰 글", { exact: true })).toBeVisible();

  await rightClick(page.getByLabel("노트 제목"));
  await expect(page.getByLabel("노트 제목")).toBeFocused();
});

test.describe("손가락으로", () => {
  test.use({ hasTouch: true });

  test("블록 막대로 연 메뉴를 바깥을 눌러 닫으면 커서가 있던 곳으로 돌아온다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(tabs(page)).toBeVisible();
    await beWriting(page);
    await page.getByRole("toolbar", { name: "블록" }).getByRole("button", { name: "블록 메뉴" }).tap();
    await expect(menu(page)).toBeVisible();
    await page.touchscreen.tap(195, 700);
    await expect(menu(page)).toHaveCount(0);
    await expect(body(page)).toBeFocused();
    await expectCursorBack(page);
  });
});
