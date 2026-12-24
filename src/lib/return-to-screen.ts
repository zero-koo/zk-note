/**
 * Connects again as soon as the app is back on the screen (zk-note#22).
 *
 * The Convex client waits longer after each failure, up to 24 seconds, and
 * does not notice the app coming back. The one thing that cuts its wait short
 * is the browser's `online` event, so coming back sends that event. It goes
 * on for a while: the network of an app that has just come back may not be
 * there for the first try.
 *
 * Android cuts off the network of an app that is not on the screen, so there
 * the client's tries are held until it is. Elsewhere a hidden app can still
 * connect, and does.
 *
 * e2e/return-to-screen.spec.ts fails when a new version of `convex` no longer
 * listens to the event or uses its socket in another way.
 */

import type { ConvexReactClient } from "convex/react";
import { isAndroid } from "./install";

const RETRY_MS = 1_000;
const RETRIES = 10;

const isHidden = () => document.visibilityState === "hidden";

export function reconnectOnReturn(client: ConvexReactClient): void {
  let timer: ReturnType<typeof setTimeout>;
  const hurry = (retriesLeft: number) => {
    if (!client.connectionState().isWebSocketConnected) window.dispatchEvent(new Event("online"));
    if (retriesLeft > 0) timer = setTimeout(hurry, RETRY_MS, retriesLeft - 1);
  };
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer);
    // After every listener has run, so that a held try has ended.
    if (!isHidden()) timer = setTimeout(hurry, 0, RETRIES);
  });
}

/** `WebSocket` for the Convex client, which opens none while Android would not let it through. */
export function createWebSocketForScreen(): typeof WebSocket {
  return new Proxy(WebSocket, {
    construct: (target, [url]: [string]) => (isAndroid() && isHidden() ? new HeldSocket() : new target(url)),
  });
}

/** A try to connect that waits for the app to be back on the screen, and then fails. The next one is real. */
class HeldSocket {
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor() {
    const end = () => {
      if (isHidden()) return;
      document.removeEventListener("visibilitychange", end);
      this.onclose?.(new CloseEvent("close", { code: 1000 }));
    };
    document.addEventListener("visibilitychange", end);
  }

  close(): void {}
}
