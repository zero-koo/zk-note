/** The app in a browser of its own, which can be killed and opened again. */

import { type BrowserContext, chromium, type Page } from "@playwright/test";
import { comeBackSignedIn, type User } from "./sign-in.ts";

export interface OwnBrowser {
  context: BrowserContext;
  page: Page;
}

export async function openBrowser(profile: string, baseURL: string | undefined): Promise<OwnBrowser> {
  const context = await chromium.launchPersistentContext(profile, { baseURL });
  return { context, page: await context.newPage() };
}

/** Ends it as the phone does an app it needs the room of: nothing more is written. */
export async function killBrowser({ context, page }: OwnBrowser): Promise<void> {
  const isGone = context.waitForEvent("close");
  const cdp = await context.newCDPSession(page);
  await Promise.all([isGone, cdp.send("Browser.crash").catch(() => {})]);
}

/** Killed, opened again and logged in again: the login may not have been written either. */
export async function reopenKilled(
  own: OwnBrowser,
  profile: string,
  baseURL: string | undefined,
  user: User,
): Promise<OwnBrowser> {
  await killBrowser(own);
  const next = await openBrowser(profile, baseURL);
  await next.context.clearCookies();
  await next.page.goto("/");
  await next.page.evaluate(() => {
    for (const key of Object.keys(localStorage).filter((name) => name.startsWith("__convexAuth"))) {
      localStorage.removeItem(key);
    }
  });
  await comeBackSignedIn(next.page, user);
  return next;
}
