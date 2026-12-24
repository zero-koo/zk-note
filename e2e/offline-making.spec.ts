/**
 * What is made, moved and thrown away out of the server's reach (ADR-0026,
 * zk-note#20): it survives a restart, and arrives once, whole and still
 * tied together. As in `offline-notes.spec.ts`, only the backend is cut.
 */

import type { Page } from "@playwright/test";
import { drafts, untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import type { Network } from "./network";
import { ask, body, makeNote, noteId, onAnotherDevice, openNewNote, saveElsewhere, untilWritable, write } from "./notes";
import { chooseLogout, signIn, unsentDialog } from "./sign-in";

const title = (page: Page) => page.getByLabel("노트 제목");
const tree = (page: Page) => page.getByRole("list", { name: "노트와 폴더" });
const row = (page: Page, name: string) => tree(page).getByRole("listitem").filter({ hasText: name });
const checkboxes = (page: Page) => body(page).locator("li[data-task-id]");
const toCheck = (page: Page) => page.getByRole("list", { name: "확인할 것" });
const openToCheck = (page: Page) => page.getByRole("button", { name: /^확인할 것/ }).click();
const count = (network: Network, name: string) => network.mutations.filter((sent) => sent === name).length;
const cut = async (page: Page, network: Network) => {
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
};
/** After a long cut the app's next try to connect can be 16 seconds away or more. The browser hearing it is online brings it at once. */
const tryNow = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("online")));
const LOCAL_URL = /\/(notes|tasks)\/local-/;
const REAL_URL = /\/(notes|tasks)\/(?!local-|trash)./;

interface Tree {
  notes: { _id: string; title: string; folderId?: string }[];
}
interface Task {
  _id: string;
  title: string;
  linkedNoteId?: string;
  parentId?: string;
}
const servedNotes = async (page: Page) => ((await ask(page, "query", "tree:get", {})) as Tree).notes;
const servedTasks = async (page: Page) => (await ask(page, "query", "tasks:list", {})) as Task[];

async function choose(page: Page, name: string, item: string): Promise<void> {
  await row(page, name).hover();
  await row(page, name)
    .getByRole("button", { name: `${name} 메뉴` })
    .first()
    .click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** Another device makes the 데일리 노트 of `time`'s day and writes 「다른 기기의 글」 in it. */
async function writtenElsewhere(page: Page, time: number): Promise<void> {
  const date = new Date(time).toLocaleDateString("sv-SE");
  const day = (await ask(page, "mutation", "dailyNotes:open", { date })) as string;
  await saveElsewhere(page, day, {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "다른 기기의 글" }] }],
  });
}

/** Records what is on screen at every frame from now on. Returns what was seen, without repeats in a row. */
async function watchFrames(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen: string[] = [];
    const look = () => {
      const scroller = [...document.querySelectorAll("*")].filter((el) => el.scrollTop > 0).map((el) => el.scrollTop);
      const selection = getSelection();
      const caret = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
      // The line that says the server is gone goes away above it.
      const top = document.querySelector('[aria-label="노트 본문"]')?.getBoundingClientRect().top ?? 0;
      const now = JSON.stringify({
        title: document.querySelector<HTMLInputElement>('[aria-label="노트 제목"]')?.value,
        body: document.querySelector('[aria-label="노트 본문"]')?.textContent,
        states: [...document.querySelectorAll(".note-body li")].map((li) => li.className),
        focused: document.activeElement?.getAttribute("aria-label"),
        caret: caret && [Math.round(caret.x), Math.round(caret.y - top)],
        scroller,
        waits: document.querySelector("[data-loading]") !== null,
      });
      if (seen.at(-1) !== now) seen.push(now);
      requestAnimationFrame(look);
    };
    look();
    Object.assign(window, { seenFrames: seen });
  });
  return () => page.evaluate(() => (window as unknown as { seenFrames: string[] }).seenFrames);
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("새 노트와 체크박스가 껐다 켜도 남고, 연결되면 서로 이어진 채 한 번만 올라간다", async ({
  browser,
  page,
  user,
  network,
}) => {
  await cut(page, network);
  await makeNote(page);
  await expect(page).toHaveURL(LOCAL_URL);
  await title(page).fill("출장 준비");
  await write(page, "[ ] 짐 싸기");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("충전기");
  await expect(checkboxes(page)).toHaveCount(2);

  // At the very address it was made at.
  await page.reload();
  await expect(title(page)).toHaveValue("출장 준비");
  await expect(checkboxes(page)).toHaveCount(2);
  await expect(body(page)).toContainText("짐 싸기충전기");
  await expect(row(page, "출장 준비")).toBeVisible();

  await network.restoreBackend();
  await expect(page).toHaveURL(REAL_URL);
  await expect.poll(() => drafts(page)).toEqual([]);
  const [note, ...others] = (await servedNotes(page)).filter((note) => note.title === "출장 준비");
  expect(others).toEqual([]);
  expect(note._id).toBe(noteId(page));
  const tasks = await servedTasks(page);
  const [pack, charger] = ["짐 싸기", "충전기"].map((name) => tasks.filter((task) => task.title === name));
  expect(pack).toMatchObject([{ linkedNoteId: note._id }]);
  expect(charger).toMatchObject([{ linkedNoteId: note._id, parentId: pack[0]._id }]);
  expect(count(network, "notes:applyCreate")).toBe(1);
  expect(count(network, "taskEdits:applyCreate")).toBe(2);

  const other = await onAnotherDevice(browser, user, page);
  await expect(title(other)).toHaveValue("출장 준비");
  await expect(checkboxes(other)).toHaveCount(2);
  await expect(body(other)).toContainText("짐 싸기충전기");
});

test("진짜 id 를 받을 때 화면이 깜박이지 않고 커서와 스크롤이 그대로다", async ({ page, network }) => {
  await page.setViewportSize({ width: 1024, height: 500 });
  await cut(page, network);
  await makeNote(page);
  await write(page, "긴 글");
  for (let line = 0; line < 30; line++) await page.keyboard.press("Enter");
  await page.keyboard.type("[ ] 마지막 줄의 태스크");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(checkboxes(page)).toHaveCount(1);
  const local = page.url();
  // Off the very end, which moves by itself when the line that says the server is gone goes away.
  await page.locator("[data-scroll-restoration-id]").evaluate((screen) => screen.scrollBy(0, -80));
  const seen = await watchFrames(page);

  await network.restoreBackend();
  await expect(page).toHaveURL(REAL_URL);
  await expect.poll(() => drafts(page)).toEqual([]);
  await expect(checkboxes(page)).not.toHaveAttribute("data-task-id", /^local-/);
  expect(await seen()).toHaveLength(1);

  await page.keyboard.type("진짜 ");
  await expect(body(page)).toContainText("마지막 줄의 태진짜 스크");
  await page.goBack();
  await page.goForward();
  await expect(title(page)).toHaveValue("제목 없음");
  // An address kept from before still opens it.
  await page.goto(local);
  await expect(page).toHaveURL(REAL_URL);
  await expect(body(page)).toContainText("마지막 줄의 태진짜 스크");
});

test("만들기의 답을 받기 전에 꺼져도 두 번 만들지 않는다", async ({ page, network }) => {
  await cut(page, network);
  await makeNote(page);
  await title(page).fill("한 번만");
  await write(page, "[ ] 하나뿐인 일");
  await expect(checkboxes(page)).toHaveCount(1);
  network.holdAnswersOnceAsked("notes:trashed");
  await network.restoreBackend();
  await expect.poll(() => count(network, "notes:applyCreate")).toBeGreaterThan(0);
  // The server has made it, and this device has yet to hear so.
  await expect.poll(async () => (await servedNotes(page)).length).toBe(1);
  expect(network.isHoldingAnswers).toBe(true);
  await expect(page).toHaveURL(LOCAL_URL);

  await network.cutBackend();
  await page.reload();
  network.releaseAnswers();
  await expect(title(page)).toHaveValue("한 번만");
  await network.restoreBackend();
  await expect(page).toHaveURL(REAL_URL);
  await expect.poll(() => drafts(page)).toEqual([]);
  expect((await servedNotes(page)).map(({ title }) => title)).toEqual(["한 번만"]);
  expect(count(network, "notes:applyCreate")).toBe(2);
  expect((await servedTasks(page)).filter(({ title }) => title === "하나뿐인 일")).toHaveLength(1);
});

test("두 기기가 각각 만든 오늘의 데일리 노트는 하나가 되고 글은 모두 남는다", async ({ browser, page, user, network }) => {
  // Neither has seen a 데일리 노트 of today: the one signing in opened is gone for good.
  const context = await browser.newContext();
  const { Network } = await import("./network");
  const otherNetwork = await Network.of(context);
  const other = await context.newPage();
  await signIn(other, user);
  const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
  for (const device of [page, other]) {
    await device.goto("/tasks");
    await expect(device.getByRole("textbox", { name: "새 태스크" })).toBeVisible();
    await device.clock.setFixedTime(tomorrow);
  }
  await cut(page, network);
  await cut(other, otherNetwork);
  for (const [device, text] of [
    [page, "집에서 쓴 글"],
    [other, "밖에서 쓴 글"],
  ] as const) {
    await device.getByRole("link", { name: "오늘의 데일리 노트 열기" }).click();
    await expect(device).toHaveURL(/\/notes\/local-/);
    await write(device, text);
  }

  await network.restoreBackend();
  await tryNow(page);
  await expect(page).toHaveURL(REAL_URL);
  await expect.poll(() => drafts(page)).toEqual([]);
  await otherNetwork.restoreBackend();
  await tryNow(other);
  await expect(other).toHaveURL(page.url());
  await expect(body(other)).toHaveText("집에서 쓴 글");
  await other
    .getByRole("link", { name: /충돌 사본/ })
    .first()
    .click();
  await expect(body(other)).toHaveText("밖에서 쓴 글");
  expect(await ask(page, "query", "dailyNotes:list", {})).toHaveLength(2);
});

test("다른 기기가 먼저 만든 데일리 노트는 서버의 답이 올 때까지 잠겨 있어 충돌 사본이 생기지 않는다", async ({
  page,
  network,
}) => {
  await page.goto("/tasks");
  // Takes a press only once the server has accepted the session. Without that the app is offline, and does not lock.
  await expect(page.getByRole("button", { name: "새 폴더", exact: true })).toBeEnabled();
  const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
  await page.clock.setSystemTime(tomorrow);
  network.holdAnswers();
  await writtenElsewhere(page, tomorrow);

  await page.getByRole("link", { name: "오늘의 데일리 노트 열기" }).click();
  await expect(page).toHaveURL(LOCAL_URL);
  await expect(body(page)).toHaveAttribute("contenteditable", "false");
  network.releaseAnswers();
  await expect(body(page)).toHaveText("다른 기기의 글");
  await write(page, "이어서 ");
  await expect.poll(() => drafts(page)).toEqual([]);
  expect((await servedNotes(page)).filter(({ title }) => title.includes("충돌 사본"))).toEqual([]);
});

test("켜자마자 서버의 답이 끊겨 쓴 데일리 노트의 글은 다른 기기의 글이 있어도 충돌 사본에 남는다", async ({
  page,
  network,
}) => {
  await untilKept(page, "tasks:list", "[]");
  network.holdAnswers();
  await page.goto("/tasks");
  await expect(page.getByRole("textbox", { name: "새 태스크" })).toBeVisible();
  const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
  await page.clock.setSystemTime(tomorrow);
  await writtenElsewhere(page, tomorrow);

  await page.getByRole("link", { name: "오늘의 데일리 노트 열기" }).click();
  await expect(page).toHaveURL(LOCAL_URL);
  await expect(page.getByText("서버에 연결되지 않아")).toBeVisible();
  await write(page, "여기서 쓴 글");
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("여기서 쓴 글");
  network.releaseAnswers();
  await expect(body(page)).toHaveText("다른 기기의 글");
  await page
    .getByRole("link", { name: /충돌 사본/ })
    .first()
    .click();
  await expect(body(page)).toHaveText("여기서 쓴 글");
  await expect.poll(() => drafts(page)).toEqual([]);
});

test("폴더로 옮기고 휴지통에 넣고 복원하는 것이 껐다 켜도 남고 연결되면 올라간다", async ({ page, network }) => {
  const folderId = await ask(page, "mutation", "folders:create", { name: "업무" });
  const ids: Record<string, string> = {};
  for (const name of ["옮길 것", "버릴 것", "되살릴 것"]) {
    ids[name] = (await ask(page, "mutation", "notes:create", { title: name })) as string;
  }
  await ask(page, "mutation", "notes:trash", { noteId: ids["되살릴 것"] });
  await expect(row(page, "버릴 것")).toBeVisible();
  await expect(page.getByRole("link", { name: "휴지통의 노트 1개" })).toBeVisible();
  await untilKept(page, "notes:trashed", "되살릴 것");
  await cut(page, network);

  await choose(page, "옮길 것", "이동");
  await page.getByRole("combobox", { name: "이동할 위치" }).selectOption({ label: "업무" });
  await choose(page, "버릴 것", "휴지통으로 옮기기");
  await page.getByRole("link", { name: /^휴지통/ }).click();
  await page.getByRole("button", { name: "되살릴 것 복원" }).click();

  const check = async () => {
    await expect(row(page, "업무").getByRole("link", { name: "옮길 것" })).toBeVisible();
    await expect(row(page, "버릴 것")).toHaveCount(0);
    await expect(row(page, "되살릴 것")).toBeVisible();
    await expect(page.getByRole("list", { name: "휴지통" }).getByRole("link")).toHaveText(["버릴 것"]);
  };
  await check();
  // On disk a moment after it shows. Until then the app asks before it closes, and Playwright says yes.
  await expect.poll(async () => (await drafts(page)).length).toBe(3);
  await page.reload();
  await check();

  await network.restoreBackend();
  await expect.poll(() => drafts(page)).toEqual([]);
  await check();
  const notes = await servedNotes(page);
  expect(notes.find(({ _id }) => _id === ids["옮길 것"])).toMatchObject({ folderId });
  expect(notes.map(({ _id }) => _id)).toContain(ids["되살릴 것"]);
  expect(notes.map(({ _id }) => _id)).not.toContain(ids["버릴 것"]);
});

test("만든 것을 올리기 전에 버릴 수 있고, 그사이 사라진 폴더로 옮긴 것은 묻는다", async ({ page, network }) => {
  const folderId = await ask(page, "mutation", "folders:create", { name: "곧 사라질 폴더" });
  await openNewNote(page);
  await title(page).fill("옮길 것");
  await write(page, "글");
  await expect(row(page, "옮길 것")).toBeVisible();
  await expect.poll(() => drafts(page)).toEqual([]);
  const moved = noteId(page);
  await cut(page, network);
  await choose(page, "옮길 것", "이동");
  await page.getByRole("combobox", { name: "이동할 위치" }).selectOption({ label: "곧 사라질 폴더" });
  await tree(page).getByText("곧 사라질 폴더", { exact: true }).hover();
  await page.getByRole("button", { name: "곧 사라질 폴더에 새 노트" }).click();
  await expect(page).toHaveURL(LOCAL_URL);
  await title(page).fill("폴더에서 만든 것");
  await makeNote(page);
  await title(page).fill("바로 버린 것");
  await page.getByRole("button", { name: "노트 메뉴" }).click();
  await page.getByRole("menuitem", { name: "휴지통으로 옮기기" }).click();
  await expect(page.getByText(/휴지통에 있는 노트입니다/)).toBeVisible();
  await ask(page, "mutation", "folders:remove", { folderId });

  await network.restoreBackend();
  await expect(page).toHaveURL(REAL_URL);
  await expect(page.getByRole("button", { name: /^확인할 것/ })).toBeVisible();
  const notes = await expect
    .poll(async () => (await servedNotes(page)).map(({ title }) => title).sort())
    .toEqual(["옮길 것", "폴더에서 만든 것"])
    .then(() => servedNotes(page));
  expect(notes.map(({ folderId }) => folderId)).toEqual([undefined, undefined]);
  const trashed = (await ask(page, "query", "notes:trashed", {})) as { title: string }[];
  expect(trashed.map(({ title }) => title)).toEqual(["바로 버린 것"]);

  await openToCheck(page);
  await expect(toCheck(page).getByRole("listitem")).toHaveCount(2);
  await expect(toCheck(page).locator(`a[href="/notes/${moved}"]`)).toBeVisible();
});

test("태스크를 만들고 상세를 쓰면 그 주소로 다시 열리고, 못 보낸 것으로 센다", async ({ page, network }) => {
  await page.goto("/tasks");
  await expect(page.getByRole("textbox", { name: "새 태스크" })).toBeEnabled();
  await cut(page, network);
  await page.getByRole("textbox", { name: "새 태스크" }).fill("표 예매");
  await page.keyboard.press("Enter");
  const item = page.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: "표 예매" }) });
  await item.getByRole("link", { name: "표 예매" }).click();
  await expect(page).toHaveURL(LOCAL_URL);
  const detail = page.getByLabel("표 예매 상세");
  await untilWritable(page, detail);
  await detail.click();
  await page.keyboard.type("창가 자리");
  await page.getByLabel("상태 바꾸기").click();
  await page.getByRole("menuitemradio", { name: "진행 중" }).click();
  // What is typed goes there once typing pauses.
  await expect.poll(async () => (await drafts(page)).some(({ value }) => value.includes("창가 자리"))).toBe(true);

  await page.reload();
  await expect(detail).toHaveText("창가 자리");
  await expect(page.getByLabel("상태 바꾸기")).toContainText("진행 중");
  await chooseLogout(page);
  await expect(unsentDialog(page)).toBeVisible();
  await page.keyboard.press("Escape");

  await network.restoreBackend();
  await expect(page).toHaveURL(REAL_URL);
  await expect(detail).toHaveText("창가 자리");
  await expect.poll(() => drafts(page)).toEqual([]);
  const made = (await servedTasks(page)).filter(({ title }) => title === "표 예매");
  expect(made).toMatchObject([{ status: "in_progress", detail: expect.stringContaining("창가 자리") }]);
});
