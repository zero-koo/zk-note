/**
 * The page's side of the service worker (service-worker/worker.ts, ADR-0031): registers it, and tells of a deployment
 * once all of it is on this device. The old version keeps running until the 사용자 accepts, or until every window of
 * the app is closed.
 */

import { noop } from "../noop.ts";
import { reload } from "../reload.ts";
import type { PendingUpdate } from "./types.ts";

/** The browser looks for a new version only when a page loads, which an installed app may not do for days. */
const LOOK_EVERY_MS = 60 * 60 * 1000;
const TAKE_OVER_MS = 5000;
const LABEL = "다시 불러오기";

export function watchServiceWorker(onFound: (update: PendingUpdate) => void): () => void {
  // Undefined where the browser allows none, as in some private windows.
  const container = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (container === undefined) {
    return noop;
  }
  const watching = new AbortController();
  const { signal } = watching;

  // Another tab applied a version: this one still runs the old. The very first worker taking over is no update.
  let isControlled = container.controller !== null;
  container.addEventListener(
    "controllerchange",
    () => {
      if (isControlled) {
        onFound({ installLabel: LABEL, installAndRelaunch: async () => reload() });
      }
      isControlled = true;
    },
    { signal },
  );

  container.register("/sw.js", { updateViaCache: "none" }).then(
    (registration) => {
      if (signal.aborted) {
        return;
      }
      const tell = () => {
        if (registration.waiting === null || registration.active === null) {
          return;
        }
        onFound({ installLabel: LABEL, installAndRelaunch: () => takeOver(container, registration) });
      };
      const follow = () => registration.installing?.addEventListener("statechange", tell, { signal });
      registration.addEventListener("updatefound", follow, { signal });
      follow();
      tell();

      const look = () => {
        if (document.visibilityState === "visible") {
          lookForUpdate(registration);
        }
      };
      document.addEventListener("visibilitychange", look, { signal });
      const timer = setInterval(look, LOOK_EVERY_MS);
      signal.addEventListener("abort", () => clearInterval(timer));
    },
    (error: unknown) => console.warn("서비스 워커를 등록하지 못했습니다:", error),
  );
  return () => watching.abort();
}

function lookForUpdate(registration: ServiceWorkerRegistration): void {
  // Fails offline, and the next look is as good.
  registration.update().catch(noop);
}

/** Lets the version that waits take over, and reloads into it. */
async function takeOver(container: ServiceWorkerContainer, registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.waiting !== null) {
    const inCharge = new Promise((resolve) => container.addEventListener("controllerchange", resolve, { once: true }));
    await fontsLoaded();
    registration.waiting.postMessage("take-over");
    await Promise.race([inCharge, new Promise((resolve) => setTimeout(resolve, TAKE_OVER_MS))]);
  }
  reload();
}

/**
 * The old version answers for what the screen still asks for. Asked just as it is replaced, Chrome can leave the new one
 * waiting for it for good, and the prompt's own words, new on the screen, may need a font file not loaded yet.
 */
async function fontsLoaded(): Promise<void> {
  // Laying the text out is what asks for its fonts.
  document.body.getBoundingClientRect();
  // Not in jsdom.
  await (document.fonts as FontFaceSet | undefined)?.ready;
}
