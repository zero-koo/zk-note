/**
 * A Convex client that keeps a session until the server ends it.
 *
 * `ConvexReactClient` gives up on two things a bad network causes. When
 * fetching a token throws, it leaves its socket stopped for good. When three
 * tokens in a row expire before the socket gets to use them, as on a machine
 * that keeps half-waking, it reports the 사용자 signed out while the auth
 * library still holds the session, and signing in again changes nothing the
 * library would tell it about.
 *
 * Here a fetch that throws is tried again, and authentication starts over
 * before the client gives up, until `clearAuth`. That is the auth library's
 * word that the session is over: it drops its tokens when the server refuses
 * the session or the 사용자 logs out. The waits grow, so a deployment that
 * refuses every token is not flooded. They fall where the client keeps its
 * socket stopped: one that reconnected without a token would ask every query
 * as a stranger, and have edits refused.
 */

import { useSyncExternalStore } from "react";
import { ConvexReactClient, useConvex } from "convex/react";

const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 30_000;

type SetAuth = Parameters<ConvexReactClient["setAuth"]>;

export class SessionClient extends ConvexReactClient {
  #auth = new AbortController();
  #retrying = false;
  #listeners = new Set<() => void>();

  override setAuth(...[fetchToken, onChange, onRefreshChange]: SetAuth): void {
    const { signal } = this.#replaceAuth();
    const replaced = new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null)));
    let restarts = 0;
    /** The server refused the last token and has not accepted one since. */
    let refused = false;
    let refreshesSinceRefused = 0;

    const refresh = async () => {
      if (restarts > 0) await wait(restarts, signal);
      for (let failures = 1; !signal.aborted; failures++) {
        try {
          const token = await Promise.race([fetchToken({ forceRefreshToken: true }), replaced]);
          if (!signal.aborted) this.#setRetrying(restarts > 0);
          return token;
        } catch {
          if (signal.aborted) break;
          this.#setRetrying(true);
          await wait(failures, signal);
        }
      }
      return null;
    };

    const start = () => {
      super.setAuth(
        async ({ forceRefreshToken }) => {
          // With no token to reuse, the client refreshes and then opens a stopped socket.
          if (!forceRefreshToken) return restarts > 0 ? null : fetchToken({ forceRefreshToken });
          // The client gives up on the token after this one, with its socket open.
          if (!refused || ++refreshesSinceRefused < 2) return refresh();
          restart();
          return null;
        },
        (isAuthenticated) => {
          if (signal.aborted) return;
          if (!isAuthenticated) return restart();
          restarts = 0;
          this.#setRetrying(false);
          onChange?.(true);
        },
        (isRefreshing) => {
          refused = isRefreshing;
          refreshesSinceRefused = 0;
          onRefreshChange?.(isRefreshing);
        },
      );
    };
    const restart = () => {
      restarts++;
      this.#setRetrying(true);
      super.clearAuth();
      start();
    };
    start();
  }

  override clearAuth(): void {
    this.#replaceAuth();
    super.clearAuth();
  }

  /** Whether signing in to the deployment has failed and is being tried again. */
  isRetryingAuth = (): boolean => this.#retrying;

  onRetryingAuthChange = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #replaceAuth(): AbortController {
    this.#auth.abort();
    this.#setRetrying(false);
    return (this.#auth = new AbortController());
  }

  #setRetrying(retrying: boolean): void {
    if (this.#retrying === retrying) return;
    this.#retrying = retrying;
    for (const listener of this.#listeners) listener();
  }
}

/** Resolves after the wait for the `nth` attempt, or once the network is back or `signal` aborts. */
function wait(nth: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, Math.min(FIRST_WAIT_MS * 2 ** (nth - 1), LONGEST_WAIT_MS));
    window.addEventListener("online", done);
    signal.addEventListener("abort", done);
    if (signal.aborted) done();
  });
}

// Tests mount the gate over a plain client, which never retries.
const never = () => () => {};
const no = () => false;

export function useIsRetryingAuth(): boolean {
  const client = useConvex();
  const session = client instanceof SessionClient ? client : null;
  return useSyncExternalStore(session?.onRetryingAuthChange ?? never, session?.isRetryingAuth ?? no, no);
}
