/**
 * Lets the page's 사용자 chat. The list is the backend's, so only chat.spec.ts
 * calls this, one test at a time.
 */

import { expect, type Page } from "@playwright/test";
import { localStack, setVariables } from "./local-stack";

export async function allowChat(page: Page): Promise<void> {
  await setVariables(localStack(), { CHAT_ALLOWED_USER_IDS: await userIdOf(page) });
  await expect(chatLink(page)).toBeVisible();
}

export const chatLink = (page: Page) => page.getByRole("link", { name: "대화", exact: true }).first();
export const chatInput = (page: Page) => page.getByLabel("봇에게 할 말");

export async function say(page: Page, text: string): Promise<void> {
  await chatInput(page).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listitem", { name: "나" }).filter({ hasText: text })).toBeVisible();
}

/** The access token names the 사용자 as `<userId>|<sessionId>`. */
async function userIdOf(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith("__convexAuthJWT_"));
    return localStorage.getItem(key!)!;
  });
  const { sub } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { sub: string };
  return sub.split("|")[0];
}
