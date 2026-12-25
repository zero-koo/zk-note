/** A look at the 노트 a link points at, without going there (zk-note#42). */

import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { withoutFrames } from "./frames.ts";
import { ask, body, noteId, openNewNote, saveElsewhere } from "./notes.ts";
import { letPass } from "./pause.ts";
import { signIn, type User } from "./sign-in.ts";

const text = (words: string, ...marks: string[]) => ({ type: "text", text: words, marks: marks.map((type) => ({ type })) });
const line = (...content: object[]) => ({ type: "paragraph", content });
const link = (target: string, id: string) => ({ type: "wikiLink", attrs: { target, noteId: id } });

const preview = (page: Page) => page.getByRole("dialog", { name: "노트 미리보기" });
const wikiLink = (page: Page, name: string) => body(page).locator(".wiki-link", { hasText: name });

const make = (page: Page, title: string) => ask(page, "mutation", "notes:create", { title }) as Promise<string>;

/** Opens a 노트 with a link to each of a 노트 with something in it, a day, one in the 휴지통 and one deleted for good. */
async function openLinks(page: Page, user: User): Promise<string> {
  await signIn(page, user);
  const [plan, trashed, gone] = [await make(page, "여행 계획"), await make(page, "버린 노트"), await make(page, "없앤 노트")];
  const day = (await ask(page, "mutation", "dailyNotes:open", { date: "2025-11-05" })) as string;
  const tasks: unknown[] = [];
  for (const [title, status] of [
    ["숙소 예약", "done"],
    ["표 예매", "in_progress"],
  ]) {
    tasks.push(await ask(page, "mutation", "tasks:create", { title, status }));
  }
  await saveElsewhere(page, plan, {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [text("강릉")] },
      line(text("바다를 "), text("오래", "bold"), text(" 본다")),
      { type: "taskList", content: tasks.map((taskId) => ({ type: "taskItem", attrs: { taskId }, content: [line()] })) },
      ...Array.from({ length: 20 }, (_, i) => line(text(`${i + 1}번째 줄`))),
    ],
  });
  await ask(page, "mutation", "notes:trash", { noteId: trashed });
  await ask(page, "mutation", "notes:remove", { noteId: gone });
  await openNewNote(page);
  const links = [link("여행 계획", plan), link("2025-11-05", day), link("버린 노트", trashed), link("없앤 노트", gone)];
  await saveElsewhere(page, noteId(page), { type: "doc", content: links.map((each) => line(text("글 "), each)) });
  await expect(body(page).locator('[data-link-state="broken"]')).toHaveCount(2);
  return plan;
}

const hover = async (page: Page, name: string) => {
  await page.mouse.move(700, 700);
  await expect(preview(page)).toHaveCount(0);
  await wikiLink(page, name).hover();
};

/** Puts the cursor at the end of a line. The editor hears of the move a moment after the browser made it, later than the next key here. */
async function putCursorAfter(page: Page, paragraph: Locator): Promise<void> {
  await paragraph.click({ position: { x: 200, y: 8 } });
  await page.evaluate(() => new Promise((heard) => requestAnimationFrame(() => setTimeout(heard))));
}

test("링크에 마우스를 올리면 그 자리에서 앞부분이 보이고, 고칠 수 없으며, 벗어나면 닫힌다", async ({
  page,
  network: _,
  user,
}) => {
  await openLinks(page, user);
  const url = page.url();
  await wikiLink(page, "여행 계획").hover();

  await expect(preview(page).getByRole("heading", { name: "여행 계획" })).toBeVisible();
  await expect(preview(page)).toContainText("태스크 1/2 완료");
  await expect(preview(page).locator("h2", { hasText: "강릉" })).toBeVisible();
  await expect(preview(page).locator("strong")).toHaveText("오래");
  await expect(preview(page).locator('li[data-status="in_progress"]')).toContainText("표 예매");
  await expect(preview(page)).toContainText("4번째 줄");
  await expect(preview(page)).not.toContainText("5번째 줄");
  expect(page.url()).toBe(url);

  const box = (await preview(page).getByRole("checkbox").nth(1).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await letPass(page, 500);
  await expect(preview(page)).toBeVisible();
  await page.mouse.down();
  await page.mouse.up();
  await expect(preview(page).getByRole("checkbox").nth(1)).not.toBeChecked();
  await page.mouse.move(700, 700);
  await expect(preview(page)).toHaveCount(0);

  await wikiLink(page, "여행 계획").click();
  await expect(page.getByLabel("노트 제목")).toHaveValue("여행 계획");
});

test("데일리 노트, 휴지통에 있는 노트, 지워진 노트의 링크도 알맞게 보인다", async ({ page, network: _, user }) => {
  await openLinks(page, user);
  await hover(page, "2025-11-05");
  await expect(preview(page).getByRole("heading", { name: "2025년 11월 5일 수요일" })).toBeVisible();
  await expect(preview(page)).toContainText("보일 글이 없습니다");
  await hover(page, "버린 노트");
  await expect(preview(page)).toContainText("휴지통에 있는 노트입니다");
  await hover(page, "없앤 노트");
  await expect(preview(page)).toContainText("완전히 지워진 노트입니다");
});

test("커서가 링크 옆에 있으면 ⌥↵ 로 열고, Esc 로 쓰던 자리에 돌아오고, Enter 로 그 노트에 간다", async ({
  page,
  network: _,
  user,
}) => {
  await openLinks(page, user);
  await body(page)
    .locator("p")
    .first()
    .click({ position: { x: 2, y: 8 } });
  // Over 「글 」, onto the link, and past it.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("ArrowRight");
  }
  await page.keyboard.press("Alt+Enter");
  await expect(preview(page)).toContainText("바다를");
  await expect(preview(page).getByRole("button", { name: "노트 열기" })).toBeFocused();

  // The mouse passing over another link leaves it as it is.
  await wikiLink(page, "없앤 노트").dispatchEvent("pointerover", { pointerType: "mouse", bubbles: true });
  await letPass(page, 600);
  await body(page).locator("p").last().dispatchEvent("pointerover", { pointerType: "mouse", bubbles: true });
  await letPass(page, 400);
  await expect(preview(page)).toContainText("바다를");

  await page.keyboard.press("Escape");
  await expect(preview(page)).toHaveCount(0);
  await page.keyboard.type("에서");
  await expect(body(page).locator("p").first()).toHaveText("글 여행 계획에서");

  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await wikiLink(page, "여행 계획").hover();
  await expect(preview(page)).toBeVisible();
  await page.keyboard.press("Alt+Enter");
  await expect(preview(page).getByRole("button", { name: "노트 열기" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("노트 제목")).toHaveValue("여행 계획");
});

test("⌥↵ 로 열자마자 누른 키는 노트에 써지지 않고 미리보기가 받는다", async ({ page, network: _, user }) => {
  await openLinks(page, user);
  const written = await body(page).innerText();
  await putCursorAfter(page, body(page).locator("p").last());
  await withoutFrames(page, async () => {
    await page.keyboard.press("Alt+Enter");
    await expect(preview(page)).toContainText("지워진 노트입니다");
    await page.keyboard.press("Enter");
  });
  await expect(preview(page)).toBeVisible();
  expect(await body(page).innerText()).toBe(written);
  await page.keyboard.press("Escape");

  await putCursorAfter(page, body(page).locator("p").first());
  await withoutFrames(page, async () => {
    await page.keyboard.press("Alt+Enter");
    await expect(preview(page).getByRole("button", { name: "노트 열기" })).toBeVisible();
    await page.keyboard.press("Enter");
  });
  await expect(page.getByLabel("노트 제목")).toHaveValue("여행 계획");
  await page.goBack();
  await expect(wikiLink(page, "여행 계획")).toBeVisible();
  expect(await body(page).innerText()).toBe(written);
});

test("직접 쓴 이름의 링크도 미리 보고, 거기서 열면 이어지며, 자기 자신의 링크에서 열면 닫힌다", async ({
  page,
  network: _,
  user,
}) => {
  const plan = await openLinks(page, user);
  const from = noteId(page);
  await page.getByLabel("노트 제목").fill("쓰던 노트");
  await body(page)
    .locator("p")
    .first()
    .click({ position: { x: 2, y: 8 } });
  await page.keyboard.type("[[여행 계획]]");
  const typed = wikiLink(page, "여행 계획").first();
  await expect(typed).toHaveAttribute("data-link-state", "matched");
  await page.keyboard.press("Alt+Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("노트 제목")).toHaveValue("여행 계획");
  await page.goBack();
  await expect(typed).toHaveAttribute("data-link-state", "linked");
  // Saved with its id, as the other link to it was, or the next save here would be over the one from elsewhere.
  await expect
    .poll(async () => ((await ask(page, "query", "notes:getBody")) as { doc: string }).doc.split(plan).length - 1)
    .toBe(2);

  await saveElsewhere(page, from, { type: "doc", content: [line(link("쓰던 노트", from))] });
  await expect(wikiLink(page, "쓰던 노트")).toHaveAttribute("data-link-state", "linked");
  await putCursorAfter(page, body(page).locator("p").first());
  await page.keyboard.press("Alt+Enter");
  await expect(preview(page).getByRole("button", { name: "노트 열기" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(preview(page)).toHaveCount(0);
});

test("링크에 올릴 때만 묻고, 한 번 본 것은 연결 없이도 바로 보인다", async ({ page, network, user }) => {
  const plan = await openLinks(page, user);
  await page.reload();
  await expect(wikiLink(page, "여행 계획")).toHaveAttribute("data-link-state", "linked");
  await letPass(page, 1000);
  const bodiesAsked = () =>
    network.queries.filter(({ name, args }) => name === "notes:getBody" && (args as { noteId: string }).noteId === plan);
  expect(network.queries.map(({ name }) => name)).toContain("notes:linkTargets");
  expect(bodiesAsked()).toHaveLength(0);

  await wikiLink(page, "여행 계획").hover();
  await expect(preview(page)).toContainText("바다를");
  expect(bodiesAsked()).toHaveLength(1);

  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
  await hover(page, "여행 계획");
  await expect(preview(page)).toContainText("바다를");
  await expect(preview(page)).toContainText("태스크 1/2 완료");
  await hover(page, "2025-11-05");
  await expect(preview(page)).toContainText("연결되면 보입니다");
});

test.describe("휴대폰", () => {
  test.use({ hasTouch: true, isMobile: true });

  /** Rests a finger on the link for `ms`, `dy` below where it came down. */
  async function press(page: Page, ms: number, dy = 0) {
    const touch = await page.context().newCDPSession(page);
    const box = (await wikiLink(page, "여행 계획").boundingBox())!;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    if (dy !== 0) {
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x, y: at.y + dy }] });
    }
    await letPass(page, ms);
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }

  test("링크를 길게 누르면 아래에서 올라온 판에 보이고, 짧게 누르면 그 노트로 간다", async ({ page, network: _, user }) => {
    await openLinks(page, user);
    await page.setViewportSize({ width: 390, height: 844 });
    const url = page.url();
    await press(page, 800, 60);
    await expect(preview(page)).toHaveCount(0);

    await press(page, 800);
    await expect(preview(page)).toContainText("바다를");
    await letPass(page, 500);
    await expect(preview(page)).toBeVisible();
    expect(page.url()).toBe(url);
    // The title was picked as the 노트 opened, and stays so.
    expect(await page.evaluate(() => getSelection()?.toString())).not.toContain("여행 계획");
    await preview(page).getByRole("button", { name: "노트 열기" }).tap();
    await expect(page.getByLabel("노트 제목")).toHaveValue("여행 계획");
    await expect(preview(page)).toHaveCount(0);

    await page.goBack();
    await expect(wikiLink(page, "여행 계획")).toBeVisible();
    await wikiLink(page, "여행 계획").tap();
    await expect(page.getByLabel("노트 제목")).toHaveValue("여행 계획");
  });

  test("쓰던 중에 길게 누르면 판이 열린 동안 블록 막대가 없고, 닫으면 커서와 함께 돌아온다", async ({
    page,
    network: _,
    user,
  }) => {
    await openLinks(page, user);
    await page.setViewportSize({ width: 390, height: 844 });
    const bar = page.getByRole("toolbar", { name: "블록" });
    await body(page)
      .locator("p")
      .first()
      .tap({ position: { x: 2, y: 8 } });
    await expect(bar).toBeVisible();

    await press(page, 800);
    await expect(preview(page)).toContainText("바다를");
    await expect(bar).toHaveCount(0);
    await preview(page).getByRole("button", { name: "노트 열기" }).click({ trial: true });

    await page.keyboard.press("Escape");
    await expect(preview(page)).toHaveCount(0);
    await expect(bar).toBeVisible();
    await expect(body(page)).toBeFocused();
    expect(await page.evaluate(() => getSelection()?.toString())).toBe("");

    // A sheet leaves the rest of the screen in use, so the editor may have the cursor under it.
    await press(page, 800);
    await expect(preview(page)).toBeVisible();
    await body(page).focus();
    await expect(bar).toHaveCount(1);
    await expect(preview(page)).toBeVisible();
    const { x, y, width, height } = (await bar.boundingBox())!;
    const isCovered = await preview(page).evaluate((sheet, at) => sheet.contains(document.elementFromPoint(at.x, at.y)), {
      x: x + width / 2,
      y: y + height / 2,
    });
    expect(isCovered).toBe(true);
  });
});
