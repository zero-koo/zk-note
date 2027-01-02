/**
 * 습관 (ADR-0061): checked under the title of a 데일리 노트, kept and put right
 * in the 기록, and all of it with no connection too. As in
 * `open-from-device.spec.ts`, only the backend is cut.
 */

import { type Browser, expect, type Page } from "@playwright/test";
import { addDays } from "../convex/taskRepeat.ts";
import { allSent, drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body, untilWritable } from "./notes.ts";
import { signIn, type User } from "./sign-in.ts";

const row = (page: Page) => page.getByRole("region", { name: "습관" });
const habit = (page: Page, name: string | RegExp) => row(page).getByRole("button", { name });
const today = (page: Page) => page.evaluate(() => new Date().toLocaleDateString("sv"));
const openMenu = (page: Page) => page.getByRole("button", { name: "노트 메뉴" }).click();

async function fillIn(page: Page, name: string): Promise<void> {
  const form = page.getByRole("dialog", { name: "새 습관" });
  await form.getByLabel("이름").fill(name);
  await form.getByRole("button", { name: "더하기" }).click();
  await expect(form).toBeHidden();
}

/** Makes one that started `ago` days ago, past this screen. */
async function made(page: Page, name: string, ago = 0): Promise<string> {
  const args = { key: name, name, icon: "book", rule: { kind: "daily" }, today: addDays(await today(page), -ago) };
  return (await ask(page, "mutation", "habits:create", args)) as string;
}

/** An edit is on disk a moment after it shows, and until then is lost with the page. */
const untilOnDisk = (page: Page, count: number) => expect.poll(async () => (await drafts(page)).length).toBe(count);

async function elsewhere(browser: Browser, user: User): Promise<Page> {
  const other = await (await browser.newContext()).newPage();
  await signIn(other, user);
  return other;
}

test("습관이 없으면 오늘 화면에 없고, 이름만 넣어 더하면 제목 아래에서 체크하고 푼다", async ({ page, user }) => {
  await signIn(page, user);
  await untilWritable(page);
  await expect(row(page)).toHaveCount(0);

  await openMenu(page);
  await page.getByRole("menuitem", { name: "습관 더하기" }).click();
  await fillIn(page, "물 마시기");
  await habit(page, "물 마시기").click();
  await expect(habit(page, "물 마시기")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page)).toContainText("1개 함");
  await allSent(page);
  await page.reload();
  await expect(habit(page, "물 마시기")).toHaveAttribute("aria-pressed", "true");

  await habit(page, "물 마시기").click();
  await expect(row(page)).toContainText("0개 함");
  await allSent(page);
  expect(await ask(page, "query", "habits:week", { from: addDays(await today(page), -6) })).toEqual([]);

  // The first one is there, so the menu leads to them all.
  await openMenu(page);
  await page.getByRole("menuitem", { name: "습관" }).click();
  await expect(page).toHaveURL(/\/habits$/u);
});

test("사이드바에서 습관 목록을 열고, 습관이 없으면 거기서 바로 더한다", async ({ page, user }) => {
  await signIn(page, user);
  await untilWritable(page);
  const nav = page.getByRole("navigation", { name: "주요 화면" });
  const marked = nav.locator("[aria-current]");
  await expect(marked).toHaveAccessibleName("오늘");

  await nav.getByRole("link", { name: "습관", exact: true }).click();
  await expect(page).toHaveURL(/\/habits$/u);
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveAccessibleName("습관");

  await page.getByRole("button", { name: "새 습관" }).click();
  await fillIn(page, "물 마시기");
  await page.getByRole("link", { name: /^물 마시기/u }).click();
  await expect(page.getByRole("heading", { name: "물 마시기" })).toBeVisible();
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveAccessibleName("습관");
});

test("기록에서 지난 날을 고치고, 횟수를 바꾸고, 그만두었다 다시 시작한다", async ({ page, user }) => {
  // In the middle of a month, and of a week, so that all of it is on one screen.
  await page.clock.install({ time: new Date("2026-12-23T12:00:00") });
  await signIn(page, user);
  const habitId = await made(page, "책", 2);
  await row(page).getByRole("link", { name: "기록" }).click();
  await page.getByRole("link", { name: /책/u }).click();
  const stat = (name: string) => page.locator("dl > div").filter({ hasText: name });
  await expect(stat("이어짐")).toContainText("–");

  const day = (date: number) => page.getByRole("button", { name: new RegExp(`(^| )12월 ${date}일 `, "u") });
  for (const date of [23, 22, 21]) {
    await day(date).click();
  }
  await expect(stat("이어짐")).toContainText("3일");
  await day(22).click();
  await expect(stat("이어짐")).toContainText("1일");
  await expect(day(20)).toBeDisabled();

  await page.getByRole("button", { name: "고치기" }).click();
  const form = page.getByRole("dialog", { name: "습관 고치기" });
  // Named elsewhere meanwhile, which saving the 횟수 leaves as it is.
  await ask(page, "mutation", "habits:change", { key: "elsewhere", habitId, today: "2026-12-23", name: "책 읽기" });
  await expect(page.locator("h1")).toHaveText("책 읽기");
  await form.getByRole("button", { name: "일주일에 몇 번" }).click();
  await form.getByRole("button", { name: "2번" }).click();
  await form.getByRole("button", { name: "저장" }).click();
  await expect(page.getByText(/^일주일에 2번 · /u)).toBeVisible();
  await allSent(page);
  await expect(page.getByRole("heading", { name: "책 읽기" })).toBeVisible();

  await page.getByRole("button", { name: "고치기" }).click();
  await form.getByRole("button", { name: "그만두기" }).click();
  await expect(page.getByText(/에 그만둠$/u)).toBeVisible();
  // The button pressed next is where the keyboard already is.
  await expect(page.getByRole("button", { name: "다시 시작" })).toBeFocused();
  await allSent(page);
  await page.goto("/daily");
  await expect(body(page)).toBeVisible();
  await expect(row(page)).toHaveCount(0);

  await page.goto("/habits");
  await page.getByRole("button", { name: /^그만둔 습관/u }).click();
  await page.getByRole("button", { name: "다시 시작" }).click();
  await expect(page.getByRole("heading", { name: "습관", exact: true })).toBeFocused();
  await allSent(page);
  await page.goto("/daily");
  await expect(habit(page, /^책 읽기, 이번 주 2번 중/u)).toBeVisible();
});

test("연결이 끊긴 채 더하고 고치고 체크한 것이 다시 열어도 남고, 연결되면 다른 기기에도 있다", async ({
  page,
  user,
  network,
  browser,
}) => {
  await signIn(page, user);
  await made(page, "책 읽기");
  await expect(habit(page, "책 읽기")).toBeVisible();
  await untilKept(page, "habits:list", "책 읽기");
  await untilWritable(page);
  await network.cutBackend();
  await page.reload();

  await habit(page, "책 읽기").click();
  await row(page).getByRole("link", { name: "기록" }).click();
  await page.getByRole("button", { name: "새 습관" }).click();
  await fillIn(page, "달리기");
  await page.getByRole("link", { name: /달리기/u }).click();
  await page.getByRole("button", { name: "고치기" }).click();
  const form = page.getByRole("dialog", { name: "습관 고치기" });
  await form.getByLabel("이름").fill("천천히 달리기");
  await form.getByRole("button", { name: "저장" }).click();
  await expect(page.getByRole("heading", { name: "천천히 달리기" })).toBeVisible();
  await untilOnDisk(page, 3);
  await page.goto("/daily");
  await habit(page, "천천히 달리기").click();
  await expect(row(page)).toContainText("2개 함");
  await untilOnDisk(page, 4);
  await page.reload();
  await expect(row(page)).toContainText("2개 함");

  await network.restoreBackend();
  await allSent(page);
  const other = await elsewhere(browser, user);
  await expect(habit(other, "천천히 달리기")).toHaveAttribute("aria-pressed", "true");
  await expect(habit(other, "책 읽기")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page)).toContainText("2개 함");
});

test("끊긴 기기와 다른 기기에서 같은 날을 체크하면 하나로 남고, 푼 것도 서로 보인다", async ({
  page,
  user,
  network,
  browser,
}) => {
  await signIn(page, user);
  const habitId = await made(page, "책 읽기");
  await expect(habit(page, "책 읽기")).toBeVisible();
  const other = await elsewhere(browser, user);
  await network.cutBackend();
  await habit(page, "책 읽기").click();
  await habit(other, "책 읽기").click();
  await allSent(other);
  await network.restoreBackend();
  await allSent(page);

  const date = await today(page);
  const checks = async () => await ask(page, "query", "habits:checksOf", { habitId, from: date, to: date });
  expect(await checks()).toEqual([date]);
  await habit(other, "책 읽기").click();
  await expect(habit(page, "책 읽기")).toHaveAttribute("aria-pressed", "false");
  expect(await checks()).toEqual([]);
});

test("서버에 습관의 함수가 아직 없으면 습관만 열리지 않고 노트는 그대로 쓴다", async ({ page, user, network }) => {
  network.lack("habits");
  await signIn(page, user);
  await untilWritable(page);
  await expect(row(page)).toHaveCount(0);
  await openMenu(page);
  await expect(page.getByRole("menuitem", { name: "지난 기록" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /습관/u })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await body(page).click();
  await page.keyboard.type("쓴 글");
  await expect(body(page)).toContainText("쓴 글");
  await page.getByRole("link", { name: "습관", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("이 화면을 열지 못했습니다");
});

const PHONES = [
  [360, 780],
  [390, 844],
] as const;

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("긴 이름은 두 줄까지 보이고 전체는 기록에 있으며, 아홉 개도 옆으로 넘치지 않는다", async ({ page, user }) => {
    const long = "자기 전에 휴대폰을 멀리 두고 불 끄고 눕기까지 하기";
    // The account the sign-in waits for is not in sight on a phone.
    await signIn(page, user);
    await page.setViewportSize({ width: 390, height: 844 });
    for (let i = 0; i < 8; i++) {
      await made(page, `습관 ${i}`);
    }
    await made(page, long);
    await expect(row(page).getByRole("button")).toHaveCount(9);
    const name = habit(page, long).getByText(long);
    expect((await name.boundingBox())!.height).toBeLessThanOrEqual(34);
    await expectNoFaults(page, "습관 아홉", PHONES);
    await row(page).getByRole("link", { name: "기록" }).click();
    await expect(page.getByRole("link", { name: new RegExp(long, "u") })).toBeVisible();
    await expectNoFaults(page, "습관 목록", PHONES);
    await page.getByRole("link", { name: new RegExp(long, "u") }).click();
    await expect(page.getByRole("heading", { name: long })).toBeVisible();
    await expectNoFaults(page, "습관의 기록", PHONES);
    await page.getByRole("button", { name: "고치기" }).click();
    await expect(page.getByRole("dialog", { name: "습관 고치기" })).toBeVisible();
    await expectNoFaults(page, "습관 고치기", PHONES);
  });
});
