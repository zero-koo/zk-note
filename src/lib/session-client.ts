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
 *
 * It also stands behind the edit locks (connection.tsx): no mutation is taken
 * before the server has accepted the session, when a screen may show what is
 * long out of date. And it knows which mutations still on their way carry
 * something the 사용자 made that nothing else holds, which logout, a new version
 * and leaving the page ask about.
 */

import { ConvexReactClient, type MutationOptions, useConvex, useMutation } from "convex/react";
import {
  type ArgsAndOptions,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
  type OptionalRestArgs,
} from "convex/server";
import { useSyncExternalStore } from "react";
import { api } from "../../convex/_generated/api.js";
import { noop } from "./noop.ts";

const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 30_000;

const UPDATE_TASK = getFunctionName(api.tasks.update);
/** What the app sends of itself as a screen is looked at, and again the next time. */
const OF_THE_APP = new Set(
  [api.googleCalendar.look, api.chats.markRead, api.attachments.recordImageSize].map((mutation) => getFunctionName(mutation)),
);

/** Whether losing the mutation loses nothing the 사용자 did: a fold is only how a detail is shown (ADR-0015). */
function carriesNothing(mutation: FunctionReference<"mutation">, args: object = {}): boolean {
  const name = getFunctionName(mutation);
  const isFold = Object.keys(args).every((key) => key === "taskId" || key === "detailFolded");
  return OF_THE_APP.has(name) || (name === UPDATE_TASK && isFold);
}

type SetAuth = Parameters<ConvexReactClient["setAuth"]>;

export class SessionClient extends ConvexReactClient {
  #auth = new AbortController();
  #retrying = false;
  readonly #listeners = new Set<() => void>();
  #isAccepted = false;
  #unsentEdits = 0;

  override setAuth(...[fetchToken, onChange, onRefreshChange]: SetAuth): void {
    const { signal } = this.#replaceAuth();
    const replaced = new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null)));
    let restarts = 0;
    /** The server refused the last token and has not accepted one since. */
    let refused = false;
    let refreshesSinceRefused = 0;

    const refresh = async () => {
      if (restarts > 0) {
        await wait(restarts, signal);
      }
      for (let failures = 1; !signal.aborted; failures++) {
        try {
          const token = await Promise.race([fetchToken({ forceRefreshToken: true }), replaced]);
          if (!signal.aborted) {
            this.#setRetrying(restarts > 0);
          }
          return token;
        } catch {
          if (signal.aborted) {
            break;
          }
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
          if (!forceRefreshToken) {
            return restarts > 0 ? null : fetchToken({ forceRefreshToken });
          }
          // The client gives up on the token after this one, with its socket open.
          if (!refused) {
            return refresh();
          }
          refreshesSinceRefused += 1;
          if (refreshesSinceRefused < 2) {
            return refresh();
          }
          restart();
          return null;
        },
        (isAuthenticated) => {
          if (signal.aborted) {
            return;
          }
          if (!isAuthenticated) {
            return restart();
          }
          restarts = 0;
          this.#isAccepted = true;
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
      restarts += 1;
      this.#setRetrying(true);
      super.clearAuth();
      start();
    };
    start();
  }

  override clearAuth(): void {
    this.#isAccepted = false;
    this.#replaceAuth();
    super.clearAuth();
  }

  override async mutation<Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    ...argsAndOptions: ArgsAndOptions<Mutation, MutationOptions<FunctionArgs<Mutation>>>
  ): Promise<FunctionReturnType<Mutation>> {
    if (carriesNothing(mutation, argsAndOptions[0])) {
      return this.keptMutation(mutation, ...argsAndOptions);
    }
    this.#checkAccepted();
    this.#countUnsent(1);
    try {
      return await super.mutation(mutation, ...argsAndOptions);
    } finally {
      this.#countUnsent(-1);
    }
  }

  /** As `mutation`, for one whose loss loses nothing: what it carries, if anything, is kept elsewhere until it is answered. */
  async keptMutation<Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    ...argsAndOptions: ArgsAndOptions<Mutation, MutationOptions<FunctionArgs<Mutation>>>
  ): Promise<FunctionReturnType<Mutation>> {
    this.#checkAccepted();
    return super.mutation(mutation, ...argsAndOptions);
  }

  #checkAccepted(): void {
    if (!this.#isAccepted) {
      throw new Error("No edit is taken before the server has accepted the session.");
    }
  }

  /** Whether an edit that only this client holds has been made and not answered. The outbox tells of its own. */
  hasUnsentEdits = (): boolean => this.#unsentEdits > 0;

  /** Whether signing in to the deployment has failed and is being tried again. */
  isRetryingAuth = (): boolean => this.#retrying;

  /** Hears of `hasUnsentEdits` and `isRetryingAuth`. */
  onChange = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #replaceAuth(): AbortController {
    this.#auth.abort();
    this.#setRetrying(false);
    this.#auth = new AbortController();
    return this.#auth;
  }

  #setRetrying(retrying: boolean): void {
    if (this.#retrying === retrying) {
      return;
    }
    this.#retrying = retrying;
    this.#tell();
  }

  #countUnsent(change: 1 | -1): void {
    this.#unsentEdits += change;
    // Told at once, React would draw what the server answered before the caller of the mutation hears of it.
    setTimeout(() => this.#tell());
  }

  #tell(): void {
    for (const listener of this.#listeners) {
      listener();
    }
  }
}

/** Resolves after the wait for the `nth` attempt, or once the network is back or `signal` aborts. */
function wait(nth: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      globalThis.removeEventListener("online", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, Math.min(FIRST_WAIT_MS * 2 ** (nth - 1), LONGEST_WAIT_MS));
    globalThis.addEventListener("online", done);
    signal.addEventListener("abort", done);
    if (signal.aborted) {
      done();
    }
  });
}

// Tests mount the gate over a plain client, which never retries.
const never = () => noop;
const no = () => false;

export function useIsRetryingAuth(): boolean {
  const client = useConvex();
  const session = client instanceof SessionClient ? client : null;
  return useSyncExternalStore(session?.onChange ?? never, session?.isRetryingAuth ?? no, no);
}

/** As `client.mutation`, for one whose loss loses nothing. */
export const sendKept = <Mutation extends FunctionReference<"mutation">>(
  client: ConvexReactClient,
  mutation: Mutation,
  ...args: ArgsAndOptions<Mutation, MutationOptions<FunctionArgs<Mutation>>>
): Promise<FunctionReturnType<Mutation>> =>
  client instanceof SessionClient ? client.keptMutation(mutation, ...args) : client.mutation(mutation, ...args);

/** As `useMutation`, for what the outbox sends: it keeps each edit on this device until the server has answered. */
export function useKeptMutation<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
): (...args: OptionalRestArgs<Mutation>) => Promise<FunctionReturnType<Mutation>> {
  const client = useConvex();
  const send = useMutation(mutation);
  return (...args) =>
    client instanceof SessionClient
      ? client.keptMutation(mutation, ...(args as ArgsAndOptions<Mutation, MutationOptions<FunctionArgs<Mutation>>>))
      : send(...args);
}

export function hasUnsentEdits(client: ConvexReactClient): boolean {
  return client instanceof SessionClient ? client.hasUnsentEdits() : client.connectionState().inflightMutations > 0;
}

/** `hasUnsentEdits`, for showing. */
export function useHasUnsentEdits(): boolean {
  const client = useConvex();
  const session = client instanceof SessionClient ? client : null;
  return useSyncExternalStore(session?.onChange ?? never, session?.hasUnsentEdits ?? no, no);
}

const SEND_WAIT_MS = 3000;

/** Waits a few seconds for edits on their way, while they can get there. */
export async function untilSent(
  client: ConvexReactClient,
  hasUnsent: () => boolean | Promise<boolean> = () => hasUnsentEdits(client),
): Promise<void> {
  const giveUpAt = Date.now() + SEND_WAIT_MS;
  while ((await hasUnsent()) && client.connectionState().isWebSocketConnected && Date.now() < giveUpAt) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
