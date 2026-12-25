/**
 * Connects again as soon as the app is back on the screen (zk-note#22).
 *
 * The Convex client waits longer after each failure, up to 24 seconds, and
 * does not notice the app coming back. The one thing that cuts its wait short
 * is the browser's `online` event, so coming back sends that event, again and
 * again until the client is connected: the network of an app that has just
 * come back may not be there for the first try. `SessionClient` listens to it
 * too, and then asks for a token without waiting.
 *
 * Android cuts off the network of an app that is not on the screen. A try made
 * there does not fail but hangs, and Chrome lets no other to the same server
 * begin before it ends, which took 16 to 19 seconds after coming back. So the
 * client's tries are held until the app is on the screen. That includes a tab behind another
 * one, which the page cannot tell apart. Elsewhere a hidden app can still
 * connect, and does.
 *
 * e2e/return-to-screen.spec.ts fails when a new version of `convex` no longer
 * listens to the event or uses its socket in another way.
 */

import { isAndroid } from "./android.ts";
import type { SessionClient } from "./session-client.ts";

/** The tries right after coming back, when the network is about to be there. */
const FIRST_TRIES = 10;
const FIRST_WAIT_MS = 1000;
/** After those the client's own waits would be at their longest, each try having failed. */
const LATER_WAIT_MS = 5000;

const isHidden = () => document.visibilityState === "hidden";

export function reconnectOnReturn(client: SessionClient): void {
  let timer: ReturnType<typeof setTimeout>;
  const hurry = (nth: number) => {
    const isConnected = client.connectionState().isWebSocketConnected;
    if (!isConnected) {
      globalThis.dispatchEvent(new Event("online"));
    }
    if (nth < FIRST_TRIES) {
      timer = setTimeout(hurry, FIRST_WAIT_MS, nth + 1);
    }
    // A deployment that refuses every token must not be asked this often for long.
    else if (!(isConnected || client.isRetryingAuth())) {
      timer = setTimeout(hurry, LATER_WAIT_MS, nth);
    }
  };
  document.addEventListener("visibilitychange", () => {
    clearTimeout(timer);
    // After every listener has run, so that a held try has ended.
    if (!isHidden()) {
      timer = setTimeout(hurry, 0, 1);
    }
  });
}

/** `WebSocket` for the Convex client. On Android it does not try to connect while the app is hidden. */
export function createWebSocketForScreen(): typeof WebSocket {
  // A Linux laptop with a touchscreen passes for Android, but has a mouse or a touchpad.
  if (!(isAndroid() && globalThis.matchMedia("(pointer: coarse)").matches)) {
    return WebSocket;
  }
  return new Proxy(WebSocket, {
    construct(target, [url]: [string]) {
      if (isHidden()) {
        return new HeldSocket();
      }
      const socket = new target(url);
      giveUpWhenHidden(socket);
      return socket;
    },
  });
}

/** The try on its way as the network is cut off would hang too. */
function giveUpWhenHidden(socket: WebSocket): void {
  const giveUp = () => {
    if (socket.readyState === WebSocket.CONNECTING) {
      socket.close();
    }
  };
  const stop = () => document.removeEventListener("visibilitychange", giveUp);
  document.addEventListener("visibilitychange", giveUp);
  socket.addEventListener("open", stop);
  socket.addEventListener("close", stop);
}

/** A try to connect that waits for the app to be back on the screen, and then fails. The next one is real. */
class HeldSocket implements Pick<WebSocket, "onclose"> {
  onclose: WebSocket["onclose"] = null;

  constructor() {
    const end = () => {
      if (isHidden()) {
        return;
      }
      document.removeEventListener("visibilitychange", end);
      this.onclose?.call(this as unknown as WebSocket, new CloseEvent("close", { code: 1000 }));
    };
    document.addEventListener("visibilitychange", end);
  }
}
