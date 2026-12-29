/** What was written in the small window of the Android app goes into a 노트 or 태스크, once (ADR-0057, zk-note#196). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { localDate } from "../src/lib/local-date.ts";
import { AndroidApp, type AppCapture } from "./android-app.ts";
import { allSent } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, openNewNote, untilNoteKept, untilWritable } from "./notes.ts";
import { letPass } from "./pause.ts";
import { chooseLogout, comeBackSignedIn, loginButton, logOut, signIn, type User } from "./sign-in.ts";

const written = (text: string, more: Partial<AppCapture> = {}): AppCapture => ({
  ...{ id: crypto.randomUUID(), text, to: "daily", date: localDate(new Date()), at: Date.now() },
  ...more,
});
const lines = (page: Page) => body(page).locator("p");
const notice = (page: Page) => page.getByText(/작은 창에 적은 글 1개를 이 기기에 두었습니다/u);
const dialog = (page: Page) => page.getByRole("alertdialog", { name: "아직 노트에 넣지 못한 글이 있습니다" });
const titles = async (page: Page) =>
  ((await ask(page, "query", "tasks:list", {})) as { title: string }[]).map((t) => t.title);

async function withTodayInTrash(page: Page, user: User): Promise<void> {
  await signIn(page, user);
  const [{ _id: noteId }] = (await ask(page, "query", "dailyNotes:list", {})) as { _id: string }[];
  await openNewNote(page);
  await ask(page, "mutation", "notes:trash", { noteId });
  await expect(page.locator(`a[href$="${noteId}"]`)).toHaveCount(0);
}

test("앱에 남아 있던 글과 열려 있을 때 적은 글이 글자 그대로 들어가고, 앱은 받았다는 답을 듣는다", async ({
  context,
  page,
  user,
}) => {
  const app = await AndroidApp.of(context);
  app.waiting = [
    written('<b>굵게</b> **별표**\n<img src=x onerror="document.title=1">'),
    written("내일 장보기\n우유", { to: "task" }),
  ];
  await signIn(page, user);
  await expect(lines(page)).toHaveText(["<b>굵게</b> **별표**", '<img src=x onerror="document.title=1">', ""]);
  await expect.poll(() => app.waiting).toEqual([]);

  await app.save(page, written("바로 들어간다", { userId: app.openedFor[0] }));
  await expect(lines(page)).toHaveText(["<b>굵게</b> **별표**", /^<img/u, "바로 들어간다", ""]);
  await expect.poll(() => app.waiting).toEqual([]);
  await allSent(page);
  const tomorrow = localDate(new Date(Date.now() + 86_400_000));
  expect(await ask(page, "query", "tasks:list", {})).toMatchObject([{ title: "장보기", dueDate: tomorrow }]);
});

test("답을 듣지 못한 앱이 다시 건네도 두 번 들어가지 않는다", async ({ context, page, user }) => {
  const app = await AndroidApp.of(context);
  app.isDeaf = true;
  app.waiting = [written("한 번만"), written("장보기", { to: "task" })];
  await signIn(page, user);
  await expect(lines(page)).toHaveText(["한 번만", ""]);
  await expect.poll(() => titles(page)).toEqual(["장보기"]);
  await allSent(page);

  app.isDeaf = false;
  await page.reload();
  await expect.poll(() => app.waiting).toEqual([]);
  await untilWritable(page);
  await letPass(page, 500);
  await expect(lines(page)).toHaveText(["한 번만", ""]);
  expect(await titles(page)).toEqual(["장보기"]);
});

test("끊긴 채 받은 글은 이 기기에 남고, 이어지면 서버에 한 번 들어간다", async ({ context, network, page, user }) => {
  const app = await AndroidApp.of(context);
  await signIn(page, user);
  await untilWritable(page);
  await untilNoteKept(page);
  await network.cutBackend();
  await app.save(page, written("끊긴 때"));
  await expect(lines(page)).toHaveText(["끊긴 때", ""]);
  await expect.poll(() => app.waiting).toEqual([]);
  await page.reload();
  await expect(lines(page)).toHaveText(["끊긴 때", ""]);
  await network.restoreBackend();
  await allSent(page);
  await expect(lines(page)).toHaveText(["끊긴 때", ""]);
});

test("다른 앱의 말은 듣지 않는다", async ({ context, page, user }) => {
  const other = await AndroidApp.of(context, { site: "127.0.0.1.example.com" });
  other.waiting = [written("남의 앱")];
  await signIn(page, user);
  await untilWritable(page);
  await other.save(page, written("남의 앱"));
  await letPass(page, 500);
  expect(other.openedFor).toEqual([]);
  expect(other.waiting).toHaveLength(2);
  await expect(body(page)).not.toContainText("남의 앱");
});

test("다른 사용자의 글과 모양이 틀린 글은 받지 않고 앱에 둔다", async ({ context, page, user }) => {
  const app = await AndroidApp.of(context);
  await signIn(page, user);
  await untilWritable(page);
  const refused = [
    written("남의 글", { userId: "someone" }),
    written("틀린 날", { date: "2026-02-31" }),
    written("틀린 곳", { to: "elsewhere" }),
    written("틀린 id", { id: "../x" }),
    written("가".repeat(200_000)),
    { ...written(""), text: { toString: "글" } },
    null,
  ];
  for (const capture of refused) {
    await app.save(page, capture);
  }
  await app.save(page, written("맞는 글"));
  await expect(lines(page)).toHaveText(["맞는 글", ""]);
  await expect.poll(() => app.waiting).toHaveLength(refused.length);
});

test("넣지 못한 글은 로그아웃할 때 묻는다. 남기면 다른 사용자에게 가지 않고, 버리면 앱에서도 지운다", async ({
  context,
  page,
  user,
}) => {
  // As an older Chrome names it.
  const app = await AndroidApp.of(context, { site: "127.0.0.1/dev.zerokoo.zknote" });
  await withTodayInTrash(page, user);
  await app.save(page, written("우유", { userId: app.openedFor[0] }));
  await expect(notice(page)).toBeVisible();
  expect(app.waiting).toHaveLength(1);

  await chooseLogout(page);
  await expect(dialog(page).getByRole("listitem")).toContainText("우유");
  await logOut(page, () => dialog(page).getByRole("button", { name: "남겨 두고 로그아웃" }).click());
  await signIn(page, { id: crypto.randomUUID(), name: "밥" });
  await untilWritable(page);
  await letPass(page, 500);
  await expect(notice(page)).toHaveCount(0);
  await expect(body(page)).not.toContainText("우유");
  expect(app.waiting).toHaveLength(1);
  await logOut(page);

  await comeBackSignedIn(page, user);
  await expect(notice(page)).toBeVisible();
  await chooseLogout(page);
  await logOut(page, () => dialog(page).getByRole("button", { name: "버리고 로그아웃" }).click());
  await expect(loginButton(page)).toBeVisible();
  await expect.poll(() => app.waiting).toEqual([]);
});
