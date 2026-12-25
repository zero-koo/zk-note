/** 프로젝트 under one another, as the `/` in their names says (zk-note#105). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { callTool, issueToken } from "./bot.ts";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { expectNoFaults } from "./layout.ts";
import { ask, body } from "./notes.ts";
import { loginButton, signIn } from "./sign-in.ts";
import { tabs } from "./tabs.ts";

const sidebar = (page: Page) => page.getByRole("list", { name: "프로젝트 바로가기" });
const all = (page: Page) => page.getByRole("main").getByRole("list", { name: "프로젝트", exact: true });
/** A 묶음 with no 프로젝트 of its name: its whole row folds. */
const group = (list: Locator, path: string) =>
  list.getByRole("button", { name: new RegExp(`^${path}( 남은 태스크 \\d+개)?$`, "u") });
const project = (list: Locator, name: string) =>
  list.getByRole("link", { name: new RegExp(`^${name}( 남은 태스크 \\d+개)?$`, "u") });
const heading = (page: Page, name: string) => page.getByRole("main").getByRole("heading", { name, level: 1, exact: true });
const makeProject = (page: Page, name: string) => ask(page, "mutation", "projects:create", { name }) as Promise<string>;
const makeTask = (page: Page, title: string, projectId: string) =>
  ask(page, "mutation", "tasks:create", { title, projectId }) as Promise<string>;
const left = async (row: Locator) => (await row.locator("svg").first().boundingBox())!.x;

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, user);
});

test("사이드바에서 묶음 아래에 끝 이름으로 보이고, 접은 것은 다시 열어도 그대로다", async ({ page }) => {
  const note = await makeProject(page, "zk/note");
  await makeProject(page, "zk/community");
  await makeProject(page, "blog");
  await makeTask(page, "하나", note);
  await makeTask(page, "둘", note);
  await expect(sidebar(page).getByRole("listitem")).toHaveCount(4);
  await expect(project(sidebar(page), "zk/note").getByText("note", { exact: true })).toBeVisible();
  expect(await left(project(sidebar(page), "zk/note"))).toBeGreaterThan(await left(group(sidebar(page), "zk")));

  // By keyboard, from the row above it.
  await project(sidebar(page), "blog").focus();
  await page.keyboard.press("Tab");
  await expect(group(sidebar(page), "zk")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(group(sidebar(page), "zk")).toHaveAttribute("aria-expanded", "false");
  await expect(group(sidebar(page), "zk")).toHaveAccessibleName("zk 남은 태스크 2개");
  await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);

  await page.reload();
  await expect(sidebar(page).getByRole("listitem")).toHaveCount(2);
  // The 노트 takes the cursor as it opens, and a button focused by script does not keep it out.
  await expect(body(page)).toBeFocused();
  await group(sidebar(page), "zk").press("Space");
  await project(sidebar(page), "zk/note").click();
  await expect(heading(page, "zk/note")).toBeVisible();
  await expect(sidebar(page).locator("[aria-current]")).toHaveAccessibleName("zk/note 남은 태스크 2개");

  // Folded over the one on screen, the 묶음 is marked for it.
  await group(sidebar(page), "zk").click();
  await expect(sidebar(page).locator("[aria-current]")).toHaveAccessibleName("zk 남은 태스크 2개");
});

test("세션이 저절로 끝나면 접어 둔 묶음의 이름이 기기에 남지 않는다", async ({ page, user, network }) => {
  const kept = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("비밀")));
  const fold = async (list: Locator) => {
    await group(list, "비밀").click();
    await expect(group(list, "비밀")).toHaveAttribute("aria-expanded", "false");
  };
  await makeProject(page, "비밀/하나");
  await page.goto("/projects");
  await fold(sidebar(page));
  await fold(all(page));
  await page.getByRole("button", { name: "프로젝트 목록" }).click();
  await expect(sidebar(page)).toHaveCount(0);
  expect(await kept()).toHaveLength(2);

  await ask(page, "action", "auth:signOut", {});
  network.expireNextTokens(1);
  await page.reload();
  await expect(loginButton(page)).toBeVisible();
  expect(await kept()).toEqual([]);

  // That the section is folded says nothing of the 사용자, and stays with the device.
  await signIn(page, user);
  await expect(sidebar(page)).toHaveCount(0);
});

test("묶음과 이름이 같은 프로젝트는 그 머리가 되고, 어떤 이름도 사라지지 않는다", async ({ page }) => {
  const names = ["zk", "zk/note", "a/b/c", "/앞", "뒤/", "겹//침"];
  const ids = new Map<string, string>();
  for (const name of names) {
    ids.set(name, await makeProject(page, name));
  }
  const old = await makeProject(page, "zk/끝난 일");
  await ask(page, "mutation", "projects:setArchived", { projectId: old, archived: true });
  await page.goto("/projects");

  for (const list of [sidebar(page), all(page)]) {
    // The six, a, and a/b.
    await expect(list.getByRole("listitem")).toHaveCount(8);
    for (const name of names) {
      await expect(project(list, name)).toHaveAttribute("href", `/projects/${ids.get(name)}`);
    }
    await list.getByRole("button", { name: "zk 묶음" }).press("Enter");
    await expect(project(list, "zk/note")).toHaveCount(0);
    await expect(project(list, "zk")).toBeVisible();
  }
  await page.getByRole("button", { name: "보관한 프로젝트 1" }).click();
  await expect(page.getByRole("list", { name: "보관한 프로젝트" }).getByText("zk/끝난 일", { exact: true })).toBeVisible();

  for (const name of names) {
    await page.goto(`/projects/${ids.get(name)}`);
    await expect(heading(page, name)).toBeVisible();
    await expect(page.getByRole("navigation", { name: "위치" })).toContainText(name);
  }
});

test("접힌 묶음은 단계가 깊어도 보고 있는 프로젝트의 표시와 수를 대신 갖는다", async ({ page }) => {
  await makeTask(page, "하나", await makeProject(page, "a"));
  const deep = await makeProject(page, "a/b/c");
  await makeTask(page, "둘", deep);
  await page.goto(`/projects/${deep}`);
  const marked = page.getByRole("navigation", { name: "주요 화면" }).locator("[aria-current]");
  const expectMarked = async (name: string) => {
    await expect(marked).toHaveCount(1);
    await expect(marked).toHaveAccessibleName(name);
  };
  await expectMarked("a/b/c 남은 태스크 1개");
  await expect(project(sidebar(page), "a")).toHaveAccessibleName("a 남은 태스크 1개");
  await group(sidebar(page), "a/b").click();
  await expectMarked("a/b 남은 태스크 1개");
  await sidebar(page).getByRole("button", { name: "a 묶음" }).click();
  await expectMarked("a 남은 태스크 2개");
  await marked.click();
  await expect(heading(page, "a")).toBeVisible();

  await page.goto("/projects");
  const head = all(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: "a", exact: true }) });
  await expect(head).toContainText("1개 열림");
  await all(page).getByRole("button", { name: "a 묶음" }).click();
  await expect(head).toContainText("2개 열림");
});

test("화면에서 / 가 든 이름으로 만들고 바꾸면 자리가 따라가고, 묶음이 없는 곳에서는 온전한 이름이 보인다", async ({
  page,
}) => {
  await page.goto("/projects");
  await page.getByLabel("새 프로젝트 이름").fill("zk/note");
  await page.keyboard.press("Enter");
  await expect(project(all(page), "zk/note")).toBeVisible();
  await expect(group(all(page), "zk")).toBeVisible();

  await page.getByRole("button", { name: "zk/note 메뉴" }).click();
  await page.getByRole("menuitem", { name: "이름 바꾸기" }).click();
  await page.getByRole("textbox", { name: "프로젝트 이름" }).fill("일/note");
  await page.keyboard.press("Enter");
  await expect(project(all(page), "일/note")).toBeVisible();
  await expect(group(all(page), "일")).toBeVisible();
  await expect(group(all(page), "zk")).toHaveCount(0);

  const today = await page.evaluate(() => new Date().toLocaleDateString("sv"));
  const [{ _id: projectId }] = (await ask(page, "query", "projects:list", {})) as { _id: string }[];
  const taskId = await ask(page, "mutation", "tasks:create", { title: "짐 싸기", dueDate: today, projectId });
  await page.goto("/tasks");
  await expect(page.getByRole("main").getByRole("listitem").getByTitle("일/note")).toContainText("일/note");
  await page.goto("/calendar");
  await expect(page.getByRole("list", { name: "이날이 기한인 태스크" }).getByTitle("일/note")).toContainText("일/note");
  await page.goto(`/tasks/${taskId}`);
  await page.getByRole("main").getByLabel("프로젝트 바꾸기").click();
  await page.getByPlaceholder("프로젝트 찾기 또는 만들기").fill("일/");
  await expect(page.getByRole("option", { name: "일/note", exact: true })).toBeVisible();
});

test("에이전트가 / 가 든 이름과 번호로 찾고, 노트에 체크박스로 넣는다", async ({ page }) => {
  await makeProject(page, "zk/note");
  const token = await issueToken(page, "봇", true);
  const made = await callTool<{ id: string; ref: string }>(token, "create_task", { title: "배포", project: "zk/note" });
  expect(made.ref).toBe("zk/note#1");
  expect((await callTool<{ id: string }>(token, "get_task", { task: "zk/note#1" })).id).toBe(made.id);
  const { note } = await callTool<{ note: string }>(token, "create_note", { title: "계획", lines: [{ task: "zk/note#1" }] });
  await page.goto(`/notes/${note}`);
  await expect(page.getByRole("main").getByText("배포")).toBeVisible();
});

test("서버에 닿지 않아도 묶음이 보이고 접힌다", async ({ page, network }) => {
  await makeTask(page, "하나", await makeProject(page, "zk/note"));
  await page.goto("/projects");
  await expect(project(all(page), "zk/note")).toBeVisible();
  await untilKept(page, "projects:list", "zk/note");
  await untilKept(page, "projects:overview", "zk/note");
  await untilKept(page, "tasks:list", "하나");

  await network.cutBackend();
  await page.reload();
  for (const list of [sidebar(page), all(page)]) {
    await expect(project(list, "zk/note")).toBeVisible();
    await group(list, "zk").click();
    await expect(project(list, "zk/note")).toHaveCount(0);
  }
  await page.reload();
  for (const list of [sidebar(page), all(page)]) {
    await expect(group(list, "zk")).toHaveAttribute("aria-expanded", "false");
  }
});

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("프로젝트 칸에서도 묶이고, 접으면 묶음이 그 안의 것을 더해 보인다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await makeTask(page, "하나", await makeProject(page, "zk/note"));
    const community = await makeProject(page, "zk/community");
    await ask(page, "mutation", "tasks:create", { title: "둘", projectId: community, status: "in_review" });
    await makeProject(page, "일");
    await makeProject(page, "일/집안의 아주 긴 이름을 가진 프로젝트라서 한 줄에 다 들어가지 않는 것");
    await tabs(page).getByRole("link", { name: "프로젝트" }).tap();
    await expect(project(all(page), "zk/community")).toBeVisible();
    await expectNoFaults(page, "펼친 묶음", [[390, 844]]);

    await group(all(page), "zk").tap();
    await all(page).getByRole("button", { name: "일 묶음" }).tap();
    await expect(all(page).getByRole("listitem")).toHaveCount(2);
    await expect(all(page).getByRole("listitem").filter({ hasText: "zk" })).toContainText("2개 열림");
    await expect(all(page).getByRole("img", { name: "할 일 1개" })).toBeVisible();
    await expect(all(page).getByRole("img", { name: "리뷰 중 1개" })).toBeVisible();
    await expectNoFaults(page, "접은 묶음", [[390, 844]]);
    await page.reload();
    await expect(group(all(page), "zk")).toHaveAttribute("aria-expanded", "false");
  });
});
