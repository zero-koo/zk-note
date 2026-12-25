/** What of a 노트 comes along where only text can be pasted, as in a messenger (zk-note#92). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { picture, store } from "./files.ts";
import { test } from "./fixtures.ts";
import { ask, body, noteId, openNewNote, saveElsewhere } from "./notes.ts";
import { signIn } from "./sign-in.ts";

const text = (words: string) => ({ type: "text", text: words });
const line = (...content: object[]) => ({ type: "paragraph", content });
const attachment = (attachmentId: string) => ({ type: "attachment", attrs: { attachmentId } });

const copiedText = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test.beforeEach(async ({ context, network: _, page, user }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, user);
  const plan = await ask(page, "mutation", "notes:create", { title: "여행 계획" });
  const taskId = await ask(page, "mutation", "tasks:create", { title: "표 예매" });
  await openNewNote(page);
  const photo = await store(page, { name: "바다.png", type: "image/png", body: await picture(page) });
  const file = await store(page, { name: "예약 확인서.txt", type: "text/plain", body: Buffer.from("확인") });
  await saveElsewhere(page, noteId(page), {
    type: "doc",
    content: [
      line(text("앞"), { type: "wikiLink", attrs: { target: "여행 계획", noteId: plan } }, text("뒤")),
      { type: "taskList", content: [{ type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] }] },
      { type: "bulletList", content: [{ type: "listItem", attrs: { checked: true }, content: [line(text("여권"))] }] },
      attachment(photo),
      attachment(file),
      line(text("끝")),
    ],
  });
  await expect(body(page).getByText("예약 확인서.txt")).toBeVisible();
  await expect(body(page).getByRole("img", { name: "바다.png" })).toBeVisible();
  await expect(body(page).getByText("표 예매")).toBeVisible();
});

test("고른 글을 복사하면 노트 링크, 태스크, 체크박스, 첨부의 이름이 남고, 앱 안에 붙이면 그대로다", async ({ page }) => {
  await body(page).getByText("끝", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  expect(await copiedText(page)).toBe(
    ["앞[[여행 계획]]뒤", "표 예매", "여권", "바다.png", "예약 확인서.txt", "끝"].join("\n\n"),
  );

  await openNewNote(page);
  await body(page).click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(body(page).locator('.wiki-link[data-link-state="linked"]')).toHaveText("여행 계획");
  await expect(body(page).getByRole("checkbox", { name: "태스크 표 예매" })).toBeVisible();
  await expect(body(page).getByRole("checkbox", { name: "체크박스 여권" })).toBeChecked();
  await expect(body(page).locator("[data-attachment-id]")).toHaveCount(2);
});

const choose = async (page: Page, block: Locator, item: string) => {
  await block.hover();
  await page.getByRole("button", { name: "블록 메뉴" }).click();
  await page.getByRole("menuitem", { name: item }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
};
const copyBlock = (page: Page, block: Locator) => choose(page, block, "복사");
const pasteBelow = (page: Page, block: Locator) => choose(page, block, "아래에 붙여넣기");

test("블록 메뉴로 복사해도 그 블록의 이름이 남는다", async ({ page }) => {
  // Text picked elsewhere is not what is copied.
  await body(page).getByText("끝", { exact: true }).dblclick();
  await copyBlock(page, body(page).locator("p").first());
  await expect.poll(() => copiedText(page)).toBe("앞[[여행 계획]]뒤");
  await copyBlock(page, body(page).getByText("여권"));
  await expect.poll(() => copiedText(page)).toBe("여권");
  await copyBlock(page, body(page).getByText("예약 확인서.txt"));
  await expect.poll(() => copiedText(page)).toBe("예약 확인서.txt");
});

test("글이 없는 블록을 블록 메뉴로 복사하면 골라 둔 글이 아니라 그 블록이 복사된다", async ({ page }) => {
  await saveElsewhere(page, noteId(page), {
    type: "doc",
    content: [line(text("골라 둔 글")), { type: "horizontalRule" }, line(text("끝"))],
  });
  await body(page).getByText("골라 둔 글").click({ clickCount: 3 });
  expect(await page.evaluate(() => getSelection()?.toString())).toContain("골라 둔 글");
  await page.evaluate(() => navigator.clipboard.writeText("전에 복사한 글"));

  await copyBlock(page, body(page).locator("hr"));
  await expect.poll(() => copiedText(page)).not.toBe("전에 복사한 글");
  expect(await copiedText(page)).toBe("");

  await pasteBelow(page, body(page).getByText("끝", { exact: true }));
  await expect(body(page).locator("hr")).toHaveCount(2);
  await expect(body(page).getByText("골라 둔 글")).toHaveCount(1);
});

test("아직 불러오지 못한 첨부를 블록 메뉴로 복사해도 골라 둔 글이 아니라 그 첨부가 복사된다", async ({ network, page }) => {
  const file = await store(page, { name: "계약서.txt", type: "text/plain", body: Buffer.from("계약") });
  network.holdAnswersOnceAsked("attachments:get");
  await saveElsewhere(page, noteId(page), {
    type: "doc",
    content: [line(text("골라 둔 글")), attachment(file), line(text("끝"))],
  });
  await body(page).getByText("골라 둔 글").click({ clickCount: 3 });
  await page.evaluate(() => navigator.clipboard.writeText("전에 복사한 글"));

  await copyBlock(page, body(page).locator("[data-attachment-id]"));
  await expect.poll(() => copiedText(page)).not.toBe("전에 복사한 글");
  expect(network.isHoldingAnswers).toBe(true);
  await expect(body(page).getByText("계약서.txt")).toHaveCount(0);
  expect(await copiedText(page)).toBe("");

  await pasteBelow(page, body(page).getByText("끝", { exact: true }));
  network.releaseAnswers();
  await expect(body(page).getByText("계약서.txt")).toHaveCount(2);
});
