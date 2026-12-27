/**
 * The 마감 알림 (ADR-0048, zk-note#142): each browser is told once by the server at its time, and the desktop app tells
 * itself. Of a 태스크 with a 시각 they are told at that time too (ADR-0055, zk-note#187).
 */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { newVapidKey } from "../convex/push.fixtures.test.ts";
import { AndroidApp } from "./android-app.ts";
import { Desktop } from "./desktop.ts";
import { test as base } from "./fixtures.ts";
import { untilInstalled } from "./host.ts";
import { expectNoFaults } from "./layout.ts";
import { localStack } from "./local-stack.ts";
import { ask } from "./notes.ts";
import { deliver, isSubscribed, noticesOf, PushService, pressNotice } from "./push.ts";
import { loginButton, logOut, signIn, unsentDialog } from "./sign-in.ts";
import { setBackendVariables } from "./variables.ts";

const test = base.extend<{ push: PushService }>({
  push: async ({}, use) => {
    const push = await PushService.start();
    await setBackendVariables({ PUSH_VAPID_KEY: await newVapidKey() });
    await use(push);
    await push.stop();
    await setBackendVariables({ PUSH_VAPID_KEY: "" });
  },
});

const section = (page: Page) => page.getByRole("region", { name: "마감 알림" });
const choice = (page: Page, name: string) => section(page).getByRole("button", { name, exact: true });
const isOn = (page: Page) => expect(choice(page, "켬")).toHaveAttribute("aria-pressed", "true");
const row = (page: Page, title: string) => page.getByRole("main").getByRole("listitem").filter({ hasText: title });

/** `YYYY-MM-DD` and `HH:MM` of `moment` in `timeZone`. */
function wall(moment: number, timeZone: string): { day: string; time: string } {
  const [day, time] = new Date(moment).toLocaleString("sv-SE", { timeZone }).split(" ");
  return { day, time: time.slice(0, 5) };
}
const dayBefore = (day: string) => new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);

const make = (page: Page, title: string, dueDate?: string, dueTime?: string) =>
  ask(page, "mutation", "tasks:create", { title, dueDate, dueTime });

async function turnOn(page: Page, time?: string): Promise<void> {
  await page.goto("/settings");
  await choice(page, "켬").click();
  await isOn(page);
  if (time === undefined) {
    return;
  }
  await section(page).getByLabel("시각").fill(time);
  await section(page).getByLabel("시각").blur();
  await expect(section(page).getByText(`${time}.`)).toBeVisible();
}

test("키가 없는 서버에서는 아직 쓸 수 없다고 보이고 오류가 없다", async ({ page, user }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page, user);
  await page.goto("/settings");
  await expect(section(page).getByText("아직 쓸 수 없습니다")).toBeVisible();
  await expect(choice(page, "켬")).toBeDisabled();
  expect(errors).toEqual([]);
});

test.describe("한국과 날짜가 다른 시간대의 기기에서", () => {
  test.use({ timezoneId: "Pacific/Kiritimati" });

  test("정한 시각에 켠 기기에만 한 번 오고, 로그아웃한 기기에는 오지 않고, 누르면 그 태스크가 보인다", async ({
    push,
    context,
    page,
    browser,
    user,
  }) => {
    test.setTimeout(240_000);
    const mine = await push.serve(context);
    await signIn(page, user);
    const other = await browser.newContext({ timezoneId: "Pacific/Kiritimati", baseURL: localStack().appUrl });
    const others = await push.serve(other);
    const otherPage = await other.newPage();
    await signIn(otherPage, user);

    // The next minute but one: long enough to set it on both.
    const toldAt = Date.now() + 100_000;
    const { day, time } = wall(toldAt, "Pacific/Kiritimati");
    await make(page, "오늘 낼 것", day);
    await make(page, "지난 것", dayBefore(day));
    await make(page, "내일 것", new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10));
    await make(page, "날짜 없는 것");

    await turnOn(otherPage, time);
    await turnOn(page, time);
    expect(await isSubscribed(otherPage)).toBe(true);
    await logOut(otherPage);
    expect(await isSubscribed(otherPage)).toBe(false);

    await expect.poll(() => mine.count, { timeout: 130_000 }).toBe(1);
    const [text] = await mine.pushed();
    expect(JSON.parse(text)).toEqual({ title: "오늘 마감 1개 · 지난 기한 1개", body: "오늘 낼 것\n지난 것" });

    await untilInstalled(page);
    await deliver(page, text);
    await expect
      .poll(() => noticesOf(page))
      .toEqual([{ title: "오늘 마감 1개 · 지난 기한 1개", body: "오늘 낼 것\n지난 것" }]);
    expect(await pressNotice(page)).toEqual([]);
    await expect(page).toHaveURL(/\/tasks$/u);
    await expect(row(page, "오늘 낼 것")).toBeVisible();
    await expect(row(page, "지난 것")).toBeVisible();
    await expect(row(page, "내일 것")).toHaveCount(0);
    await expect(row(page, "날짜 없는 것")).toHaveCount(0);
    expect(await noticesOf(page)).toEqual([]);

    expect(mine.count).toBe(1);
    expect(others.count).toBe(0);
    await other.close();
  });
});

test("앱이 답하지 않으면 누른 알림이 그 태스크를 새 창으로 연다", async ({ push, context, page, user }) => {
  await push.serve(context);
  await signIn(page, user);
  await untilInstalled(page);
  await make(page, "지난 것", "2020-01-01");
  await make(page, "먼 것", "2099-01-01");
  await deliver(page, "읽을 수 없는 것");
  await expect.poll(() => noticesOf(page)).toEqual([{ title: "마감이 온 태스크가 있습니다", body: "" }]);
  // A page asleep hears nothing.
  await page.evaluate(() =>
    navigator.serviceWorker.addEventListener("message", (event) => event.stopImmediatePropagation(), { capture: true }),
  );
  await page.evaluate(() => {
    MessagePort.prototype.postMessage = () => {};
  });
  const [opened] = await pressNotice(page);
  expect(opened).toBe("/tasks?due=byToday");
  await page.goto(opened);
  await expect(row(page, "지난 것")).toBeVisible();
  await expect(row(page, "먼 것")).toHaveCount(0);
  await expect(page).toHaveURL(/\/tasks$/u);
});

test("시각이 있는 태스크는 그 시각에 오고, 누르면 그 태스크가 열린다", async ({ push, context, page, user }) => {
  test.setTimeout(240_000);
  const mine = await push.serve(context);
  await signIn(page, user);
  await turnOn(page);
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const { day, time } = wall(Date.now() + 90_000, timeZone);
  const taskId = await make(page, "치과", day, time);
  await make(page, "다른 것", day);
  const done = await make(page, "끝낸 것", day, time);
  await ask(page, "mutation", "tasks:updateStatus", { taskId: done, status: "done" });

  await expect.poll(() => mine.count, { timeout: 120_000 }).toBe(1);
  const [text] = await mine.pushed();
  const tag = `due-${day}${time}`.replace(/(?<=\d)\D/gu, "");
  expect(JSON.parse(text)).toEqual({ title: `${time} 마감 1개`, body: "치과", tag, taskId });

  await untilInstalled(page);
  await deliver(page, JSON.stringify({ title: "오늘 마감 2개", body: "" }));
  await deliver(page, text);
  // Neither takes the place of the other.
  await expect.poll(() => noticesOf(page)).toHaveLength(2);
  expect(await pressNotice(page)).toEqual([]);
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}$`, "u"));

  // A page from before this says only that it is there, and knows only the list.
  await page.goto("/settings");
  // It hears the worker once it is up.
  await isOn(page);
  await page.evaluate(() => {
    const { postMessage } = MessagePort.prototype;
    MessagePort.prototype.postMessage = function (this: MessagePort) {
      postMessage.call(this, true);
    };
  });
  await deliver(page, text);
  await expect.poll(() => noticesOf(page)).toHaveLength(1);
  expect(await pressNotice(page)).toEqual([]);
  await expect(page).toHaveURL(/\/tasks$/u);
  await expect(row(page, "치과")).toBeVisible();

  await page.evaluate(() => {
    MessagePort.prototype.postMessage = () => {};
  });
  await deliver(page, text);
  await expect.poll(() => noticesOf(page)).toHaveLength(1);
  expect(await pressNotice(page)).toEqual([`/tasks/${taskId}`]);
});

test("끄고 켜고 바꾼 것이 다시 열어도 남고, 끊긴 채 로그아웃해도 구독이 지워진다", async ({
  push,
  context,
  network,
  page,
  user,
}) => {
  await push.serve(context);
  await signIn(page, user);
  await turnOn(page, "07:30");
  await choice(page, "개수만").click();
  await expect(choice(page, "개수만")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await isOn(page);
  await expect(section(page).getByLabel("시각")).toHaveValue("07:30");
  await expect(choice(page, "개수만")).toHaveAttribute("aria-pressed", "true");
  await choice(page, "끔").click();
  await expect(choice(page, "끔")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => isSubscribed(page)).toBe(false);

  await turnOn(page);
  await network.cutBackend();
  await logOut(page, async () => {
    await page.getByRole("button", { name: "계정 메뉴" }).click();
    await page.getByRole("menuitem", { name: "로그아웃" }).click();
    if (await unsentDialog(page).isVisible()) {
      await page.getByRole("button", { name: /로그아웃/u }).click();
    }
  });
  expect(await isSubscribed(page)).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem("zk-note.due-reminder"))).toBeNull();
});

test("서버가 로그인을 거절해 로그인 화면이 뜨면 구독을 지우고, 다시 로그인하면 저절로 켠다", async ({
  push,
  context,
  page,
  user,
}) => {
  await push.serve(context);
  await signIn(page, user);
  await turnOn(page, "07:30");
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("__convexAuth")) {
        localStorage.removeItem(key);
      }
    }
  });
  await page.reload();
  await expect(loginButton(page)).toBeVisible();
  await expect.poll(() => isSubscribed(page)).toBe(false);
  await signIn(page, user);
  await expect.poll(() => isSubscribed(page)).toBe(true);
  await page.goto("/settings");
  await isOn(page);
  await expect(section(page).getByLabel("시각")).toHaveValue("07:30");
});

test("크롬에서 켠 알림이 안드로이드 앱에서 꺼지면 다시 켜라고 하고, 누르면 켜진다. 브라우저에서는 말하지 않는다", async ({
  push,
  context,
  page,
  user,
}) => {
  await push.serve(context);
  await signIn(page, user);
  await untilInstalled(page);
  await turnOn(page);
  const offer = page.getByText("앱으로 옮기면서 알림이 꺼졌습니다.");
  // As Chrome does when the app is opened for the first time.
  const forget = () =>
    page.evaluate(() => {
      localStorage.removeItem("test.permission");
      localStorage.removeItem("test.subscribed-with");
    });
  await forget();
  await page.reload();
  await isOn(page);
  await expect(section(page).getByRole("alert")).toBeVisible();
  await expect(offer).toHaveCount(0);

  await AndroidApp.of(context);
  await page.reload();
  await offer.getByRole("button", { name: "다시 켜기" }).click();
  await expect(offer).toHaveCount(0);
  await isOn(page);
  expect(await isSubscribed(page)).toBe(true);

  await forget();
  await page.reload();
  await offer.getByRole("button", { name: "그대로 두기" }).click();
  await expect(offer).toHaveCount(0);
  await expect(choice(page, "끔")).toHaveAttribute("aria-pressed", "true");
});

test("막은 브라우저와 지원하지 않는 브라우저에서는 까닭을 알린다", async ({ push: _, page, user }) => {
  await signIn(page, user);
  // Playwright's browser denies what was not granted.
  await page.goto("/settings");
  await expect(section(page).getByRole("alert")).toContainText("막고 있습니다");
  await page.addInitScript(() => void Reflect.deleteProperty(globalThis.window, "PushManager"));
  await page.reload();
  await expect(section(page).getByText("지원하지 않습니다")).toBeVisible();
  await expect(choice(page, "켬")).toBeDisabled();
});

test.describe("휴대폰과 폴드에서", () => {
  test.use({ hasTouch: true, isMobile: true });

  // biome-ignore lint/suspicious/useExpect: `expectNoFaults` does the expecting.
  test("설정이 넘치지 않고 누를 만하다", async ({ push, context, page, user }) => {
    await push.serve(context);
    await signIn(page, user);
    await turnOn(page);
    await expectNoFaults(page, "마감 알림 설정");
  });
});

test("데스크톱 앱은 창을 닫아 둔 채 스스로 한 번 알리고, 알림을 누르면 그 태스크를 연다", async ({ context, page, user }) => {
  const desktop = await Desktop.of(context, { isMac: true });
  await page.clock.install();
  await signIn(page, user);
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const { day, time } = wall((await page.evaluate(() => Date.now())) + 180_000, timeZone);
  await make(page, "오늘 낼 것", day);
  await make(page, "먼 것", "2099-01-01");
  await turnOn(page, time);
  // The app asks the server what is due only once the session is accepted, which is when this unlocks.
  await expect(page.getByRole("textbox", { name: "토큰 이름" })).toBeEnabled();
  expect(desktop.notices).toEqual([]);

  await page.clock.fastForward(200_000);
  await expect.poll(() => desktop.notices).toEqual([{ title: "오늘 마감 1개", body: "오늘 낼 것" }]);
  await page.clock.fastForward(600_000);
  await desktop.pressNotice();
  await expect(row(page, "오늘 낼 것")).toBeVisible();
  await expect(row(page, "먼 것")).toHaveCount(0);
  expect(desktop.notices).toHaveLength(1);

  // Pressed with the app closed, it opens the app.
  await page.close();
  await desktop.pressNotice();
  const next = await context.newPage();
  await next.goto("/");
  await expect(row(next, "오늘 낼 것")).toBeVisible();
  await expect(row(next, "먼 것")).toHaveCount(0);
});

test("데스크톱 앱은 시각이 있는 태스크를 그 시각에 알리고, 누르면 그 태스크를 연다", async ({ context, page, user }) => {
  const desktop = await Desktop.of(context, { isMac: true });
  await page.clock.install();
  await signIn(page, user);
  await turnOn(page);
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const { day, time } = wall((await page.evaluate(() => Date.now())) + 180_000, timeZone);
  const taskId = await make(page, "치과", day, time);
  await expect(page.getByRole("textbox", { name: "토큰 이름" })).toBeEnabled();
  // The app has seen it once it is in its own list.
  await page.goto("/tasks");
  await expect(row(page, "치과")).toBeVisible();
  await page.clock.fastForward(20_000);
  expect(desktop.notices).toEqual([]);

  await page.clock.fastForward(180_000);
  await expect.poll(() => desktop.notices).toMatchObject([{ title: `${time} 마감 1개`, body: "치과", taskId }]);
  await page.clock.fastForward(600_000);
  expect(desktop.notices).toHaveLength(1);
  await desktop.pressNotice();
  await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}$`, "u"));

  await page.close();
  await desktop.pressNotice();
  const next = await context.newPage();
  await next.goto("/");
  await expect(next).toHaveURL(new RegExp(`/tasks/${taskId}$`, "u"));
});

test("데스크톱 앱의 알림을 macOS 에서 막았으면 까닭을 알린다", async ({ context, page, user }) => {
  const desktop = await Desktop.of(context, { isMac: true });
  desktop.noticeAnswer = "denied";
  await signIn(page, user);
  await page.goto("/settings");
  await choice(page, "켬").click();
  await expect(section(page).getByRole("alert")).toContainText("시스템 설정");
  await expect(choice(page, "끔")).toHaveAttribute("aria-pressed", "true");
});
