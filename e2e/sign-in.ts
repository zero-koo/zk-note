/**
 * Signing in without Google.
 *
 * Google's part ends with the backend's OAuth callback telling the auth
 * library who came back, through the internal function `auth:store`. The same
 * calls are made here with the admin key, and the app then redeems the code
 * from its URL as it does after Google.
 *
 * Nothing in `convex/` knows of this, so no deployment has a way in to turn
 * on: the only key that opens it is the one `local-stack.ts` makes for its own
 * backend.
 */

import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import type { FunctionArgs } from "convex/server";
import type { internal } from "../convex/_generated/api";
import { localStack } from "./local-stack";

export interface User {
  id: string;
  name: string;
}

export async function signIn(page: Page, user: User): Promise<void> {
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
  // The app asks for today's 노트 to be made as it opens. Until that is answered it counts as unsaved work.
  await expect(page.getByLabel("노트 본문")).toBeVisible();
}

export const loginButton = (page: Page) => page.getByRole("button", { name: "Google 계정으로 로그인" });
/** Shown only while signed in. */
export const accountRow = (page: Page) => page.getByTestId("account-row");

/** Where the auth library keeps, in localStorage, what it needs to redeem the code. */
function verifierKey(): string {
  return `__convexAuthOAuthVerifier_${localStack().convexUrl.replace(/[^a-zA-Z0-9]/g, "")}`;
}

async function authStore(args: FunctionArgs<typeof internal.auth.store>["args"]): Promise<string> {
  const { convexUrl, adminKey } = localStack();
  const response = await fetch(`${convexUrl}/api/mutation`, {
    method: "POST",
    headers: { Authorization: `Convex ${adminKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path: "auth:store", args: { args }, format: "json" }),
  });
  const result = (await response.json()) as { status: string; value: string; errorMessage?: string };
  if (result.status !== "success") throw new Error(`auth:store ${args.type} failed: ${result.errorMessage}`);
  return result.value;
}
