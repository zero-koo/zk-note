/**
 * What is typed in a field that only a button or Enter saves, kept on this
 * device as it is typed (zk-note#116): it is there when the 사용자 comes back,
 * and never sent by itself. A logout leaves the next 사용자 none of it.
 *
 * A tab goes on with its own text while the field is on the page, whatever
 * another tab writes to the same one. The last typed is what is kept.
 */
import { forgetAtOnce, keepAtOnce, keysUnder } from "./kept-at-once";

const PREFIX = "zk-note.unsent.";

/** By 사용자 too: a session can end without a logout, and another 사용자 log in then. */
export const unsentKey = (userId: string, field: string): string => `${PREFIX}${userId}.${field}`;

const keptText = (key: string): string => localStorage.getItem(key) ?? "";

/** Keeps `text` under `key`, or lets go of what is there when it is `""`. */
export function keepText(key: string, text: string): void {
  try {
    if (text === "") forgetAtOnce(key);
    else keepAtOnce(key, text);
  } catch (error) {
    // `isTextKept` says so, and `hasUnkeptText` for a field.
    console.error("쓰다 만 글을 이 기기에 남기지 못했습니다:", error);
  }
}

export const isTextKept = (key: string, text: string): boolean => keptText(key) === text;

/** The texts of the fields on the page, and those there was no room for. */
const shown = new Map<string, string>();
const watchers = new Map<string, Set<() => void>>();

export const readText = (key: string): string => shown.get(key) ?? keptText(key);

export function writeText(key: string, text: string): void {
  shown.set(key, text);
  keepText(key, text);
  for (const watcher of watchers.get(key) ?? []) watcher();
}

/** `text` was sent from the field. What was written there since stays, by another tab too. */
export function sentText(key: string, text: string): void {
  if (readText(key) === text) shown.set(key, "");
  if (isTextKept(key, text)) keepText(key, "");
  for (const watcher of watchers.get(key) ?? []) watcher();
}

/** For a field on the page. Returns what says it is gone. */
export function watchText(key: string, watcher: () => void): () => void {
  const own = watchers.get(key) ?? new Set();
  watchers.set(key, own.add(watcher));
  if (!shown.has(key)) shown.set(key, keptText(key));
  return () => {
    own.delete(watcher);
    if (own.size > 0) return;
    watchers.delete(key);
    if (isTextKept(key, readText(key))) shown.delete(key);
  };
}

/** Whether there is text only this page has: the device had no room for it. */
export const hasUnkeptText = (): boolean => [...shown].some(([key, text]) => text.trim() !== "" && !isTextKept(key, text));

export function forgetUnsentTexts(): void {
  for (const key of keysUnder(PREFIX)) localStorage.removeItem(key);
}
