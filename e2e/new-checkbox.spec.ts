import type { CDPSession, Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import type { Network } from "./network";
import { body, onAnotherDevice, openNewNote } from "./notes";
import { signIn } from "./sign-in";

/** Shows `text` as the syllables being composed, the way a Hangul keyboard does. */
async function compose(ime: CDPSession, text: string): Promise<void> {
  await ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
}

/** Writes 「새 」 on a new checkbox and goes on to compose 「안」 while the answer that makes its 태스크 is on its way. */
async function composeBeforeAnswer(page: Page, editor: Locator, network: Network): Promise<CDPSession> {
  const before = network.mutations.filter((name) => name === "tasks:create").length;
  network.holdAnswers();
  await editor.click();
  await page.keyboard.type("[ ] 새 ");
  await expect.poll(() => network.mutations.filter((name) => name === "tasks:create").length).toBe(before + 1);
  const ime = await page.context().newCDPSession(page);
  for (const text of ["ㅇ", "아", "안"]) await compose(ime, text);
  await expect(editor.locator("li")).toHaveText(/새 안$/);
  return ime;
}

/** What is rendered before the caret's line, which an on-screen keyboard keeps count of. See-through still counts. */
const renderedBeforeLine = (editor: Locator) =>
  editor.evaluateHandle((root) => {
    const line = getSelection()!.focusNode!.parentElement!.closest("p")!;
    return [...root.querySelectorAll("*")].filter(
      (el) =>
        el.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING &&
        el.checkVisibility({ visibilityProperty: true }),
    );
  });

const made = (editor: Locator) => editor.locator("li[data-task-id]");

/** The 태스크 list holds the 태스크 once. */
async function expectOneTask(page: Page, title: string): Promise<void> {
  await page.goto("/tasks");
  await expect(page.getByRole("checkbox", { name: title, exact: true })).toHaveCount(1);
}

test.describe("새 체크박스의 태스크가 한글을 조합하는 중에 만들어진다", () => {
  async function expectUndisturbed(page: Page, editor: Locator, network: Network): Promise<void> {
    const ime = await composeBeforeAnswer(page, editor, network);
    const before = await renderedBeforeLine(editor);
    network.releaseAnswers();
    await expect(made(editor)).toHaveCount(1);
    const after = await renderedBeforeLine(editor);
    // The same elements, not only as many.
    expect(await before.evaluate((a, b) => a.length === b.length && a.every((el, i) => el === b[i]), after)).toBe(true);

    await compose(ime, "안녕");
    await ime.send("Input.insertText", { text: "안녕" });
    await expect(editor.locator("li p")).toHaveText("새 안녕");
    await editor.locator("li").hover();
    await expect(editor.getByRole("button", { name: "상세 쓰기" })).toHaveCSS("opacity", "1");
  }

  test("노트에서 커서 앞이 그대로다", async ({ page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    await expectUndisturbed(page, body(page), network);
    await expect(page.getByText("저장됨")).toBeVisible();
    await expectOneTask(page, "새 안녕");
  });

  test("태스크 상세에서 커서 앞이 그대로다", async ({ page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    await body(page).click();
    await page.keyboard.type("[ ] 상위");
    const id = await made(body(page)).getAttribute("data-task-id");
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
    await expect(made(body(page))).toHaveCount(1);
    await page.getByRole("link", { name: /^태스크/ }).click();
    await expect(page).toHaveURL(/\/tasks$/);

    const other = await onAnotherDevice(browser, user, page);
    await other.goto(url);
    await expect(made(body(other)).locator("p")).toHaveText("새 안");
    await expectOneTask(other, "새 안");
  });

  test("답이 오기 전에 연결이 끊겨도 글과 태스크가 하나씩 남는다", async ({ browser, page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    const ime = await composeBeforeAnswer(page, body(page), network);
    await network.goOffline();
    network.releaseAnswers();
    await compose(ime, "안녕");
    await network.goOnline();
    await expect(made(body(page))).toHaveCount(1);
    await ime.send("Input.insertText", { text: "안녕" });

    const other = await onAnotherDevice(browser, user, page);
    await expect(made(body(other)).locator("p")).toHaveText("새 안녕");
    await expectOneTask(other, "새 안녕");
  });
});
