/** Whether and how this browser can install the app on the device (ADR-0031). */

import { useSyncExternalStore } from "react";

/** Chromium's, not in the DOM types. */
export interface InstallPromptEvent extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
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

const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as { standalone?: boolean }).standalone === true;

function findWay(): InstallWay | null {
  if (isStandalone()) return null;
  if (offer !== null) {
    const made = offer;
    const show = async () => {
      // It opens only once. Turned down, the browser may make another offer.
      setOffer(null);
      await made.prompt();
    };
    return { kind: "prompt", show };
  }
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says it is a Mac.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) return { kind: "ios" };
  if (isAndroid()) return { kind: "android" };
  return null;
}

export function isAndroid(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // On a tablet or an unfolded phone Chrome asks for desktop pages, and says it is a Linux computer.
  return /Android/.test(userAgent) || (/Linux/.test(userAgent) && maxTouchPoints > 1);
}

function setOffer(event: InstallPromptEvent | null): void {
  offer = event;
  way = findWay();
  for (const listener of listeners) listener();
}

/** Must run before the browser makes its offer, which it does once, soon after the page loads. */
export function watchInstall(): void {
  way = findWay();
  // Short of space, the browser then spares what this device keeps. Not in a tab, where Firefox would ask the 사용자.
  if (isStandalone()) void navigator.storage?.persist?.().catch(() => {});
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    setOffer(event as InstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => setOffer(null));
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Null in the installed app, and where there is no way that this app knows of. */
export function useInstallWay(): InstallWay | null {
  return useSyncExternalStore(subscribe, () => way, () => null);
}
