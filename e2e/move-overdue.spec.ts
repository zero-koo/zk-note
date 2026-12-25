/** Moving every 태스크 of 「지난 기한」 at once, and back (zk-note#166). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const EVERY_MONDAY = { rule: { every: "week", on: [1] }, timeZone: "Asia/Seoul" };

interface Task {
  title: string;
  status: string;
  dueDate?: string;
  repeat?: object;
}
const tasks = async (page: Page) => (await ask(page, "query", "tasks:list", {})) as Task[];
const days = async (page: Page) =>
  Object.fromEntries((await tasks(page)).map(({ title, dueDate }) => [title, dueDate])) as Record<string, string>;
const allSent = (page: Page) => expect.poll(() => drafts(page)).toEqual([]);
const today = (page: Page) =>
  page.evaluate(() => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
  });
const overdue = (page: Page) => page.getByRole("list", { name: "지난 기한" });

const BEFORE = { "물 주기": "2026-01-05", "회고 쓰기": "2026-01-06", "먼 일": "2099-01-01" };

/** 「물 주기」 repeats every Monday. */
async function begin(page: Page): Promise<void> {
  await allSent(page);
  for (const [title, dueDate] of Object.entries(BEFORE)) {
    const taskId = await ask(page, "mutation", "tasks:create", { title, dueDate });
    if (title === "물 주기") {
      await ask(page, "mutation", "tasks:setRepeat", { taskId, repeat: EVERY_MONDAY });
    }
  }
  await page.goto("/tasks");
  await expect(overdue(page).getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "모두 오늘로" })).toBeEnabled();
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("모두 오늘로 옮기고 한 번에 되돌린다. 반복은 그대로고 다음 것이 생기지 않는다", async ({ page }) => {
  await begin(page);
  const day = await today(page);
  await page.getByRole("button", { name: "모두 오늘로" }).click();
  await expect(overdue(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeFocused();
  const moved = { "물 주기": day, "회고 쓰기": day, "먼 일": BEFORE["먼 일"] };
  await expect.poll(() => days(page)).toEqual(moved);
  const watering = (await tasks(page)).filter(({ title }) => title === "물 주기");
  expect(watering).toMatchObject([{ status: "todo", repeat: EVERY_MONDAY }]);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(overdue(page).getByRole("listitem")).toHaveCount(2);
  await expect.poll(() => days(page)).toEqual(BEFORE);
  expect(await tasks(page)).toHaveLength(3);
});

test("키보드로 다른 날을 골라 옮긴다", async ({ page }) => {
  await begin(page);
  await page.getByRole("button", { name: "다른 날로" }).press("Enter");
  await page.getByLabel("옮길 날").fill("2099-02-02");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeFocused();
  await expect
    .poll(() => days(page))
    .toEqual({ "물 주기": "2099-02-02", "회고 쓰기": "2099-02-02", "먼 일": BEFORE["먼 일"] });
});

test("네트워크 없이 옮긴 것이 껐다 켜도 남고, 이어지면 저장된다", async ({ page, network }) => {
  await begin(page);
  const day = await today(page);
  await untilKept(page, "tasks:list", "물 주기");
  await network.cutBackend();
  await page.reload();
  await page.getByRole("button", { name: "모두 오늘로" }).click();
  await expect.poll(async () => (await drafts(page)).length).toBe(2);
  await page.reload();
  await expect(page.getByRole("list", { name: "오늘", exact: true }).getByRole("listitem")).toHaveCount(2);
  expect(await days(page)).toEqual(BEFORE);

  await network.restoreBackend();
  await allSent(page);
  expect(await days(page)).toEqual({ "물 주기": day, "회고 쓰기": day, "먼 일": BEFORE["먼 일"] });
  await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
});

test("네트워크 없이 옮겼다 되돌려도 이어진 뒤에 원래 기한이다", async ({ page, network }) => {
  await begin(page);
  await network.cutBackend();
  await page.getByRole("button", { name: "모두 오늘로" }).click();
  // One may have been on its way, and is then followed by one that takes it back.
  await expect.poll(async () => (await drafts(page)).length).toBe(2);
  await page.getByRole("button", { name: "되돌리기" }).click();
  await expect(overdue(page).getByRole("listitem")).toHaveCount(2);

  await network.restoreBackend();
  await allSent(page);
  expect(await days(page)).toEqual(BEFORE);
  await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
});

test.describe("터치", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("버튼과 알림이 화면을 넘치지 않고 손가락으로 누를 만하다", async ({ page }) => {
    await begin(page);
    await expectNoFaults(page, "지난 기한");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "다른 날로" }).tap();
    await expect(page.getByLabel("옮길 날")).toBeVisible();
    await expectNoFaults(page, "날 고르기", [[390, 844]]);
    await page.getByRole("button", { name: "2개 옮기기" }).tap();
    await expect(page.getByRole("button", { name: "되돌리기" })).toBeVisible();
    await expectNoFaults(page, "되돌리기");
  });
});
