// biome-ignore-all lint/suspicious/useExpect: `reopenKilled` expects the account.
/** The login, when Chrome is killed before it writes localStorage to disk (zk-note#205). */

import { expect, type Page, type TestInfo } from "@playwright/test";
import { killBrowser, type OwnBrowser, openBrowser, reopenKilled } from "./browser.ts";
import { test } from "./fixtures.ts";
import { letPass } from "./pause.ts";
import { accountRow, loginButton, logOut, signIn } from "./sign-in.ts";

/** Longer than Chrome takes to write what a page put in localStorage first, which nothing on the page tells. */
const ON_DISK_MS = 8000;

const profileOf = (testInfo: TestInfo) => testInfo.outputPath("profile");

/** In how many places this device has a login. Counted in the page, so that no token shows in what a failure prints. */
const loginsOn = (page: Page) =>
  page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("zk-note-login");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise<{ tokens: unknown }[]>((resolve, reject) => {
      const request = database.transaction("logins").objectStore("logins").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.close();
    const inLocalStorage = Object.keys(localStorage).some((key) => /^__convexAuth(?:JWT|RefreshToken)_/u.test(key));
    return { inLocalStorage, inIndexedDb: rows.some(({ tokens }) => tokens !== null) };
  });

/** Opens the app again, which renews the tokens each time. */
async function reloadAndRenew(page: Page): Promise<void> {
  const renewed = page.waitForResponse((response) => response.url().endsWith("/api/action") && response.ok());
  await page.reload();
  await renewed;
  await expect(accountRow(page)).toBeVisible();
}

let own: OwnBrowser;
test.beforeEach(async ({ baseURL, user }, testInfo) => {
  own = await openBrowser(profileOf(testInfo), baseURL);
  await signIn(own.page, user);
});
test.afterEach(() => own.context.close());

test("로그인하자마자 크롬이 죽어도 로그인이 남는다", async ({ baseURL, user }, testInfo) => {
  own = await reopenKilled(own, profileOf(testInfo), baseURL, user);
});

test("여러 번 새로 고친 직후 크롬이 죽어도 로그인이 남는다", async ({ baseURL, user }, testInfo) => {
  await letPass(own.page, ON_DISK_MS);
  await reloadAndRenew(own.page);
  await reloadAndRenew(own.page);
  // The server takes tokens from before for ten seconds more.
  await letPass(own.page, 11_000);
  own = await reopenKilled(own, profileOf(testInfo), baseURL, user);
  await reloadAndRenew(own.page);
});

test("로그아웃하면 이 기기에 로그인이 남지 않고, 크롬이 죽어도 되살아나지 않는다", async ({ baseURL }, testInfo) => {
  await letPass(own.page, ON_DISK_MS);
  expect(await loginsOn(own.page)).toEqual({ inLocalStorage: true, inIndexedDb: true });
  await logOut(own.page);
  await expect(loginButton(own.page)).toBeVisible();
  expect(await loginsOn(own.page)).toEqual({ inLocalStorage: false, inIndexedDb: false });

  await killBrowser(own);
  own = await openBrowser(profileOf(testInfo), baseURL);
  await own.page.goto("/");
  await expect(loginButton(own.page)).toBeVisible();
  expect(await loginsOn(own.page)).toEqual({ inLocalStorage: false, inIndexedDb: false });
});
