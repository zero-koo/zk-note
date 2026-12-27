/** Finding an emoji by typing `:…` and in the 이모지 창 (zk-note#67). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { untilInstalled } from "./host.ts";
import { compose } from "./ime.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body, openNewNote, untilWritable, withTask, write } from "./notes.ts";
import { chooseLogout, loginButton, logOut, signIn } from "./sign-in.ts";

const list = (page: Page) => page.getByRole("listbox", { name: "이모지" });
const options = (page: Page) => list(page).getByRole("option");
const search = (page: Page) => page.getByRole("combobox", { name: "이모지 찾기" });
const title = (page: Page) => page.getByRole("textbox", { name: "태스크 제목" });

/** The key that ends a composition, as WebKit sends it: after the end, and marked only by its code. */
const pressEndingComposition = (field: Locator, key: string) =>
  field.evaluate((element, pressed) => {
    const init = { key: pressed, bubbles: true, cancelable: true };
    element.dispatchEvent(Object.defineProperty(new KeyboardEvent("keydown", init), "keyCode", { value: 229 }));
  }, key);

async function openPanel(page: Page): Promise<void> {
  await page.keyboard.type("/이모지");
  await expect(page.getByRole("listbox", { name: "블록 삽입" }).getByRole("option")).toHaveText(["이모지:"]);
  await page.keyboard.press("Enter");
  await expect(options(page).first()).toBeVisible();
}

test.beforeEach(async ({ network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
});

test("`:` 뒤에 한국어나 영어로 쳐서 넣고, 되돌리면 친 글이 돌아온다", async ({ page }) => {
  await write(page, "좋아요 :불");
  await expect(options(page).first()).toHaveText("🔥불");
  await page.keyboard.press("Enter");
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.type(" :tada");
  await expect(options(page).first()).toContainText("🎉");
  await page.keyboard.press("Tab");
  await page.keyboard.type("!");
  await expect(body(page)).toHaveText("좋아요 🔥 🎉!");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(body(page)).toHaveText("좋아요 🔥 🎉");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body(page)).toHaveText("좋아요 🔥 :tada");
  await expect(list(page)).toHaveCount(0);
});

test("화살표로 고르고, Escape 로 닫으면 그 말을 다 칠 때까지 다시 뜨지 않는다", async ({ page }) => {
  await write(page, ":하트");
  await expect(options(page).nth(1)).toBeVisible();
  const second = (await options(page).nth(1).textContent())!;
  await page.keyboard.press("ArrowDown");
  await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(list(page)).toHaveCount(0);
  const char = (await body(page).textContent())!;
  expect(second.startsWith(char)).toBe(true);

  await page.keyboard.type(" :하");
  await expect(list(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.type("트");
  await expect(body(page)).toHaveText(`${char} :하트`);
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.type(" :불");
  await expect(list(page)).toBeVisible();
});

test("시간, 주소, 얼굴 표시, 코드, 노트 링크를 칠 때는 뜨지 않는다", async ({ page }) => {
  // The names are read by now, so a list would come at once.
  await write(page, ":불");
  await expect(list(page)).toBeVisible();
  await page.keyboard.press("Enter");
  for (const typed of [" 10:30", " https://a.b", " :)", " :D", " `:불", "` [[ :불"]) {
    for (const key of typed) {
      await page.keyboard.type(key);
      await expect(list(page)).toHaveCount(0);
    }
  }
});

test("한글을 조합하는 동안에도 걸러지고, 조합하던 글자가 깨지지 않는다", async ({ page }) => {
  await write(page, "가 :");
  const ime = await page.context().newCDPSession(page);
  for (const text of ["ㅂ", "바", "박"]) {
    await compose(ime, text);
    await expect(options(page).first()).toBeVisible();
    await expect(body(page)).toHaveText(`가 :${text}`);
  }
  await ime.send("Input.insertText", { text: "박" });
  for (const text of ["ㅅ", "수"]) {
    await compose(ime, text);
  }
  await expect(body(page)).toHaveText("가 :박수");
  await expect(options(page).first()).toContainText("👏");
  // As a finger does, with the syllable not done.
  await options(page).filter({ hasText: "👏" }).first().click();
  await expect(body(page)).toHaveText("가 👏");
  await page.keyboard.type("끝");
  await expect(body(page)).toHaveText("가 👏끝");
});

test("슬래시 메뉴의 이모지는 종류별로 훑고, 최근에 쓴 것이 먼저 나온다", async ({ page }) => {
  await body(page).click();
  await openPanel(page);
  await expect(page.getByRole("group", { name: "최근" })).toHaveCount(0);
  await page.getByRole("group", { name: "종류" }).getByRole("button", { name: "음식" }).click();
  await expect(page.getByRole("option", { name: "포도" })).toBeInViewport();
  await page.getByRole("option", { name: "포도", exact: true }).click();
  await expect(body(page)).toHaveText("🍇");

  await page.keyboard.press("Enter");
  await openPanel(page);
  await expect(page.getByRole("group", { name: "최근" }).getByRole("option")).toHaveText(["🍇"]);
  await expect(search(page)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(body(page).locator("p")).toHaveText(["🍇", "😃"]);

  await page.keyboard.press("Enter");
  await openPanel(page);
  await page.keyboard.type("김치 없음");
  await expect(page.getByText("일치하는 이모지가 없습니다")).toBeVisible();
  await search(page).fill("로켓");
  await expect(options(page).first()).toHaveText("🚀");
  await page.keyboard.press("Escape");
  await expect(search(page)).toHaveCount(0);
  await page.keyboard.type("끝");
  await expect(body(page).locator("p").last()).toHaveText("끝");
});

test("체크박스 줄과 태스크 상세에서도 넣는다", async ({ page }) => {
  await write(page, "[ ] 장보기 :사과");
  await expect(options(page).first()).toContainText("🍎");
  await page.keyboard.press("Enter");
  await expect(withTask(body(page))).toContainText("장보기 🍎");

  const taskId = (await withTask(body(page)).getAttribute("data-task-id"))!;
  await page.goto(`/tasks/${taskId}`);
  await expect(title(page)).toHaveValue("장보기 🍎");
  const detail = page.getByLabel("장보기 🍎 상세");
  await expect(detail).toHaveAttribute("contenteditable", "true");
  await detail.click();
  await page.keyboard.type(":rocket");
  await expect(options(page).first()).toContainText("🚀");
  await page.keyboard.press("Enter");
  await expect(detail).toHaveText("🚀");
  await page.keyboard.press("Enter");
  await openPanel(page);
});

test("태스크 제목 칸에서 고르는 Enter 와 닫는 Escape 는 제목을 저장하거나 되돌리지 않는다", async ({ page }) => {
  const taskId = (await ask(page, "mutation", "tasks:create", { title: "장보기" })) as string;
  await page.goto(`/tasks/${taskId}`);
  await title(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" :불");
  await expect(options(page).first()).toHaveText("🔥불");
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
  await expect(title(page)).toHaveValue("장보기 :불");
  await expect(title(page)).toBeFocused();

  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  const ime = await page.context().newCDPSession(page);
  await page.keyboard.type(":");
  for (const text of ["ㅂ", "부", "불"]) {
    await compose(ime, text);
  }
  await expect(options(page).first()).toHaveText("🔥불");
  await pressEndingComposition(title(page), "Enter");
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveValue("장보기 :불");
  await options(page).first().click();
  await expect(title(page)).toHaveValue("장보기 🔥");
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(title(page)).toHaveValue("장보기 :불");
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(title(page)).toHaveValue("장보기 🔥");

  await page.keyboard.press("Enter");
  await expect(title(page)).not.toBeFocused();
  await expect
    .poll(async () => ((await ask(page, "query", "tasks:get", { taskId })) as { task: { title: string } }).task.title)
    .toBe("장보기 🔥");
});

test("새 태스크 줄과 노트 제목에서도 넣는다", async ({ page }) => {
  const name = page.getByLabel("노트 제목");
  await name.fill("");
  await name.pressSequentially("여행 :비행기");
  await expect(options(page).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(name).toHaveValue("여행 ✈️");
  await expect(name).toBeFocused();

  await page.goto("/tasks");
  const newTask = page.getByRole("textbox", { name: "새 태스크" });
  // Locked until the server accepts the session, it takes no letter, and typing does not wait for that as a click does.
  await expect(newTask).toBeEnabled();
  await newTask.pressSequentially(":불");
  await expect(list(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(newTask).toHaveValue("");
  await newTask.pressSequentially(":불");
  await expect(list(page)).toBeVisible();
  await pressEndingComposition(newTask, "Escape");
  await expect(list(page)).toHaveCount(0);
  await expect(newTask).toHaveValue(":불");
  await expect(newTask).toBeFocused();
  await newTask.fill("");
  await newTask.pressSequentially("장보기 :사과");
  await expect(options(page).first()).toContainText("🍎");
  await page.keyboard.press("Enter");
  await expect(newTask).toHaveValue("장보기 🍎");
  await page.keyboard.press("Enter");
  await expect(newTask).toHaveValue("");
  await expect(page.getByRole("checkbox", { name: "장보기 🍎" })).toBeVisible();
});

test("이모지를 쓴 적 없는 기기에서도 네트워크 없이 찾는다", async ({ page, network }) => {
  await untilInstalled(page);
  await untilWritable(page);
  await network.goOffline();
  await write(page, ":불");
  await expect(options(page).first()).toHaveText("🔥불");
  await page.keyboard.press("Enter");
  await expect(body(page)).toHaveText("🔥");
});

test("다른 기기가 바꾼 태스크 이름이 들어와도 치지 않은 목록은 뜨지 않는다", async ({ page }) => {
  await write(page, "[ ] 장보기");
  await expect(withTask(body(page))).toHaveAttribute("data-task-id", /^(?!local-)/u);
  const taskId = (await withTask(body(page)).getAttribute("data-task-id"))!;
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type(":불");
  await expect(list(page)).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(list(page)).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await ask(page, "mutation", "tasks:update", { taskId, title: "책 읽기" });
  await expect(withTask(body(page))).toContainText("책 읽기");
  await expect(list(page)).toHaveCount(0);
});

test("로그아웃하면 최근에 쓴 이모지를 잊는다", async ({ page }) => {
  const recent = () => page.evaluate(() => localStorage.getItem("zk-note.recent-emoji"));
  await write(page, ":불");
  await expect(options(page).first()).toBeVisible();
  await page.keyboard.press("Enter");
  expect(await recent()).toContain("🔥");
  await logOut(page);
  await expect(loginButton(page)).toBeVisible();
  expect(await recent()).toBeNull();
});

test("로그아웃이 서버의 답을 기다리는 동안 고른 이모지도 잊는다", async ({ page, network }) => {
  const recent = () => page.evaluate(() => localStorage.getItem("zk-note.recent-emoji"));
  await untilWritable(page);
  network.holdAnswers();
  await logOut(page, async () => {
    await chooseLogout(page);
    // Typed before it, the emoji would be an edit the logout asks about.
    await expect.poll(() => page.evaluate(() => localStorage.getItem("zk-note.signing-out"))).toBeTruthy();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await body(page).click();
    await page.keyboard.type(":불");
    await expect(options(page).first()).toBeVisible();
    await page.keyboard.press("Enter");
    expect(await recent()).toContain("🔥");
  });
  await expect(loginButton(page)).toBeVisible();
  await expect.poll(recent).toBeNull();
});

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("손가락으로 고른다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await untilWritable(page);
    await body(page).tap();
    await page.keyboard.type(":하트");
    await expect(options(page).first()).toHaveText(/^❤️/u);
    await expectNoFaults(page, "이모지 목록", [[390, 844]]);
    await options(page).first().tap();
    await expect(body(page)).toHaveText("❤️");
    await page.keyboard.press("Enter");
    await openPanel(page);
    await expectNoFaults(page, "이모지 창", [[390, 844]]);
    await page.getByRole("group", { name: "종류" }).getByRole("button", { name: "깃발" }).tap();
    const flag = page.getByRole("group", { name: "깃발" }).getByRole("option").first();
    await expect(flag).toBeInViewport();
    await flag.tap();
    await expect(body(page).locator("p").last()).toHaveText("🏁");
  });
});
