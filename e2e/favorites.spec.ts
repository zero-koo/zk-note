/** The 노트 and 프로젝트 kept at the top of the sidebar (zk-note#139, DESIGN.md 「즐겨찾기」). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body } from "./notes.ts";
import { signIn } from "./sign-in.ts";
import { tabs, toNotes } from "./tabs.ts";

const section = (page: Page) => page.getByRole("navigation", { name: "즐겨찾기" });
const rows = (page: Page) => section(page).getByRole("listitem");
const link = (page: Page, name: string) => section(page).getByRole("link", { name });
const line = (page: Page) => section(page).locator("[data-slot=drop-line]");
const choose = (page: Page, item: string) => page.getByRole("menuitem", { name: item }).click();
const makeNote = (page: Page, title: string) => ask(page, "mutation", "notes:create", { title }) as Promise<string>;
const makeProject = (page: Page, name: string) => ask(page, "mutation", "projects:create", { name }) as Promise<string>;
const add = (page: Page, targetId: string) => ask(page, "mutation", "favorites:add", { targetId });
const names = async (page: Page) =>
  ((await ask(page, "query", "favorites:list", {})) as { title?: string; name?: string }[]).map((it) => it.title ?? it.name);

async function openMenu(page: Page, name: string): Promise<void> {
  await rows(page).filter({ hasText: name }).hover();
  await section(page)
    .getByRole("button", { name: `즐겨찾기 ${name} 메뉴` })
    .click();
}

/** Presses the row and moves it to the top or bottom part of another, without letting go. */
async function dragOver(page: Page, name: string, to: string, part: "top" | "bottom"): Promise<void> {
  await link(page, name).hover();
  await page.mouse.down();
  const box = (await rows(page).filter({ hasText: to }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * (part === "top" ? 0.2 : 0.8), { steps: 5 });
}

test.describe("사이드바", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(({ network: _, page, user }) => signIn(page, user));

  test("노트와 프로젝트를 메뉴에서 넣고 빼며, 눌러 바로 연다", async ({ page }) => {
    await makeNote(page, "계획");
    const projectId = await makeProject(page, "이사");
    const tree = page.getByRole("list", { name: "노트 목록" });
    await expect(tree.getByRole("link", { name: "계획" })).toBeVisible();
    await expect(section(page)).toHaveCount(0);

    await tree.getByRole("listitem").filter({ hasText: "계획" }).hover();
    await tree.getByRole("button", { name: "계획 메뉴" }).click();
    await choose(page, "즐겨찾기에 추가");
    await expect(rows(page)).toHaveText(["계획"]);
    // It is shown before the server has it, and opening the page anew would lose it.
    await expect.poll(() => names(page)).toEqual(["계획"]);

    await page.goto(`/projects/${projectId}`);
    await page.getByRole("main").getByRole("button", { name: "이사 메뉴" }).click();
    await choose(page, "즐겨찾기에 추가");
    await expect(rows(page)).toHaveText(["계획", "이사"]);
    await expect(section(page).locator("[aria-current=page]")).toHaveText("이사");

    await link(page, "계획").click();
    await expect(page.getByLabel("노트 제목")).toHaveValue("계획");
    await expect(section(page).locator("[aria-current=page]")).toHaveText("계획");
    await link(page, "이사").click();
    await expect(page.getByRole("main").getByRole("heading", { name: "이사", level: 1 })).toBeVisible();

    await page.getByRole("main").getByRole("button", { name: "이사 메뉴" }).click();
    await choose(page, "즐겨찾기에서 빼기");
    await expect(rows(page)).toHaveText(["계획"]);
    await link(page, "계획").click();
    await expect(page.getByLabel("노트 제목")).toHaveValue("계획");
    await page.getByRole("button", { name: "노트 메뉴" }).click();
    await choose(page, "즐겨찾기에서 빼기");
    await expect(section(page)).toHaveCount(0);
  });

  test("데일리 노트도 노트 화면에서 넣고, 날짜로 보인다", async ({ page }) => {
    const noteId = await ask(page, "mutation", "dailyNotes:open", { date: "2025-12-14" });
    await page.goto(`/notes/${noteId}`);
    await page.getByRole("button", { name: "노트 메뉴" }).click();
    await choose(page, "즐겨찾기에 추가");
    await expect(rows(page)).toHaveText(["2025년 12월 14일 일요일"]);
  });

  test("끌거나 메뉴로 바꾼 순서가 다른 기기에서도 같다", async ({ page, browser, user }) => {
    for (const title of ["가", "나"]) {
      await add(page, await makeNote(page, title));
    }
    await add(page, await makeProject(page, "다"));
    await expect(rows(page)).toHaveText(["가", "나", "다"]);
    const other = await (await browser.newContext()).newPage();
    await other.setViewportSize({ width: 1280, height: 800 });
    await signIn(other, user);
    await expect(rows(other)).toHaveText(["가", "나", "다"]);

    const { pathname } = new URL(page.url());
    await dragOver(page, "다", "가", "top");
    await expect(line(page)).toBeVisible();
    await page.mouse.up();
    for (const device of [page, other]) {
      await expect(rows(device)).toHaveText(["다", "가", "나"]);
    }
    // Letting go is no press on the link.
    expect(new URL(page.url()).pathname).toBe(pathname);

    await dragOver(page, "다", "나", "bottom");
    await page.mouse.up();
    for (const device of [page, other]) {
      await expect(rows(device)).toHaveText(["가", "나", "다"]);
    }

    await openMenu(page, "나");
    await choose(page, "위로 옮기기");
    for (const device of [page, other]) {
      await expect(rows(device)).toHaveText(["나", "가", "다"]);
    }
    await openMenu(page, "나");
    await choose(page, "아래로 옮기기");
    for (const device of [page, other]) {
      await expect(rows(device)).toHaveText(["가", "나", "다"]);
    }
    await openMenu(page, "가");
    await expect(page.getByRole("menuitem", { name: "위로 옮기기" })).toBeDisabled();
    await choose(page, "즐겨찾기에서 빼기");
    for (const device of [page, other]) {
      await expect(rows(device)).toHaveText(["나", "다"]);
    }
    await other.context().close();
  });

  test("Esc 나 목록 밖에서 놓으면 순서가 그대로고, 그다음 누름은 연다", async ({ page }) => {
    for (const title of ["가", "나"]) {
      await add(page, await makeNote(page, title));
    }
    await expect(rows(page)).toHaveText(["가", "나"]);
    await dragOver(page, "나", "가", "top");
    await expect(line(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(line(page)).toHaveCount(0);
    await page.mouse.up();

    await dragOver(page, "나", "가", "top");
    await page.mouse.move(800, 400, { steps: 3 });
    await expect(line(page)).toHaveCount(0);
    await page.mouse.up();
    await expect(rows(page)).toHaveText(["가", "나"]);
    expect(await names(page)).toEqual(["가", "나"]);

    await link(page, "나").click();
    await expect(page.getByLabel("노트 제목")).toHaveValue("나");
  });

  test("키보드로 옮긴 뒤에도 그 줄의 메뉴에 포커스가 있다", async ({ page }) => {
    for (const title of ["가", "나", "다"]) {
      await add(page, await makeNote(page, title));
    }
    await expect(rows(page)).toHaveText(["가", "나", "다"]);
    const trigger = section(page).getByRole("button", { name: "즐겨찾기 다 메뉴" });
    await trigger.focus();
    for (const order of [
      ["가", "다", "나"],
      ["다", "가", "나"],
    ]) {
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menuitem", { name: "위로 옮기기" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(rows(page)).toHaveText(order);
      await expect(trigger).toBeFocused();
    }
  });

  test("휴지통과 보관에 가면 사라졌다가 되살리면 있던 자리에 있고, 지우면 없어진다", async ({ page }) => {
    const noteId = await makeNote(page, "계획");
    const projectId = await makeProject(page, "이사");
    for (const id of [noteId, projectId, await makeNote(page, "장보기")]) {
      await add(page, id);
    }
    await expect(rows(page)).toHaveText(["계획", "이사", "장보기"]);

    await link(page, "계획").click();
    await expect(page.getByLabel("노트 제목")).toHaveValue("계획");
    await page.getByRole("button", { name: "노트 메뉴" }).click();
    await choose(page, "휴지통으로 옮기기");
    await expect(rows(page)).toHaveText(["이사", "장보기"]);
    await expect.poll(async () => JSON.stringify(await ask(page, "query", "notes:trashed", {}))).toContain(noteId);
    await ask(page, "mutation", "notes:restore", { noteId });
    await expect(rows(page)).toHaveText(["계획", "이사", "장보기"]);

    await link(page, "이사").click();
    const menu = page.getByRole("main").getByRole("button", { name: "이사 메뉴" });
    await menu.click();
    await choose(page, "보관");
    await expect(rows(page)).toHaveText(["계획", "장보기"]);
    await menu.click();
    await expect(page.getByRole("menuitem", { name: /즐겨찾기/u })).toHaveCount(0);
    await choose(page, "보관 해제");
    await expect(rows(page)).toHaveText(["계획", "이사", "장보기"]);

    await menu.click();
    await choose(page, "지우기");
    await page.getByRole("button", { name: "프로젝트 지우기" }).click();
    await expect(rows(page)).toHaveText(["계획", "장보기"]);
  });

  test("서버 없이 연 앱에서 보고 열 수 있고, 바꾸는 것만 잠긴다", async ({ page, network }) => {
    const noteId = await makeNote(page, "계획");
    await add(page, noteId);
    await add(page, await makeNote(page, "장보기"));
    await link(page, "계획").click();
    await expect(page.getByLabel("노트 제목")).toHaveValue("계획");
    await untilKept(page, "favorites:list", "장보기");
    for (const query of ["notes:get", "notes:getBody"]) {
      await untilKept(page, `${query}"`, noteId);
    }

    await network.cutBackend();
    await page.goto("/tasks");
    await expect(rows(page)).toHaveText(["계획", "장보기"]);
    await openMenu(page, "장보기");
    for (const item of ["위로 옮기기", "즐겨찾기에서 빼기"]) {
      await expect(page.getByRole("menuitem", { name: item })).toBeDisabled();
    }
    await page.keyboard.press("Escape");
    await link(page, "계획").click();
    await expect(body(page)).toBeVisible();
    // The 휴지통 takes one offline, and the 즐겨찾기 say so at once.
    await page.getByRole("button", { name: "노트 메뉴" }).click();
    await expect(page.getByRole("menuitem", { name: "즐겨찾기에서 빼기" })).toBeDisabled();
    await choose(page, "휴지통으로 옮기기");
    await expect(rows(page)).toHaveText(["장보기"]);
  });

  test("쓰다가 끊기면 바꾼 것이 바로 보이고, 이어지면 서버에 닿는다", async ({ page, network }) => {
    for (const title of ["가", "나"]) {
      await add(page, await makeNote(page, title));
    }
    await expect(rows(page)).toHaveText(["가", "나"]);
    await network.goOffline();
    await openMenu(page, "나");
    await choose(page, "위로 옮기기");
    await expect(rows(page)).toHaveText(["나", "가"]);
    await network.goOnline();
    await expect.poll(() => names(page)).toEqual(["나", "가"]);
  });

  test("많아도 다섯 줄 반까지만 차지하고, 끌면 안에서 스크롤된다", async ({ page }) => {
    for (let i = 1; i <= 12; i++) {
      await add(page, await makeNote(page, `노트 ${i}`));
    }
    await expect(rows(page)).toHaveCount(12);
    expect((await section(page).boundingBox())!.height).toBeLessThan(210);
    await link(page, "노트 1").first().hover();
    await page.mouse.down();
    const box = (await section(page).boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + box.height - 12, { steps: 5 });
    await expect(rows(page).last()).toBeInViewport({ ratio: 1 });
    await page.mouse.up();
    await expect.poll(() => names(page)).toEqual([...Array.from({ length: 11 }, (_, i) => `노트 ${i + 2}`), "노트 1"]);
  });
});

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });
  const PHONE = { width: 390, height: 844 };

  test("노트 탭과 프로젝트 탭의 맨 위에서 보고, 열고, 순서를 바꾼다", async ({ page, user }) => {
    await signIn(page, user);
    await page.setViewportSize(PHONE);
    await add(page, await makeNote(page, "계획"));
    await add(page, await makeProject(page, "이사"));
    await toNotes(page);
    await expect(rows(page)).toHaveText(["계획", "이사"]);
    const top = async (name: string) => (await page.getByRole("navigation", { name, exact: true }).boundingBox())!.y;
    expect(await top("즐겨찾기")).toBeLessThan(await top("데일리 노트"));
    await expectNoFaults(page, "노트 탭");
    await page.setViewportSize(PHONE);
    await link(page, "이사").tap();
    await expect(page.getByRole("main").getByRole("heading", { name: "이사", level: 1 })).toBeVisible();

    await tabs(page).getByRole("link", { name: "프로젝트" }).tap();
    await expect(rows(page)).toHaveText(["계획", "이사"]);
    const heading = page.getByRole("main").getByRole("heading", { name: "프로젝트", level: 1 });
    expect(await top("즐겨찾기")).toBeLessThan((await heading.boundingBox())!.y);
    await expectNoFaults(page, "프로젝트 탭");
    await page.setViewportSize(PHONE);
    await section(page).getByRole("button", { name: "즐겨찾기 이사 메뉴" }).tap();
    await page.getByRole("menuitem", { name: "위로 옮기기" }).tap();
    await expect(rows(page)).toHaveText(["이사", "계획"]);
    await link(page, "계획").tap();
    await expect(page.getByLabel("노트 제목")).toHaveValue("계획");
  });
});
