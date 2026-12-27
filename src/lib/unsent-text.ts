/**
 * What is typed in a field that only a button or Enter saves, kept on this
 * device as it is typed (zk-note#116): it is there when the 사용자 comes back,
 * and never sent by itself. A logout leaves the next 사용자 none of it.
 *
 * A tab goes on with its own text while the field is on the page, whatever
 * another tab writes to the same one. The last typed is what is kept.
 */
import { forgetAtOnce, keepAtOnce, keysUnder } from "./kept-at-once.ts";
import { FIELD_TEXTS, textChanged } from "./text-backup.ts";

/** By 사용자 too: a session can end without a logout, and another 사용자 log in then. */
export const unsentKey = (userId: string, field: string): string => `${FIELD_TEXTS}${userId}.${field}`;

const keptText = (key: string): string => localStorage.getItem(key) ?? "";

export const isTextKept = (key: string, text: string): boolean => keptText(key) === text;

/** Keeps `text` under `key`, or lets go of what is there when it is `""`. False when there was no room. */
export function keepText(key: string, text: string): boolean {
  if (text === "" && isTextKept(key, text)) {
    return true;
  }
  try {
    if (text === "") {
      forgetAtOnce(key);
    } else {
      keepAtOnce(key, text);
    }
    textChanged(key);
    return true;
  } catch (error) {
    console.error("쓰다 만 글을 이 기기에 남기지 못했습니다:", error);
    return false;
  }
}

/** The texts of the fields on the page, and those there was no room for. */
const shown = new Map<string, string>();
/** Those there was no room for. */
const roomless = new Set<string>();
const watchers = new Map<string, Set<() => void>>();
const tell = (key: string) => {
  for (const watcher of watchers.get(key) ?? []) {
    watcher();
  }
};

export const readText = (key: string): string => shown.get(key) ?? keptText(key);

export function writeText(key: string, text: string): void {
  shown.set(key, text);
  if (keepText(key, text)) {
    roomless.delete(key);
  } else {
    roomless.add(key);
  }
  tell(key);
}

/** `text` was sent from the field. What was written there since stays, by another tab too, unless it is only spaces around it. */
export function sentText(key: string, text: string): void {
  const isSame = (other?: string) => other?.trim() === text.trim();
  if (isSame(shown.get(key))) {
    roomless.delete(key);
    if (watchers.has(key)) {
      shown.set(key, "");
    } else {
      shown.delete(key);
    }
  }
  if (isSame(keptText(key))) {
    keepText(key, "");
  }
  tell(key);
}

/** What is on its way to the server from each field, without the spaces around it. */
const sending = new Map<string, Set<string>>();

export const isSending = (key: string, text: string): boolean => sending.get(key)?.has(text.trim()) ?? false;

/** Has `post` send the `text` of a field, unless there is none or it is on its way already. */
export async function sendOnce(key: string, text: string, post: (text: string) => Promise<unknown>): Promise<void> {
  const trimmed = text.trim();
  if (trimmed === "" || isSending(key, text)) {
    return;
  }
  const own = sending.get(key) ?? new Set();
  sending.set(key, own.add(trimmed));
  tell(key);
  try {
    await post(trimmed);
  } finally {
    own.delete(trimmed);
    tell(key);
  }
}

/** For a field on the page. Returns what says it is gone. */
export function watchText(key: string, watcher: () => void): () => void {
  const own = watchers.get(key) ?? new Set();
  watchers.set(key, own.add(watcher));
  if (!shown.has(key)) {
    shown.set(key, keptText(key));
  }
  return () => {
    own.delete(watcher);
    if (own.size > 0) {
      return;
    }
    watchers.delete(key);
    // What another tab wrote meanwhile is what is there next time.
    if (!roomless.has(key)) {
      shown.delete(key);
    }
  };
}

/** Whether there is text only this page has: the device had no room for it, or another tab wrote over it. */
export const hasUnkeptText = (): boolean => [...shown].some(([key, text]) => text.trim() !== "" && !isTextKept(key, text));

export function forgetUnsentTexts(): void {
  for (const key of keysUnder(FIELD_TEXTS)) {
    localStorage.removeItem(key);
  }
}
