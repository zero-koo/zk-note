/** Android's back puts away a list the editor opened as text is typed, and leaves the 노트 and the text (zk-note#96). */

import { expect } from "@playwright/test";
import { ANDROID, pressBack, watchBack } from "./android.ts";
import { test } from "./fixtures.ts";
import { body, openNewNote } from "./notes.ts";
import { signIn } from "./sign-in.ts";
import { toNotes } from "./tabs.ts";

test.use({ hasTouch: true, isMobile: true, userAgent: ANDROID });

for (const [typed, name] of [
  ["[[", "링크할 노트"],
  ["/", "블록 삽입"],
  [":smile", "이모지"],
]) {
  test(`「${name}」 목록이 열린 채 뒤로 가기를 누르면 목록만 닫힌다`, async ({ page, user }) => {
    await watchBack(page);
    await signIn(page, user);
    await page.setViewportSize({ width: 390, height: 844 });
    await toNotes(page);
    await openNewNote(page);
    await body(page).tap();
    const url = page.url();
    expect(await pressBack(page)).toBe(false);

    const list = page.getByRole("listbox", { name });
    await page.keyboard.type(typed);
    await expect(list).toBeVisible();
    expect(await pressBack(page)).toBe(true);
    await expect(list).toHaveCount(0);
    expect(await pressBack(page)).toBe(false);

    await page.keyboard.type("회의");
    await expect(body(page)).toHaveText(`${typed}회의`);
    await expect(list).toHaveCount(0);
    expect(page.url()).toBe(url);

    await page.keyboard.press("Enter");
    await page.keyboard.type(typed);
    await expect(list).toBeVisible();
  });
}
