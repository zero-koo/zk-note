/** What was typed in a field that only a button or Enter saves, when the 사용자 leaves it as it is (zk-note#116). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { chooseLogout, signIn } from "./sign-in.ts";

const comment = (page: Page) => page.getByRole("textbox", { name: "댓글" });
const criterion = (page: Page) => page.getByRole("textbox", { name: "완료 조건 추가" });
const newTask = (page: Page) => page.getByRole("textbox", { name: /^새 태스크/u });
const comments = (page: Page) => page.getByRole("list", { name: "타임라인" });

const makeTask = async (page: Page, title: string) => (await ask(page, "mutation", "tasks:create", { title })) as string;
/** Goes to another screen without loading the page anew, so that nothing is asked. */
async function elsewhere(page: Page): Promise<void> {
  await page.getByRole("link", { name: "캘린더", exact: true }).first().click();
  await expect(page).toHaveURL(/calendar/u);
}
async function comeBack(page: Page): Promise<void> {
  await elsewhere(page);
  await page.goBack();
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("쓰다 만 댓글과 새 완료 조건이 태스크마다 남고, 보내면 비워진다", async ({ page }) => {
  const [milk, bread] = [await makeTask(page, "우유"), await makeTask(page, "빵")];
  await page.goto(`/tasks/${milk}`);
  await comment(page).fill("쓰다 만 댓글");
  await criterion(page).fill("쓰다 만 조건");
  await comeBack(page);
  await expect(comment(page)).toHaveValue("쓰다 만 댓글");
  await expect(criterion(page)).toHaveValue("쓰다 만 조건");

  // Kept on this device, so nothing is asked.
  page.on("dialog", (dialog) => {
    throw new Error(dialog.type());
  });
  await page.goto(`/tasks/${bread}`);
  await expect(comment(page)).toHaveValue("");
  await expect(criterion(page)).toHaveValue("");
  await page.goto(`/tasks/${milk}`);
  await expect(comment(page)).toHaveValue("쓰다 만 댓글");

  await expect(criterion(page)).toBeEnabled();
  await criterion(page).press("Enter");
  await expect(criterion(page)).toHaveValue("");
  await expect(page.getByRole("list", { name: "완료 조건" })).toContainText("쓰다 만 조건");
  await page.getByRole("button", { name: "댓글 달기" }).click();
  await expect(comments(page)).toContainText("쓰다 만 댓글");
  await expect(comment(page)).toHaveValue("");
  await comeBack(page);
  await expect(comments(page)).toContainText("쓰다 만 댓글");
  await expect(comment(page)).toHaveValue("");
  await expect(criterion(page)).toHaveValue("");
});

test("보내는 중에 나갔다 돌아와도 보낸 댓글이 칸에 남지 않는다", async ({ network, page }) => {
  await page.goto(`/tasks/${await makeTask(page, "우유")}`);
  await comment(page).fill("보낼 댓글");
  network.holdAnswers();
  await page.getByRole("button", { name: "댓글 달기" }).click();
  await comeBack(page);
  await expect(comment(page)).toHaveValue("보낼 댓글");
  network.releaseAnswers();
  await expect(comments(page)).toContainText("보낼 댓글");
  await expect(comment(page)).toHaveValue("");
});

test("댓글을 보내는 동안 다시 눌러도, 나갔다 돌아와 눌러도 한 번만 달린다", async ({ network, page }) => {
  await page.goto(`/tasks/${await makeTask(page, "우유")}`);
  const send = () => comment(page).press("ControlOrMeta+Enter");
  const sent = () => network.mutations.filter((name) => name === "taskEvents:addComment").length;
  await comment(page).fill("한 번만");
  network.holdAnswers();
  await send();
  await send();
  await comeBack(page);
  await expect(comment(page)).toHaveValue("한 번만");
  await send();
  // Another one need not wait.
  await comment(page).fill("그다음 것");
  await send();
  await expect.poll(sent).toBeGreaterThan(1);
  network.releaseAnswers();
  await expect(comments(page)).toContainText("그다음 것");
  await expect(comment(page)).toHaveValue("");
  await expect(comments(page).getByText("한 번만")).toHaveCount(1);
  expect(sent()).toBe(2);
});

test("새 태스크와 새 프로젝트, 링크, 토큰 이름도 쓰다 만 채로 남는다", async ({ page }) => {
  const project = (await ask(page, "mutation", "projects:create", { name: "여행" })) as string;
  const task = await makeTask(page, "우유");
  const stays = async (at: string, field: () => Locator, text: string) => {
    await page.goto(at);
    await field().fill(text);
    await comeBack(page);
    await expect(field()).toHaveValue(text);
  };
  await stays("/tasks", () => newTask(page), "목록에 쓰다 만 것");
  await stays(`/projects/${project}`, () => newTask(page), "프로젝트에 쓰다 만 것");
  await stays("/projects", () => page.getByRole("textbox", { name: "새 프로젝트 이름" }), "쓰다 만 프로젝트");
  await stays("/templates", () => page.getByRole("textbox", { name: "새 템플릿 이름" }), "쓰다 만 템플릿");
  await stays("/settings", () => page.getByRole("textbox", { name: "토큰 이름" }), "쓰다 만 토큰");
  await page.goto("/calendar");
  await newTask(page).fill("그날의 쓰다 만 것");
  await page
    .getByRole("link", { name: /^태스크/u })
    .first()
    .click();
  await expect(newTask(page)).toHaveValue("목록에 쓰다 만 것");
  await page.goBack();
  await expect(newTask(page)).toHaveValue("그날의 쓰다 만 것");

  await page.goto(`/tasks/${task}`);
  await page.getByRole("button", { name: "링크 추가" }).click();
  const url = page.getByRole("textbox", { name: "주소" });
  await url.fill("https://example.com/a");
  await comeBack(page);
  await expect(url).toHaveValue("https://example.com/a");
  await expect(url).not.toBeFocused();
  // Emptied to be typed anew, the form stays.
  await url.fill("");
  await expect(url).toBeVisible();
  await page.getByRole("button", { name: "취소" }).click();
  await comeBack(page);
  await expect(page.getByRole("button", { name: "링크 추가" })).toBeVisible();
  await expect(url).toHaveCount(0);
});

test("쓰다 만 링크는 끊긴 채 켜면 잠겼다가, 이어지면 그대로 넣을 수 있다", async ({ network, page }) => {
  await page.goto(`/tasks/${await makeTask(page, "우유")}`);
  await page.getByRole("button", { name: "링크 추가" }).click();
  const url = page.getByRole("textbox", { name: "주소" });
  await url.fill("https://example.com/a");
  await untilKept(page, "tasks:get", "우유");
  await network.cutBackend();
  await page.reload();
  await expect(url).toHaveValue("https://example.com/a");
  await expect(url).toBeDisabled();
  await expect(page.getByRole("button", { name: "추가", exact: true })).toBeDisabled();
  await network.restoreBackend();
  await page.getByRole("button", { name: "추가", exact: true }).click();
  await expect(page.getByRole("list", { name: "링크" }).getByRole("link")).toHaveCount(1);
  await comeBack(page);
  await expect(page.getByRole("button", { name: "링크 추가" })).toBeVisible();
  await expect(url).toHaveCount(0);
});

test("로그아웃하면 쓰다 만 글이 이 기기에서 지워진다", async ({ page, user }) => {
  const at = `/tasks/${await makeTask(page, "우유")}`;
  await page.goto(at);
  await comment(page).fill("남기지 않을 댓글");
  await comeBack(page);
  await expect(comment(page)).toHaveValue("남기지 않을 댓글");
  const reloaded = page.waitForEvent("load");
  await chooseLogout(page);
  await reloaded;
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("남기지 않을 댓글");
  await signIn(page, user);
  await page.goto(at);
  await expect(comment(page)).toHaveValue("");
});
