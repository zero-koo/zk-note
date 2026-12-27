/**
 * The answer of `tasks.list`, kept up by reading only what changed (ADR-0059).
 *
 * Subscribed to as other queries are, it is read whole again on every change
 * to any 태스크. Here the 태스크 are read once, a page at a time, and kept on
 * the device with when the last change in them was (`Base`). From then on only
 * `taskChanges.since` that time is subscribed to, also when the app opens
 * again. What the screens get is the base with those changes over it, cut and
 * sorted as `tasks.list` does it.
 *
 * A change is taken into the base, and its time moved on, only once the
 * server has said it: one that an edit shows ahead of its answer may never come.
 */

import type { OptimisticLocalStore } from "convex/browser";
import type { ConvexReactClient } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api.js";
import type { Id } from "../../convex/_generated/dataModel.js";
import { LIST_LIMIT, OPEN_TASK_LIMIT, TASK_REREAD_LIMIT } from "../../convex/limits.ts";
import type { Place } from "../../convex/taskChanges.ts";
import { CLOSED_STATUSES, isClosed, OPEN_STATUSES, type Status } from "../../convex/taskStatus.ts";
import { known } from "./known.ts";
import { noop } from "./noop.ts";

type Tasks = FunctionReturnType<typeof api.tasks.list>;
type Task = Tasks[number];
type Answer = FunctionReturnType<typeof api.taskChanges.since>;
type Changes = Answer["changes"];
type Client = Pick<ConvexReactClient, "watchQuery" | "query">;

/** The 태스크 as they were after the change at `at`. */
export interface Base {
  epoch: number;
  at: bigint;
  /** When all of them were read. */
  readAt: number;
  tasks: Task[];
  /** Of a closed status, the last one that is here. Those closed before it are not. None where all are. */
  ends: Partial<Record<Status, Place>>;
}

/** Where a base outlives the app. */
export interface BaseStore {
  readonly ready: Promise<void>;
  get: () => Base | undefined;
  put: (base: Base) => void;
  remove: () => void;
}

export interface SyncedTasks {
  localQueryResult: () => Tasks | undefined;
  /** Subscribes, until the returned function is called. */
  onUpdate: (listener: () => void) => () => void;
  /** Hears of a new result while there is a subscription, and makes none. */
  listen: (listener: () => void) => () => void;
}

/**
 * How many changed 태스크 are read again with each change before the base
 * takes them in, which costs one more call: a few whole 태스크 against that.
 */
const TAKEN_IN_AT = 3;

/** Of a closed status, how many are kept at most, and to how many they are cut then. More than a list has, so that one opened again leaves no gap in it. */
const CLOSED_KEPT = LIST_LIMIT + 60;
const CLOSED_CUT = LIST_LIMIT + 20;

/** How many more are read once there is a gap. */
const GAP_PAGE = 20;

/**
 * All of them are read again after this, in case a change was ever missed:
 * what one device pays for it in a month is four reads of the list.
 */
export const REREAD_MS = 7 * 24 * 60 * 60 * 1000;

/** Where the device keeps them may never answer (login-copy.ts). They are read from the server after this. */
const STORE_WAIT_MS = 3000;

const FIRST_WAIT_MS = 60 * 1000;
const LONGEST_WAIT_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How long to wait before all of them are read again (`TASK_REREAD_LIMIT`). Counts it as done then. */
function readLimiter(now: () => number): () => number {
  let reads: number[] = [];
  return () => {
    const at = now();
    reads = reads.filter((read) => Math.abs(at - read) < DAY_MS);
    const over = reads.length - TASK_REREAD_LIMIT;
    const last = reads.at(-1) ?? at;
    const wait = over < 0 ? 0 : Math.min(FIRST_WAIT_MS * 2 ** over, LONGEST_WAIT_MS);
    const next = Math.max(at, last + wait);
    reads.push(next);
    return next - at;
  };
}

const placeOf = ({ closedAt, _creationTime }: Task): Place => ({ closedAt, madeAt: _creationTime });

/** Those closed last first. One closed at a time not known was closed before all others. */
const byClosed = (a: Place, b: Place): number =>
  (b.closedAt ?? Number.NEGATIVE_INFINITY) === (a.closedAt ?? Number.NEGATIVE_INFINITY)
    ? b.madeAt - a.madeAt
    : (b.closedAt ?? Number.NEGATIVE_INFINITY) - (a.closedAt ?? Number.NEGATIVE_INFINITY);

const byMade = (a: Task, b: Task): number => b._creationTime - a._creationTime;

function changed(tasks: Task[], changes: Changes): Task[] {
  const byId = new Map<Id<"tasks">, Task | null>(tasks.map((task) => [task._id, task]));
  for (const { taskId, task } of changes) {
    byId.set(taskId, task);
  }
  return [...byId.values()].filter((task) => task !== null);
}

/** The closed 태스크 of a status in the order they closed, up to where the base has them all. */
function closedOf(tasks: Task[], status: Status, end: Place | undefined): Task[] {
  return tasks
    .filter((task) => task.status === status && (end === undefined || byClosed(placeOf(task), end) <= 0))
    .sort((a, b) => byClosed(placeOf(a), placeOf(b)));
}

/** What `tasks.list` answers when `tasks` are all there are, but for the closed ones past `ends`. */
export function listOf(tasks: Task[], ends: Base["ends"]): Tasks {
  const open: Task[] = [];
  for (const status of [...OPEN_STATUSES].reverse()) {
    const those = tasks.filter((task) => task.status === status).sort(byMade);
    open.push(...those.slice(0, OPEN_TASK_LIMIT - open.length));
  }
  const closed = CLOSED_STATUSES.flatMap((status) => closedOf(tasks, status, ends[status]).slice(0, LIST_LIMIT));
  return [...open, ...closed].sort(byMade);
}

/** `base` with what the server said since. The closed 태스크 no list has any more are left out. */
function takenIn(base: Base, { changes, at }: Answer): Base {
  const tasks = changed(base.tasks, changes);
  const ends = { ...base.ends };
  const closed = CLOSED_STATUSES.flatMap((status) => {
    const those = closedOf(tasks, status, ends[status]);
    if (those.length <= CLOSED_KEPT) {
      return those;
    }
    ends[status] = placeOf(those[CLOSED_CUT - 1]);
    return those.slice(0, CLOSED_CUT);
  });
  return { ...base, at, tasks: [...tasks.filter(({ status }) => !isClosed(status)), ...closed], ends };
}

export function createSyncedTasks(client: Client, store: BaseStore | null, now: () => number = Date.now): SyncedTasks {
  const listeners = new Set<() => void>();
  let subscribers = 0;
  let stop = noop;
  let result = (): Tasks | undefined => undefined;
  const nextRead = readLimiter(now);

  function start(): () => void {
    let isOver = false;
    let base: Base | undefined;
    let answer: Answer | undefined;
    let list: Tasks | undefined;
    let leave = noop;
    let isReading = false;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const filling = new Set<Status>();
    /** Numbers the subscriptions: only the last one says what to read next, once it has answered. */
    let asked = 0;
    let answered = 0;
    result = () => list;

    const tell = () => {
      for (const listener of [...listeners]) {
        listener();
      }
    };

    /** As it was before: right, and read whole on every change. For a server that knows no `taskChanges`, or cannot answer it. */
    function readWhole(error: unknown): void {
      if (isOver) {
        return;
      }
      console.warn("바뀐 태스크만 읽지 못해 목록을 모두 읽습니다:", error);
      over();
      store?.remove();
      // biome-ignore lint/plugin/no-uncached-query: The cache holds it through this.
      const watch = client.watchQuery(api.tasks.list, {});
      result = () => watch.localQueryResult();
      leave = watch.onUpdate(tell);
      if (hasAnswer(watch)) {
        tell();
      }
    }

    function readAll(): void {
      if (isReading) {
        return;
      }
      isReading = true;
      const ms = nextRead();
      // With nothing to show meanwhile it cannot wait. That is only so when the list is first opened.
      if (ms === 0 || base === undefined) {
        void readPages();
        return;
      }
      console.warn(`태스크 목록을 너무 자주 모두 읽어 ${Math.round(ms / 1000)}초 뒤에 다시 읽습니다.`);
      wait = setTimeout(() => void readPages(), ms);
    }

    async function readPages(): Promise<void> {
      wait = undefined;
      try {
        const pages = await Promise.all([...OPEN_STATUSES, ...CLOSED_STATUSES].map(pagesOf));
        if (isOver) {
          return;
        }
        const tasks = new Map(pages.flatMap((page) => page.tasks.map((task) => [task._id, task] as const)));
        const ends = Object.fromEntries(
          pages.flatMap(({ status, isLast, tasks: those }) =>
            isLast ? [] : [[status, placeOf(known(those.at(-1), "the last 태스크 of a full page"))]],
          ),
        );
        // What changed while they were read is told again: the changes are asked for since before the first of them.
        // biome-ignore lint/complexity/useMathMinMax: Math.min does not take a bigint.
        const at = pages.map((page) => page.at).reduce((a, b) => (a < b ? a : b));
        // The earliest: with a new one in between, the server then says to read again.
        const epoch = Math.min(...pages.map((page) => page.epoch));
        base = { epoch, at, readAt: now(), tasks: [...tasks.values()], ends };
        store?.put(base);
        answer = undefined;
        isReading = false;
        follow();
      } catch (error) {
        readWhole(error);
      }
    }

    /** Every open 태스크 of a status, or the closed ones a list has, and a change that all of them have. */
    async function pagesOf(status: Status) {
      const first = await client.query(api.taskChanges.page, { status });
      const tasks = [...first.tasks];
      let { isLast } = first;
      while (!(isLast || isClosed(status))) {
        const next = await client.query(api.taskChanges.page, {
          status,
          after: placeOf(known(tasks.at(-1), "the last 태스크 of a full page")),
        });
        tasks.push(...next.tasks);
        ({ isLast } = next);
      }
      return { ...first, status, tasks, isLast };
    }

    /** Asks for the changes since the base. What is subscribed to stays until their answer, so that no change is out of sight in between. */
    function follow(): void {
      if (base === undefined) {
        return;
      }
      const leaveLast = leave;
      asked += 1;
      const mine = asked;
      // biome-ignore lint/plugin/no-uncached-query: The cache holds it through this.
      const watch = client.watchQuery(api.taskChanges.since, { epoch: base.epoch, at: base.at });
      let isFirst = true;
      const onAnswer = () => {
        let next: Answer | undefined;
        try {
          next = watch.localQueryResult();
        } catch (error) {
          readWhole(error);
          return;
        }
        if (isOver || next === undefined) {
          return;
        }
        if (isFirst) {
          isFirst = false;
          answered = mine;
          leaveLast();
        }
        answer = next;
        if (next.mustReread && mine === asked) {
          readAll();
        }
        show();
        // Not while Convex goes through those it tells.
        queueMicrotask(settle);
      };
      const unsubscribe = watch.onUpdate(onAnswer);
      leave = () => {
        unsubscribe();
        if (isFirst) {
          leaveLast();
        }
      };
      onAnswer();
    }

    function show(): void {
      // What the app opens with may be old, and all of them are being read now. Only a wait for that is worth showing it in.
      if (answer?.mustReread && list === undefined && wait === undefined) {
        return;
      }
      // Cut short, it is some past state of some of them: the rest is on its way.
      if (base === undefined || answer === undefined || (answer.isCut && list === undefined)) {
        return;
      }
      const { ends } = base;
      const tasks = changed(base.tasks, answer.changes);
      list = listOf(tasks, ends);
      tell();
      if (answer.mustReread) {
        return;
      }
      for (const status of CLOSED_STATUSES) {
        const end = ends[status];
        if (end && closedOf(tasks, status, end).length < LIST_LIMIT) {
          void fill(status, end);
        }
      }
    }

    /** Reads closed 태스크 past the last one here, where one that was opened or thrown away left a gap. */
    async function fill(status: Status, after: Place): Promise<void> {
      if (filling.has(status)) {
        return;
      }
      filling.add(status);
      try {
        const read = () => client.query(api.taskChanges.page, { status, after, limit: GAP_PAGE });
        const isOlder = (at: bigint) => base !== undefined && at < base.at;
        // One from before the last change in the base would bring back what that changed.
        let page = await read();
        if (isOlder(page.at)) {
          page = await read();
        }
        if (isOver || base === undefined || page.epoch !== base.epoch || isOlder(page.at) || base.ends[status] !== after) {
          return;
        }
        const ends = {
          ...base.ends,
          [status]: page.isLast ? undefined : placeOf(known(page.tasks.at(-1), "the last 태스크 of a full page")),
        };
        const here = new Set(page.tasks.map(({ _id }) => _id));
        base = { ...base, tasks: [...base.tasks.filter(({ _id }) => !here.has(_id)), ...page.tasks], ends };
        store?.put(base);
      } catch (error) {
        readWhole(error);
        return;
      } finally {
        filling.delete(status);
      }
      show();
    }

    function settle(): void {
      if (isOver || answered !== asked || base === undefined || answer === undefined || answer.isExpected) {
        return;
      }
      const isStale = !isReading && Math.abs(now() - base.readAt) > REREAD_MS;
      // Asking since the same time again would have the same answer.
      const isAhead = answer.at > base.at && (answer.isCut || answer.changes.length >= TAKEN_IN_AT);
      if (!(isAhead || isStale)) {
        return;
      }
      if (isStale && !answer.isCut) {
        readAll();
        return;
      }
      base = takenIn(base, answer);
      store?.put(base);
      follow();
    }

    function over(): void {
      isOver = true;
      clearTimeout(wait);
      leave();
      leave = noop;
    }

    const late = new Promise<void>((resolve) => {
      setTimeout(resolve, STORE_WAIT_MS);
    });
    void Promise.race([store?.ready, late]).then(() => {
      if (isOver) {
        return;
      }
      base = store?.get();
      if (base === undefined) {
        readAll();
      } else {
        follow();
      }
    });
    return over;
  }

  const listen: SyncedTasks["listen"] = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    localQueryResult: () => result(),
    listen,
    onUpdate(listener) {
      const deafen = listen(listener);
      subscribers += 1;
      if (subscribers === 1) {
        stop = start();
      }
      let isOver = false;
      return () => {
        if (isOver) {
          return;
        }
        isOver = true;
        deafen();
        subscribers -= 1;
        if (subscribers === 0) {
          stop();
          stop = noop;
          result = () => undefined;
        }
      };
    },
  };
}

/**
 * Shows an edit of a 태스크 in the list ahead of its answer. `tasks` are the
 * whole list when the edit was made: the changes hold only some of it.
 */
export function showInChanges(
  store: OptimisticLocalStore,
  tasks: Tasks,
  taskId: Id<"tasks">,
  edited: (task: Task) => Task,
): void {
  for (const { args, value } of store.getAllQueries(api.taskChanges.since)) {
    const task = value?.changes.find((told) => told.taskId === taskId)?.task ?? tasks.find(({ _id }) => _id === taskId);
    if (value && task) {
      const changes = [...value.changes.filter((told) => told.taskId !== taskId), { taskId, task: edited(task) }];
      store.setQuery(api.taskChanges.since, args, { ...value, changes, isExpected: true });
    }
  }
}

/** Whether there is anything to read, a refusal among them. */
function hasAnswer(watch: { localQueryResult: () => unknown }): boolean {
  try {
    return watch.localQueryResult() !== undefined;
  } catch {
    return true;
  }
}
