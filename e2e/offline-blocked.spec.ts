/** 막힘 follows the 선행 작업 on every screen that shows it, out of the server's reach too (zk-note#97). */

import type { Page } from "@playwright/test";
import { drafts, untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import { ask } from "./notes";
import { signIn } from "./sign-in";

const box = (page: Page, title: string) => page.getByRole("main").getByRole("checkbox", { name: title, exact: true });
const MARK = "닫히지 않은 선행 작업이 있습니다";
const mark = (page: Page) => page.getByTitle(MARK);

const go = (page: Page, name: string) =>
  page
    .getByRole("complementary", { name: "사이드바" })
    .getByRole("link", { name: new RegExp(`^${name}( 남은 태스크|$)`) })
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
  for (const blockerId of [furniture, paint, brush]) await make("tasks:addBlocker", { taskId: wall, blockerId });
  return { moving, shopping, wall };
}

/** Whether 막힘 was shown, each time that changed from now on. */
async function watchMark(page: Page): Promise<() => Promise<boolean[]>> {
  await page.evaluate((title) => {
    const isShown = () => document.querySelector(`[title="${title}"]`) !== null;
    const seen = [isShown()];
    new MutationObserver(() => {
      if (seen.at(-1) !== isShown()) seen.push(isShown());
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    Object.assign(window, { seenMarks: seen });
  }, MARK);
  return () => page.evaluate(() => (window as unknown as { seenMarks: boolean[] }).seenMarks);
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
    await expect(mark(page)).toBeVisible();

    await network.cutBackend();
    if (isReopened) await page.reload();
    await box(page, "가구 빼기").click();
    await expect(box(page, "가구 빼기")).toHaveCount(0);
    await expect(mark(page)).toBeVisible();
    await go(page, "장보기");
    await box(page, "붓").click();
    await go(page, "이사");
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await expect(mark(page)).toHaveCount(0);

    const filter = page.getByRole("button", { name: /^선행 작업/ });
    await filter.click();
    await page.getByRole("menuitemradio", { name: "시작 가능" }).click();
    await expect(box(page, "벽 칠하기")).toBeVisible();
    await filter.click();
    await page.getByRole("menuitem", { name: "선행 작업 필터 해제" }).click();
    await page.getByRole("button", { name: /^닫힘/ }).click();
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
    await page.waitForTimeout(500);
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
    if (isKeptOnly) await page.goto(`/tasks/${wall}`);
    else await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
    const blockers = page.getByRole("list", { name: "선행 작업" }).getByRole("listitem");
    await expect(blockers).toHaveCount(3);

    await network.cutBackend();
    for (const title of ["붓", "가구 빼기"]) await page.getByRole("button", { name: `선행 작업 빼기: ${title}` }).click();
    await expect(blockers).toHaveCount(1);
    await expect(blockers).toContainText(["페인트"]);
    for (const screen of ["태스크", "이사"]) {
      await go(page, screen);
      await expect(box(page, "벽 칠하기")).toBeVisible();
      await expect(mark(page)).toHaveCount(0);
    }

    await page.getByRole("link", { name: "벽 칠하기 열기" }).click();
    await page.getByRole("button", { name: "선행 작업 추가" }).click();
    await page.getByRole("option", { name: /붓/ }).click();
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
    await page.waitForTimeout(500);
    expect(await marks()).toEqual([true]);
  });
}
