/**
 * Session query cache: keeps a query's subscription alive after the screen
 * that used it unmounts (issue #30).
 *
 * Convex's `useQuery` drops its subscription on unmount, so reopening a 노트
 * reloads it from scratch and shows "불러오는 중…". Holding
 * `client.watchQuery(query, args).onUpdate(...)` keeps the result in the
 * client's local store, and a later `useQuery` for the same query and args
 * reads it on its first render. Updates keep arriving through the held
 * subscription, so the value a reopened screen sees is live, not stale.
 *
 * Bounded twice: an idle entry (nobody holding it) unsubscribes after
 * `QUERY_CACHE_IDLE_MS`, and past `QUERY_CACHE_MAX_IDLE` idle entries the
 * least recently idled one goes. `<QueryCacheProvider>` lives inside
 * `<AuthGate>`, so logout unmounts it and drops every held subscription.
 * Why this and not `convex-helpers`' cache: ADR-0016.
 */

import { createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useConvex, useQuery, type ConvexReactClient, type OptionalRestArgsOrSkip } from "convex/react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import { convexToJson } from "convex/values";

export const QUERY_CACHE_IDLE_MS = 5 * 60 * 1000;
// The note screen holds about 7 queries per 노트, so this keeps ~14 notes.
export const QUERY_CACHE_MAX_IDLE = 100;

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
// screens outside the gate) behave exactly like plain `useQuery`.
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
 * `useQuery` whose subscription outlives this component by the cache's idle
 * window, so reopening the screen reads the value synchronously.
 */
export function useCachedQuery<Q extends Query>(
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
  return useQuery(query, ...args);
}
