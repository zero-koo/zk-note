/** 적기: text shared from another app, and the shortcuts of the installed app's icon (ADR-0056, zk-note#194). */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { allSent, untilKept } from "./device-cache.ts";
import { test as base } from "./fixtures.ts";
import { Host, untilInstalled } from "./host.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body, noteId, openNewNote, untilWritable, write } from "./notes.ts";
import { letPass } from "./pause.ts";
import { comeBackSignedIn, loginButton, logOut, signIn } from "./sign-in.ts";

const test = base.extend<{ host: Host }>({
  host: async ({}, use) => {
    const host = await Host.start();
    await use(host);
    await host.stop();
  },
  baseURL: async ({ host }, use) => use(host.url),
});

/** What the browser reads to install the app. */
const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, "../public/manifest.webmanifest"), "utf8"));

const field = (page: Page) => page.getByLabel("적을 글");
const save = (page: Page) => page.getByRole("button", { name: "저장", exact: true }).click();
const lines = (page: Page) => body(page).locator("p");

/** As Android's Chrome does with what another app shares: a form sent to the app's address. */
async function share(page: Page, fields: { title?: string; text?: string; url?: string }): Promise<void> {
  await Promise.all([
    page.waitForURL("**/write"),
    page.evaluate(
      ([target, entries]) => {
        const form = document.createElement("form");
        form.method = target.method;
        form.action = target.action;
        for (const [name, value] of entries) {
          const input = document.createElement("textarea");
          input.name = name;
          input.value = value;
          form.append(input);
        }
        document.body.append(form);
        form.submit();
      },
      [manifest.share_target, Object.entries(fields)] as const,
    ),
  ]);
}

test.describe("로그인한 앱에서", () => {
  test.beforeEach(async ({ network: _, page, user }) => {
    await signIn(page, user);
    await untilInstalled(page);
  });

  test("공유한 글이 적기에 채워지고, 저장해야 오늘 노트에 들어간다. 서버의 접속 기록에는 없다", async ({ host, page }) => {
    await write(page, "아침 회의");
    await allSent(page);
    const today = noteId(page);
    await share(page, { title: "기사 제목", text: "https://example.com/secret" });
    await expect(field(page)).toHaveValue("기사 제목\nhttps://example.com/secret");
    // Read before it is saved: no keyboard comes up over it.
    await expect(field(page)).not.toBeFocused();
    await letPass(page, 1000);
    expect(JSON.stringify(await ask(page, "query", "notes:getBody", { noteId: today }))).not.toContain("기사");

    await save(page);
    await expect(lines(page)).toHaveText(["아침 회의", "기사 제목", "https://example.com/secret"]);
    await allSent(page);
    expect(JSON.stringify(await ask(page, "query", "notes:getBody", { noteId: today }))).toContain("기사 제목");
    expect(host.log.filter((line) => line.startsWith("POST") || line.includes("secret"))).toEqual([]);
    await page.goto("/write");
    await expect(field(page)).toHaveValue("");
  });

  test("태스크로 고르면 첫 줄이 제목이고, 고른 곳을 다음에도 쓴다", async ({ page }) => {
    await share(page, { text: "내일 장보기\n우유" });
    await page.getByRole("button", { name: "태스크", exact: true }).click();
    await expect(page.getByRole("button", { name: /기한으로 쓰지 않기/u })).toBeVisible();
    await save(page);
    await expect(page).toHaveURL(/\/tasks$/u);
    await expect(page.getByRole("link", { name: /장보기/u }).first()).toBeVisible();
    await page.goto("/write");
    await expect(page.getByRole("button", { name: "태스크", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("끊긴 채 공유하고 저장해도, 다시 연결되면 들어간다", async ({ page, network }) => {
    await write(page, "아침 회의");
    await allSent(page);
    const today = noteId(page);
    await network.goOffline();
    await share(page, { text: "비행기에서 본 글" });
    await expect(field(page)).toHaveValue("비행기에서 본 글");
    await save(page);
    await expect(body(page)).toContainText("비행기에서 본 글");
    await network.goOnline();
    await expect
      .poll(async () => JSON.stringify(await ask(page, "query", "notes:getBody", { noteId: today })))
      .toContain("비행기에서 본 글");
    await expect(lines(page)).toHaveText(["아침 회의", "비행기에서 본 글"]);
  });

  test("저장하지 않은 글은 남아 있다가 다음에 공유한 글이 그 뒤에 온다. 비운 것은 되돌린다", async ({ page }) => {
    await share(page, { text: "첫째" });
    await expect(field(page)).toHaveValue("첫째");
    await page.goto("/tasks");
    await share(page, { text: "둘째" });
    await expect(field(page)).toHaveValue("첫째\n\n둘째");
    await page.getByRole("button", { name: "비우기" }).click();
    await expect(field(page)).toHaveValue("");
    await page.getByRole("button", { name: "되돌리기" }).click();
    await expect(field(page)).toHaveValue("첫째\n\n둘째");
  });

  test("HTML 과 스크립트는 글자 그대로 들어간다", async ({ page }) => {
    const text = `<img src=x onerror="window.isRun=1"><script>window.isRun=1</script>\n[a](javascript:window.isRun=1)`;
    await share(page, { text });
    await expect(field(page)).toHaveValue(text);
    await save(page);
    await expect(lines(page)).toHaveText([...text.split("\n"), ""]);
    await expect(body(page).locator("img, script, a")).toHaveCount(0);
    expect(await page.evaluate(() => "isRun" in globalThis.window)).toBe(false);
  });

  test("긴 글도 들어가고, 노트에 다 들지 않을 글은 나누라고 한다", async ({ page }) => {
    const text = Array.from({ length: 1500 }, (_, i) => `${i}번째 줄 ${"가나다라 ".repeat(8)}`.trim()).join("\n");
    await share(page, { text });
    await save(page);
    await expect(lines(page).filter({ hasText: "번째 줄" })).toHaveCount(1500);
    await allSent(page);
    const { doc } = (await ask(page, "query", "notes:getBody")) as { doc: string };
    expect(doc).toContain("1499번째 줄");

    await share(page, { text: "가".repeat(300_000) });
    await save(page);
    await expect(page.getByRole("alert")).toContainText("글이 너무 깁니다");
    expect((await field(page).inputValue()).length).toBe(300_000);
  });

  test("탭이 여럿이어도 한 번만 들어간다", async ({ context, page }) => {
    const other = await context.newPage();
    await other.goto("/tasks");
    await expect(other.getByLabel("새 태스크")).toBeEnabled();
    await share(page, { text: "우유" });
    await save(page);
    await other.reload();
    await expect(lines(page).filter({ hasText: "우유" })).toHaveCount(1);
    await allSent(page);
    await other.goto("/daily");
    await expect(lines(other).filter({ hasText: "우유" })).toHaveCount(1);
  });

  test("적기가 두 탭에 열려 있어도, 한쪽에 공유한 글을 다른 쪽이 덮거나 두 번 넣지 않는다", async ({ context, page }) => {
    await share(page, { text: "첫째" });
    await expect(field(page)).toHaveValue("첫째");
    const other = await context.newPage();
    await other.goto("/tasks");
    await share(other, { text: "둘째" });
    await expect(field(page)).toHaveValue("첫째\n\n둘째");
    await save(page);
    await expect(lines(page).filter({ hasText: "둘째" })).toHaveCount(1);
    await expect(field(other)).toHaveValue("");
  });

  test("비웠다가 되돌려도 기한으로 쓰지 않기로 한 말은 그대로다", async ({ page }) => {
    await page.goto("/write?to=task");
    await field(page).fill("내일 장보기");
    const chip = page.getByRole("button", { name: /기한으로 쓰지 않기/u });
    await chip.click();
    await page.getByRole("button", { name: "비우기" }).click();
    await page.getByRole("button", { name: "되돌리기" }).click();
    await expect(field(page)).toHaveValue("내일 장보기");
    await expect(chip).toHaveCount(0);
  });

  test("세션이 끝난 줄 모르고 연 앱에 공유한 글도, 다시 로그인하면 적기에 있다", async ({ network, page, user }) => {
    await untilKept(page, "auth:currentUser", user.name);
    await ask(page, "action", "auth:signOut", {});
    network.expireNextTokens(1);
    await share(page, { text: "세션이 끝난 뒤" });
    await expect(loginButton(page)).toBeVisible();
    await expect(page.getByText("공유한 글을 이 기기에 두었습니다.")).toBeVisible();
    await comeBackSignedIn(page, user);
    await expect(field(page)).toHaveValue("세션이 끝난 뒤");
  });

  test("로그아웃하면 저장하지 않은 글은 다음 사용자에게 보이지 않는다", async ({ page }) => {
    await share(page, { text: "비밀" });
    await expect(field(page)).toHaveValue("비밀");
    await logOut(page);
    await signIn(page, { id: crypto.randomUUID(), name: "밥" });
    await page.goto("/write");
    await expect(field(page)).toHaveValue("");
  });

  test("길게 누르기의 셋은 켜져 있던 앱과 꺼져 있던 앱에서 모두 된다", async ({ context, page }) => {
    const [note, task, daily] = manifest.shortcuts.map(({ url }: { url: string }) => url);
    const today = noteId(page);
    await openNewNote(page);
    const opened = await context.newPage();
    for (const app of [page, opened]) {
      await app.goto(note);
      await expect(app).toHaveURL(/\/notes\/(?!local-)/u);
      await untilWritable(app);
      await expect(body(app)).toHaveText("");
      const made = app.url();
      await app.reload();
      await untilWritable(app);
      expect(app.url()).toBe(made);

      await app.goto(task);
      await expect(app.getByRole("button", { name: "태스크", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(field(app)).toBeFocused();

      await app.goto(daily);
      await expect(app).toHaveURL(new RegExp(`/notes/${today}$`, "u"));
    }
    // Today's, the one made in the app, and one for each time 「새 노트」 was chosen.
    await expect.poll(async () => ((await ask(page, "query", "notes:list", {})) as object[]).length).toBe(4);
  });
});

test("로그인하기 전에 공유한 글은 로그인하면 적기에 있다", async ({ network: _, page, user }) => {
  await page.goto("/");
  await expect(loginButton(page)).toBeVisible();
  await untilInstalled(page);
  await share(page, { text: "로그인 전에 본 글" });
  await expect(page.getByText("공유한 글을 이 기기에 두었습니다.")).toBeVisible();
  await comeBackSignedIn(page, user);
  await expect(page).toHaveURL(/\/write$/u);
  await expect(field(page)).toHaveValue("로그인 전에 본 글");
});

test.describe("서비스 워커가 없을 때", () => {
  test.use({ serviceWorkers: "block" });

  test("공유한 글이 서버를 거쳐 이 기기에 남고, 주소에는 없다", async ({ host, network: _, page, user }) => {
    await signIn(page, user);
    const text = "</script><script>window.isRun=1</script>secret";
    await share(page, { text });
    await expect(field(page)).toHaveValue(text);
    expect(await page.evaluate(() => "isRun" in globalThis.window)).toBe(false);
    expect(host.log.filter((line) => line.startsWith("POST"))).toEqual(["POST /api/share"]);
    expect(host.log.filter((line) => line.includes("secret"))).toEqual([]);
  });
});

test.describe("휴대폰에서", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1194, height: 834 } });

  test("적기가 화면을 넘치지 않고, 누를 것이 작지 않다", async ({ network: _, page, user }) => {
    await signIn(page, user);
    await page.goto("/write?to=task");
    await field(page).fill("내일 오후 3시 회의 준비\n자료 모으기");
    await expect(page.getByRole("button", { name: /기한으로 쓰지 않기/u })).toBeVisible();
    await expectNoFaults(page, "적기");
  });
});
