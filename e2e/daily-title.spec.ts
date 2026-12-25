/** A 데일리 노트 reads as a day wherever it is named, and stays its date underneath (DESIGN.md 「에디터 본문」). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { forgetKept, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask, body, deleteToday, noteId, openNewNote, untilWritable } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const title = (page: Page) => page.getByLabel("노트 제목");
const saved = (page: Page) => expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();

/** Today where the browser is: its date, and how that reads. */
const today = (page: Page) =>
  page.evaluate(() => {
    const now = new Date();
    const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    return { date, day: new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "long" }).format(now) };
  });

test("데일리 노트의 제목은 날짜와 요일로 보이고, 저장된 이름은 날짜 그대로다", async ({ page, user, network }) => {
  await signIn(page, user);
  const { date, day } = await today(page);
  await expect(title(page)).toHaveValue(day);
  const daily = page.url();
  await title(page).click();
  await page.keyboard.type("고침");
  await expect(title(page)).toHaveValue(day);
  await untilWritable(page);
  await body(page).click();
  await page.keyboard.type("[ ] 장보기");
  await expect(body(page).locator("li[data-task-id]")).toHaveCount(1);
  await saved(page);
  expect(await ask(page, "query", "notes:get")).toMatchObject({ title: date });

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "노트 메뉴" }).click();
  await page.getByRole("menuitem", { name: "마크다운으로 내보내기" }).click();
  expect((await download).suggestedFilename()).toBe(`${date}.md`);

  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type(`[[${date}`);
  await page.getByRole("option", { name: date, exact: true }).click();
  await expect(body(page).locator(".wiki-link")).toHaveText(date);
  await saved(page);

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "검색어" }).fill(date);
  await page.getByRole("option", { name: `${day} ${date}` }).click();
  await expect(page).toHaveURL(daily);

  await page.goto("/tasks");
  await expect(page.getByRole("link", { name: day }).and(page.getByRole("main").getByRole("link"))).toBeVisible();

  await page.goto(daily);
  await untilKept(page, "notes:get", date);
  await untilKept(page, "notes:getBody", "taskItem");
  await network.cutBackend();
  await page.reload();
  await expect(title(page)).toHaveValue(day);
  // Unlocked for writing offline, all but the title.
  await expect(body(page)).toHaveAttribute("contenteditable", "true");
  await expect(title(page)).toHaveJSProperty("readOnly", true);
});

test("올해가 아닌 데일리 노트의 제목에는 연도가 있다", async ({ page, user }) => {
  await signIn(page, user);
  await expect(title(page)).toBeVisible();
  const id = (await ask(page, "mutation", "dailyNotes:open", { date: "2024-02-29" })) as string;
  await page.goto(`/notes/${id}`);
  const day = "2024년 2월 29일 목요일";
  await expect(title(page)).toHaveValue(day);
  await expect(page.getByRole("navigation", { name: "위치" })).toContainText(day);

  await ask(page, "mutation", "notes:trash", { noteId: noteId(page) });
  await page.goto("/notes/trash");
  await expect(page.getByRole("list", { name: "휴지통" }).getByRole("link", { name: day })).toBeVisible();
});

test("서버가 데일리 노트의 id 를 답하기 전에도 머리글과 사이드바가 그날을 가리킨다 (zk-note#178)", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  const { day } = await today(page);
  await forgetKept(page);
  network.holdAnswersOnceAsked("dailyNotes:list");
  network.holdMutations();
  await page.goto("/daily");
  await expect(page).toHaveURL(/\/notes\/local-/u);
  network.releaseAnswers();
  // The list has the day by its real id, and the 노트 on screen goes by a local one.
  const row = page.getByRole("list", { name: "날짜별 데일리 노트" }).getByRole("link");
  await expect(row).toHaveCount(1);
  await expect(row).not.toHaveAttribute("href", /local-/u);
  const place = page.getByRole("navigation", { name: "위치" });
  await expect(place).toHaveText(`데일리 노트/${day}`);
  await expect(row).toHaveAttribute("aria-current", "page");

  network.releaseMutations();
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  await expect(place).toHaveText(`데일리 노트/${day}`);
  await expect(row).toHaveAttribute("aria-current", "page");
});

test("휴지통에 있는 날을 열면 서버가 그 노트의 id 를 답하기 전에도, 휴지통 목록이 오는 대로 머리글이 휴지통이다 (zk-note#181)", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  const { day } = await today(page);
  await ask(page, "mutation", "notes:trash", { noteId: noteId(page) });
  const place = page.getByRole("navigation", { name: "위치" });
  await expect(place).toHaveText(`휴지통/${day}`);
  await forgetKept(page);
  network.holdAnswersOnceAsked("notes:trashed");
  network.holdMutations();
  await page.goto("/daily");
  await expect(page).toHaveURL(/\/notes\/local-/u);

  network.releaseAnswers();
  await expect(place).toHaveText(`휴지통/${day}`);
  await expect(page).toHaveURL(/\/notes\/local-/u);
  await expect(page.getByRole("link", { name: "오늘", exact: true })).not.toHaveAttribute("aria-current", "page");
  // Nor is it among the days, and its screen says where it is (zk-note#183).
  await expect(page.getByRole("list", { name: "날짜별 데일리 노트" }).getByRole("link")).toHaveCount(0);
  await expect(page.getByText("휴지통에 있는 데일리 노트입니다")).toBeVisible();
  await expect(body(page)).toHaveAttribute("contenteditable", "false");

  network.releaseMutations();
  await expect(page.getByText("휴지통에 있는 데일리 노트입니다")).toBeVisible();
  await expect(place).toHaveText(`휴지통/${day}`);
});

test("휴지통 목록이 먼저 오면 「오늘」은 답을 기다리지 않고 그 노트를 연다 (zk-note#181)", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  const { day } = await today(page);
  const id = noteId(page);
  await ask(page, "mutation", "notes:trash", { noteId: id });
  await expect(page.getByText("휴지통에 있는 데일리 노트입니다")).toBeVisible();
  await forgetKept(page);
  network.holdMutations();
  // The second it would wait for the answer does not pass.
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1);
  await page.goto("/daily");
  await expect(page).toHaveURL(new RegExp(`/notes/${id}$`, "u"));
  await expect(page.getByRole("navigation", { name: "위치" })).toHaveText(`휴지통/${day}`);
  await expect(page.getByText("휴지통에 있는 데일리 노트입니다")).toBeVisible();
});

test("끊긴 채 만들고 휴지통에 넣은 데일리 노트는 머리글도 휴지통이다", async ({ page, user, network }) => {
  await signIn(page, user);
  const { day } = await today(page);
  await deleteToday(page);
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await network.cutBackend();
  await page.getByRole("link", { name: "오늘", exact: true }).click();
  await expect(page).toHaveURL(/\/notes\/local-/u);
  const place = page.getByRole("navigation", { name: "위치" });
  await expect(place).toHaveText(`데일리 노트/${day}`);
  await untilWritable(page);
  await page.getByRole("button", { name: "노트 메뉴" }).click();
  await page.getByRole("menuitem", { name: /휴지통/u }).click();
  await expect(place).toHaveText(`휴지통/${day}`);
  await expect(page.getByRole("link", { name: "오늘", exact: true })).not.toHaveAttribute("aria-current", "page");
});

test("휴지통에 있는 날을 서버가 id 를 답하기 전에 버렸다가 바로 복원하면 휴지통에서 나온다 (zk-note#182)", async ({
  page,
  user,
  network,
}) => {
  await signIn(page, user);
  const { day } = await today(page);
  const id = noteId(page);
  await ask(page, "mutation", "notes:trash", { noteId: id });
  const notice = page.getByText("휴지통에 있는 데일리 노트입니다");
  await expect(notice).toBeVisible();
  await forgetKept(page);
  network.holdAnswersOnceAsked("notes:trashed");
  network.holdMutations();
  await page.goto("/daily");
  await expect(page).toHaveURL(/\/notes\/local-/u);
  await page.getByRole("button", { name: "노트 메뉴" }).click();
  await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
  await page.getByRole("button", { name: "복원" }).click();
  await expect(notice).toHaveCount(0);

  network.releaseAnswers();
  const place = page.getByRole("navigation", { name: "위치" });
  const row = page.getByRole("list", { name: "날짜별 데일리 노트" }).getByRole("link");
  await expect(row).toHaveCount(1);
  await expect(place).toHaveText(`데일리 노트/${day}`);

  network.releaseMutations();
  await expect(page).toHaveURL(new RegExp(`/notes/${id}$`, "u"));
  await expect.poll(() => ask(page, "query", "dailyNotes:list", {})).toMatchObject([{ _id: id }]);
  await expect(notice).toHaveCount(0);
  await expect(place).toHaveText(`데일리 노트/${day}`);
  await expect(row).toHaveCount(1);
});

for (const isRestored of [false, true]) {
  test(`다른 기기가 휴지통에 넣은 것을 모르고 끊긴 채 쓴 날의 글은 연결되면 충돌 사본에 남고, 그날은 ${isRestored ? "복원하면 돌아온다" : "휴지통에 있다"} (zk-note#183)`, async ({
    page,
    user,
    network,
  }) => {
    await signIn(page, user);
    const { date, day } = await today(page);
    await deleteToday(page);
    await page.getByRole("link", { name: "캘린더", exact: true }).click();
    await network.cutBackend();
    await page.getByRole("link", { name: "오늘", exact: true }).click();
    await expect(page).toHaveURL(/\/notes\/local-/u);
    await untilWritable(page);
    await body(page).click();
    await page.keyboard.type("모르고 쓴 글");
    await expect(body(page)).toHaveText("모르고 쓴 글");
    const theirs = await ask(page, "mutation", "dailyNotes:open", { date });
    await ask(page, "mutation", "notes:trash", { noteId: theirs });

    network.holdMutations();
    await network.restoreBackend();
    await expect(page.getByText("휴지통에 있는 데일리 노트입니다")).toBeVisible();
    await expect(page.getByRole("list", { name: "날짜별 데일리 노트" }).getByRole("link")).toHaveCount(0);
    await expect(page).toHaveURL(/\/notes\/local-/u);
    if (isRestored) {
      await page.getByRole("button", { name: "복원" }).click();
    }
    await expect(body(page)).toHaveText(isRestored ? "모르고 쓴 글" : "");

    network.releaseMutations();
    await expect(page.getByText("이 기기에서 고친 내용은 충돌 사본으로 저장했습니다")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "위치" })).toHaveText(
      `${isRestored ? "데일리 노트" : "휴지통"}/${day}`,
    );
    await expect.poll(() => ask(page, "query", "dailyNotes:list", {})).toHaveLength(isRestored ? 1 : 0);
    await page
      .getByRole("list", { name: "노트 목록" })
      .getByRole("link", { name: new RegExp(date, "u") })
      .click();
    await expect(body(page)).toHaveText("모르고 쓴 글");
  });
}

test("답이 오기 전에도 휴지통 안내에서 그날을 복원한다 (zk-note#183)", async ({ page, user, network }) => {
  await signIn(page, user);
  const id = noteId(page);
  await ask(page, "mutation", "notes:trash", { noteId: id });
  const notice = page.getByText("휴지통에 있는 데일리 노트입니다");
  await expect(notice).toBeVisible();
  await forgetKept(page);
  network.holdAnswersOnceAsked("notes:trashed");
  network.holdMutations();
  await page.goto("/daily");
  await expect(page).toHaveURL(/\/notes\/local-/u);
  network.releaseAnswers();
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "복원" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("list", { name: "날짜별 데일리 노트" }).getByRole("link")).toHaveCount(1);

  network.releaseMutations();
  await expect(page).toHaveURL(new RegExp(`/notes/${id}$`, "u"));
  await expect.poll(() => ask(page, "query", "dailyNotes:list", {})).toMatchObject([{ _id: id }]);
  await expect(notice).toHaveCount(0);
});
