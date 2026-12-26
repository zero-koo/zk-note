/** Picking several 태스크 and changing them together, and back (zk-note#167). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { allSent, drafts } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const DAILY = { rule: { every: "day" }, timeZone: "Asia/Seoul" };

interface Task {
  _id: string;
  title: string;
  status: string;
  dueDate?: string;
  dueTime?: string;
  repeat?: object;
  projectId?: string;
  number?: number;
  tags: string[];
  criteria?: { text: string; done: boolean }[];
}
const tasks = async (page: Page) => (await ask(page, "query", "tasks:list", {})) as Task[];
/** What of each may change here, by title and then 기한. */
const values = async (page: Page) =>
  (await tasks(page))
    .map(({ title, status, dueDate, dueTime, repeat, projectId, number, tags, criteria }) => ({
      ...{ title, status, dueDate, dueTime, repeat, projectId, number, tags },
      criteria: criteria?.map(({ text, done }) => ({ text, done })),
    }))
    .sort((a, b) => `${a.title} ${a.dueDate}`.localeCompare(`${b.title} ${b.dueDate}`));

const row = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ has: page.getByRole("button", { name: `${title} 메뉴`, includeHidden: true }) });
const pickBox = (page: Page, title: string) => page.getByRole("checkbox", { name: `${title} 고르기` });
const bar = (page: Page) => page.getByRole("group", { name: "고른 태스크" });
const undo = async (page: Page) => await page.getByRole("button", { name: "되돌리기" }).click();
const picked = (page: Page, count: number) => expect(bar(page).getByRole("status")).toHaveText(`${count}개 고름`);

/** 「물 주기」 repeats every day and has a 완료 조건, and 「회고 쓰기」 is the second of its 프로젝트. */
async function begin(page: Page): Promise<{ from: string; to: string }> {
  await allSent(page);
  const [from, to] = [
    (await ask(page, "mutation", "projects:create", { name: "살림" })) as string,
    (await ask(page, "mutation", "projects:create", { name: "일터" })) as string,
  ];
  const create = async (title: string, more: object) =>
    (await ask(page, "mutation", "tasks:create", { title, dueDate: "2099-01-05", ...more })) as string;
  const taskId = await create("물 주기", { projectId: from });
  await ask(page, "mutation", "tasks:setRepeat", { taskId, repeat: DAILY });
  await ask(page, "mutation", "criteria:add", { taskId, text: "화분 다섯" });
  await create("회고 쓰기", { projectId: from, tags: ["급함"], status: "in_progress" });
  await create("책 반납", { dueDate: "2099-01-07" });
  await page.goto("/tasks");
  await expect(row(page, "책 반납")).toBeVisible();
  await expect(page.getByRole("button", { name: "물 주기", exact: true })).toBeEnabled();
  return { from, to };
}

const pickAll = async (page: Page) => {
  await row(page, "물 주기")
    .getByText("물 주기", { exact: true })
    .click({ modifiers: ["ControlOrMeta"] });
  await row(page, "책 반납").click({ modifiers: ["Shift"] });
  await picked(page, 3);
};

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("골라서 함께 완료하면 반복의 다음 것이 생기고, 한 번에 되돌리면 모두 처음과 같다", async ({ page }) => {
  await begin(page);
  const before = await values(page);
  await pickAll(page);
  await bar(page).getByRole("button", { name: "상태" }).click();
  await page.getByRole("menuitemradio", { name: "완료" }).click();
  await expect(page.getByText("3개를 완료로 바꿨습니다.")).toBeVisible();
  await allSent(page);
  const watering = (await values(page)).filter(({ title }) => title === "물 주기");
  expect(watering).toMatchObject([
    { status: "done", dueDate: "2099-01-05" },
    { status: "todo", dueDate: "2099-01-06", repeat: DAILY, criteria: [{ text: "화분 다섯", done: false }] },
  ]);

  await undo(page);
  await expect(page.getByText("3개를 되돌렸습니다.")).toBeVisible();
  await allSent(page);
  await expect.poll(() => values(page)).toEqual(before);
});

test("기한을 함께 없앴다 되돌리면 반복도 돌아온다", async ({ page }) => {
  await begin(page);
  const before = await values(page);
  await pickAll(page);
  await bar(page).getByRole("button", { name: "기한" }).click();
  await expect(page.getByText("기한을 없애면 1개의 반복도 끝납니다.")).toBeVisible();
  await page.getByRole("button", { name: "기한 없애기" }).click();
  await expect(page.getByText("3개의 기한을 없앴습니다.")).toBeVisible();
  await allSent(page);
  expect((await tasks(page)).filter(({ dueDate, repeat }) => dueDate ?? repeat)).toEqual([]);

  await undo(page);
  await allSent(page);
  await expect.poll(() => values(page)).toEqual(before);
});

test("기한을 함께 옮겨도 시각은 저마다 남고, 없앴다 되돌리면 시각도 돌아온다", async ({ page }) => {
  await begin(page);
  for (const { _id: taskId, title } of await tasks(page)) {
    if (title !== "책 반납") {
      await ask(page, "mutation", "tasks:update", { taskId, dueTime: title === "물 주기" ? "07:30" : "15:00" });
    }
  }
  await expect(row(page, "물 주기")).toContainText("07:30");
  await expect(row(page, "회고 쓰기")).toContainText("15:00");
  const before = await values(page);
  const dues = async () => (await values(page)).map(({ title, dueDate, dueTime }) => [title, dueDate, dueTime]);

  await pickAll(page);
  await bar(page).getByRole("button", { name: "기한" }).click();
  await page.getByLabel("정할 날").fill("2099-02-10");
  await page.getByRole("button", { name: "정하기" }).click();
  await expect(row(page, "회고 쓰기")).toContainText("2.10");
  await allSent(page);
  expect(await dues()).toEqual([
    ["물 주기", "2099-02-10", "07:30"],
    ["책 반납", "2099-02-10", undefined],
    ["회고 쓰기", "2099-02-10", "15:00"],
  ]);
  await undo(page);
  await expect(page.getByText("3개를 되돌렸습니다.")).toBeVisible();
  await allSent(page);
  await expect.poll(() => values(page)).toEqual(before);

  await bar(page).getByRole("button", { name: "기한" }).click();
  await page.getByRole("button", { name: "기한 없애기" }).click();
  await expect(page.getByText("3개의 기한을 없앴습니다.")).toBeVisible();
  await allSent(page);
  expect((await tasks(page)).filter(({ dueDate, dueTime }) => dueDate ?? dueTime)).toEqual([]);
  await undo(page);
  await allSent(page);
  await expect.poll(() => values(page)).toEqual(before);
});

test("프로젝트와 태그를 함께 바꾸고, 되돌리면 전의 번호까지 돌아온다", async ({ page }) => {
  const { to } = await begin(page);
  const before = await values(page);
  await pickAll(page);
  await bar(page).getByRole("button", { name: "프로젝트" }).click();
  await page.getByRole("option", { name: "일터" }).click();
  await expect(page.getByText("3개를 일터 프로젝트로 옮겼습니다.")).toBeVisible();
  const places = (await tasks(page)).map(({ projectId, number }) => [projectId, number]);
  expect(places.sort()).toEqual([
    [to, 1],
    [to, 2],
    [to, 3],
  ]);
  await undo(page);
  await expect(page.getByText("3개를 되돌렸습니다.")).toBeVisible();
  expect(await values(page)).toEqual(before);

  await picked(page, 3);
  await bar(page).getByRole("button", { name: "태그" }).click();
  await page.getByRole("option", { name: /급함/u }).click();
  await expect(page.getByText("2개에 #급함 태그를 달았습니다. 1개는 이미 그렇습니다.")).toBeVisible();
  expect((await tasks(page)).map(({ tags }) => tags)).toEqual([["급함"], ["급함"], ["급함"]]);
  await undo(page);
  await expect(page.getByText("2개를 되돌렸습니다.")).toBeVisible();
  expect(await values(page)).toEqual(before);
});

test("키보드만으로 골라 휴지통에 넣고 되돌린다", async ({ page }) => {
  await begin(page);
  const before = await values(page);
  await page.getByRole("button", { name: "물 주기 상세" }).focus();
  await page.keyboard.press("x");
  await expect(pickBox(page, "물 주기")).toBeFocused();
  await page.keyboard.press("Shift+ArrowDown");
  await picked(page, 2);
  await bar(page).getByRole("button", { name: "휴지통" }).press("Enter");
  await expect(page.getByText("2개를 휴지통으로 옮겼습니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeFocused();
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(async () => (await tasks(page)).map(({ title }) => title)).toEqual(["책 반납"]);

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText("2개를 되돌렸습니다.")).toBeVisible();
  await expect.poll(() => values(page)).toEqual(before);
});

test("Esc 는 열린 메뉴부터 닫고, 그다음과 빈 곳은 고르기를 푼다", async ({ page }) => {
  await begin(page);
  await pickAll(page);
  await bar(page).getByRole("button", { name: "프로젝트" }).click();
  await expect(page.getByPlaceholder("프로젝트 찾기")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByPlaceholder("프로젝트 찾기")).toHaveCount(0);
  await picked(page, 3);
  // Beside an open list, a press only closes the list.
  await bar(page).getByRole("button", { name: "프로젝트" }).click();
  await expect(page.getByPlaceholder("프로젝트 찾기")).toBeFocused();
  const heading = (await page.getByRole("heading", { name: "태스크", exact: true, level: 1 }).boundingBox())!;
  await page.mouse.click(heading.x + 5, heading.y + 5);
  await expect(page.getByPlaceholder("프로젝트 찾기")).toHaveCount(0);
  await picked(page, 3);

  await page.keyboard.press("Escape");
  await expect(bar(page)).toHaveCount(0);
  await pickAll(page);
  await page.getByRole("heading", { name: "태스크", exact: true, level: 1 }).click();
  await expect(bar(page)).toHaveCount(0);
});

test("프로젝트의 목록에서도 고르고, 모두 휴지통에 넣은 뒤에도 되돌릴 수 있다", async ({ page }) => {
  const { from } = await begin(page);
  await page.goto(`/projects/${from}`);
  await expect(page.getByRole("button", { name: "물 주기", exact: true })).toBeEnabled();
  await row(page, "회고 쓰기").getByRole("button", { name: "회고 쓰기 메뉴" }).click();
  await page.getByRole("menuitem", { name: "고르기" }).click();
  await pickBox(page, "물 주기").click();
  await picked(page, 2);
  await bar(page).getByRole("button", { name: "휴지통" }).click();
  await expect(page.getByText("아직 태스크가 없습니다.")).toBeVisible();
  await undo(page);
  await expect(row(page, "물 주기")).toBeVisible();
  await expect(row(page, "회고 쓰기")).toBeVisible();
});

test("네트워크 없이도 상태를 함께 바꾸고, 프로젝트와 태그는 잠긴다", async ({ page, network }) => {
  await begin(page);
  await pickAll(page);
  await bar(page).getByRole("button", { name: "태그" }).click();
  await page.getByPlaceholder("태그 찾기").fill("집");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeEnabled();
  await network.cutBackend();
  // Only the server can take that back.
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeDisabled({ timeout: 15_000 });
  await expect(bar(page).getByRole("button", { name: "프로젝트" })).toBeDisabled({ timeout: 15_000 });
  await expect(bar(page).getByRole("button", { name: "태그" })).toBeDisabled();
  await bar(page).getByRole("button", { name: "상태" }).click();
  await page.getByRole("menuitemradio", { name: "리뷰 중" }).click();
  await expect.poll(async () => (await drafts(page)).length).toBe(3);
  await network.restoreBackend();
  await allSent(page);
  expect((await tasks(page)).map(({ status }) => status)).toEqual(["in_review", "in_review", "in_review"]);
  await expect(page.getByRole("button", { name: /^확인할 것/u })).toHaveCount(0);
});

test.describe("터치", () => {
  test.use({ hasTouch: true, isMobile: true });

  /** A finger held on it for as long as a phone takes to call it a long press. */
  const hold = async (page: Page, on: Locator) => {
    // Taps nothing, but waits until it stays in one place, which it does not yet as the window's size changes.
    await on.tap({ trial: true });
    const box = (await on.boundingBox())!;
    const client = await page.context().newCDPSession(page);
    const touchPoints = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
    await expect(bar(page)).toBeVisible();
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };

  test("길게 눌러 고르기를 시작하고, 막대가 화면을 넘치지 않는다", async ({ page }) => {
    await begin(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await hold(page, row(page, "물 주기").getByText("물 주기", { exact: true }));
    await picked(page, 1);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await row(page, "회고 쓰기").tap();
    await picked(page, 2);
    await expectNoFaults(page, "고르는 동안");
    await page.setViewportSize({ width: 390, height: 844 });
    await bar(page).getByRole("button", { name: "기한" }).tap();
    await expect(page.getByLabel("정할 날")).toBeVisible();
    await expectNoFaults(page, "기한 고르기", [[390, 844]]);
    await page.getByRole("button", { name: "정하기" }).tap();
    await expect(page.getByRole("button", { name: "되돌리기" })).toBeVisible();
    await expectNoFaults(page, "고친 뒤");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("heading", { name: "태스크", exact: true, level: 1 }).tap();
    await expect(bar(page)).toHaveCount(0);
  });
});
