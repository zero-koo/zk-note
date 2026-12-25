/** A 데일리 노트 left while it is being made does not pull the 사용자 back (zk-note#133). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { test } from "./fixtures.ts";
import { ask } from "./notes.ts";
import { letPass } from "./pause.ts";
import { holdFiles } from "./screen-files.ts";
import { signIn } from "./sign-in.ts";

// The service worker would answer for the screens' files before `page.route` sees them.
test.use({ serviceWorkers: "block" });

const make = (page: Page) => page.getByRole("button", { name: "데일리 노트 만들기" });

/** Selects a day without a 데일리 노트. Today has one since signing in. */
async function selectDay(page: Page): Promise<void> {
  await page.getByRole("link", { name: "캘린더", exact: true }).click();
  const day = new Date().getDate() === 15 ? "16" : "15";
  await page.locator(`[data-date$="-${day}"]`).first().click();
  await expect(make(page)).toBeEnabled();
}

test("캘린더에서 데일리 노트를 만들고 바로 다른 화면으로 가면 그 화면에 머문다", async ({ network, page, user }) => {
  await signIn(page, user);
  await selectDay(page);
  network.holdAnswers();
  await make(page).click();
  await page.getByRole("link", { name: "프로젝트", exact: true }).click();
  await expect(page).toHaveURL(/\/projects$/u);
  // Nothing is to happen, and the 노트 opens after a second without an answer.
  await letPass(page, 1500);
  await expect(page).toHaveURL(/\/projects$/u);
  network.releaseAnswers();

  // It was made all the same.
  await page.goBack();
  await expect(page.getByRole("button", { name: /^데일리 노트(?! 만들기)/u })).toBeVisible();
});

test("캘린더에서 데일리 노트를 만들고 바로 다른 날짜를 고르면 캘린더에 머문다", async ({ network, page, user }) => {
  await signIn(page, user);
  await selectDay(page);
  network.holdAnswers();
  await make(page).click();
  await page.locator('[data-date$="-20"]').first().click();
  await expect(page).toHaveURL(/\/calendar\?d=.*-20/u);
  // Nothing is to happen, and the 노트 opens after a second without an answer.
  await letPass(page, 1500);
  await expect(page).toHaveURL(/\/calendar\?d=.*-20/u);
});

test("/daily 가 노트를 기다리는 동안 다른 화면으로 가면 그 화면에 머물고, 돌아오면 노트가 열린다", async ({
  network,
  page,
  user,
}) => {
  await signIn(page, user);
  // Opened on a day without one, as every morning, with a server slow to answer. Signing in made today's.
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  const [{ _id: noteId }] = (await ask(page, "query", "dailyNotes:list", {})) as { _id: string }[];
  await ask(page, "mutation", "notes:trash", { noteId });
  await ask(page, "mutation", "notes:remove", { noteId });
  await untilKept(page, "dailyNotes:list", "[]");
  await untilKept(page, "notes:trashed", "[]");
  network.holdAnswers();
  await page.goto("/daily");
  const toCalendar = page.getByRole("link", { name: "캘린더", exact: true });
  await expect(toCalendar).toBeVisible();
  // The address changes at once, and /daily stays on screen until the files are there.
  const letFilesThrough = await holdFiles(page);
  expect(page.url()).toMatch(/\/daily$/u);
  await toCalendar.click();
  await expect(page).toHaveURL(/\/calendar$/u);
  network.releaseAnswers();
  await expect.poll(() => ask(page, "query", "dailyNotes:list", {})).toHaveLength(1);
  // Nothing is to happen.
  await letPass(page, 500);
  await expect(page).toHaveURL(/\/calendar$/u);

  await page.goBack();
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  letFilesThrough();
  await expect(page.getByLabel("노트 본문")).toBeVisible();
});
