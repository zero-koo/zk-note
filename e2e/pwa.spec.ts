/** The app as installed (ADR-0031): it opens with no network at all, and moves to a new version when told to. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, kept, untilKept } from "./device-cache.ts";
import { test as base } from "./fixtures.ts";
import { Host, untilInstalled } from "./host.ts";
import { localStack } from "./local-stack.ts";
import { ask, body, noteId, onAnotherDevice, openNewNote, untilWritable, write } from "./notes.ts";
import { accountRow, loginButton, signIn } from "./sign-in.ts";

const test = base.extend<{ host: Host }>({
  host: async ({}, use) => {
    const host = await Host.start();
    await use(host);
    await host.stop();
  },
  baseURL: async ({ host }, use) => use(host.url),
});

const prompt = (page: Page) => page.getByTestId("update-prompt");
const saved = (page: Page) => expect(page.getByRole("status").and(page.getByText("저장됨", { exact: true }))).toBeVisible();
const versionOf = (page: Page) =>
  page.evaluate(
    () =>
      /~(?<version>\w+)\.js$/u.exec(document.querySelector<HTMLLinkElement>("link[rel=modulepreload]")!.href)?.groups
        ?.version,
  );

/** Coming back to the app is when it looks for a new version. */
const comeBack = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));

/**
 * Waits, on a blank `page` with every window of the app closed, for the browser to let the waiting version in. Opening
 * the app sooner, as the browser stops the old worker, now and then got no answer at all: no worker saw the request.
 */
async function untilSwitched(page: Page, host: Host): Promise<void> {
  const versions = new Map<string, string>();
  const browser = await page.context().newCDPSession(page);
  browser.on("ServiceWorker.workerVersionUpdated", (event) => {
    for (const { versionId, scriptURL, status } of event.versions) {
      if (scriptURL.startsWith(host.url)) {
        versions.set(versionId, status);
      }
    }
  });
  await browser.send("ServiceWorker.enable");
  await expect.poll(() => [...versions.values()].filter((status) => status !== "redundant")).toEqual(["activated"]);
  await browser.detach();
}

/** The whole of the version deployed last is on this device, and waits. */
const untilWaiting = (page: Page, host: Host) =>
  expect
    .poll(async () => {
      const worker = await (await fetch(`${host.url}/sw.js`)).text();
      const { version } = /version: ?"(?<version>\w+)"/u.exec(worker)!.groups!;
      return page.evaluate(async (cache) => {
        const registration = await navigator.serviceWorker.getRegistration();
        const isWaiting = registration?.waiting?.state === "installed" && registration.installing === null;
        return isWaiting && (await caches.match("/", { cacheName: cache })) !== undefined;
      }, `zk-note-shell-${version}`);
    })
    .toBe(true);

/** The page has asked the version that waits which it is, and had its answer: this asks the same after it. */
const untilAsked = (page: Page) =>
  page.evaluate(async () => {
    const { waiting } = await navigator.serviceWorker.ready;
    const { port1, port2 } = new MessageChannel();
    const answered = new Promise((answer) => {
      port1.onmessage = answer;
    });
    waiting!.postMessage("which-version", [port2]);
    await answered;
    await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
  });

/** Marks the page, so that a reload shows. */
const mark = (page: Page) => page.evaluate(() => void Object.assign(globalThis.window, { isSamePage: true }));
const isSamePage = (page: Page) => page.evaluate(() => "isSamePage" in globalThis.window);

test.describe("네트워크가 전혀 없을 때", () => {
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
  });

  test("앱을 새로 켜서 노트를 고치고, 다시 연결되면 저장된다", async ({ browser, context, page, user, network }) => {
    await openNewNote(page);
    await write(page, "연결된 동안 쓴 글");
    await saved(page);
    await untilKept(page, "notes:getBody", "연결된 동안 쓴 글");
    // An edit stays on disk a moment after it is answered.
    await expect.poll(() => drafts(page)).toEqual([]);
    const url = page.url();
    await page.close();
    await network.goOffline();

    const reopened = await context.newPage();
    await reopened.goto(url);
    await expect(body(reopened)).toHaveText("연결된 동안 쓴 글");
    await write(reopened, ", 비행기에서 쓴 글");
    await expect(reopened.getByText("이 기기에 저장됨 — 연결되면 보냅니다")).toBeVisible();
    await expect.poll(async () => JSON.stringify(await drafts(reopened))).toContain("비행기에서 쓴 글");
    await reopened.reload();
    await untilWritable(reopened);
    await expect(body(reopened)).toHaveText("연결된 동안 쓴 글, 비행기에서 쓴 글");

    await network.goOnline();
    await saved(reopened);
    const other = await onAnotherDevice(browser, user, reopened);
    await expect(body(other)).toHaveText("연결된 동안 쓴 글, 비행기에서 쓴 글");
  });

  test("태스크도 앱을 새로 켜서 고치고, 다시 연결되면 저장된다", async ({ context, page, network }) => {
    const taskId = await ask(page, "mutation", "tasks:create", { title: "장보기" });
    await page.goto(`/tasks/${taskId as string}`);
    const title = (opened: Page) => opened.getByLabel("태스크 제목");
    await expect(title(page)).toHaveValue("장보기");
    await untilKept(page, "tasks:get", "장보기");
    const url = page.url();
    await page.close();
    await network.goOffline();

    const reopened = await context.newPage();
    await reopened.goto(url);
    await title(reopened).fill("비행기에서 고친 제목");
    await title(reopened).press("Enter");
    await expect.poll(async () => JSON.stringify(await drafts(reopened))).toContain("비행기에서 고친 제목");
    await reopened.reload();
    await expect(title(reopened)).toHaveValue("비행기에서 고친 제목");

    await network.goOnline();
    await expect.poll(() => drafts(reopened)).toEqual([]);
    expect(await ask(reopened, "query", "tasks:get", { taskId })).toMatchObject({ task: { title: "비행기에서 고친 제목" } });
  });

  test("열어 보지 않은 화면과 글꼴도 있다", async ({ context, page, user, network }) => {
    await untilKept(page, "auth:currentUser", user.name);
    await page.close();
    await network.goOffline();
    const reopened = await context.newPage();
    await reopened.goto("/settings");
    await expect(reopened.getByRole("heading", { name: "설정" })).toBeVisible();
    await expect(accountRow(reopened)).toBeVisible();
    const info = reopened.getByRole("region", { name: "앱 정보" });
    await expect(info).toContainText(/버전\d+\.\d+\.\d+/u);
    await expect(info).toContainText(/빌드한 날짜\d{4}년 \d+월 \d+일/u);
    await expect(info).toContainText(/커밋[0-9a-f]{7}$/u);
    const loaded = await reopened.evaluate(async () => {
      const faces = await Promise.all(
        ["뷁", "a", "漢"].map((text) => document.fonts.load('15px "Pretendard Variable"', text)),
      );
      return faces.flat().map((face) => face.status);
    });
    expect(loaded.length).toBeGreaterThan(0);
    expect(new Set(loaded)).toEqual(new Set(["loaded"]));
  });
});

test("로그인하고 돌아오는 사이 워커가 자리를 잡아도, 새로 열지 않고 끊긴 채 열어 보지 않은 화면이 열린다", async ({
  context,
  host,
  network,
  page,
  user,
}) => {
  const letWorkerIn = host.hold("/sw.js");
  const letBack = host.hold("/auth/callback");
  const signedIn = signIn(page, user);
  await expect.poll(() => host.log.some((asked) => asked.startsWith("GET /auth/callback"))).toBe(true);
  letWorkerIn();
  await untilSwitched(await context.newPage(), host);
  letBack();
  await signedIn;
  await mark(page);
  await openNewNote(page);
  await write(page, "끊기 전에 쓴 글");
  await saved(page);
  await untilInstalled(page);

  await network.goOffline();
  await write(page, ", 끊긴 뒤에 쓴 글");
  await page.getByRole("link", { name: "캘린더" }).click();
  await expect(page.getByRole("button", { name: "다음 달" })).toBeVisible();
  await page.goBack();
  await expect(body(page)).toHaveText("끊기 전에 쓴 글, 끊긴 뒤에 쓴 글");
  expect(await isSamePage(page)).toBe(true);
});

test("서비스 워커는 로그인이 돌아오는 주소와 Convex 를 건드리지 않는다", async ({ host, network: _, page, user }) => {
  await page.goto("/");
  await expect(loginButton(page)).toBeVisible();
  await untilInstalled(page);
  const seen: { url: string; byWorker: boolean }[] = [];
  page.on("response", (response) => seen.push({ url: response.url(), byWorker: response.fromServiceWorker() }));
  host.requests = [];
  await signIn(page, user);

  const { convexUrl } = localStack();
  expect(seen.find(({ url }) => url === `${host.url}/`)?.byWorker).toBe(true);
  expect(seen.find(({ url }) => url.includes("/auth/callback"))?.byWorker).toBe(false);
  expect(host.requests).toContain("/auth/callback");
  const toConvex = seen.filter(({ url }) => url.startsWith(convexUrl));
  expect(toConvex.length).toBeGreaterThan(0);
  expect(toConvex.filter(({ byWorker }) => byWorker)).toEqual([]);
});

test.describe("새 버전이 배포되면", () => {
  test("알리고, 누를 때만 다시 불러오며 쓰던 글이 남는다", async ({ host, network: _, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await openNewNote(page);
    await mark(page);
    await host.deploy("v2");
    await comeBack(page);
    await expect(prompt(page)).toContainText("새 버전이 있습니다");

    // The old version goes on, with files the server no longer has.
    await page.getByRole("link", { name: "캘린더" }).click();
    await expect(page.getByRole("button", { name: "다음 달" })).toBeVisible();
    await page.goBack();
    await write(page, "누르기 직전에 쓴 글");
    expect(await isSamePage(page)).toBe(true);
    expect(await versionOf(page)).toBeUndefined();

    await Promise.all([
      page.waitForEvent("domcontentloaded"),
      prompt(page).getByRole("button", { name: "다시 불러오기" }).click(),
    ]);
    await untilWritable(page);
    await expect(body(page)).toHaveText("누르기 직전에 쓴 글");
    expect(await versionOf(page)).toBe("v2");
    await expect(prompt(page)).toHaveCount(0);
  });

  test("연결이 끊겨 보내지 못한 글이 있어도 사라진다고 하지 않고, 새 버전에 그 글이 남는다", async ({
    host,
    network,
    page,
    user,
  }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await openNewNote(page);
    for (const query of ['notes:get"', "notes:getBody"]) {
      await untilKept(page, query, noteId(page));
    }
    await host.deploy("v2");
    await comeBack(page);
    await expect(prompt(page)).toContainText("새 버전이 있습니다");
    await network.cutBackend();
    await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
    await write(page, "끊긴 동안 쓴 글");
    await expect.poll(() => drafts(page)).toHaveLength(1);

    await prompt(page).getByRole("button", { name: "다시 불러오기" }).click();
    await expect.poll(() => versionOf(page).catch(() => undefined)).toBe("v2");
    await expect(body(page)).toHaveText("끊긴 동안 쓴 글");
    await network.restoreBackend();
    await expect
      .poll(async () => ((await ask(page, "query", "notes:getBody")) as { doc: string }).doc)
      .toContain("끊긴 동안");
  });

  test("미루면 다음에 켤 때 새 버전이다", async ({ host, context, network: _, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await host.deploy("v2");
    await comeBack(page);
    await prompt(page).getByRole("button", { name: "나중에" }).click();
    await expect(prompt(page)).toHaveCount(0);
    const reopened = await context.newPage();
    await page.close();
    await untilSwitched(reopened, host);
    await reopened.goto("/");
    expect(await versionOf(reopened)).toBe("v2");
  });

  test("다른 탭이 열려 있고 미뤘어도 다시 켜면 새 버전이고, 그 탭과 쓰다 만 댓글은 그대로다", async ({
    host,
    context,
    network: _,
    page,
    user,
  }) => {
    await signIn(page, user);
    await untilInstalled(page);
    const taskId = await ask(page, "mutation", "tasks:create", { title: "장보기" });
    const other = await context.newPage();
    await other.goto(`/tasks/${taskId as string}`);
    const comment = other.getByRole("textbox", { name: "댓글" });
    await comment.fill("쓰다 만 댓글");
    await mark(other);
    await host.deploy("v2");
    await comeBack(page);
    await prompt(page).getByRole("button", { name: "나중에" }).click();
    await untilWaiting(page, host);
    const reopened = await context.newPage();
    await page.close();
    await reopened.goto("/");
    await expect(accountRow(reopened)).toBeVisible();
    expect(await versionOf(reopened)).toBe("v2");

    expect(await isSamePage(other)).toBe(true);
    expect(await versionOf(other)).toBeUndefined();
    await expect(comment).toHaveValue("쓰다 만 댓글");
  });

  test("되돌린 배포 뒤에 다른 탭에서 새 버전으로 바꿔도, 옛 탭에서 열어 보지 않은 화면이 열린다", async ({
    host,
    context,
    network: _,
    page,
    user,
  }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await host.deploy("v2");
    await comeBack(page);
    await untilWaiting(page, host);
    const newer = await context.newPage();
    await newer.goto("/");
    await expect(accountRow(newer)).toBeVisible();
    expect(await versionOf(newer)).toBe("v2");
    host.deployFirst();
    await comeBack(newer);
    await untilWaiting(newer, host);
    await host.deploy("v3");
    await comeBack(newer);
    await untilWaiting(newer, host);
    await prompt(newer).getByRole("button", { name: "다시 불러오기" }).click();
    await expect.poll(() => versionOf(newer).catch(() => undefined)).toBe("v3");
    await page.getByRole("link", { name: "캘린더" }).click();
    await expect(page.getByRole("button", { name: "다음 달" })).toBeVisible();
  });

  test("기기의 시계가 앞서 있을 때 받은 버전보다 나중에 받은 버전이 열린다", async ({
    host,
    context,
    network: _,
    page,
    user,
  }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await page.evaluate(async () => {
      const [name] = (await caches.keys()).filter((cache) => cache.startsWith("zk-note-shell-"));
      const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
      await (await caches.open(name)).put("/__came-at", new Response(String(tomorrow)));
    });
    await host.deploy("v2");
    await comeBack(page);
    await untilWaiting(page, host);
    const reopened = await context.newPage();
    await reopened.goto("/");
    await expect(accountRow(reopened)).toBeVisible();
    expect(await versionOf(reopened)).toBe("v2");
  });

  test("다른 탭이 열린 채 네트워크 없이 켜면 하던 버전이 본 내용과 함께 열리고, 새 버전을 한 번 연 뒤에는 새 버전이다", async ({
    host,
    context,
    network,
    page,
    user,
  }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await openNewNote(page);
    await write(page, "배포 전에 쓴 글");
    await saved(page);
    await untilKept(page, "notes:getBody", "배포 전에 쓴 글");
    await untilKept(page, "auth:currentUser", user.name);
    await host.deploy("v2", { changesConvex: true });
    await comeBack(page);
    await untilWaiting(page, host);
    await network.goOffline();
    const reopened = await context.newPage();
    await reopened.goto(page.url());
    await expect(body(reopened)).toHaveText("배포 전에 쓴 글");
    expect(await versionOf(reopened)).toBeUndefined();

    await network.goOnline();
    await reopened.reload();
    await untilWritable(reopened);
    expect(await versionOf(reopened)).toBe("v2");
    // The tab still on the old version keeps results of its own.
    const keptByNew = async () => (await kept(reopened)).filter((row) => row.startsWith("v2")).join("\n");
    await expect.poll(keptByNew).toContain("배포 전에 쓴 글");
    await expect.poll(keptByNew).toContain("auth:currentUser");
    await network.goOffline();
    await reopened.reload();
    await expect(body(reopened)).toHaveText("배포 전에 쓴 글");
    expect(await versionOf(reopened)).toBe("v2");
  });

  test("두 버전 뒤처진 탭도 열어 보지 않은 화면이 열린다", async ({ host, context, network: _, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await mark(page);
    const newer = await context.newPage();
    for (const version of ["v2", "v3"]) {
      await host.deploy(version);
      await comeBack(page);
      await untilWaiting(page, host);
      await newer.goto("/");
      await expect(accountRow(newer)).toBeVisible();
      expect(await versionOf(newer)).toBe(version);
      await untilAsked(newer);
      await expect(prompt(newer)).toHaveCount(0);
      await expect(prompt(page)).toBeVisible();
    }
    await host.deploy("v4");
    await comeBack(page);
    await untilWaiting(page, host);
    await page.getByRole("link", { name: "캘린더" }).click();
    await expect(page.getByRole("button", { name: "다음 달" })).toBeVisible();
    expect(await isSamePage(page)).toBe(true);

    // They go once every window is closed.
    await newer.close();
    const reopened = await context.newPage();
    await page.close();
    await untilSwitched(reopened, host);
    await reopened.goto("/");
    expect(await versionOf(reopened)).toBe("v4");
    await expect.poll(() => reopened.evaluate(async () => (await caches.keys()).length)).toBe(2);
  });

  test("미룬 채 네트워크 없이 켜면 하던 버전이 본 내용과 함께 열리고, 연결되면 새 버전이다", async ({
    host,
    context,
    network,
    page,
    user,
  }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await openNewNote(page);
    await write(page, "미루기 전에 쓴 글");
    await saved(page);
    await untilKept(page, "notes:getBody", "미루기 전에 쓴 글");
    await untilKept(page, "auth:currentUser", user.name);
    const url = page.url();
    await host.deploy("v2", { changesConvex: true });
    await comeBack(page);
    await expect(prompt(page)).toBeVisible();
    await network.goOffline();
    const reopened = await context.newPage();
    await page.close();
    await untilSwitched(reopened, host);
    await reopened.goto(url);
    await expect(body(reopened)).toHaveText("미루기 전에 쓴 글");
    expect(await versionOf(reopened)).toBeUndefined();

    await network.goOnline();
    await reopened.reload();
    await expect(body(reopened)).toHaveText("미루기 전에 쓴 글");
    expect(await versionOf(reopened)).toBe("v2");
  });

  test("되돌린 배포를 받다가 실패해도 하던 버전이 네트워크 없이 열린다", async ({ host, network, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await untilKept(page, "auth:currentUser", user.name);
    await host.deploy("v2");
    await comeBack(page);
    await expect(prompt(page)).toBeVisible();
    host.deployFirst();
    host.lose(/^ProjectMenu/u);
    await comeBack(page);
    await expect.poll(() => host.requests).toContain("/sw.js");
    await expect
      .poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.installing === null))
      .toBe(true);
    await network.goOffline();
    await page.reload();
    await expect(accountRow(page)).toBeVisible();
    expect(await versionOf(page)).toBeUndefined();
  });

  test("다른 탭은 그대로 두고 알리며, 옛 화면이 계속 열린다", async ({ host, context, network: _, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
    const other = await context.newPage();
    await other.goto("/tasks");
    await expect(accountRow(other)).toBeVisible();
    await mark(other);
    await host.deploy("v2");
    await comeBack(page);
    await prompt(page).getByRole("button", { name: "다시 불러오기" }).click();
    await expect.poll(() => versionOf(page).catch(() => undefined)).toBe("v2");

    await expect(prompt(other)).toBeVisible();
    await other.getByRole("link", { name: "캘린더" }).click();
    await expect(other.getByRole("button", { name: "다음 달" })).toBeVisible();
    expect(await isSamePage(other)).toBe(true);
    await prompt(other).getByRole("button", { name: "다시 불러오기" }).click();
    await expect.poll(() => versionOf(other).catch(() => undefined)).toBe("v2");
  });

  test("파일이 빠진 배포는 받지 않고, 하던 버전이 네트워크 없이도 열린다", async ({ host, network, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await untilKept(page, "auth:currentUser", user.name);
    await host.deploy("v2");
    host.lose(/^ProjectMenu/u);
    await comeBack(page);
    await expect.poll(() => host.requests.some((path) => path.includes("ProjectMenu"))).toBe(true);
    await expect
      .poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.installing === null))
      .toBe(true);
    await expect(prompt(page)).toHaveCount(0);
    await network.goOffline();
    await page.reload();
    await expect(accountRow(page)).toBeVisible();
    expect(await versionOf(page)).toBeUndefined();
  });

  test("서비스 워커를 끈 배포는 기기에서 워커와 캐시를 지운다", async ({ host, network: _, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
    await host.deploy("v2");
    await host.turnServiceWorkerOff();
    await comeBack(page);
    await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([]);
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
    await page.reload();
    await expect(accountRow(page)).toBeVisible();
    expect(await versionOf(page)).toBe("v2");
    expect(host.requests).toContain(new URL(page.url()).pathname);
  });
});

test.describe("서비스 워커가 없는 브라우저에서 새 버전이 배포되면", () => {
  test.use({ serviceWorkers: "block" });

  test("옛 화면은 저절로 다시 불러오지 않고, 누르면 새 버전으로 열린다", async ({ host, network: _, page, user }) => {
    await signIn(page, user);
    await mark(page);
    await host.deploy("v2");
    await page.getByRole("link", { name: "캘린더" }).click();
    await expect(page.getByText("이 화면을 열지 못했습니다")).toBeVisible();
    expect(await isSamePage(page)).toBe(true);
    await page.getByRole("button", { name: "다시 불러오기" }).click();
    await expect(page.getByRole("button", { name: "다음 달" })).toBeVisible();
    expect(await versionOf(page)).toBe("v2");
  });
});

test("브라우저가 설치를 권하면 앱 안의 버튼이 그 창을 연다", async ({ network: _, page, user }) => {
  await signIn(page, user);
  const install = page.getByRole("button", { name: "앱 설치" });
  await expect(install).toHaveCount(0);
  await page.evaluate(() => {
    const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt: async () => {
        document.title = "설치 창";
        return { outcome: "accepted" };
      },
    });
    globalThis.dispatchEvent(event);
  });
  await install.click();
  await expect(page).toHaveTitle("설치 창");
  await expect(install).toHaveCount(0);
});
