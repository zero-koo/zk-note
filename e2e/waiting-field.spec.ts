/** A field locked until the server accepts the login shows that it waits, and a quick start shows nothing of it (zk-note#161). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const newTask = (page: Page) => page.getByRole("textbox", { name: /^새 태스크/u });
/** What `lock` puts its mark on: the field, or the box around it. */
const locked = (field: Locator) => field.locator("xpath=ancestor-or-self::*[@data-locked][1]");

/** How solid the field is each so many ms after it was locked. */
const opacityAt = (field: Locator, times: number[]) =>
  locked(field).evaluate((box, moments) => {
    const [animation] = box.getAnimations();
    animation.pause();
    return moments.map((moment) => {
      animation.currentTime = moment;
      return Number(getComputedStyle(box).opacity);
    });
  }, times);

/** Opens `path` in a tab whose session the server never comes to accept. The app does not notice until its clock moves. */
async function openSlowly(page: Page, path: string): Promise<Page> {
  // Without it the app does not open until the server says who this is.
  await untilKept(page, "auth:currentUser", "앨리스");
  // And the list stays a placeholder without these.
  await untilKept(page, "tasks:list", "");
  await untilKept(page, "projects:list", "");
  const tab = await page.context().newPage();
  await tab.routeWebSocket(/\/api\/[^/]+\/sync$/u, () => {
    // Taken, and never answered.
  });
  // Its timers alone. A slow machine would otherwise get here after the app has given up waiting.
  await tab.clock.install();
  await tab.clock.pauseAt(Date.now() + 60_000);
  await tab.goto(path);
  return tab;
}

test.beforeEach(({ page, user }) => signIn(page, user));

test("「새 태스크」 칸은 잠긴 채 기다림이 길어지면 흐려졌다 돌아오고, 풀리면 평소와 같다", async ({ page }) => {
  const tab = await openSlowly(page, "/tasks");
  const field = newTask(tab);
  await expect(field).toBeDisabled();
  const [atOnce, quick, long, back] = await opacityAt(field, [0, 450, 1200, 2100]);
  expect(atOnce).toBe(1);
  expect(quick).toBeGreaterThan(0.95);
  expect(long).toBeCloseTo(0.5);
  expect(back).toBeCloseTo(1);
  await expect(field).toHaveCSS("cursor", "progress");

  // It opens once the app says it is offline.
  await tab.clock.runFor(4000);
  await expect(field).toBeEnabled();
  await expect(locked(field)).toHaveCount(0);
});

test("같은 까닭으로 잠긴 다른 입력 칸도 그렇다", async ({ page }) => {
  const taskId = (await ask(page, "mutation", "tasks:create", { title: "장보기" })) as string;
  // Once with the server, so that this device keeps what the screen shows.
  await page.goto(`/tasks/${taskId}`);
  await untilKept(page, "tasks:get", "장보기");
  await untilKept(page, "taskEvents:list", "");
  for (const [path, name] of [
    ["/projects", "새 프로젝트 이름"],
    ["/templates", "새 템플릿 이름"],
    [`/tasks/${taskId}`, "댓글"],
    [`/tasks/${taskId}`, "기한"],
    ["/settings", "토큰 이름"],
  ]) {
    const field = (await openSlowly(page, path)).getByLabel(name, { exact: true });
    await expect(field).toBeDisabled();
    expect((await opacityAt(field, [1200]))[0], path).toBeCloseTo(0.5);
  }
});

test("읽는 글인 제목은 잠겨 있어도 흐려지지 않는다", async ({ page }) => {
  await page.goto("/templates");
  await page.getByLabel("새 템플릿 이름").fill("회의록");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/templates\/./u);
  await untilKept(page, "noteTemplates:list", "회의록");
  const title = (await openSlowly(page, new URL(page.url()).pathname)).getByLabel("템플릿 이름");
  await expect(title).toBeDisabled();
  expect(await title.evaluate((field) => field.getAnimations().length)).toBe(0);
});

test.describe("움직임 줄이기에서", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("흐려진 채 멈춰 있다", async ({ page }) => {
    const field = newTask(await openSlowly(page, "/tasks"));
    await expect(field).toBeDisabled();
    expect(await opacityAt(field, [450, 600, 1500])).toEqual([1, 0.5, 0.5]);
  });
});
