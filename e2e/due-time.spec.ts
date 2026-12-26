/** The 시각 of a 기한 (ADR-0054, zk-note#186): put in, seen, kept through what moves the day, and left alone by an app that knows of none. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { callTool, issueToken } from "./bot.ts";
import { allSent, drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

/** A Wednesday, far enough off that the day the test runs does not matter. */
const DAY = "2031-05-14";
const DAILY = { rule: { every: "day" }, timeZone: "Asia/Seoul" };

interface Task {
  title: string;
  dueDate?: string;
  dueTime?: string;
}
const dues = async (page: Page) =>
  ((await ask(page, "query", "tasks:list", {})) as Task[])
    .map(({ title, dueDate, dueTime }) => `${title} ${dueDate} ${dueTime}`)
    .sort();
const time = (page: Page) => page.getByLabel("기한의 시각");
const addTime = (page: Page) => page.getByRole("button", { name: "시각", exact: true });
const main = (page: Page) => page.getByRole("main");
const cell = (page: Page, date: string) => page.locator(`[data-date="${date}"]`);

async function make(page: Page, more: object = {}): Promise<string> {
  await allSent(page);
  return (await ask(page, "mutation", "tasks:create", { title: "회의", dueDate: DAY, ...more })) as string;
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("태스크 화면에서 시각을 쳐 넣고, 고치고, 빼며, 날짜를 옮겨도 시각은 남는다", async ({ page }) => {
  const taskId = await make(page);
  await page.goto(`/tasks/${taskId}`);
  await expect(time(page)).toHaveCount(0);
  await addTime(page).click();
  await expect(time(page)).toBeFocused();
  await page.keyboard.type("0315PM");
  await expect(time(page)).toHaveValue("15:15");
  await time(page).fill("15:00");
  await page.getByLabel("기한", { exact: true }).fill("2031-05-20");
  await expect.poll(() => dues(page)).toEqual(["회의 2031-05-20 15:00"]);
  await allSent(page);

  await page.reload();
  await expect(time(page)).toHaveValue("15:00");
  await page.getByRole("button", { name: "시각 빼기" }).click();
  await expect(addTime(page)).toBeVisible();
  await allSent(page);
  expect(await dues(page)).toEqual(["회의 2031-05-20 undefined"]);
});

test("목록과 캘린더에 보이고, 같은 날이면 시각 순서로 놓인다", async ({ page }) => {
  await make(page, { title: "저녁", dueTime: "19:00" });
  await make(page, { title: "종일" });
  await make(page, { title: "아침", dueTime: "08:30" });
  await page.goto("/tasks");
  const rows = main(page).getByRole("listitem");
  await expect(rows).toHaveText([/종일/u, /아침.*5\.14 수 08:30/u, /저녁.*5\.14 수 19:00/u]);
  await page.goto(`/calendar?d=${DAY}`);
  await expect(cell(page, DAY)).toContainText(/종일.*08:30.*아침.*19:00.*저녁/u);
});

test("새 태스크의 제목에 친 시각이 기한에 들어가고, 취소하면 제목에 남는다", async ({ page }) => {
  await page.goto("/tasks");
  const line = page.getByRole("textbox", { name: "새 태스크" });
  const chip = page.getByRole("button", { name: /기한으로 쓰지 않기$/u });
  await line.fill("2031-05-14 오후 3시 회의");
  await expect(chip).toHaveCount(0);
  await line.fill("5월 14일 오후 3시 회의");
  await expect(chip).toContainText("15:00");
  await line.press("Enter");
  await expect(main(page).getByRole("listitem")).toContainText("15:00");
  await expect.poll(() => dues(page)).toEqual([expect.stringMatching(/^회의 \d{4}-05-14 15:00$/u)]);

  await line.fill("5월 14일 오후 3시 회의록");
  await chip.click();
  await line.press("Enter");
  await expect.poll(() => dues(page)).toContain("5월 14일 오후 3시 회의록 undefined undefined");
});

test("캘린더에서 끌어 옮기고 되돌려도, 반복의 다음 것에도 시각이 남는다", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const taskId = await make(page, { dueTime: "15:00" });
  await ask(page, "mutation", "tasks:setRepeat", { taskId, repeat: DAILY });
  await page.goto(`/calendar?d=${DAY}`);
  await expect(page.getByRole("button", { name: "회의 다른 날로 옮기기" })).toBeEnabled();
  await cell(page, DAY).getByText(/회의$/u).hover();
  await page.mouse.down();
  const to = (await cell(page, "2031-05-20").boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(cell(page, "2031-05-20")).toContainText(/15:00.*회의/u);
  await allSent(page);
  expect(await dues(page)).toEqual(["회의 2031-05-20 15:00"]);
  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect(cell(page, DAY)).toContainText(/15:00.*회의/u);
  await allSent(page);
  expect(await dues(page)).toEqual([`회의 ${DAY} 15:00`]);

  await page.goto(`/tasks/${taskId}`);
  await page.getByRole("checkbox", { name: "회의" }).click();
  await expect.poll(() => dues(page)).toEqual([`회의 ${DAY} 15:00`, "회의 2031-05-15 15:00"]);
});

test("끊긴 채 넣은 시각은 다시 열어도 남고, 그사이 옛 앱이 옮긴 날짜와 함께 저장된다", async ({ network, page }) => {
  const taskId = await make(page);
  await page.goto(`/tasks/${taskId}`);
  await untilKept(page, "tasks:get", "회의");
  await expect(addTime(page)).toBeEnabled();
  await network.cutBackend();
  await addTime(page).click();
  await time(page).fill("15:00");
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("15:00");
  await page.reload();
  await expect(time(page)).toHaveValue("15:00");

  // What an app from before the 시각 sends.
  const change = { kind: "dueDate", from: DAY, to: "2031-05-20" };
  await ask(page, "mutation", "taskEdits:apply", { taskId, key: "old-app", change });
  await network.restoreBackend();
  await allSent(page);
  await expect(page.getByLabel("기한", { exact: true })).toHaveValue("2031-05-20");
  await expect(time(page)).toHaveValue("15:00");
  expect(await dues(page)).toEqual(["회의 2031-05-20 15:00"]);

  const back = { kind: "dueDate", from: "2031-05-20", to: DAY };
  await ask(page, "mutation", "taskEdits:apply", { taskId, key: "old-app-2", change: back });
  await expect(page.getByLabel("기한", { exact: true })).toHaveValue(DAY);
  await expect(time(page)).toHaveValue("15:00");
  await ask(page, "mutation", "taskEdits:apply", { taskId, key: "old-app-3", change: { ...back, from: DAY, to: null } });
  await expect(time(page)).toHaveCount(0);
  await expect(addTime(page)).toHaveCount(0);
  expect(await dues(page)).toEqual(["회의 undefined undefined"]);
});

test("에이전트가 쓴 시각이 화면에 보이고, 날짜만 써도 시각은 남는다", async ({ page }) => {
  await allSent(page);
  const token = await issueToken(page, "제로", false);
  const { id } = await callTool<{ id: string }>(token, "create_task", { title: "회의", dueDate: DAY, dueTime: "15:00" });
  await page.goto(`/tasks/${id}`);
  await expect(time(page)).toHaveValue("15:00");
  await callTool(token, "update_task", { task: id, dueDate: "2031-05-20" });
  await expect(page.getByLabel("기한", { exact: true })).toHaveValue("2031-05-20");
  await expect(time(page)).toHaveValue("15:00");
  await time(page).fill("16:30");
  await expect
    .poll(() => callTool(token, "get_task", { task: id }))
    .toMatchObject({ dueDate: "2031-05-20", dueTime: "16:30" });
});

test.describe("터치", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("휴대폰에서도 넣고 빼며, 화면이 넘치지 않고 누를 것이 작지 않다", async ({ page }) => {
    const taskId = await make(page, { title: "아주 긴 제목을 가진 태스크가 목록에서 두 줄이 되도록 쓴 글" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/tasks/${taskId}`);
    await expectNoFaults(page, "시각이 없는 태스크");
    await addTime(page).tap();
    await time(page).fill("15:00");
    await expect(page.getByRole("button", { name: "시각 빼기" })).toBeVisible();
    await expectNoFaults(page, "시각이 있는 태스크");
    await allSent(page);
    await page.goto("/tasks");
    await expect(main(page).getByRole("listitem")).toContainText("15:00");
    await expectNoFaults(page, "시각이 있는 목록");
    await page.goto(`/calendar?d=${DAY}`);
    await expect(cell(page, DAY)).toBeVisible();
    await expectNoFaults(page, "시각이 있는 캘린더");
    await page.goto(`/tasks/${taskId}`);
    await page.getByRole("button", { name: "시각 빼기" }).tap();
    await expect(addTime(page)).toBeVisible();
    await allSent(page);
  });
});
