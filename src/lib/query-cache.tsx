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
 *
 * Every held result is also kept on the device, and a query with no live
 * result yet reads what was kept (ADR-0026). Before the server has accepted
 * the session that is all it reads: nothing is subscribed (ADR-0002).
 */

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useConvex, useQuery as useConvexQuery, type ConvexReactClient, type OptionalRestArgsOrSkip } from "convex/react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import { convexToJson } from "convex/values";
import { useConnection } from "./connection";
import type { DeviceCache } from "./device-cache";
import { isLocalId, nameOf, withIds, type Names } from "./drafts/names";

export const QUERY_CACHE_IDLE_MS = 5 * 60 * 1000;
// A 노트 holds about 7 queries and a 태스크 2, so this keeps ~28 노트 or ~100 태스크 (ADR-0025).
export const QUERY_CACHE_MAX_IDLE = 200;

type Client = Pick<ConvexReactClient, "watchQuery" | "connectionState" | "subscribeToConnectionState">;
type Watch = ReturnType<Client["watchQuery"]>;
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

export function cacheKey(query: Query, args: Query["_args"]): string {
  return JSON.stringify([getFunctionName(query), convexToJson(args)]);
}
/** How the keys of all results of `query` start. */
const cacheKeyStart = (query: Query): string => `${JSON.stringify([getFunctionName(query)]).slice(0, -1)},`;

/**
 * Returns what writes the live result of `watch` to the device. A result an
 * edit has changed ahead of the server's answer waits for that answer: the
 * edit may never arrive, and would be shown as what the server last said.
 */
function keepOn(device: DeviceCache, client: Client, key: string, watch: Watch): () => void {
  let stopWaiting: (() => void) | null = null;
  const write = () => {
    if (client.connectionState().inflightMutations > 0) {
      stopWaiting ??= client.subscribeToConnectionState(write);
      return;
    }
    stopWaiting?.();
    stopWaiting = null;
    try {
      const value = watch.localQueryResult();
      if (value !== undefined) device.put(key, value);
    } catch {
      // The server refuses this query now: what it once said must not open again.
      device.remove(key);
    }
  };
  // Convex shows an edit's own change just before it counts the edit as on its way.
  return () => queueMicrotask(write);
}

export function createQueryCache(
  client: Client,
  { idleMs, maxIdle, device = null }: { idleMs: number; maxIdle: number; device?: DeviceCache | null },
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
    idle.set(
      key,
      setTimeout(() => drop(key), idleMs),
    );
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
        const watch = client.watchQuery(query, args);
        const keep = device === null ? () => {} : keepOn(device, client, key, watch);
        entry = { holders: 1, unsubscribe: watch.onUpdate(keep) };
        entries.set(key, entry);
        // Another subscriber's answer may be here already, and is not told again.
        keep();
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
const QueryCacheContext = createContext<{ cache: QueryCache; device: DeviceCache | null } | null>(null);

export function QueryCacheProvider({
  device = null,
  children,
}: {
  /** What this device kept, if anything can be. Only the first one given is used. */
  device?: DeviceCache | null;
  children: ReactNode;
}): ReactElement {
  const client = useConvex();
  const [caches] = useState(() => ({
    cache: createQueryCache(client, { idleMs: QUERY_CACHE_IDLE_MS, maxIdle: QUERY_CACHE_MAX_IDLE, device }),
    device,
  }));
  useEffect(() => () => caches.cache.clear(), [caches]);
  return <QueryCacheContext.Provider value={caches}>{children}</QueryCacheContext.Provider>;
}

/** What unsent edits change in the results shown. */
export interface Overlay {
  /** The real ids of what was made on this device, by the local ones it goes by until then. */
  names: Names;
  /**
   * `queryName`'s answer to `args` with the edits in it.
   *
   * @param isLocal  `args` name what the server has not made yet, so there is no `value` and never was.
   */
  shown<T>(queryName: string, value: T, args: Record<string, unknown>, isLocal: boolean): T;
}

/** Laid over every result read, so a screen shows an edit before the server has it (ADR-0026). */
export const OverlayContext = createContext<Overlay>({ names: new Map(), shown: (_name, value) => value });

/**
 * `args` as the server may be asked with them: with real ids, and in a list
 * without what it has not made. Null where that leaves nothing to ask for.
 */
function askable(args: Query["_args"], names: Names): Query["_args"] | null {
  const asked: Query["_args"] = {};
  for (const [name, value] of Object.entries(args)) {
    const isList = Array.isArray(value);
    const named = (isList ? value : [value]).map((item) => (typeof item === "string" ? nameOf(names, item) : item));
    const known = named.filter((item) => typeof item !== "string" || !isLocalId(item));
    if (known.length === 0 && named.length > 0) return null;
    asked[name] = isList ? known : known[0];
  }
  return asked;
}

export interface QueryResult<T> {
  value: T | undefined;
  /** `value` is what this device kept: the server has yet to say what it is now. */
  isFromDevice: boolean;
  /**
   * `value` is what was shown of something made here, which has its real id
   * now: the server has yet to answer for that one, and may have edits since.
   */
  isAwaited: boolean;
}

/**
 * How the app reads a query: Convex's `useQuery`, with a subscription that
 * outlives this component by the cache's idle window, so reopening the screen
 * reads the value synchronously. Until the server's answer it is what the
 * device kept; a screen that edits the value asks `useQueryResult` which.
 */
export function useQuery<Q extends Query>(query: Q, ...args: OptionalRestArgsOrSkip<Q>): FunctionReturnType<Q> | undefined {
  return useQueryResult(query, ...args).value;
}

export function useQueryResult<Q extends Query>(
  query: Q,
  ...args: OptionalRestArgsOrSkip<Q>
): QueryResult<FunctionReturnType<Q>> {
  const caches = useContext(QueryCacheContext);
  const overlay = useContext(OverlayContext);
  const { isConfirmed } = useConnection();
  const given: Query["_args"] | null = args[0] === "skip" ? null : (args[0] ?? {});
  const held = given && askable(given, overlay.names);
  const isLocal = given !== null && held === null;
  const key = held === null ? null : cacheKey(query, held);
  useEffect(() => {
    if (caches === null || held === null || !isConfirmed) return;
    return caches.cache.hold(query, held);
    // `key` stands for `query` and `held`, which are fresh objects each render.
  }, [caches, key, isConfirmed]);

  const live: FunctionReturnType<Q> | undefined = useConvexQuery(
    query,
    ...((isConfirmed && held !== null ? [held] : ["skip"]) as OptionalRestArgsOrSkip<Q>),
  );
  const kept = live === undefined && key !== null ? caches?.device?.get(key) : undefined;
  const isFromDevice = kept !== undefined;
  useEffect(() => {
    if (isFromDevice) caches!.device!.touch(key!);
  }, [caches, key, isFromDevice]);
  const value = live === undefined ? kept : live;
  const givenKey = given === null ? null : cacheKey(query, given);
  const shown = useMemo(
    () => (given === null ? undefined : overlay.shown(getFunctionName(query), value, given, isLocal)),
    [overlay, givenKey, value, isLocal],
  );

  const last = useRef<{ given: Query["_args"]; value: NonNullable<unknown> | null } | null>(null);
  useEffect(() => {
    if (given !== null && shown !== undefined) last.current = { given, value: shown };
  }, [givenKey, shown]);
  // What was made here has just got its real id, and the server has yet to
  // answer for that one: until then it is what it was.
  const before = useMemo(() => {
    if (shown !== undefined || held === null || last.current === null) return undefined;
    const asked = askable(last.current.given, overlay.names);
    if (asked === null || cacheKey(query, asked) !== key || cacheKey(query, last.current.given) === key) return undefined;
    const value = JSON.parse(withIds(JSON.stringify(last.current.value), (id) => nameOf(overlay.names, id)));
    return overlay.shown(getFunctionName(query), value as FunctionReturnType<Q>, given!, false);
  }, [overlay, givenKey, shown]);
  return { value: shown === undefined ? before : shown, isFromDevice, isAwaited: before !== undefined };
}

/** Subscribes to each query as if a screen had just shown it, so that this device keeps the answer. */
export function useWarmed(queries: readonly [query: Query, args: Query["_args"]][]): void {
  const caches = useContext(QueryCacheContext);
  const { isConfirmed } = useConnection();
  const keys = queries.map(([query, args]) => cacheKey(query, args)).join();
  useEffect(() => {
    if (caches === null || !isConfirmed) return;
    for (const [query, args] of queries) caches.cache.hold(query, args)();
    // `keys` stands for `queries`, which is a fresh list each render.
  }, [caches, keys, isConfirmed]);
}

/** Has what this device keeps of the results leave room for `bytes` of something else. */
export function useLeaveRoom(bytes: number): void {
  const device = useContext(QueryCacheContext)?.device;
  useEffect(() => device?.leaveRoom(bytes), [device, bytes]);
}

/** Everything this device kept of `query`, or made, whatever it was asked with, newest first. Empty unless `on`. */
export function useKeptResults<Q extends Query>(query: Q, on: boolean): FunctionReturnType<Q>[] {
  const device = useContext(QueryCacheContext)?.device;
  const start = cacheKeyStart(query);
  const overlay = useContext(OverlayContext);
  const kept = useMemo(() => (on && device ? (device.all(start) as FunctionReturnType<Q>[]) : []), [device, start, on]);
  return useMemo(() => {
    const name = getFunctionName(query);
    const made = on ? overlay.shown<FunctionReturnType<Q> | undefined>(name, undefined, {}, true) : undefined;
    const known = kept.map((value) => overlay.shown(name, value, {}, false));
    return made === undefined ? known : [made, ...known];
  }, [kept, start, on, overlay]);
}

/**
 * The exception to the cache: the subscription closes with the component, and
 * nothing is kept on the device. `_reason` is for the reader of the call, which has to say why.
 */
export function useUncachedQuery<Q extends Query>(
  _reason: string,
  query: Q,
  ...args: OptionalRestArgsOrSkip<Q>
): FunctionReturnType<Q> | undefined {
  const { isConfirmed } = useConnection();
  return useConvexQuery(query, ...(isConfirmed ? args : ["skip" as const]));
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
