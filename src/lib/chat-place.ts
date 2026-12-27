/**
 * Where this device keeps whether the 대화 is open, which one, and what is
 * written to each and not yet sent. A logout leaves the next 사용자 none of it.
 * What is written stays for its writer when the session ends otherwise.
 */
import { keysUnder } from "./kept-at-once.ts";
import { CHAT_TEXTS } from "./text-backup.ts";
import { isTextKept, keepText } from "./unsent-text.ts";

export const CHAT_OPEN_KEY = "zk-note.shell.chat";
export const CHAT_AT_KEY = "zk-note.chat.at";

/** By 사용자 too: a session can end without a logout, and another 사용자 log in then. */
const unsentKey = (userId: string, chat: string) => `${CHAT_TEXTS}${userId}.${chat}`;

/** What `keepUnsent` kept, by 대화. */
export function keptUnsent(userId: string): [chat: string, text: string][] {
  const prefix = unsentKey(userId, "");
  return keysUnder(prefix).map((key) => [key.slice(prefix.length), localStorage.getItem(key) ?? ""]);
}

/** `""` lets go of it. */
export const keepUnsent = (userId: string, chat: string, text: string): boolean => keepText(unsentKey(userId, chat), text);

export const isUnsentKept = (userId: string, chat: string, text: string): boolean =>
  isTextKept(unsentKey(userId, chat), text);

/** Kept for whoever uses this device, so it goes when a session ends in any way. */
export function forgetChatPlace(): void {
  for (const key of [CHAT_OPEN_KEY, CHAT_AT_KEY]) {
    localStorage.removeItem(key);
  }
}

export function forgetUnsent(): void {
  for (const key of keysUnder(CHAT_TEXTS)) {
    localStorage.removeItem(key);
  }
}
