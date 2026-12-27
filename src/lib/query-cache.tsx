/**
 * How the app reads queries: every one is cached for the session unless it
 * says why not (ADR-0025). `convex/react`'s own query hooks are off limits
 * elsewhere; `pnpm lint` fails on them (biome/no-uncached-query.grit).
 *
 * Convex's `useQuery` drops its subscription on unmount, so reopening a screen
 * reloads it from scratch and shows a placeholder. Holding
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

// biome-ignore lint/plugin/no-uncached-query: This file is the cache.
import { type ConvexReactClient, type OptionalRestArgsOrSkip, useConvex, useQuery as useConvexQuery } from "convex/react";
import { type FunctionReference, type FunctionReturnType, getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { api } from "../../convex/_generated/api.js";
import { cacheKey, cacheKeyStart } from "./cache-key.ts";
import { useConnection } from "./connection.tsx";
import type { DeviceCache } from "./device-cache.ts";
import { isLocalId, type Names, nameOf, withIds } from "./drafts/names.ts";
import { known } from "./known.ts";
import { newestAnswers } from "./newest-tasks.ts";
import { noop } from "./noop.ts";
import { type BaseStore, createSyncedTasks, type SyncedTasks } from "./synced-tasks.ts";

export const QUERY_CACHE_IDLE_MS = 5 * 60 * 1000;
// A 노트 holds about 7 queries and a 태스크 2, so this keeps ~28 노트 or ~100 태스크 (ADR-0025).
export const QUERY_CACHE_MAX_IDLE = 200;

type Client = Pick<ConvexReactClient, "query" | "watchQuery" | "connectionState" | "subscribeToConnectionState">;
type Watch = Pick<ReturnType<Client["watchQuery"]>, "localQueryResult" | "onUpdate">;
type Query = FunctionReference<"query">;

interface Entry {
  holders: number;
  unsubscribe: () => void;
}

/** The one query that is not subscribed to as it is: the whole of it would be read on every change to any 태스크 (ADR-0058). */
const TASK_LIST = cacheKey(api.tasks.list, {});

export interface QueryCache {
  /** Keeps `query(args)` subscribed until the returned release is called. */
  hold: (query: Query, args: Query["_args"]) => () => void;
  /**
   * Has `value` stand for the answer to `query(args)` until the first one
   * comes, and holds the query until then: left with neither, `value` would
   * pass for what the server says long after it says otherwise. For the same
   * reason it is not kept on the device.
   */
  standIn: (query: Query, args: Query["_args"], value: Value) => void;
  /** What stands for the answer to the query of `key`. */
  standingIn: (key: string) => Value | undefined;
  tasks: SyncedTasks;
  clear: () => void;
}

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
      if (value !== undefined) {
        device.put(key, value);
      }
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
  {
    idleMs,
    maxIdle,
    device = null,
    tasks: taskStore = null,
  }: { idleMs: number; maxIdle: number; device?: DeviceCache | null; tasks?: BaseStore | null },
): QueryCache {
  const tasks = createSyncedTasks(client, taskStore);
  const entries = new Map<string, Entry>();
  // An entry nobody holds, with the timer that drops it. Insertion order is
  // idle order: the first key is the least recently idled.
  const idle = new Map<string, ReturnType<typeof setTimeout>>();
  const standIns = new Map<string, { value: Value; release: () => void }>();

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
    if (!entry) {
      return;
    }
    entry.holders -= 1;
    if (entry.holders > 0) {
      return;
    }
    idle.set(
      key,
      setTimeout(() => drop(key), idleMs),
    );
    for (const oldest of idle.keys()) {
      if (idle.size <= maxIdle) {
        break;
      }
      drop(oldest);
    }
  }

  function answered(key: string) {
    const standIn = standIns.get(key);
    standIns.delete(key);
    standIn?.release();
  }

  const cache: QueryCache = {
    hold(query, args) {
      const key = cacheKey(query, args);
      let entry = entries.get(key);
      if (entry) {
        wake(key);
        entry.holders += 1;
      } else {
        // biome-ignore lint/plugin/no-uncached-query: This is how the cache holds a query.
        const watch: Watch = key === TASK_LIST ? tasks : client.watchQuery(query, args);
        const keep = device === null ? noop : keepOn(device, client, key, watch);
        const onUpdate = () => {
          keep();
          answered(key);
        };
        entry = { holders: 1, unsubscribe: watch.onUpdate(onUpdate) };
        entries.set(key, entry);
        // Another subscriber's answer may be here already, and is not told again.
        keep();
      }
      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        release(key);
      };
    },
    standIn(query, args, value) {
      const key = cacheKey(query, args);
      answered(key);
      standIns.set(key, { value, release: cache.hold(query, args) });
    },
    standingIn: (key) => standIns.get(key)?.value,
    tasks,
    clear() {
      standIns.clear();
      for (const key of [...entries.keys()]) {
        drop(key);
      }
    },
  };
  return cache;
}

// null means no caching: components rendered without the provider (tests,
// screens outside the gate) behave exactly like Convex's `useQuery`.
const QueryCacheContext = createContext<{ cache: QueryCache; device: DeviceCache | null } | null>(null);

export function QueryCacheProvider({
  device = null,
  tasks = null,
  children,
}: {
  /** What this device kept, if anything can be. Only the first one given is used. */
  device?: DeviceCache | null;
  /** Where it keeps the 태스크, to read only what changed since. Only the first one given is used. */
  tasks?: BaseStore | null;
  children: ReactNode;
}): ReactElement {
  const client = useConvex();
  const [caches] = useState(() => ({
    cache: createQueryCache(client, { idleMs: QUERY_CACHE_IDLE_MS, maxIdle: QUERY_CACHE_MAX_IDLE, device, tasks }),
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
  shown: <T>(queryName: string, value: T, args: Record<string, unknown>, isLocal: boolean) => T;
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
    const made = named.filter((item) => typeof item !== "string" || !isLocalId(item));
    if (made.length === 0 && named.length > 0) {
      return null;
    }
    asked[name] = isList ? made : made[0];
  }
  return asked;
}

export interface QueryResult<T> {
  value: T | undefined;
  /** `value` without the unsent edits laid over it. */
  served: T | undefined;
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
  // biome-ignore lint/correctness/useExhaustiveDependencies(query): `key` stands for it.
  // biome-ignore lint/correctness/useExhaustiveDependencies(held): `key` stands for it, a fresh object each render.
  useEffect(() => {
    if (caches === null || held === null || !isConfirmed) {
      return;
    }
    return caches.cache.hold(query, held);
  }, [caches, key, isConfirmed]);

  const isTaskList = caches !== null && key === TASK_LIST;
  const synced = useSyncedTasks(isTaskList && isConfirmed ? caches.cache.tasks : null);
  const subscribed: FunctionReturnType<Q> | undefined = useConvexQuery(
    query,
    ...((isConfirmed && held !== null && !isTaskList ? [held] : ["skip"]) as OptionalRestArgsOrSkip<Q>),
  );
  const live = isTaskList ? synced : subscribed;
  const kept = live === undefined && key !== null ? caches?.device?.get(key) : undefined;
  const isFromDevice = kept !== undefined;
  useEffect(() => {
    if (isFromDevice) {
      known(caches?.device, "the cache of a kept value").touch(known(key, "the key of a kept value"));
    }
  }, [caches, key, isFromDevice]);
  const newest = useMemo(
    (): FunctionReturnType<Q> | undefined =>
      kept === undefined
        ? undefined
        : newestAnswers(known(caches?.device, "the cache of a kept value"))(known(key, "the key of a kept value")),
    [caches, key, kept],
  );
  const value = live === undefined ? newest : live;
  const givenKey = given === null ? null : cacheKey(query, given);
  // biome-ignore lint/correctness/useExhaustiveDependencies(query): `givenKey` stands for it.
  // biome-ignore lint/correctness/useExhaustiveDependencies(given): `givenKey` stands for it, a fresh object each render.
  const shown = useMemo(
    () => (given === null ? undefined : overlay.shown(getFunctionName(query), value, given, isLocal)),
    [overlay, givenKey, value, isLocal],
  );

  const last = useRef<{ given: Query["_args"]; value: NonNullable<unknown> | null } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies(given): `givenKey` stands for it, a fresh object each render.
  useEffect(() => {
    if (given !== null && shown !== undefined) {
      last.current = { given, value: shown };
    }
  }, [givenKey, shown]);
  // What was made here has just got its real id, and the server has yet to
  // answer for that one: until then it is what it was on this screen or, on
  // one opened since, as it was made.
  // biome-ignore lint/correctness/useExhaustiveDependencies(query): `givenKey` stands for it.
  // biome-ignore lint/correctness/useExhaustiveDependencies(given): `givenKey` stands for it, a fresh object each render.
  const before = useMemo(() => {
    if (shown !== undefined || given === null || key === null) {
      return;
    }
    const asked = last.current && askable(last.current.given, overlay.names);
    const isSame = asked !== null && cacheKey(query, asked) === key && cacheKey(query, last.current?.given) !== key;
    const was: FunctionReturnType<Q> | undefined = isSame
      ? JSON.parse(withIds(JSON.stringify(last.current?.value), (id) => nameOf(overlay.names, id)))
      : caches?.cache.standingIn(key);
    return overlay.shown(getFunctionName(query), was, given, false);
  }, [caches, overlay, givenKey, key, shown]);
  return { value: shown === undefined ? before : shown, served: value, isFromDevice, isAwaited: before !== undefined };
}

/** The whole 태스크 list as it is now, while the cache holds it. */
function useSyncedTasks(tasks: SyncedTasks | null): ReturnType<SyncedTasks["localQueryResult"]> {
  return useSyncExternalStore(
    // It is the hold that subscribes: this only listens.
    useCallback((listener) => tasks?.listen(listener) ?? noop, [tasks]),
    () => tasks?.localQueryResult(),
  );
}

/** Subscribes to each query as if a screen had just shown it, so that this device keeps the answer. */
export function useWarmed(queries: readonly [query: Query, args: Query["_args"]][]): void {
  const caches = useContext(QueryCacheContext);
  const { isConfirmed } = useConnection();
  const keys = queries.map(([query, args]) => cacheKey(query, args)).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies(queries): `keys` stands for it, a fresh list each render.
  useEffect(() => {
    if (caches === null || !isConfirmed) {
      return;
    }
    for (const [query, args] of queries) {
      caches.cache.hold(query, args)();
    }
  }, [caches, keys, isConfirmed]);
}

/** Has this device keep `value` as what the server says to `query`, until it says so itself. */
export function useKeep(): <Q extends Query>(query: Q, args: Q["_args"], value: FunctionReturnType<Q>) => void {
  const device = useContext(QueryCacheContext)?.device;
  return (query, args, value) => device?.expect(cacheKey(query, args), value);
}

/** Has a value stand for the server's answer about something just made, until that answer: `QueryCache.standIn`. */
export function useStandIn(): <Q extends Query>(query: Q, args: Q["_args"], value: FunctionReturnType<Q>) => void {
  const caches = useContext(QueryCacheContext);
  return (query, args, value) => caches?.cache.standIn(query, args, value);
}

/** Has this device keep no answer to `query`, whatever it was asked with, while `isOver`. */
export function useForget(query: Query, isOver: boolean): void {
  const device = useContext(QueryCacheContext)?.device;
  // biome-ignore lint/correctness/useExhaustiveDependencies(query): the same one each render.
  useEffect(() => {
    if (!(isOver && device)) {
      return;
    }
    void device.ready.then(() => {
      for (const { key } of device.all(cacheKeyStart(query))) {
        device.remove(key);
      }
    });
  }, [device, isOver]);
}

/** Has what this device keeps of the results leave room for `bytes` of something else. */
export function useLeaveRoom(bytes: number): void {
  const device = useContext(QueryCacheContext)?.device;
  useEffect(() => device?.leaveRoom(bytes), [device, bytes]);
}

/** What this device kept, or made, read when asked rather than on render. With the unsent edits `overlay.ts` lays over results: not a 노트's own title or body, nor a 태스크's detail. */
export interface KeptResults {
  get: <Q extends Query>(query: Q, args: Q["_args"]) => FunctionReturnType<Q> | undefined;
  /** Whatever `query` was asked with, newest first. */
  all: <Q extends Query>(query: Q) => FunctionReturnType<Q>[];
}

export function useKept(): KeptResults {
  const device = useContext(QueryCacheContext)?.device;
  const overlay = useContext(OverlayContext);
  return useMemo(
    () => ({
      get<Q extends Query>(query: Q, args: Q["_args"]) {
        const held = askable(args, overlay.names);
        const name = getFunctionName(query);
        const newest = held && device ? newestAnswers(device)(cacheKey(query, held)) : undefined;
        return overlay.shown(name, newest as FunctionReturnType<Q> | undefined, args, held === null);
      },
      all<Q extends Query>(query: Q) {
        const name = getFunctionName(query);
        const made = overlay.shown<FunctionReturnType<Q> | undefined>(name, undefined, {}, true);
        const keys = device?.all(cacheKeyStart(query)).map(({ key }) => key) ?? [];
        const answers = device ? keys.map(newestAnswers(device)) : [];
        const kept = (answers as FunctionReturnType<Q>[]).map((value) => overlay.shown(name, value, {}, false));
        return made === undefined ? kept : [made, ...kept];
      },
    }),
    [device, overlay],
  );
}

/** Everything this device kept of `query`, or made, whatever it was asked with, newest first. Empty unless `on`. */
export function useKeptResults<Q extends Query>(query: Q, on: boolean): FunctionReturnType<Q>[] {
  const kept = useKept();
  const start = cacheKeyStart(query);
  // biome-ignore lint/correctness/useExhaustiveDependencies(query): `start` stands for it.
  return useMemo(() => (on ? kept.all(query) : []), [kept, start, on]);
}

/** Each item by its id, from the newest answer that has it. `answers` are the newest first. */
export function newestById<T>(answers: T[][], idOf: (item: T) => string): Map<string, T> {
  return new Map([...answers].reverse().flatMap((items) => items.map((item) => [idOf(item), item] as const)));
}

/**
 * The exception to the cache: the subscription closes with the component, and
 * nothing is kept on the device. `pnpm lint` has each call say why.
 */
export function useUncachedQuery<Q extends Query>(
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
  // biome-ignore lint/plugin/no-uncached-query: Every key asks a new query that is rarely asked again; held, they would push whole screens out of the cache.
  const typed = useUncachedQuery(query, text ? { query: text } : "skip");
  return text ? typed : opening;
}
