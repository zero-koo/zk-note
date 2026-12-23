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
 * Here a fetch that throws is tried again, and a client that gives up starts
 * over, until `clearAuth`. That is the auth library's word that the session
 * is over: it drops its tokens when the server refuses the session or the
 * 사용자 logs out. The waits grow, so a deployment that refuses every token
 * is not flooded.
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

    const fetchPatiently: SetAuth[0] = async (args) => {
      if (restarts > 0 && !args.forceRefreshToken) await wait(restarts, signal);
      for (let failures = 1; !signal.aborted; failures++) {
        try {
          const token = await Promise.race([fetchToken(args), replaced]);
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

    const start = () =>
      super.setAuth(
        fetchPatiently,
        (isAuthenticated) => {
          if (signal.aborted) return;
          if (!isAuthenticated) {
            restarts++;
            this.#setRetrying(true);
            start();
            return;
          }
          restarts = 0;
          this.#setRetrying(false);
          onChange?.(true);
        },
        onRefreshChange,
      );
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

const never = () => () => {};
const no = () => false;

export function useIsRetryingAuth(): boolean {
  const client = useConvex();
  const session = client instanceof SessionClient ? client : null;
  return useSyncExternalStore(session?.onRetryingAuthChange ?? never, session?.isRetryingAuth ?? no, no);
}
