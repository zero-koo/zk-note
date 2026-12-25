/** A new 노트 made from the one being written, with a link to it left there (zk-note#41). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { allSent, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, noteId, onAnotherDevice, openNewNote } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const title = (page: Page) => page.getByLabel("노트 제목");
const links = (page: Page) => body(page).locator(".wiki-link");
const options = (page: Page) => page.getByRole("listbox", { name: "링크할 노트" }).getByRole("option");
const maker = (page: Page) => options(page).filter({ hasText: "새 노트 만들기" });
const titles = async (page: Page) =>
  ((await ask(page, "query", "tree:get", {})) as { notes: { title: string }[] }).notes.map((note) => note.title);

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  await title(page).fill("쓰던 노트");
  // Until the server answers for its real id, coming back to it waits.
  await untilKept(page, "notes:getBody", noteId(page));
  await body(page).click();
});

test("[[ 에서 새 노트를 만들면 링크가 남고 쓰던 노트에 머문다", async ({ browser, page, user }) => {
  await page.keyboard.type("참고 [[장소 후보");
  await expect(maker(page)).toHaveText("새 노트 만들기 장소 후보");
  await page.keyboard.press("Enter");
  await expect(links(page)).toHaveText("장소 후보");
  await page.keyboard.type(" 에서 고른다");
  await expect(body(page)).toHaveText("참고 장소 후보 에서 고른다");
  await expect(title(page)).toHaveValue("쓰던 노트");
  await allSent(page);

  const other = await onAnotherDevice(browser, user, page);
  await expect(links(other)).toHaveAttribute("data-link-state", "linked");
  await links(other).click();
  await expect(title(other)).toHaveValue("장소 후보");
  await expect(other.getByRole("link", { name: /쓰던 노트/u }).last()).toBeVisible();
});

test("같은 이름의 노트가 있으면 그것이 먼저이고, 새 노트는 마지막이다", async ({ page }) => {
  for (const name of ["장소 후보 옛것", "장소 후보"]) {
    await ask(page, "mutation", "notes:create", { title: name });
  }
  await page.keyboard.type("[[장소 후보");
  await expect(options(page)).toHaveText(["장소 후보", "장소 후보 옛것", "새 노트 만들기 장소 후보"]);
  await page.keyboard.press("Enter");
  await expect(links(page)).toHaveText("장소 후보");
  await allSent(page);
  expect((await titles(page)).filter((name) => name === "장소 후보")).toHaveLength(1);
});

test("조합하던 한글 이름이 온전히 새 노트의 제목이 된다", async ({ page }) => {
  await page.keyboard.type("[[");
  const ime = await page.context().newCDPSession(page);
  for (const text of ["ㅎ", "하", "한"]) {
    await compose(ime, text);
  }
  await ime.send("Input.insertText", { text: "한" });
  await expect(maker(page)).toHaveText("새 노트 만들기 한");
  await page.keyboard.press("Enter");
  await expect(links(page)).toHaveText("한");
  await expect.poll(() => titles(page)).toContain("한");
});

test("슬래시 메뉴의 새 노트는 링크를 남기고 그 노트로 가고, 뒤로 가면 쓰던 자리다", async ({ page }) => {
  for (let i = 1; i <= 50; i++) {
    await page.keyboard.insertText(`${i}번째 줄`).then(() => page.keyboard.press("Enter"));
  }
  const from = noteId(page);
  const scroller = page.locator('[data-scroll-restoration-id="screen"]');
  await page.keyboard.type("/새");
  await expect(page.getByRole("option", { name: "새 노트", exact: true })).toBeVisible();
  const before = await scroller.evaluate((el) => el.scrollTop);
  expect(before).toBeGreaterThan(300);
  await page.keyboard.press("Enter");

  await expect(title(page)).toHaveValue("제목 없음");
  await expect(title(page)).toBeFocused();
  await page.keyboard.type("장소 후보");
  await page.keyboard.press("Enter");
  await page.keyboard.type("강릉");
  await page.goBack();

  await expect(title(page)).toHaveValue("쓰던 노트");
  await expect(page).toHaveURL(new RegExp(`${from}$`, "u"));
  await expect(links(page)).toHaveText("장소 후보");
  await expect(links(page)).toBeInViewport();
  await expect.poll(async () => Math.abs((await scroller.evaluate((el) => el.scrollTop)) - before)).toBeLessThan(60);
  await links(page).click();
  await expect(body(page)).toHaveText("강릉");
});

test("연결 없이 만들어도 다시 연결되면 링크가 이어진다", async ({ browser, page, user, network }) => {
  await ask(page, "mutation", "notes:create", { title: "장소 후보" });
  await expect(page.getByRole("link", { name: "장소 후보" })).toBeVisible();
  await allSent(page);
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();

  await page.keyboard.type("[[장소");
  await expect(options(page)).toHaveText(["장소 후보", "새 노트 만들기 장소"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(links(page)).toHaveAttribute("data-link-state", "linked");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/새");
  await expect(page.getByRole("option", { name: "새 노트", exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveValue("제목 없음");
  await expect(title(page)).toBeFocused();
  await page.keyboard.type("준비물");
  await page.goBack();
  await expect(links(page)).toHaveText(["장소", "준비물"]);

  await network.restoreBackend();
  await page.evaluate(() => globalThis.dispatchEvent(new Event("online")));
  await allSent(page);
  await expect(page).not.toHaveURL(/local-/u);
  const other = await onAnotherDevice(browser, user, page);
  await expect(links(other)).toHaveText(["장소", "준비물"]);
  for (const state of await links(other).all()) {
    await expect(state).toHaveAttribute("data-link-state", "linked");
  }
});

test("되돌리면 링크만 풀리고, 쓰던 글과 만든 노트는 남는다", async ({ page }) => {
  await page.keyboard.type("참고 [[장소 후보");
  await expect(maker(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(links(page)).toHaveCount(1);
  await page.keyboard.type(" 에서");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body(page)).toHaveText("참고 장소 후보");
  await expect(links(page)).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body(page)).toHaveText("참고 [[장소 후보");
  await expect(links(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(links(page)).toHaveText("장소 후보");
  await allSent(page);
  expect((await titles(page)).filter((name) => name === "장소 후보")).toHaveLength(1);
});

test("막 만들어 아직 보내지 못한 노트도 같은 이름이면 먼저 나온다", async ({ page, network }) => {
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
  await page.keyboard.type("[[장소");
  await expect(maker(page)).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type(" 그리고 [[장소");
  await expect(options(page)).toHaveText(["장소", "새 노트 만들기 장소"]);
});

test("코드블록에서는 목록이 뜨지 않고, 태스크 제목에서는 새 노트를 만들지 않는다", async ({ page }) => {
  await page.keyboard.type("``` ");
  await page.keyboard.type("m = [[1, 2,");
  await page.keyboard.press("Enter");
  await page.keyboard.type("3]]");
  await expect(body(page).locator("pre")).toContainText("m = [[1, 2,");
  await expect(body(page).locator("pre")).toContainText("3]]");
  await expect(links(page)).toHaveCount(0);

  await openNewNote(page);
  await body(page).click();
  await page.keyboard.type("[ ] [[없는 이름");
  await expect(page.getByText("일치하는 노트가 없습니다")).toBeVisible();
  await expect(options(page)).toHaveCount(0);
});
