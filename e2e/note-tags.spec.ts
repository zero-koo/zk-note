/** 태그 of 노트 (ADR-0038, zk-note#29): text in the body, renamed in every 노트 at once. */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import { ask, body, makeNote, onAnotherDevice, openNewNote, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";
import { toNotes } from "./tabs.ts";

const status = (page: Page, text: string) => page.getByRole("status").and(page.getByText(text, { exact: true }));
const saved = (page: Page) => expect(status(page, "저장됨")).toBeVisible();
const rename = (page: Page, from: string, to: string) => ask(page, "mutation", "tags:rename", { from, to });
const titles = async (page: Page) =>
  ((await ask(page, "query", "notes:list", {})) as { title: string }[]).map((note) => note.title);

const title = (page: Page) => page.getByLabel("노트 제목");
const painted = (page: Page) => body(page).locator(".tag");
const suggestions = (page: Page) => page.getByRole("listbox", { name: "태그" });
const tagList = (page: Page) => page.getByRole("list", { name: "태그 바로가기" });
const tagged = (page: Page, tag: string) => page.getByRole("list", { name: `#${tag} 노트` });

/** Opens a new 노트 called `name` that says `text`. */
async function begin(page: Page, name: string, text: string): Promise<void> {
  await openNewNote(page);
  await title(page).fill(name);
  await write(page, text);
  await expect(body(page)).toContainText(text.trim());
  await page.keyboard.press("Escape");
  await saved(page);
}

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("다른 기기가 태그의 이름을 바꿔도 끊긴 동안 쓴 글이 충돌 사본 없이 새 이름으로 들어간다", async ({
  browser,
  page,
  user,
  network,
}) => {
  await openNewNote(page);
  await write(page, "#여행 가자");
  await saved(page);
  const other = await onAnotherDevice(browser, user, page);
  await expect(body(other)).toHaveText("#여행 가자");

  await network.cutBackend();
  await write(page, ", 끊긴 동안 쓴 글");
  await expect(status(page, "이 기기에 저장됨 — 연결되면 보냅니다")).toBeVisible();
  await rename(other, "여행", "휴가");
  await expect(body(other)).toHaveText("#휴가 가자");

  await network.restoreBackend();
  await expect(body(page)).toHaveText("#휴가 가자, 끊긴 동안 쓴 글");
  await expect(body(other)).toHaveText("#휴가 가자, 끊긴 동안 쓴 글");
  await write(page, ", 이어서");
  await expect(body(other)).toHaveText("#휴가 가자, 끊긴 동안 쓴 글, 이어서");
  expect((await titles(page)).filter((name) => name.includes("충돌 사본"))).toEqual([]);
});

test("쓰는 도중에 태그의 이름이 바뀌어도 쓰던 글이 남는다", async ({ page }) => {
  await openNewNote(page);
  await write(page, "#여행 ");
  await saved(page);

  await Promise.all([page.keyboard.type("하나 둘 셋 넷 다섯 여섯", { delay: 40 }), rename(page, "여행", "휴가")]);

  await expect(body(page)).toHaveText("#휴가 하나 둘 셋 넷 다섯 여섯");
  await saved(page);
  expect((await titles(page)).filter((name) => name.includes("충돌 사본"))).toEqual([]);
});

test("태그를 적으면 칠해지고, 있는 태그로 이어 쓰고, 사이드바에서 하위 태그까지 모아 본다", async ({ page }) => {
  await begin(page, "제주 일정", "#여행/제주 가자");
  await expect(painted(page)).toHaveText(["#여행/제주"]);
  await openNewNote(page);
  await title(page).fill("짐");
  await write(page, "#여");
  await expect(suggestions(page).getByRole("option")).toHaveText(["#여행", "#여행/제주"]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.type("에서, #여행");
  // Typed whole: Enter ends the line, as with no list there.
  await expect(suggestions(page).getByRole("option", { name: "#여행/제주" })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.type("#12 #fff 다음 줄");
  await expect(painted(page)).toHaveText(["#여행/제주", "#여행"]);
  await expect(body(page).locator("p")).toHaveText(["#여행/제주 에서, #여행", "#12 #fff 다음 줄"]);
  await saved(page);

  await expect(tagList(page).getByRole("link")).toHaveCount(2);
  await tagList(page).getByRole("link", { name: "여행/제주 노트 2개" }).click();
  await expect(tagged(page, "여행/제주").getByRole("link")).toHaveText([/짐/u, /제주 일정/u]);
  await page.getByRole("link", { name: "#여행", exact: true }).click();
  await tagged(page, "여행")
    .getByRole("link", { name: /제주 일정/u })
    .click();
  await expect(title(page)).toHaveValue("제주 일정");
});

test("한글을 조합하는 동안에도 태그가 이어지고, 조합이 끝나면 칠해진다", async ({ page }) => {
  await openNewNote(page);
  await write(page, "#");
  const ime = await page.context().newCDPSession(page);
  for (const text of ["ㅇ", "여"]) {
    await compose(ime, text);
  }
  await ime.send("Input.insertText", { text: "여" });
  for (const text of ["ㅎ", "해", "행"]) {
    await compose(ime, text);
  }
  await expect(body(page)).toHaveText("#여행");
  await ime.send("Input.insertText", { text: "행" });
  await page.keyboard.type(" 가자");
  await expect(body(page)).toHaveText("#여행 가자");
  await expect(painted(page)).toHaveText(["#여행"]);
});

test("끊긴 채로 태그를 붙이고 보고, 껐다 켜도 남고, 연결되면 올라간다", async ({ page, network }) => {
  await begin(page, "제주 일정", "#여행 가자");
  await untilKept(page, "tags:list", "여행");
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
  await makeNote(page);
  await title(page).fill("짐");
  await write(page, "#여행/짐 싸기");
  await expect(tagList(page).getByRole("link", { name: "여행 노트 2개" })).toBeVisible();

  const look = async () => {
    await tagList(page).getByRole("link", { name: "여행 노트 2개" }).click();
    await expect(tagged(page, "여행").getByRole("link")).toHaveText([/짐/u, /제주 일정/u]);
  };
  await look();
  await expect(page.getByRole("button", { name: "#여행 메뉴" })).toBeDisabled();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("#여행/");
  await expect(page.getByRole("option", { name: "#여행/짐" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(tagged(page, "여행/짐").getByRole("link")).toHaveCount(1);
  await expect.poll(async () => (await drafts(page)).length).toBeGreaterThan(0);
  await page.goto("/tasks");
  await look();

  await network.restoreBackend();
  await expect.poll(() => drafts(page)).toEqual([]);
  const { notes } = (await ask(page, "query", "tags:list", {})) as { notes: { title: string; tags: string[] }[] };
  expect(notes.map((note) => [note.title, ...note.tags])).toEqual(
    expect.arrayContaining([
      ["짐", "여행/짐"],
      ["제주 일정", "여행"],
    ]),
  );
});

test("화면에서 태그의 이름을 바꾸고 지우면 노트의 글이 바뀌고, 몇 개인지 먼저 보인다", async ({ page }) => {
  await begin(page, "제주 일정", "#여행/제주 가자");
  await begin(page, "짐", "#여행 싸기");
  await tagList(page).getByRole("link", { name: "여행 노트 2개" }).click();
  const choose = async (tag: string, item: string) => {
    await page.getByRole("button", { name: `#${tag} 메뉴` }).click();
    await page.getByRole("menuitem", { name: item }).click();
    await expect(page.getByRole("alertdialog")).toContainText("노트 2개의 글에서");
  };
  await choose("여행", "이름 바꾸기");
  await page.getByRole("textbox", { name: "태그 이름" }).fill("휴가");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "#휴가" })).toBeVisible();
  await expect(tagList(page).getByRole("link")).toHaveText([/휴가/u, /제주/u]);

  await choose("휴가", "지우기");
  await page.getByRole("button", { name: "태그 지우기" }).click();
  await expect(tagList(page)).toHaveCount(0);
  await page.getByRole("list", { name: "노트 목록" }).getByRole("link", { name: "제주 일정" }).first().click();
  await expect(body(page)).toHaveText("휴가/제주 가자");
});

test("폴더에 든 노트도 목록에 있고, 휴대폰의 노트 탭과 검색에서 태그를 연다", async ({ page }) => {
  const parentId = await ask(page, "mutation", "folders:create", { name: "업무" });
  const folderId = await ask(page, "mutation", "folders:create", { name: "안쪽", parentId });
  await ask(page, "mutation", "notes:create", { title: "폴더 속 노트", folderId });
  await begin(page, "제주 일정", "#여행 가자");
  const list = page.getByRole("list", { name: "노트 목록" });
  await expect(list.getByRole("link")).toHaveText(["제주 일정", "폴더 속 노트"]);
  await expect(page.getByText("업무")).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("#여");
  await page.getByRole("dialog", { name: "검색" }).getByText("#여행", { exact: true }).click();
  await expect(tagged(page, "여행").getByRole("link")).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await toNotes(page);
  await expect(list.getByRole("link")).toHaveCount(2);
  await tagList(page).getByRole("link", { name: "여행 노트 1개" }).click();
  await tagged(page, "여행").getByRole("link", { name: "제주 일정" }).click();
  await expect(body(page)).toHaveText("#여행 가자");
});
