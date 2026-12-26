/**
 * The 마감 알림 of this device (ADR-0048): whether it is on, and when. Each
 * device has its own, kept here. Where the server pushes them it has a copy,
 * which goes with the session, and the app puts it back from this one.
 *
 * It is for one 사용자. A logout forgets it (`sign-out.ts`), and a session
 * that only ran out does not.
 */

import { useMemo, useSyncExternalStore } from "react";
import { type Alarm, checkClock } from "../../convex/dueReminder.ts";
import { forgetAtOnce, keepAtOnce } from "./kept-at-once.ts";
import { webNotices } from "./platform/web-notices.ts";

const KEY = "zk-note.due-reminder";

export interface DueReminder extends Alarm {
  userId: string;
  /** Without them a notice has only the numbers, for a lock screen others see. */
  showsTitles: boolean;
  /** Up to when the desktop app has told of 태스크 at their 시각 (ADR-0055). Missing in one kept by an app from before. */
  timesToldTo?: number;
}

const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) {
    listener();
  }
};

function parse(text: string | null): DueReminder | null {
  if (text === null) {
    return null;
  }
  try {
    const kept = JSON.parse(text) as DueReminder;
    checkClock(kept);
    const isWhole =
      typeof kept.userId === "string" && typeof kept.showsTitles === "boolean" && typeof kept.nextAt === "number";
    return isWhole ? kept : null;
  } catch {
    return null;
  }
}

const ofUser = (text: string | null, userId: string) => {
  const kept = parse(text);
  return kept?.userId === userId ? kept : null;
};

/** Null when it is off for `userId` on this device. */
export const readDueReminder = (userId: string): DueReminder | null => ofUser(localStorage.getItem(KEY), userId);

export function keepDueReminder(reminder: DueReminder): void {
  keepAtOnce(KEY, JSON.stringify(reminder));
  tell();
}

export function forgetDueReminder(): void {
  forgetAtOnce(KEY);
  tell();
}

/** For a logout. */
export async function endDueReminder(): Promise<void> {
  forgetDueReminder();
  await stopPushes();
}

/** Once nobody is logged in here. The server may not know, and push for as long. The app subscribes again for one that is still on. */
export async function stopPushes(): Promise<void> {
  await webNotices
    .unsubscribe()
    .catch((error: unknown) => console.error("이 브라우저의 푸시 구독을 지우지 못했습니다:", error));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // From another tab.
  globalThis.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    globalThis.removeEventListener("storage", listener);
  };
}

export function useDueReminder(userId: string): DueReminder | null {
  const text = useSyncExternalStore(subscribe, () => localStorage.getItem(KEY));
  return useMemo(() => ofUser(text, userId), [text, userId]);
}

/** The time zone this device is in now. */
export const timeZoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
