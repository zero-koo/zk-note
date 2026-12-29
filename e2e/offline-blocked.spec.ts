/** 막힘 follows the 선행 작업 on every screen that shows it, out of the server's reach too (zk-note#97). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn } from "./sign-in.ts";

const box = (page: Page, title: string) => page.getByRole("main").getByRole("checkbox", { name: title, exact: true });
const MARK = "닫히지 않은 선행 작업이 있습니다";
const mark = (page: Page) => page.getByTitle(MARK);

const go = (page: Page, name: string) =>
  page
    .getByRole("complementary", { name: "사이드바" })
    .getByRole("link", { name: new RegExp(`^${name}( 남은 태스크|$)`, "u") })
    .click();

/** 「벽 칠하기」 of 「이사」 waits on 「가구 빼기」 there and on two of 「장보기」, 「페인트」 which is done and 「붓」. */
async function makeProjects(page: Page) {
  const make = async (path: string, args: object) => (await ask(page, "mutation", path, args)) as string;
  const moving = await make("projects:create", { name: "이사" });
  const shopping = await make("projects:create", { name: "장보기" });
  const furniture = await make("tasks:create", { title: "가구 빼기", projectId: moving });
  const wall = await make("tasks:create", { title: "벽 칠하기", projectId: moving });
  const paint = await make("tasks:create", { title: "페인트", projectId: shopping, status: "done" });
  const brush = await make("tasks:create", { title: "붓", projectId: shopping });
  for (const blockerId of [furniture, paint, brush]) {
    await make("tasks:addBlocker", { taskId: wall, blockerId });
  }
  return { moving, shopping, wall };
}

/** Whether 막힘 was shown, each time that changed from now on. */
async function watchMark(page: Page): Promise<() => Promise<boolean[]>> {
  await page.evaluate((title) => {
    const isShown = () => document.querySelector(`[title="${title}"]`) !== null;
    const seen = [isShown()];
    new MutationObserver(() => {
      if (seen.at(-1) !== isShown()) {
        seen.push(isShown());
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    Object.assign(globalThis.window, { seenMarks: seen });
  }, MARK);
  return () => page.evaluate(() => (globalThis.window as unknown as { seenMarks: boolean[] }).seenMarks);
}

for (const isReopened of [false, true]) {
  test(`연결 없이 ${isReopened ? "다시 연 앱에서 " : ""}선행 작업을 끝내고 다시 열면 막힘이 바로 바뀐다`, async ({
    page,
    user,
    network,
  }) => {
    await signIn(page, user);
    const { moving, shopping, wall } = await makeProjects(page);
    await page.goto(`/tasks/${wall}`);
    await untilKept(page, "tasks:get", "붓");
    await page.goto(`/projects/${shopping}`);
    await untilKept(page, "projects:get", "붓");
    await page.goto(`/projects/${moving}`);
    await untilKept(page, "projects:get", "벽 칠하기");
    await untilKept(page, "tasks:list", "벽 칠하기");
    await untilKept(page, "projects:list", "장보기");
    await expect(mark(page)).toBeVisible();

    await network.cutBackend();
    if (isReopened) {
      await page.reload();
    }
    await box(page, "가구 빼기").click();
    await expect(box(page, "가구 빼기")).toHaveCount(0);
    await expect(mark(page)).toBeVisible();
    await go(page, "장보기");
    await box(page, "붓").click();
    await go(page, "이사");
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await expect(mark(page)).toHaveCount(0);

    const filter = page.getByRole("button", { name: /^선행 작업/u });
    await filter.click();
    await page.getByRole("menuitemradio", { name: "시작 가능" }).click();
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await filter.click();
    await page.getByRole("menuitem", { name: "선행 작업 필터 해제" }).click();
    await page.getByRole("button", { name: /^닫힘/u }).click();
    await box(page, "가구 빼기").click();
    await expect(mark(page)).toBeVisible();
    await filter.click();
    await page.getByRole("menuitemradio", { name: "막힘" }).click();
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await expect(box(page, "가구 빼기")).toHaveCount(0);

    await go(page, "태스크");
    await expect(mark(page)).toBeVisible();
    await box(page, "가구 빼기").click();
    await expect(mark(page)).toHaveCount(0);
    await go(page, "이사");
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await expect(mark(page)).toHaveCount(0);

    const marks = await watchMark(page);
    await network.restoreBackend();
    await expect.poll(() => drafts(page)).toEqual([]);
    await expect(page.getByText("오프라인")).toHaveCount(0);
    // Long enough for a mark that comes back to be seen.
    await letPass(page, 500);
    expect(await marks()).toEqual([false]);
    await page.reload();
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await expect(mark(page)).toHaveCount(0);
  });
}

for (const isKeptOnly of [false, true]) {
  test(`쓰던 중에 끊긴 채 선행 작업을 빼고 더하면 ${isKeptOnly ? "기기에만 남은 프로젝트에서도 " : ""}막힘이 바로 바뀐다`, async ({
    page,
    user,
    network,
  }) => {
    await signIn(page, user);
    const { moving, wall } = await makeProjects(page);
    await page.goto(`/projects/${moving}`);
    await untilKept(page, "projects:get", "벽 칠하기");
    if (isKeptOnly) {
      await page.goto(`/tasks/${wall}`);
    } else {
      await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
    }
    const blockers = page.getByRole("list", { name: "선행 작업" }).getByRole("listitem");
    await expect(blockers).toHaveCount(3);

    await network.cutBackend();
    for (const title of ["붓", "가구 빼기"]) {
      await page.getByRole("button", { name: `선행 작업 빼기: ${title}` }).click();
    }
    await expect(blockers).toHaveCount(1);
    await expect(blockers).toContainText(["페인트"]);
    for (const screen of ["태스크", "이사"]) {
      await go(page, screen);
      await expect(box(page, "벽 칠하기")).toBeVisible();
      await expect(mark(page)).toHaveCount(0);
    }

    await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
    await page.getByRole("button", { name: "선행 작업 추가" }).click();
    await page.getByRole("option", { name: /붓/u }).click();
    await expect(blockers).toHaveCount(2);
    await expect(blockers).toContainText(["페인트", "붓"]);
    for (const screen of ["태스크", "이사"]) {
      await go(page, screen);
      await expect(mark(page)).toBeVisible();
    }

    const marks = await watchMark(page);
    await network.restoreBackend();
    await expect
      .poll(async () => ((await ask(page, "query", "tasks:get", { taskId: wall })) as { blockers: unknown[] }).blockers)
      .toMatchObject([{ title: "페인트" }, { title: "붓" }]);
    await letPass(page, 500);
    expect(await marks()).toEqual([true]);
  });
}

/** Makes `count` 태스크 in no 프로젝트, many at a time. */
async function fill(page: Page, count: number, status: string): Promise<void> {
  for (let i = 0; i < count; i += 25) {
    const titles = Array.from({ length: Math.min(25, count - i) }, (_, j) => `${status} ${i + j}`);
    await Promise.all(titles.map((title) => ask(page, "mutation", "tasks:create", { title, status })));
  }
}

/** 「벽 칠하기」 of 「이사」, beside 「가구 빼기」 made after it, and 「붓」 of 「장보기」, older than `between`. */
async function makeWaiting(page: Page, brushStatus: string, between: () => Promise<void>) {
  const make = async (path: string, args: object) => (await ask(page, "mutation", path, args)) as string;
  const moving = await make("projects:create", { name: "이사" });
  const shopping = await make("projects:create", { name: "장보기" });
  const brush = await make("tasks:create", { title: "붓", projectId: shopping, status: brushStatus });
  await between();
  const wall = await make("tasks:create", { title: "벽 칠하기", projectId: moving });
  await make("tasks:create", { title: "가구 빼기", projectId: moving });
  return { moving, shopping, brush, wall };
}

test("열린 태스크가 한도를 넘을 때 연결 없이 하나를 닫아도 목록 밖의 선행 작업이 막는다", async ({ page, user, network }) => {
  await signIn(page, user);
  const { moving, brush, wall } = await makeWaiting(page, "todo", () => fill(page, 1000, "todo"));
  await ask(page, "mutation", "tasks:addBlocker", { taskId: wall, blockerId: brush });
  await page.goto(`/projects/${moving}`);
  await untilKept(page, "tasks:list", "가구 빼기");
  await expect(mark(page)).toBeVisible();

  await network.cutBackend();
  await box(page, "가구 빼기").click();
  await expect(box(page, "가구 빼기")).toHaveCount(0);
  await expect(mark(page)).toBeVisible();
});

for (const isReopened of [false, true]) {
  test(`오래전에 닫은 선행 작업을 연결 없이 ${isReopened ? "다시 연 앱에서 " : ""}다시 열면 막힘이 바로 뜬다`, async ({
    page,
    user,
    network,
  }) => {
    await signIn(page, user);
    let roller = "";
    const { shopping, brush, wall } = await makeWaiting(page, "done", async () => {
      roller = (await ask(page, "mutation", "tasks:create", { title: "롤러", status: "done" })) as string;
      await fill(page, 200, "done");
    });
    for (const blockerId of [brush, roller]) {
      await ask(page, "mutation", "tasks:addBlocker", { taskId: wall, blockerId });
    }
    await page.goto(`/projects/${shopping}`);
    await untilKept(page, "projects:get", "붓");
    await go(page, "이사");
    await untilKept(page, "projects:get", "벽 칠하기");
    await untilKept(page, "tasks:list", "벽 칠하기");
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await untilKept(page, "tasks:lookup", "붓");
    await untilKept(page, "projects:list", "장보기");
    await expect(mark(page)).toHaveCount(0);
    await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
    await expect(page.getByRole("button", { name: "선행 작업 빼기: 롤러" })).toBeEnabled();

    await network.cutBackend();
    if (isReopened) {
      await page.reload();
    }
    await go(page, "장보기");
    await page.getByRole("button", { name: /^닫힘/u }).click();
    await box(page, "붓").click();
    await go(page, "이사");
    await expect(mark(page)).toBeVisible();

    // Opened again without the server, the app takes no edit of 선행 작업.
    if (isReopened) {
      return;
    }
    // What it now waits on was never asked for on its own.
    await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
    await page.getByRole("button", { name: "선행 작업 빼기: 롤러" }).click();
    await go(page, "이사");
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await expect(mark(page)).toBeVisible();
  });
}

test("연결 없이 되살린 태스크를 선행 작업으로 더하면 목록에 바로 보이고, 연결돼도 그대로다", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  const { brush, wall } = await makeWaiting(page, "todo", async () => {});
  await ask(page, "mutation", "tasks:trash", { taskId: brush });
  await page.goto("/tasks/trash");
  await untilKept(page, "tasks:trashed", "붓");
  await go(page, "태스크");
  await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
  const blockers = page.getByRole("list", { name: "선행 작업" }).getByRole("listitem");
  await expect(page.getByRole("button", { name: "선행 작업 추가" })).toBeEnabled();

  await network.cutBackend();
  await go(page, "태스크");
  await page
    .getByRole("link", { name: /휴지통/u })
    .last()
    .click();
  await page.getByRole("button", { name: "붓 복원" }).click();
  await go(page, "태스크");
  await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
  for (const title of ["붓", "가구 빼기"]) {
    await page.getByRole("button", { name: "선행 작업 추가" }).click();
    await page.getByRole("option", { name: title }).click();
  }
  await expect(blockers).toHaveCount(2);
  await expect(blockers).toContainText(["붓", "가구 빼기"]);

  await network.restoreBackend();
  await expect
    .poll(async () => ((await ask(page, "query", "tasks:get", { taskId: wall })) as { blockers: unknown[] }).blockers)
    .toMatchObject([
      { title: "붓", deleted: false },
      { title: "가구 빼기", deleted: false },
    ]);
  await expect.poll(() => drafts(page)).toEqual([]);
  await expect(blockers).toContainText(["붓", "가구 빼기"]);
});

test("보드에서 연결 없이 선행 작업을 바꾼 카드는 바로 맨 위로 가고, 연결돼도 움직이지 않는다", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  const { moving, wall } = await makeWaiting(page, "todo", async () => {});
  const titles = page.getByRole("region", { name: "할 일", exact: true }).getByRole("listitem").getByRole("link");
  await page.goto(`/projects/${moving}`);
  await page.getByRole("group", { name: "보기" }).getByRole("button", { name: "보드" }).click();
  await expect(titles).toHaveText(["가구 빼기", "벽 칠하기"]);
  await titles.nth(1).click();
  await expect(page.getByRole("button", { name: "선행 작업 추가" })).toBeEnabled();

  await network.cutBackend();
  await page.getByRole("button", { name: "선행 작업 추가" }).click();
  await page.getByRole("option", { name: "붓" }).click();
  await go(page, "이사");
  await expect(titles).toHaveText(["벽 칠하기", "가구 빼기"]);

  const before = await updatedAt(page, wall);
  await network.restoreBackend();
  await expect.poll(() => updatedAt(page, wall)).toBeGreaterThan(before);
  await letPass(page, 500);
  await expect(titles).toHaveText(["벽 칠하기", "가구 빼기"]);
});

const updatedAt = async (page: Page, taskId: string) =>
  ((await ask(page, "query", "tasks:get", { taskId })) as { task: { updatedAt: number } }).task.updatedAt;
