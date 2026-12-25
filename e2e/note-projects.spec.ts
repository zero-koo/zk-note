/** 노트 in a 프로젝트 (zk-note#147): put in and taken out, seen from both, and kept when the 프로젝트 goes. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import type { Network } from "./network.ts";
import { ask, body, makeNote, noteId, openNewNote, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";
import { toNotes } from "./tabs.ts";

const title = (page: Page) => page.getByLabel("노트 제목");
const tree = (page: Page) => page.getByRole("list", { name: "노트 목록" });
const inside = (page: Page) => page.getByRole("list", { name: "프로젝트의 노트" });
const picker = (page: Page) => page.getByRole("button", { name: /^프로젝트 (?:고르기|바꾸기)/u });
const views = (page: Page) => page.getByRole("group", { name: "보기" });
const makeProject = (page: Page, name: string) => ask(page, "mutation", "projects:create", { name }) as Promise<string>;
const cut = async (page: Page, network: Network) => {
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
};

async function choose(page: Page, option: string): Promise<void> {
  await picker(page).click();
  await page.getByRole("option", { name: option }).click();
}
async function filterBy(page: Page, option: string): Promise<void> {
  await page.getByRole("button", { name: "프로젝트로 거르기" }).click();
  await page.getByRole("menuitemradio", { name: option }).click();
}
/** A 노트 the server has, in a 프로젝트 or in none. */
async function seed(page: Page, name: string, projectId: string | null): Promise<string> {
  const id = (await ask(page, "mutation", "notes:create", { title: name })) as string;
  if (projectId !== null) {
    await ask(page, "mutation", "noteProjects:apply", { key: name, noteId: id, from: null, to: projectId });
  }
  return id;
}
const served = async (page: Page, id: string) =>
  ((await ask(page, "query", "notes:get", { noteId: id })) as { projectId?: string }).projectId ?? null;

test.describe("넓은 화면", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  // `network` first: it must be there before the browser opens the app.
  test.beforeEach(({ network: _, page, user }) => signIn(page, user));

  test("노트에서 프로젝트를 고르고 바꾸고 뺀다", async ({ page }) => {
    const [home, app] = [await makeProject(page, "이사"), await makeProject(page, "앱")];
    await openNewNote(page);
    const id = noteId(page);
    await expect(picker(page)).toHaveText("프로젝트 없음");
    await choose(page, "이사");
    await expect(picker(page)).toHaveText("이사");
    await expect.poll(() => served(page, id)).toBe(home);

    await picker(page).click();
    await page.getByPlaceholder("프로젝트 찾기").fill("앱");
    await page.keyboard.press("Enter");
    await expect(picker(page)).toHaveText("앱");
    await expect.poll(() => served(page, id)).toBe(app);

    await choose(page, "프로젝트 열기");
    await expect(page.getByRole("heading", { name: "앱", level: 1 })).toBeVisible();
    await page.goBack();
    await choose(page, "프로젝트에서 빼기");
    await expect(picker(page)).toHaveText("프로젝트 없음");
    await expect.poll(() => served(page, id)).toBeNull();
  });

  test("데일리 노트에는 프로젝트를 고르는 곳이 없다", async ({ page }) => {
    const id = await ask(page, "mutation", "dailyNotes:open", { date: "2025-12-14" });
    await page.goto(`/notes/${id}`);
    await expect(page.getByRole("main").getByText("데일리 노트", { exact: true })).toBeVisible();
    await expect(picker(page)).toHaveCount(0);
  });

  test("프로젝트 화면에서 노트를 보고 열고, 그 프로젝트의 새 노트를 만든다. 새 체크박스도 그 프로젝트의 태스크다", async ({
    page,
  }) => {
    const app = await makeProject(page, "앱");
    await seed(page, "계획", app);
    await seed(page, "밖의 노트", null);
    await page.goto(`/projects/${app}`);
    await views(page).getByRole("button", { name: "노트" }).click();
    await expect(inside(page).getByRole("listitem")).toHaveCount(1);
    await inside(page).getByRole("link", { name: "계획" }).click();
    await expect(title(page)).toHaveValue("계획");
    await page.goBack();
    // This device remembers the 보기.
    await expect(inside(page).getByRole("link", { name: "계획" })).toBeVisible();

    await page.getByRole("main").getByRole("button", { name: "새 노트" }).click();
    await expect(title(page)).toHaveValue("제목 없음");
    await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
    await expect(picker(page)).toHaveText("앱");
    await expect.poll(() => served(page, noteId(page))).toBe(app);
    await write(page, "[ ] 짐 싸기");
    const tasks = async () => (await ask(page, "query", "tasks:list", {})) as { title: string; projectId?: string }[];
    await expect.poll(tasks).toMatchObject([{ title: "짐 싸기", projectId: app }]);

    // What it has made stays where it is when the 노트 moves on.
    await choose(page, "프로젝트에서 빼기");
    await expect.poll(() => served(page, noteId(page))).toBeNull();
    expect(await tasks()).toMatchObject([{ title: "짐 싸기", projectId: app }]);
  });

  test("노트 목록을 프로젝트로 거르고, 걸러 둔 채 만든 노트는 그 프로젝트에 들어간다", async ({ page }) => {
    const app = await makeProject(page, "앱");
    await seed(page, "계획", app);
    await seed(page, "밖의 노트", null);
    await expect(tree(page).getByRole("link")).toHaveText(["계획", "밖의 노트"]);
    await expect(tree(page).getByRole("listitem").filter({ hasText: "계획" }).getByTitle("앱")).toBeVisible();

    await filterBy(page, "앱");
    await expect(tree(page).getByRole("link")).toHaveText(["계획"]);
    await page.reload();
    await expect(tree(page).getByRole("link")).toHaveText(["계획"]);
    await openNewNote(page);
    await expect(picker(page)).toHaveText("앱");
    await expect(tree(page).getByRole("link")).toHaveText(["계획", "제목 없음"]);

    await filterBy(page, "프로젝트 없음");
    await expect(tree(page).getByRole("link")).toHaveText(["밖의 노트"]);
    await page.getByRole("button", { name: "모든 노트 보기" }).click();
    await expect(tree(page).getByRole("link")).toHaveCount(3);
  });

  test("프로젝트를 보관하거나 지워도 노트와 글이 남는다", async ({ page }) => {
    const app = await makeProject(page, "앱");
    await openNewNote(page);
    const id = noteId(page);
    await choose(page, "앱");
    await write(page, "남아야 하는 글");
    await expect.poll(() => served(page, id)).toBe(app);
    await expect.poll(() => drafts(page)).toEqual([]);

    await page.goto(`/projects/${app}`);
    await views(page).getByRole("button", { name: "노트" }).click();
    const menu = page.getByRole("main").getByRole("button", { name: "앱 메뉴" });
    await menu.click();
    await page.getByRole("menuitem", { name: "보관", exact: true }).click();
    await expect(page.getByText("보관 중이라 새 노트를 받지 않습니다")).toBeVisible();
    await inside(page).getByRole("link", { name: "제목 없음" }).click();
    await expect(body(page)).toContainText("남아야 하는 글");
    await expect(picker(page)).toHaveText("앱");

    await page.goBack();
    await menu.click();
    await page.getByRole("menuitem", { name: /지우기/u }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("노트 1개는 지워지지 않고 프로젝트 없이 남습니다.");
    await dialog.getByRole("button", { name: "프로젝트 지우기" }).click();
    await expect(page).toHaveURL(/\/projects$/u);
    await tree(page).getByRole("link", { name: "제목 없음" }).click();
    await expect(body(page)).toContainText("남아야 하는 글");
    await expect(picker(page)).toHaveText("프로젝트 없음");
  });

  test("끊긴 채 바꾼 연결과 만든 노트가 껐다 켜도 남고, 연결되면 저장된다", async ({ page, network }) => {
    const app = await makeProject(page, "앱");
    const plan = await seed(page, "계획", null);
    await page.goto(`/projects/${app}`);
    await views(page).getByRole("button", { name: "노트" }).click();
    await expect(page.getByText("아직 노트가 없습니다.")).toBeVisible();
    await untilKept(page, "projects:get", "앱");
    await untilKept(page, "noteProjects:list", "notes");
    await page.goto(`/notes/${plan}`);
    await expect(picker(page)).toHaveText("프로젝트 없음");
    await untilKept(page, "tree:get", "계획");
    await untilKept(page, "projects:list", "앱");
    await untilKept(page, "notes:get", "계획");

    await cut(page, network);
    await choose(page, "앱");
    await expect(picker(page)).toHaveText("앱");
    await page.reload();
    await expect(picker(page)).toHaveText("앱");
    await filterBy(page, "앱");
    await makeNote(page);
    await expect(picker(page)).toHaveText("앱");
    await expect(tree(page).getByRole("link")).toHaveText(["계획", "제목 없음"]);
    await page.goto(`/projects/${app}`);
    await expect(inside(page).getByRole("link")).toHaveCount(2);

    await network.restoreBackend();
    await expect.poll(() => drafts(page)).toEqual([]);
    const { notes } = (await ask(page, "query", "noteProjects:list", { projectId: app })) as { notes: { title: string }[] };
    expect(notes.map((note) => note.title).sort()).toEqual(["계획", "제목 없음"]);
    await expect(inside(page).getByRole("link")).toHaveCount(2);
  });

  test("끊긴 사이 다른 기기가 고른 프로젝트는 두고, 어느 것으로 할지 묻는다", async ({ page, network }) => {
    const [app, home] = [await makeProject(page, "앱"), await makeProject(page, "이사")];
    const plan = await seed(page, "계획", null);
    await page.goto(`/notes/${plan}`);
    await expect(picker(page)).toHaveText("프로젝트 없음");
    await cut(page, network);
    await choose(page, "앱");
    await ask(page, "mutation", "noteProjects:apply", { key: "elsewhere", noteId: plan, from: null, to: home });

    await network.restoreBackend();
    await page.getByRole("button", { name: /^확인할 것/u }).click();
    const dialog = page.getByRole("dialog", { name: "확인할 것" });
    await expect(dialog).toContainText("노트의 프로젝트");
    await expect(dialog.locator("dd")).toHaveText(["앱", "이사"]);
    expect(await served(page, plan)).toBe(home);
    await dialog.getByRole("button", { name: "내 값으로 바꾸기" }).click();
    await expect.poll(() => served(page, plan)).toBe(app);
  });
});

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });
  const PHONE = { width: 390, height: 844 };

  test("노트를 프로젝트에 연결하고, 프로젝트와 목록에서 본다", async ({ page, user }) => {
    await signIn(page, user);
    await page.setViewportSize(PHONE);
    const app = await makeProject(page, "앱");
    const plan = await seed(page, "계획", null);
    await seed(page, "밖의 노트", null);
    await page.goto(`/notes/${plan}`);
    await picker(page).tap();
    await expectNoFaults(page, "프로젝트 고르기");
    await page.setViewportSize(PHONE);
    await page.getByRole("option", { name: "앱" }).tap();
    await expect(picker(page)).toHaveText("앱");
    await expect.poll(() => served(page, plan)).toBe(app);
    await expectNoFaults(page, "프로젝트에 든 노트");
    await page.setViewportSize(PHONE);

    await toNotes(page);
    await page.getByRole("button", { name: "프로젝트로 거르기" }).tap();
    await page.getByRole("menuitemradio", { name: "앱" }).tap();
    await expect(tree(page).getByRole("link")).toHaveText(["계획"]);
    await expectNoFaults(page, "거른 노트 목록");
    await page.setViewportSize(PHONE);

    await page.goto(`/projects/${app}`);
    await views(page).getByRole("button", { name: "노트" }).tap();
    await expect(inside(page).getByRole("link", { name: "계획" })).toBeVisible();
    await expectNoFaults(page, "프로젝트의 노트");
    await page.setViewportSize(PHONE);
    await inside(page).getByRole("link", { name: "계획" }).tap();
    await expect(title(page)).toHaveValue("계획");
  });
});
