/**
 * Signing in without Google.
 *
 * Google's part ends with the backend's OAuth callback telling the auth
 * library who came back, through the internal function `auth:store`. The same
 * calls are made here with the admin key, and the app then redeems the code
 * from its URL as it does after Google.
 *
 * Nothing in `convex/` knows of this, so no deployment has a way in to turn
 * on: the only key that opens it is the one `backend.ts` makes for its own
 * backend.
 */

import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { FunctionArgs } from "convex/server";
import type { internal } from "../convex/_generated/api.js";
import { untilKept } from "./device-cache.ts";
import { localStack } from "./local-stack.ts";

export interface User {
  id: string;
  name: string;
}

export async function signIn(page: Page, user: User): Promise<void> {
  await comeBackSignedIn(page, user);
  await expect(page.getByLabel("노트 본문")).toBeVisible();
  // The 데일리 노트 it opens is made first. Cut before the answer, the app has none of its lists.
  await expect(page).toHaveURL(/\/notes\/(?!local-)/u);
  // Without it no screen opens out of the server's reach.
  await untilKept(page, "auth:currentUser", user.name);
}

/** `signIn` as far as the app itself, whatever screen it then opens. */
export async function comeBackSignedIn(page: Page, user: User): Promise<void> {
  const signature = randomUUID();
  const verifier = await authStore({ type: "verifier" });
  await authStore({ type: "verifierSignature", verifier, signature });
  const code = await authStore({
    type: "userOAuth",
    provider: "google",
    providerAccountId: user.id,
    profile: { name: user.name },
    signature,
  });

  await page.goto("/");
  await expect(loginButton(page)).toBeVisible();
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [verifierKey(), verifier]);
  await page.goto(`/auth/callback?code=${code}`);
  await expect(accountRow(page)).toContainText(user.name);
}

export const loginButton = (page: Page) => page.getByRole("button", { name: "Google 계정으로 로그인" });
/** Shown only while signed in. */
export const accountRow = (page: Page) => page.getByTestId("account-row");

export async function chooseLogout(page: Page): Promise<void> {
  await page.getByRole("button", { name: "계정 메뉴" }).click();
  await page.getByRole("menuitem", { name: "로그아웃" }).click();
}

/**
 * Does `act`, which logs out, and waits for the reload a logout ends in. The
 * login screen shows a moment before it, and the reload would cut off whatever
 * the test did there.
 */
export async function logOut(page: Page, act = () => chooseLogout(page)): Promise<void> {
  await Promise.all([page.waitForEvent("domcontentloaded"), act()]);
}

/** Asked at logout about edits the backend does not have. */
export const unsentDialog = (page: Page) =>
  page.getByRole("alertdialog", { name: "아직 서버에 저장하지 못한 편집이 있습니다" });

/** Where the auth library keeps, in localStorage, what it needs to redeem the code. */
function verifierKey(): string {
  return `__convexAuthOAuthVerifier_${localStack().convexUrl.replace(/[^a-zA-Z0-9]/gu, "")}`;
}

async function authStore(args: FunctionArgs<typeof internal.auth.store>["args"]): Promise<string> {
  const { convexUrl, adminKey } = localStack();
  const response = await fetch(`${convexUrl}/api/mutation`, {
    method: "POST",
    headers: { Authorization: `Convex ${adminKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path: "auth:store", args: { args }, format: "json" }),
  });
  const result = (await response.json()) as { status: string; value: string; errorMessage?: string };
  if (result.status !== "success") {
    throw new Error(`auth:store ${args.type} failed: ${result.errorMessage}`);
  }
  return result.value;
}
