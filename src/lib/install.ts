/** Whether and how this browser can install the app on the device (ADR-0031). */

import { useSyncExternalStore } from "react";
import { isAndroid } from "./android.ts";
import { isIos } from "./ios.ts";
import { keepStorage } from "./keep-storage.ts";

/** Chromium's, not in the DOM types. */
export interface InstallPromptEvent extends Event {
  prompt: () => Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type InstallWay =
  /** The browser shows its own dialog. */
  | { kind: "prompt"; show: () => Promise<void> }
  /** The 사용자 does it in the browser's menu. */
  | { kind: "ios" }
  | { kind: "android" };

let offer: InstallPromptEvent | null = null;
let way: InstallWay | null = null;
const listeners = new Set<() => void>();

export const isStandalone = () =>
  globalThis.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

function findWay(): InstallWay | null {
  if (isStandalone()) {
    return null;
  }
  if (offer !== null) {
    const made = offer;
    const show = async () => {
      // It opens only once. Turned down, the browser may make another offer.
      setOffer(null);
      await made.prompt();
    };
    return { kind: "prompt", show };
  }
  if (isIos()) {
    return { kind: "ios" };
  }
  if (isAndroid()) {
    return { kind: "android" };
  }
  return null;
}

function setOffer(event: InstallPromptEvent | null): void {
  offer = event;
  way = findWay();
  for (const listener of listeners) {
    listener();
  }
}

/** Must run before the browser makes its offer, which it does once, soon after the page loads. */
export function watchInstall(): void {
  way = findWay();
  if (isStandalone()) {
    keepStorage({ mayAsk: true });
  }
  globalThis.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    setOffer(event as InstallPromptEvent);
  });
  globalThis.addEventListener("appinstalled", () => setOffer(null));
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Null in the installed app, and where there is no way that this app knows of. */
export function useInstallWay(): InstallWay | null {
  return useSyncExternalStore(
    subscribe,
    () => way,
    () => null,
  );
}
