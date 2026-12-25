import type { CDPSession, Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { compose } from "./ime.ts";
import type { Network } from "./network.ts";
import { body, onAnotherDevice, openNewNote, untilWritable, withTask } from "./notes.ts";
import { signIn } from "./sign-in.ts";

/** Writes 「새 」 on a new checkbox and goes on to compose 「안」 while the answer that makes its 태스크 is on its way. */
async function composeBeforeAnswer(page: Page, editor: Locator, network: Network): Promise<CDPSession> {
  const creates = () => network.mutations.filter((name) => name === "taskEdits:applyCreate").length;
  const before = creates();
  await untilWritable(page, editor);
  // Edits are sent one at a time: with the answer to an earlier one held, the 태스크 would not be asked for.
  await expect.poll(() => drafts(page)).toEqual([]);
  network.holdAnswers();
  await editor.locator("p").last().click();
  await page.keyboard.type("[ ] 새 ");
  await expect.poll(creates).toBe(before + 1);
  const ime = await page.context().newCDPSession(page);
  for (const text of ["ㅇ", "아", "안"]) {
    await compose(ime, text);
  }
  await expect(editor.locator("li").last()).toHaveText(/새 안$/u);
  return ime;
}

/**
 * Watches what is rendered before the caret's line, which an on-screen
 * keyboard keeps count of, and tells whether any of it came, went or was
 * replaced since, even for a moment. See-through still counts as rendered.
 */
async function watchBeforeLine(editor: Locator): Promise<() => Promise<boolean>> {
  const watch = await editor.evaluateHandle((root) => {
    const rendered = () => {
      const line = getSelection()!.focusNode!.parentElement!.closest("p")!;
      return [...root.querySelectorAll("*")].filter(
        (el) =>
          // biome-ignore lint/suspicious/noBitwiseOperators: The answer is a set of bits.
          el.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING &&
          el.checkVisibility({ visibilityProperty: true }),
      );
    };
    const before = rendered();
    const state = { disturbed: false };
    new MutationObserver(() => {
      const now = rendered();
      if (now.length !== before.length || now.some((el, i) => el !== before[i])) {
        state.disturbed = true;
      }
    }).observe(root, { subtree: true, childList: true, attributes: true });
    return state;
  });
  return () => watch.evaluate(({ disturbed }) => disturbed);
}

/** This device has heard that the 태스크 is made. Its checkbox gets the id once nothing is being composed. */
const untilMade = (page: Page) =>
  expect.poll(async () => (await drafts(page)).filter(({ value }) => value.includes("newTask"))).toEqual([]);

/** The 태스크 list holds the 태스크 once. */
async function expectOneTask(page: Page, title: string): Promise<void> {
  await page.goto("/tasks");
  await expect(page.getByRole("checkbox", { name: title, exact: true })).toHaveCount(1);
}

test.describe("새 체크박스의 태스크가 한글을 조합하는 중에 만들어진다", () => {
  async function expectUndisturbed(page: Page, editor: Locator, network: Network): Promise<void> {
    const ime = await composeBeforeAnswer(page, editor, network);
    const line = editor.locator("li").last();
    const disturbed = await watchBeforeLine(editor);
    network.releaseAnswers();
    await untilMade(page);

    await compose(ime, "안녕");
    await ime.send("Input.insertText", { text: "안녕" });
    await expect(line.locator("p")).toHaveText("새 안녕");
    await expect(line).toHaveAttribute("data-task-id", /^(?!local-)/u);
    await line.hover();
    await expect(line.getByRole("button", { name: "상세 쓰기" })).toHaveCSS("opacity", "1");
    expect(await disturbed()).toBe(false);
  }

  test("노트에서 커서 앞이 그대로다", async ({ page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    await expectUndisturbed(page, body(page), network);
    await expect(page.getByText("저장됨")).toBeVisible();
    await expectOneTask(page, "새 안녕");
  });

  test("위에 접힌 태스크가 있어도 커서 앞이 그대로다", async ({ page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    const editor = body(page);
    await editor.click();
    await page.keyboard.type("[ ] 위");
    await expect(withTask(editor)).toHaveCount(1);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await editor.locator("li").hover();
    await editor.getByRole("button", { name: "상세 쓰기" }).click();
    await page.keyboard.type("위의 상세");
    await editor.getByRole("button", { name: "상세 접기" }).click();
    await expect(editor.getByText("위의 상세")).toBeHidden();
    await expect.poll(() => network.mutations).toContain("taskEdits:applyDetail");
    await expectUndisturbed(page, editor, network);
  });

  test("서버의 답이 오기 전에 상세를 써도 답이 온 뒤에 그대로다", async ({ page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    await untilWritable(page);
    network.holdAnswers();
    await body(page).click();
    await page.keyboard.type("[ ] 새");
    await expect(body(page).locator('li[data-task-id^="local-"]')).toHaveCount(1);
    await body(page).locator("li").hover();
    await body(page).getByRole("button", { name: "상세 쓰기" }).click();
    await page.keyboard.type("상세의 ");
    network.releaseAnswers();
    await expect(withTask(body(page))).toHaveCount(1);
    await page.keyboard.type("글");
    await expect(page.getByText("저장됨")).toBeVisible();
    await page.goto(`/tasks/${await withTask(body(page)).getAttribute("data-task-id")}`);
    await expect(page.getByLabel("새 상세")).toHaveText("상세의 글");
  });

  test("태스크 상세에서 커서 앞이 그대로다", async ({ page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("[ ] 상위");
    const id = await withTask(body(page)).getAttribute("data-task-id");
    await page.goto(`/tasks/${id}`);
    const detail = page.getByLabel("상위 상세");
    await expect(detail).toBeVisible();
    await expectUndisturbed(page, detail, network);
  });

  test("그대로 화면을 떠나도 글과 태스크가 하나씩 남는다", async ({ browser, page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    const url = page.url();
    await composeBeforeAnswer(page, body(page), network);
    network.releaseAnswers();
    await untilMade(page);
    await page.getByRole("link", { name: /^태스크/u }).click();
    await expect(page).toHaveURL(/\/tasks$/u);

    const other = await onAnotherDevice(browser, user, page);
    await other.goto(url);
    await expect(withTask(body(other)).locator("p")).toHaveText("새 안");
    await expectOneTask(other, "새 안");
  });

  test("태스크를 조회한 답이 오기 전에 떠나도 조합하던 글자가 제목에 남는다", async ({ browser, page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    const url = page.url();
    await composeBeforeAnswer(page, body(page), network);
    network.holdAnswersOnceAsked("tasks:lookup");
    network.releaseAnswers();
    await untilMade(page);
    await expect.poll(() => network.isHoldingAnswers).toBe(true);
    await page.getByRole("link", { name: /^태스크/u }).click();
    await expect(body(page)).toHaveCount(0);
    network.releaseAnswers();
    await expectOneTask(page, "새 안");

    const other = await onAnotherDevice(browser, user, page);
    await other.goto(url);
    await expect(withTask(body(other)).locator("p")).toHaveText("새 안");
  });

  test("답이 오기 전에 연결이 끊겨도 글과 태스크가 하나씩 남는다", async ({ browser, page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    const ime = await composeBeforeAnswer(page, body(page), network);
    await network.goOffline();
    network.releaseAnswers();
    await compose(ime, "안녕");
    await network.goOnline();
    await untilMade(page);
    await ime.send("Input.insertText", { text: "안녕" });
    await expect(withTask(body(page))).toHaveCount(1);

    const other = await onAnotherDevice(browser, user, page);
    await expect(withTask(body(other)).locator("p")).toHaveText("새 안녕");
    await expectOneTask(other, "새 안녕");
  });
});
