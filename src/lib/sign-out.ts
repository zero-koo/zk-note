/**
 * Logout that ends whether or not the server can be reached.
 *
 * What this device kept to open with (ADR-0026) goes first. An app that
 * closes before that is done has the mark below: with no tokens the next
 * start opens on the login screen, which deletes it again.
 *
 * The auth library's `signOut` waits for the server's answer before it drops
 * the tokens, so offline it never ends. Here the server gets a few seconds,
 * and then this device's tokens go regardless. A session the server did not
 * hear about stays there until it expires, with no token left to use it.
 *
 * The app then reloads, which also drops what the last 사용자 left in memory:
 * a refresh still under way would store their tokens again, and edits still
 * queued would be sent as the next 사용자. A mark in localStorage has the
 * next start drop the tokens and what `dropSession` names again: that catches a
 * refresh answered in between, and an app that closed midway. They are
 * dropped here all the same, because offline on the web the page does not
 * load again until later.
 */

import { useAuthActions } from "@convex-dev/auth/react";
import { useConvex } from "convex/react";
import { dropTokens, SIGNING_OUT_KEY } from "./auth-tokens.ts";
import { forgetChatPlace } from "./chat-place.ts";
import { wipeDevice } from "./device.ts";
import { endDueReminder } from "./due-reminder.ts";
import { forgetRecentEmojis } from "./emoji/recent.ts";
import { forgetGroupsOpen } from "./group-open.ts";
import { forgetLogin } from "./login-copy.ts";
import { reload } from "./reload.ts";
import { forgetTexts, nextStamp } from "./text-backup.ts";

const WAIT_MS = 3000;

const atMost = (work: Promise<unknown>) => Promise.race([work, new Promise((resolve) => setTimeout(resolve, WAIT_MS))]);

/** What the next 사용자 would find of the last one's. */
export function forgetLastUser(): void {
  forgetChatPlace();
  forgetRecentEmojis();
  forgetGroupsOpen();
}

/** At once, but for the copies in IndexedDB, which the answer waits for. */
async function dropSession(url: string, stamp: number): Promise<void> {
  dropTokens(url);
  forgetLastUser();
  void endDueReminder();
  await Promise.all([forgetLogin(url, stamp), forgetTexts(stamp)]);
}

/**
 * @param beforeReload  What must be done before memory is dropped.
 * @returns the logout. `tellServer: false` leaves the server out of it, so
 *   that nothing queued for it is sent while waiting.
 */
export function useSignOut(
  beforeReload: () => Promise<void> = () => Promise.resolve(),
): (options?: { tellServer: boolean }) => Promise<void> {
  const { signOut } = useAuthActions();
  const { url } = useConvex();
  return async ({ tellServer } = { tellServer: true }) => {
    localStorage.setItem(SIGNING_OUT_KEY, `${nextStamp()}`);
    await atMost(wipeDevice());
    await atMost(endDueReminder());
    if (tellServer) {
      await atMost(signOut());
    }
    await beforeReload();
    await atMost(dropSession(url, nextStamp()));
    // The auth library, too, asks whether to leave the page while it refreshes. This does not.
    reload();
  };
}

/** Finish a logout an earlier run began. Must run before anything reads the tokens. */
export function finishSignOut(url: string): void {
  const mark = localStorage.getItem(SIGNING_OUT_KEY);
  if (mark === null) {
    return;
  }
  void dropSession(url, Number(mark));
  localStorage.removeItem(SIGNING_OUT_KEY);
}

/** Reload when another tab has finished a logout: a refresh under way here would store the tokens again. */
export function followSignOut(): void {
  globalThis.addEventListener("storage", ({ key, newValue }) => {
    if (key === SIGNING_OUT_KEY && newValue === null) {
      reload();
    }
  });
}
