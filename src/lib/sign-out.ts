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
 * next start drop the tokens again: that catches a refresh answered in
 * between, and an app that closed midway. They are dropped here all the same,
 * because offline on the web the page does not load again until later.
 */

import { useAuthActions } from "@convex-dev/auth/react";
import { useConvex } from "convex/react";
import { wipeAttachmentFiles } from "./attachment-files";
import { dropTokens } from "./auth-tokens";
import { wipeDeviceCache } from "./device-cache";

const SIGNING_OUT_KEY = "zk-note.signing-out";
const WAIT_MS = 3_000;

const atMost = (work: Promise<unknown>) =>
  Promise.race([work, new Promise((resolve) => setTimeout(resolve, WAIT_MS))]);

/**
 * @param beforeReload  What must be done before memory is dropped.
 * @returns the logout. `tellServer: false` leaves the server out of it, so
 *   that nothing queued for it is sent while waiting.
 */
export function useSignOut(
  beforeReload: () => Promise<void> = async () => {},
): (options?: { tellServer: boolean }) => Promise<void> {
  const { signOut } = useAuthActions();
  const { url } = useConvex();
  return async ({ tellServer } = { tellServer: true }) => {
    localStorage.setItem(SIGNING_OUT_KEY, "1");
    await atMost(Promise.all([wipeDeviceCache(), wipeAttachmentFiles()]));
    if (tellServer) await atMost(signOut());
    await beforeReload();
    dropTokens(url);
    reload();
  };
}

function reload(): void {
  // While refreshing, the auth library asks whether to leave the page.
  window.addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true });
  window.location.reload();
}

/** Finish a logout an earlier run began. Must run before anything reads the tokens. */
export function finishSignOut(url: string): void {
  if (localStorage.getItem(SIGNING_OUT_KEY) === null) return;
  dropTokens(url);
  localStorage.removeItem(SIGNING_OUT_KEY);
}

/** Reload when another tab has finished a logout: a refresh under way here would store the tokens again. */
export function followSignOut(): void {
  window.addEventListener("storage", ({ key, newValue }) => {
    if (key === SIGNING_OUT_KEY && newValue === null) reload();
  });
}
