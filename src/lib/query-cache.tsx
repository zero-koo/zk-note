/**
 * How the app reads queries: every one is cached for the session unless it
 * says why not (ADR-0025). `convex/react`'s own query hooks are off limits
 * elsewhere; `__tests__/query-imports.test.ts` fails on them.
 *
 * Convex's `useQuery` drops its subscription on unmount, so reopening a screen
 * reloads it from scratch and shows "불러오는 중…". Holding
 * `client.watchQuery(query, args).onUpdate(...)` keeps the result in the
 * client's local store, and a later read of the same query and args
 * reads it on its first render. Updates keep arriving through the held
 * subscription, so the value a reopened screen sees is live, not stale.
 *
 * Bounded twice: an idle entry (nobody holding it) unsubscribes after
 * `QUERY_CACHE_IDLE_MS`, and past `QUERY_CACHE_MAX_IDLE` idle entries the
 * least recently idled one goes. `<AuthGate>` renders `<QueryCacheProvider>`
 * around the signed-in app, so logout unmounts it and drops every held subscription.
 * Why these bounds: ADR-0025. Why not `convex-helpers`' cache: ADR-0016.
 */

import { createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useConvex, useQuery as useConvexQuery, type ConvexReactClient, type OptionalRestArgsOrSkip } from "convex/react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import { convexToJson } from "convex/values";

export const QUERY_CACHE_IDLE_MS = 5 * 60 * 1000;
// A 노트 holds about 7 queries and a 태스크 2, so this keeps ~28 노트 or ~100 태스크 (ADR-0025).
export const QUERY_CACHE_MAX_IDLE = 200;

type Client = Pick<ConvexReactClient, "watchQuery">;
type Query = FunctionReference<"query">;

interface Entry {
  holders: number;
  unsubscribe: () => void;
}

export interface QueryCache {
  /** Keeps `query(args)` subscribed until the returned release is called. */
  hold(query: Query, args: Query["_args"]): () => void;
  clear(): void;
}

function cacheKey(query: Query, args: Query["_args"]): string {
  return JSON.stringify([getFunctionName(query), convexToJson(args)]);
}

export function createQueryCache(
  client: Client,
  { idleMs, maxIdle }: { idleMs: number; maxIdle: number },
): QueryCache {
  const entries = new Map<string, Entry>();
  // An entry nobody holds, with the timer that drops it. Insertion order is
  // idle order: the first key is the least recently idled.
  const idle = new Map<string, ReturnType<typeof setTimeout>>();

  function wake(key: string) {
    clearTimeout(idle.get(key));
    idle.delete(key);
  }

  function drop(key: string) {
    wake(key);
    entries.get(key)?.unsubscribe();
    entries.delete(key);
  }

  function release(key: string) {
    const entry = entries.get(key);
    if (!entry) return;
    entry.holders -= 1;
    if (entry.holders > 0) return;
    idle.set(key, setTimeout(() => drop(key), idleMs));
    while (idle.size > maxIdle) drop(idle.keys().next().value!);
  }

  return {
    hold(query, args) {
      const key = cacheKey(query, args);
      let entry = entries.get(key);
      if (entry) {
        wake(key);
        entry.holders += 1;
      } else {
        entry = {
          holders: 1,
          unsubscribe: client.watchQuery(query, args).onUpdate(() => {}),
        };
        entries.set(key, entry);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        release(key);
      };
    },
    clear() {
      for (const key of [...entries.keys()]) drop(key);
    },
  };
}

// null means no caching: components rendered without the provider (tests,
// screens outside the gate) behave exactly like Convex's `useQuery`.
const QueryCacheContext = createContext<QueryCache | null>(null);

export function QueryCacheProvider({ children }: { children: ReactNode }): ReactElement {
  const client = useConvex();
  const [cache] = useState(() =>
    createQueryCache(client, { idleMs: QUERY_CACHE_IDLE_MS, maxIdle: QUERY_CACHE_MAX_IDLE }),
  );
  useEffect(() => () => cache.clear(), [cache]);
  return <QueryCacheContext.Provider value={cache}>{children}</QueryCacheContext.Provider>;
}

/**
 * How the app reads a query: Convex's `useQuery`, with a subscription that
 * outlives this component by the cache's idle window, so reopening the screen
 * reads the value synchronously.
 */
export function useQuery<Q extends Query>(
  query: Q,
  ...args: OptionalRestArgsOrSkip<Q>
): FunctionReturnType<Q> | undefined {
  const cache = useContext(QueryCacheContext);
  const held = args[0] === "skip" ? null : (args[0] ?? {});
  const key = held === null ? null : cacheKey(query, held);
  useEffect(() => {
    if (cache === null || held === null) return;
    return cache.hold(query, held);
    // `key` stands for `query` and `held`, which are fresh objects each render.
  }, [cache, key]);
  return useConvexQuery(query, ...args);
}

/**
 * The exception to the cache: the subscription closes with the component.
 * `_reason` is for the reader of the call, which has to say why.
 */
export function useUncachedQuery<Q extends Query>(
  _reason: string,
  query: Q,
  ...args: OptionalRestArgsOrSkip<Q>
): FunctionReturnType<Q> | undefined {
  return useConvexQuery(query, ...args);
}

/**
 * A search for what the 사용자 is typing, or nothing while `text` is null. Only
 * the blank search a picker opens with is cached.
 */
export function useSearchQuery<R>(
  query: FunctionReference<"query", "public", { query: string }, R>,
  text: string | null,
): R | undefined {
  const opening = useQuery(query, text === "" ? { query: text } : "skip");
  const typed = useUncachedQuery(
    "Every key asks a new query that is rarely asked again; held, they would push whole screens out of the cache.",
    query,
    text ? { query: text } : "skip",
  );
  return text ? typed : opening;
}
