/**
 * What was typed right before the page goes is there when it opens again
 * (zk-note#70). Where the backend is cut, nothing but this device can have
 * kept it.
 */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, finishWriting, holdNextWrite, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, openNewNote, untilNoteKept, untilWritable, withTask, write } from "./notes.ts";
import { letPass } from "./pause.ts";
import { show } from "./screen.ts";
import { signIn } from "./sign-in.ts";

/** Leaves the moment the editor has taken `last` in, sooner than the test itself could. */
async function leaveOnceTyped(page: Page, last: string, typing: () => Promise<void>): Promise<void> {
  const left = page.waitForEvent("domcontentloaded");
  await page.evaluate((text) => {
    addEventListener("input", () => {
      if (document.querySelector(".note-body")?.textContent?.includes(text)) {
        queueMicrotask(() => location.reload());
      }
    });
  }, last);
  // The last keys may find the page gone.
  await typing().catch(() => {});
  await left;
}

/** What a closing page kept that is not where the other drafts are yet. */
const keptInHaste = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("zk-note.draft")));

const fillLocalStorage = (page: Page) =>
  page.evaluate(() => {
    for (let size = 2 ** 22; size >= 1; size /= 2) {
      try {
        for (let i = 0; ; i++) {
          localStorage.setItem(`filler-${size}-${i}`, "x".repeat(size));
        }
      } catch {
        // A smaller one may still fit.
      }
    }
  });

const savedNote = async (page: Page) => ((await ask(page, "query", "notes:getBody")) as { doc: string }).doc;
const saveState = (page: Page, text: string) => page.getByRole("status").and(page.getByText(text, { exact: true }));
const saved = (page: Page) => saveState(page, "저장됨");
const taskTitles = async (page: Page) =>
  ((await ask(page, "query", "tasks:forNote")) as { title: string }[]).map(({ title }) => title);

test("체크박스에 친 글이 남는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "[ ] 장보기");
  await expect.poll(() => savedNote(page)).toContain("taskId");
  await expect(saved(page)).toBeVisible();
  await untilKept(page, "tasks:lookup", "장보기");
  await untilNoteKept(page, (await withTask(body(page)).getAttribute("data-task-id"))!);

  await network.cutBackend();
  await leaveOnceTyped(page, "우유", () => page.keyboard.type(", 우유"));
  await expect(body(page)).toHaveText("장보기, 우유");
});

test("체크박스에 조합하던 한글이 남는다", async ({ context, page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "[ ] 장보기 ");
  await expect.poll(() => savedNote(page)).toContain("taskId");
  await expect(saved(page)).toBeVisible();
  await untilKept(page, "tasks:lookup", "장보기");
  await untilNoteKept(page, (await withTask(body(page)).getAttribute("data-task-id"))!);

  await network.cutBackend();
  const ime = await context.newCDPSession(page);
  await leaveOnceTyped(page, "빵", async () => {
    for (const text of ["ㅃ", "빠", "빵"]) {
      await compose(ime, text);
    }
  });
  await expect(body(page)).toHaveText("장보기 빵");
});

test("새 태스크를 조회한 답이 오기 전에 끊겨도, 다시 열면 제목이 보이고 이어 쓸 수 있다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await untilNoteKept(page);
  network.holdAnswersOnceAsked("tasks:lookup");
  await write(page, "[ ] 장보기");
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await untilKept(page, "tasks:lookup", "장보기");

  await network.cutBackend();
  await page.reload();
  await expect(body(page)).toHaveText("장보기");
  await untilWritable(page);
  await body(page).getByText("장보기").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 목록");
  network.releaseAnswers();
  await network.restoreBackend();
  await expect
    .poll(async () => ((await ask(page, "query", "tasks:forNote")) as { title: string }[]).map(({ title }) => title))
    .toEqual(["장보기 목록"]);
});

test("다른 앱으로 바꿔도 조합하던 새 체크박스가 기기에 남고, 돌아와 이어 쓸 수 있다", async ({
  context,
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  await openNewNote(page);
  await network.cutBackend();
  await body(page).click();
  await page.keyboard.type("[ ] 장보기 ");
  const ime = await context.newCDPSession(page);
  await compose(ime, "빠");
  // Waiting for the syllable to end, however long that takes.
  await letPass(page, 600);
  expect(JSON.stringify(await drafts(page))).not.toContain("newTask");

  await show(page, "hidden");
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("장보기 빠");
  expect(JSON.stringify(await drafts(page))).toContain("newTask");
  await show(page, "visible");
  await compose(ime, "빵");
  await ime.send("Input.insertText", { text: "빵" });
  await page.keyboard.type(" 사기");
  await expect(body(page)).toHaveText("장보기 빵 사기");

  await network.restoreBackend();
  await expect(saved(page)).toBeVisible();
  expect(await taskTitles(page)).toEqual(["장보기 빵 사기"]);
});

test("체크박스의 제목이 서버에 저장되기 전에는 「저장됨」이라고 하지 않는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "[ ] 장보기");
  await expect.poll(() => savedNote(page)).toContain("taskId");
  await expect(saved(page)).toBeVisible();
  await untilKept(page, "tasks:lookup", "장보기");

  network.holdAnswers();
  await page.keyboard.type(" 목록");
  await expect.poll(() => network.mutations).toContain("taskEdits:apply");
  await expect(saveState(page, "저장 중…")).toBeVisible();
  network.releaseAnswers();
  await expect(saved(page)).toBeVisible();
  expect(await taskTitles(page)).toEqual(["장보기 목록"]);
});

test("새 태스크를 조회한 답이 오기 전에 이어 쓰고 떠나도 제목의 끝이 남는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  network.holdAnswersOnceAsked("tasks:lookup");
  await write(page, "[ ] 장보기");
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await page.keyboard.type(" 목록");
  // Longer than a pause in typing.
  await letPass(page, 600);

  await page.reload();
  network.releaseAnswers();
  await expect(body(page)).toHaveText("장보기 목록");
  await expect.poll(() => taskTitles(page)).toEqual(["장보기 목록"]);
});

test("기기가 글을 적는 중에 떠나도 마지막에 친 글이 남는다", async ({ page, user, network }) => {
  await signIn(page, user);
  await openNewNote(page);
  await untilNoteKept(page);
  await network.cutBackend();
  await holdNextWrite(page);
  await body(page).click();
  await leaveOnceTyped(page, "먼저 나중", () => page.keyboard.type("먼저 나중"));
  await expect(body(page)).toHaveText("먼저 나중");
});

for (const isLeftFirst of [false, true]) {
  test(`기기가 글을 적는 중에 ${isLeftFirst ? "다른 화면으로 가서 " : ""}탭을 닫아도 마지막에 친 글이 남고, 연결되면 올라간다`, async ({
    context,
    page,
    user,
    network,
  }) => {
    await signIn(page, user);
    await openNewNote(page);
    await untilNoteKept(page);
    const note = page.url();
    await network.cutBackend();
    await holdNextWrite(page);
    await body(page).click();
    await page.keyboard.type("먼저 나중");
    if (isLeftFirst) {
      await page.getByRole("link", { name: /^태스크/u }).click();
      await body(page).waitFor({ state: "detached" });
    }
    await page.close();

    const reopened = await context.newPage();
    await reopened.goto(note);
    await expect(body(reopened)).toHaveText("먼저 나중");
    await network.restoreBackend();
    await expect.poll(() => savedNote(reopened)).toContain("먼저 나중");
  });
}

test("보낸 글보다 옛 글로 열려 서버의 새 글을 덮지 않는다", async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await expect(saved(page)).toBeVisible();

  await holdNextWrite(page);
  await body(page).click();
  await leaveOnceTyped(page, "먼저 나중", () => page.keyboard.type("먼저 나중"));
  await expect.poll(() => savedNote(page)).toContain("먼저 나중");
  await expect(body(page)).toHaveText("먼저 나중");
  await write(page, " 이어서");
  await expect.poll(() => savedNote(page)).toContain("먼저 나중 이어서");
});

test("닫힌 탭이 떠나며 남긴 글을 다른 탭이 이어받고, 옛 글로 덮지 않는다", async ({ context, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await write(page, "처음");
  await expect.poll(() => savedNote(page)).toContain("처음");
  const closing = await context.newPage();
  await closing.goto(page.url());
  await expect(body(closing)).toHaveText("처음");

  await holdNextWrite(closing);
  await write(closing, " 닫는 탭");
  await closing.close();
  await expect(body(page)).toHaveText("처음 닫는 탭");
  await write(page, " 남은 탭");
  await expect.poll(() => savedNote(page)).toContain("처음 닫는 탭 남은 탭");
  await expect.poll(() => keptInHaste(page)).toEqual([]);

  await page.reload();
  await expect(body(page)).toHaveText("처음 닫는 탭 남은 탭");
  await expect(page.getByText("충돌 사본")).toHaveCount(0);
});

for (const hasRoom of [true, false]) {
  test(`숨었다 돌아와 이어 쓴 글을 숨을 때의 기록이 덮지 않는다${hasRoom ? "" : ", 그 기록을 고쳐 적을 자리가 없어도"}`, async ({
    page,
    user,
    network,
  }) => {
    await signIn(page, user);
    await openNewNote(page);
    await untilNoteKept(page);
    await network.cutBackend();
    await holdNextWrite(page);
    await write(page, "숨기 전");
    await show(page, "hidden");
    expect(await keptInHaste(page)).toHaveLength(1);
    if (!hasRoom) {
      await fillLocalStorage(page);
    }

    await show(page, "visible");
    await write(page, " 돌아와서");
    await finishWriting(page);
    await expect.poll(() => keptInHaste(page)).toEqual([]);
    await page.reload();
    await expect(body(page)).toHaveText("숨기 전 돌아와서");
  });
}
