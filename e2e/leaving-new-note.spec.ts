/** A 노트 left as the server gives it its real id does not pull the 사용자 back (zk-note#127). */

import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import { makeNote, openNewNote } from "./notes.ts";
import { letPass } from "./pause.ts";
import { holdFiles } from "./screen-files.ts";
import { signIn } from "./sign-in.ts";

// The service worker would answer for the screens' files before `page.route` sees them.
test.use({ serviceWorkers: "block" });

test("새 노트가 서버의 id 를 받는 순간에 다른 화면으로 가도 그 화면에 머문다", async ({ network, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  network.holdAnswers();
  await makeNote(page);
  await expect(page).toHaveURL(/\/notes\/local-/u);

  const letFilesThrough = await holdFiles(page);
  // The address changes at once, and the 노트 stays on screen until the files are there.
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/u);
  await expect(page.getByLabel("노트 제목")).toBeVisible();
  await expect(page.locator('a[href^="/notes/local-"]')).not.toHaveCount(0);
  network.releaseAnswers();
  await expect(page.locator('a[href^="/notes/local-"]')).toHaveCount(0);
  // Nothing is to happen.
  await letPass(page, 500);
  await expect(page).toHaveURL(/\/calendar/u);

  letFilesThrough();
  await expect(page.getByLabel("노트 제목")).toBeHidden();
  await expect(page).toHaveURL(/\/calendar/u);
});

test("떠나려다 새 노트로 돌아오면 주소가 서버의 id 로 바뀐다", async ({ network, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
  network.holdAnswers();
  await makeNote(page);
  const letFilesThrough = await holdFiles(page);
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/u);
  network.releaseAnswers();
  await expect(page.locator('a[href^="/notes/local-"]')).toHaveCount(0);
  // Nothing is to happen.
  await letPass(page, 500);
  await expect(page).toHaveURL(/\/calendar/u);

  await page.goBack();
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  letFilesThrough();
  await expect(page.getByLabel("노트 제목")).toBeVisible();
});
