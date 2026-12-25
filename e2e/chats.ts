/**
 * Lets the page's 사용자 chat. The list is the backend's, so only chat.spec.ts
 * calls this, one test at a time.
 */

import { expect, type Page } from "@playwright/test";
import { setVariables } from "./backend.ts";
import { localStack } from "./local-stack.ts";

export async function allowChat(page: Page): Promise<void> {
  await setVariables(localStack(), { CHAT_ALLOWED_USER_IDS: await userIdOf(page) });
  await expect(chatButton(page)).toBeVisible();
}

export const chatButton = (page: Page) => page.getByRole("banner").getByRole("button", { name: /^대화/u });
/** The panel beside the screen, or on a phone the sheet over it. */
export const chat = (page: Page) => page.locator("[data-chat-panel]");
/** Goes to the list of 대화 from one of them. */
export const toChats = (page: Page) => chat(page).getByRole("button", { name: "지난 대화", exact: true }).click();
/** Opens the 대화 of that name from the list. */
export const openChat = (page: Page, title: string) =>
  chat(page).getByRole("list", { name: "지난 대화" }).getByRole("button", { name: title, exact: true }).click();
/** The 대화 the panel is at. */
export const chatId = async (page: Page) => (await page.evaluate(() => localStorage.getItem("zk-note.chat.at")))!;
export const chatInput = (page: Page) => page.getByLabel("봇에게 할 말");

export async function say(page: Page, text: string): Promise<void> {
  await chatInput(page).fill(text);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listitem", { name: "나" }).filter({ hasText: text })).toBeVisible();
}

/** The access token names the 사용자 as `<userId>|<sessionId>`. */
export async function userIdOf(page: Page): Promise<string> {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith("__convexAuthJWT_"));
    return localStorage.getItem(key!)!;
  });
  const { sub } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { sub: string };
  return sub.split("|")[0];
}
