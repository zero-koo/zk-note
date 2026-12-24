/** A 노트 left as the server gives it its real id does not pull the 사용자 back (zk-note#127). */

import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { makeNote, openNewNote } from "./notes";
import { signIn } from "./sign-in";

// The service worker would answer for the screens' files before `page.route` sees them.
test.use({ serviceWorkers: "block" });

/** The files of a screen not yet opened wait on their way, until what this returns is called. */
async function holdFiles(page: Page): Promise<() => void> {
  let letThrough = () => {};
  const mayCome = new Promise<void>((resolve) => (letThrough = resolve));
  await page.route(/\/assets\/.*\.js/, async (route) => {
    await mayCome;
    await route.continue();
  });
  return letThrough;
}

test("새 노트가 서버의 id 를 받는 순간에 다른 화면으로 가도 그 화면에 머문다", async ({ network, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  network.holdAnswers();
  await makeNote(page);
  await expect(page).toHaveURL(/\/notes\/local-/);

  const letFilesThrough = await holdFiles(page);
  // The address changes at once, and the 노트 stays on screen until the files are there.
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
  await expect(page.getByLabel("노트 제목")).toBeVisible();
  await expect(page.locator('a[href^="/notes/local-"]')).not.toHaveCount(0);
  network.releaseAnswers();
  await expect(page.locator('a[href^="/notes/local-"]')).toHaveCount(0);
  // Nothing is to happen.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/calendar/);

  letFilesThrough();
  await expect(page.getByLabel("노트 제목")).toBeHidden();
  await expect(page).toHaveURL(/\/calendar/);
});

test("떠나려다 새 노트로 돌아오면 주소가 서버의 id 로 바뀐다", async ({ network, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  network.holdAnswers();
  await makeNote(page);
  const letFilesThrough = await holdFiles(page);
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
  network.releaseAnswers();
  await expect(page.locator('a[href^="/notes/local-"]')).toHaveCount(0);
  // Nothing is to happen.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/calendar/);

  await page.goBack();
  await expect(page).toHaveURL(/\/notes\/(?!local-)/);
  letFilesThrough();
  await expect(page.getByLabel("노트 제목")).toBeVisible();
});
