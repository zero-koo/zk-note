/**
 * What was typed in a field that is saved as it loses focus, or on a button,
 * when the page goes before either (zk-note#88). Where the backend is cut,
 * nothing but this device can have kept it.
 */

import type { Locator, Page } from "@playwright/test";
import { drafts, untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import { compose } from "./ime";
import { ask, saveElsewhere, untilWritable } from "./notes";
import { show } from "./screen";
import { signIn } from "./sign-in";

const taskTitle = (page: Page) => page.getByLabel("태스크 제목");
const milk = (page: Page) => page.getByRole("list", { name: "완료 조건" }).getByRole("textbox").first();
const newName = (page: Page) => page.getByLabel("새 이름");
const tree = (page: Page) => page.getByRole("list", { name: "노트 목록" });
const allSent = (page: Page) => expect.poll(() => drafts(page)).toEqual([]);

/** Opens the page of a new 태스크, 「장보기」 with 완료 조건 「우유」, kept on this device. */
async function begin(page: Page): Promise<string> {
  // The 데일리 노트 that signing in opens is made first.
  await allSent(page);
  const id = (await ask(page, "mutation", "tasks:create", { title: "장보기" })) as string;
  await ask(page, "mutation", "criteria:add", { taskId: id, text: "우유" });
  await page.goto(`/tasks/${id}`);
  await untilKept(page, "tasks:get", "우유");
  await untilWritable(page, page.getByLabel(/ 상세$/));
  return id;
}

/** On a Mac the End key only scrolls. */
async function toEnd(field: Locator): Promise<void> {
  await field.focus();
  await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length));
}
async function typeAtEnd(field: Locator, text: string): Promise<void> {
  await toEnd(field);
  await field.pressSequentially(text);
}

const servedTitle = async (page: Page, taskId: string) =>
  ((await ask(page, "query", "tasks:get", { taskId })) as { task: { title: string } }).task.title;

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("태스크 화면에서 고치던 제목과 완료 조건이 새로 고쳐도 남는다", async ({ page, network }) => {
  await begin(page);
  await network.cutBackend();
  await typeAtEnd(taskTitle(page), " 목록");
  await page.reload();
  await expect(taskTitle(page)).toHaveValue("장보기 목록");

  await untilWritable(page, page.getByLabel(/ 상세$/));
  await typeAtEnd(milk(page), " 두 통");
  await page.reload();
  await expect(milk(page)).toHaveValue("우유 두 통");
  await expect(taskTitle(page)).toHaveValue("장보기 목록");
});

test("태스크 제목에 조합하던 한글이 남는다", async ({ context, page, network }) => {
  await begin(page);
  await network.cutBackend();
  await toEnd(taskTitle(page));
  const ime = await context.newCDPSession(page);
  for (const text of ["ㅃ", "빠", "빵"]) await compose(ime, text);
  await page.reload();
  await expect(taskTitle(page)).toHaveValue("장보기빵");
});

test("탭을 닫아도 고치던 제목이 남는다", async ({ context, page, network }) => {
  await begin(page);
  await network.cutBackend();
  await typeAtEnd(taskTitle(page), " 목록");
  const url = page.url();
  await page.close({ runBeforeUnload: true });
  const again = await context.newPage();
  await again.goto(url);
  await expect(taskTitle(again)).toHaveValue("장보기 목록");
});

test("목록에서 고치던 제목이 새로 고쳐도 남는다", async ({ page, network }) => {
  await begin(page);
  await page.goto("/tasks");
  await page.getByRole("button", { name: "장보기", exact: true }).click();
  await network.cutBackend();
  await typeAtEnd(taskTitle(page), " 목록");
  await page.reload();
  await expect(page.getByRole("button", { name: "장보기 목록", exact: true })).toBeVisible();
});

const STAYS: Record<string, (page: Page) => Promise<void>> = {
  "⌘ 를 눌러도": (page) => page.keyboard.down("Meta"),
  "화면이 숨어도": (page) => show(page, "hidden"),
};
for (const [what, goAway] of Object.entries(STAYS)) {
  test(`${what} 고치던 제목이 기기에 남고, 돌아와 이어 쓰거나 Escape 로 버릴 수 있다`, async ({ context, page }) => {
    const id = await begin(page);
    await toEnd(taskTitle(page));
    const ime = await context.newCDPSession(page);
    await compose(ime, "빠");
    await goAway(page);
    await expect.poll(() => servedTitle(page, id)).toBe("장보기빠");
    await page.keyboard.up("Meta");
    await show(page, "visible");

    await compose(ime, "빵");
    await ime.send("Input.insertText", { text: "빵" });
    await page.keyboard.type(" 사기");
    await expect(taskTitle(page)).toHaveValue("장보기빵 사기");
    await expect(taskTitle(page)).toBeFocused();
    await goAway(page);
    await expect.poll(() => servedTitle(page, id)).toBe("장보기빵 사기");
    await page.keyboard.up("Meta");

    await page.keyboard.press("Escape");
    await expect(taskTitle(page)).toHaveValue("장보기");
    await expect.poll(() => servedTitle(page, id)).toBe("장보기");
  });
}

test("제목을 고치는 동안 다른 곳에서 바꾼 제목을 말없이 덮지 않는다", async ({ page }) => {
  const id = await begin(page);
  await typeAtEnd(taskTitle(page), " 목록");
  await ask(page, "mutation", "tasks:update", { taskId: id, title: "다른 곳" });
  await expect(page.getByRole("checkbox", { name: "다른 곳" })).toBeVisible();
  await expect(taskTitle(page)).toHaveValue("장보기 목록");

  await taskTitle(page).press("Enter");
  await expect(page.getByRole("button", { name: /^확인할 것/ })).toBeVisible();
  expect(await servedTitle(page, id)).toBe("다른 곳");
});

test("겹친 제목을 이어서 고쳐도 한 번만 묻고, Escape 로 버리면 묻지 않는다", async ({ page }) => {
  const id = await begin(page);
  await typeAtEnd(taskTitle(page), " 목");
  await ask(page, "mutation", "tasks:update", { taskId: id, title: "다른 곳" });
  await expect(page.getByRole("checkbox", { name: "다른 곳" })).toBeVisible();
  const toCheck = page.getByRole("button", { name: /^확인할 것/ });
  await page.keyboard.press("Meta");
  await expect(toCheck).toContainText("1");
  await page.keyboard.type("록");
  await page.keyboard.press("Meta");
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain("장보기 목록");
  await expect(toCheck).toContainText("1");

  await page.keyboard.press("Escape");
  await expect(toCheck).toHaveCount(0);
  await expect(taskTitle(page)).toHaveValue("다른 곳");
  expect(await servedTitle(page, id)).toBe("다른 곳");
});

test("사이드바에서 바꾸던 노트 이름이 새로 고쳐도 남는다", async ({ page, network }) => {
  await allSent(page);
  await ask(page, "mutation", "notes:create", { title: "여행" });
  const row = tree(page).getByRole("link", { name: "여행", exact: true });
  await expect(row).toBeVisible();
  await untilKept(page, "tree", "여행");
  await network.cutBackend();
  await tree(page).getByRole("listitem").filter({ hasText: "여행" }).hover();
  await page.getByRole("button", { name: "여행 메뉴" }).click();
  await page.getByRole("menuitem", { name: "이름 변경" }).click();
  await expect(newName(page)).toBeFocused();
  await typeAtEnd(newName(page), " 계획");
  await page.reload();
  await expect(tree(page).getByRole("link", { name: "여행 계획", exact: true })).toBeVisible();
});

/** Whether the browser asks before the page goes. The page stays if it does. */
async function asksToLeave(page: Page): Promise<boolean> {
  const asked = page.waitForEvent("dialog").then(async (dialog) => {
    await dialog.dismiss();
    return true;
  });
  const closed = page.waitForEvent("close").then(() => false);
  await page.close({ runBeforeUnload: true });
  return await Promise.race([asked, closed]);
}

test("눌러야 남는 글은 떠나기 전에 브라우저가 묻는다", async ({ page }) => {
  await begin(page);
  const comment = page.getByRole("textbox", { name: "댓글" });
  await comment.fill("리뷰 반영함");
  expect(await asksToLeave(page)).toBe(true);
  await expect(comment).toHaveValue("리뷰 반영함");
  await comment.fill("");

  const criterion = page.getByRole("textbox", { name: "완료 조건 추가" });
  await criterion.fill("빵");
  expect(await asksToLeave(page)).toBe(true);
  await criterion.fill("");
  expect(await asksToLeave(page)).toBe(false);
});

test("태그 이름을 고치는 중이면 묻고, 고친 것이 없으면 묻지 않는다", async ({ page }) => {
  await allSent(page);
  const id = (await ask(page, "mutation", "notes:create", { title: "여행" })) as string;
  await saveElsewhere(page, id, {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "#업무" }] }],
  });
  await page.getByRole("list", { name: "태그 바로가기" }).getByRole("link").click();
  await page.getByRole("button", { name: "#업무 메뉴" }).click();
  await page.getByRole("menuitem", { name: "이름 바꾸기" }).click();
  const name = page.getByRole("textbox", { name: "태그 이름" });
  await typeAtEnd(name, "기록");
  expect(await asksToLeave(page)).toBe(true);
  await name.fill("업무");
  expect(await asksToLeave(page)).toBe(false);
});
