/**
 * A 태스크 is in the answers to several queries, and this device keeps each as
 * it last came. Read from here, an answer is what the server would have said
 * had it been asked when the newest of them came, as far as they tell
 * (ADR-0026): every 태스크 in it has its newest values and its newest ties to
 * others, one that has since joined is in it, and one that has left is not.
 */

import type { FunctionReference, FunctionReturnType } from "convex/server";
import type { Value } from "convex/values";
import { api } from "../../convex/_generated/api.js";
import type { Doc, Id } from "../../convex/_generated/dataModel.js";
import { LIST_LIMIT, OPEN_TASK_LIMIT, TASK_DEPTH_LIMIT, TRASH_RETENTION_MS } from "../../convex/limits.ts";
import { CLOSED_STATUSES, isClosed } from "../../convex/taskStatus.ts";
import { askedBy, cacheKey, cacheKeyStart } from "./cache-key.ts";
import type { DeviceCache } from "./device-cache.ts";
import { known as sure } from "./known.ts";

type Task = Doc<"tasks">;
type TaskId = Id<"tasks">;
type ProjectId = Id<"projects">;
type Values = Partial<Task> & Pick<Task, "_id" | "title" | "status">;

/** What one answer tells of a 태스크. A value it has as undefined is one the 태스크 has not. */
interface Told {
  values: Values;
  isTrashed: boolean;
  /** Told with its 기한: the 프로젝트 it is in, its own or the one it follows. */
  home?: { projectId: ProjectId | undefined };
  /** `values` are all there are. */
  isWhole: boolean;
}

/** What all of them tell, each value from the newest to tell it. An answer goes by its place among them, the newest 0. */
interface Known extends Omit<Told, "home" | "isWhole"> {
  /** The newest answer with it. */
  seenAt: number;
  home?: { at: number; projectId: ProjectId | undefined };
  /** The newest answer with all of it. */
  wholeAt?: number;
}

type Answer = ReturnType<DeviceCache["all"]>[number];

const whole = (values: Task, projectId = values.projectId): Told => ({
  values,
  isTrashed: values.deletedAt !== undefined,
  home: { projectId },
  isWhole: true,
});

type Page = NonNullable<FunctionReturnType<typeof api.tasks.get>>;
type Summary = Page["children"][number];
const summed = ({ deleted, ...values }: Summary, parent: { parentId?: TaskId } = {}): Told => ({
  values: { ...values, number: values.number, ...parent },
  isTrashed: deleted,
  isWhole: false,
});

interface Reading<Q extends FunctionReference<"query">> {
  // biome-ignore lint/style/useConsistentMethodSignatures: `READINGS` holds the readings of many queries, which TypeScript allows of methods alone.
  tells(answer: NonNullable<FunctionReturnType<Q>>): Told[];
  /** `answer`, which came `at`, with what is known now. */
  // biome-ignore lint/style/useConsistentMethodSignatures: as above.
  shown(
    answer: NonNullable<FunctionReturnType<Q>>,
    newest: Newest,
    at: number,
    args: Q["_args"],
  ): NonNullable<FunctionReturnType<Q>>;
}

/** Not `search.palette`: only its blank search is kept, which finds no 태스크. */
const READINGS = new Map([
  reading(api.tasks.list, {
    tells: (tasks) => tasks.map(({ followedProjectId, ...task }) => whole(task, task.projectId ?? followedProjectId)),
    shown(tasks, newest, at, { status, dueDate, linkedDate }) {
      const now = newest
        .members(tasks, at, ({ values }) => {
          if (status !== undefined) {
            return values.status === status;
          }
          if (linkedDate !== undefined) {
            return values.linkedDate === linkedDate;
          }
          return dueDate === undefined || values.dueDate === dueDate;
        })
        .map((known) => ({
          ...taskOf(known),
          followedProjectId: known.values.projectId === undefined ? newest.projectOf(known) : undefined,
        }));
      const isAll = status === undefined && dueDate === undefined && linkedDate === undefined;
      return isAll ? now.sort((a, b) => b._creationTime - a._creationTime) : now;
    },
  }),
  reading(api.tasks.lookup, {
    tells: (found) =>
      found.flatMap(({ task }) => {
        if (task === null) {
          return [];
        }
        const { _id, title, status, detail, detailVersion, deleted } = task;
        return { values: { _id, title, status, detail, detailVersion }, isTrashed: deleted, isWhole: false };
      }),
    shown: (found, newest) =>
      found.map(({ taskId, task }) => {
        if (task === null) {
          return { taskId, task };
        }
        const { values, isTrashed } = newest.told(task._id);
        const { title, status, detail, detailVersion } = values;
        return { taskId, task: { ...task, title, status, detail, detailVersion, deleted: isTrashed } };
      }),
  }),
  reading(api.tasks.forNote, {
    tells: (tasks) => tasks.map((values) => ({ values, isTrashed: false, isWhole: false })),
    shown: (tasks, newest) =>
      tasks.flatMap(({ _id }) => {
        const { title, status, deleted } = summaryOf(newest.told(_id));
        return deleted ? [] : { _id, title, status };
      }),
  }),
  reading(api.tasks.trashed, {
    tells: (tasks) => tasks.map(({ purgeAt: _, ...task }) => whole(task)),
    shown: (tasks, newest, at) =>
      newest
        .members(tasks, at, ({ values }) => values.deletedAt !== undefined, { isTrashed: true })
        .map((known) => {
          const { deletedAt = 0, ...task } = taskOf(known);
          return { ...task, deletedAt, purgeAt: deletedAt + TRASH_RETENTION_MS };
        })
        .sort((a, b) => b.deletedAt - a.deletedAt),
  }),
  reading(api.tasks.get, {
    tells: ({ task, project, followedProject, parent, duplicateOf, blockers, children }) => [
      whole(task, (project ?? followedProject)?._id),
      ...[parent, duplicateOf, ...blockers].flatMap((above) => (above ? summed(above) : [])),
      ...children.map((child) => summed(child, { parentId: task._id })),
    ],
    shown(page, newest, at) {
      const known = newest.told(page.task._id);
      const task = taskOf(known);
      const followed = task.projectId === undefined ? newest.projectOf(known) : undefined;
      const named = (id: ProjectId | undefined) => {
        const project = [...newest.projects, page.project, page.followedProject].find((each) => each?._id === id);
        return id !== undefined && project ? { _id: id, name: project.name } : null;
      };
      const { parentId, duplicateOf, blockedBy = [] } = page.task;
      const found = new Set([page.parent, page.duplicateOf, ...page.blockers].map((each) => each?._id));
      // The server had none of these any more, whatever an older answer says of them.
      const purged = new Set([parentId, duplicateOf, ...blockedBy].filter((id) => !found.has(id)));
      const above = (id: TaskId | undefined) => (purged.has(id) ? null : newest.summary(id));
      return {
        task,
        project: named(task.projectId),
        followedProject: named(followed),
        parent: above(task.parentId),
        duplicateOf: above(task.duplicateOf),
        blockers: (task.blockedBy ?? []).flatMap((id) => above(id) ?? []),
        children: newest.members(page.children, at, ({ values }) => values.parentId === task._id).map(summaryOf),
      };
    },
  }),
  reading(api.projects.get, {
    tells: ({ project, rows }) => rows.map(({ task }) => whole(task, task.projectId ?? project._id)),
    shown({ project, rows, cut }, newest, at) {
      const old = new Map(rows.map((row) => [row.task._id, row]));
      const tasks = rows.map(({ task }) => task);
      const below = new Map<TaskId | undefined, number>();
      for (const { parentId } of tasks) {
        below.set(parentId, (below.get(parentId) ?? 0) + 1);
      }
      const now = newest
        .members(tasks, at, (known) => newest.projectOf(known) === project._id)
        .map((known) => {
          const { _id } = known.values;
          const row = old.get(_id);
          const counted = row && { at, progress: row.progress, here: below.get(_id) ?? 0 };
          // The screen tells 막힘 anew, from the 선행 작업 it shows (`withBlocked`).
          return { task: taskOf(known), blocked: row?.blocked ?? false, progress: newest.progress(_id, counted) };
        });
      const last = Number.MAX_SAFE_INTEGER;
      return { project, cut, rows: now.sort((a, b) => (a.task.number ?? last) - (b.task.number ?? last)) };
    },
  }),
  reading(api.calendar.range, {
    tells: ({ tasks }) =>
      tasks.map(({ projectId, ...task }) => ({
        // Said even where there is none: a value left out keeps the older one.
        values: { ...task, dueTime: task.dueTime },
        isTrashed: false,
        home: { projectId },
        isWhole: false,
      })),
    shown: ({ dailyNotes, tasks }, newest, at, { from, to }) => ({
      dailyNotes,
      tasks: newest
        .members(tasks, at, ({ values: { dueDate } }) => dueDate !== undefined && dueDate >= from && dueDate <= to, {
          toldAt: ({ home }) => home?.at,
        })
        .map((known) => {
          const { _id, title, status, dueDate, dueTime } = known.values as Task & { dueDate: string };
          return { _id, title, status, dueDate, dueTime, projectId: newest.projectOf(known) };
        }),
    }),
  }),
]);
const KEY_STARTS = [...READINGS.keys()];
const readingOf = (key: string) => READINGS.get(KEY_STARTS.find((start) => key.startsWith(start)) ?? "");

function reading<Q extends FunctionReference<"query">>(
  query: Q,
  how: Reading<Q>,
): [string, Reading<FunctionReference<"query">>] {
  return [cacheKeyStart(query), how];
}

/**
 * Reads what this device keeps under a key, as the newest of what it keeps
 * has it. Not to be kept: it knows of what was there when it was first asked
 * for a 태스크.
 */
export function newestAnswers(device: DeviceCache): (key: string) => Value | undefined {
  let newest: Newest | undefined;
  return (key) => {
    const value = device.get(key);
    const how = readingOf(key);
    if (value === undefined || value === null || how === undefined) {
      return value;
    }
    newest ??= newestOf(device);
    return how.shown(value, newest, newest.placeOf(key), askedBy(key).args);
  };
}

type Newest = ReturnType<typeof newestOf>;

function newestOf(device: DeviceCache) {
  const answers = device.all(...KEY_STARTS);
  const tasks = mergedFrom(answers);
  const listedAt = answers.findIndex(({ key }) => key === cacheKey(api.tasks.list, {}));
  const list = (answers[listedAt]?.value ?? []) as Task[];
  const cap = capOf(list);
  if (listedAt !== -1) {
    trashLost(tasks, answers, cap, listedAt);
  }

  const below = new Map<TaskId, Known[]>();
  for (const known of tasks.values()) {
    const { parentId } = known.values;
    if (parentId !== undefined && !known.isTrashed) {
      below.set(parentId, [...(below.get(parentId) ?? []), known]);
    }
  }

  const get = (id: TaskId) => tasks.get(id);
  /** One that an answer kept here is about. */
  const told = (id: TaskId): Known => sure(get(id), "a 태스크 of an answer");
  /** Where it is. What is above one that follows may have moved since that was told. */
  function homeOf({ values: { projectId, parentId }, home }: Known, depth = 0): Known["home"] {
    const parent = projectId === undefined && parentId !== undefined ? get(parentId) : undefined;
    // Told at different times, two may each be above the other.
    if (!(home && parent?.home) || depth === TASK_DEPTH_LIMIT) {
      return home;
    }
    // An older one that says otherwise had moved by the time this was told.
    if (parent.home.at >= home.at && parent.home.projectId !== home.projectId) {
      return home;
    }
    const above = homeOf(parent, depth + 1);
    return above && above.at < home.at ? above : home;
  }
  /** The 프로젝트 it is in or follows. */
  const projectOf = (known: Known) => homeOf(known)?.projectId;
  return {
    told,
    projectOf,
    projects: (device.get(cacheKey(api.projects.list, {})) ?? []) as Doc<"projects">[],
    placeOf: (key: string) => answers.findIndex((answer) => answer.key === key),
    /** Null too for one this device knows nothing of. */
    summary(id: TaskId | undefined): Summary | null {
      const known = id && get(id);
      return known ? summaryOf(known) : null;
    },
    /**
     * Those of an answer that came `at` that still belong in it, and those
     * told since that do now. One told before was known not to be in it.
     */
    members(
      own: { _id: TaskId }[],
      at: number,
      belongs: (known: Known) => boolean,
      { toldAt = ({ wholeAt }: Known) => wholeAt, isTrashed = false } = {},
    ): Known[] {
      const here = new Set(own.map(({ _id }) => _id));
      const joined = [...tasks.values()].filter((known) => !here.has(known.values._id) && (toldAt(known) ?? at) < at);
      return [...own.map(({ _id }) => told(_id)), ...joined].filter(
        (known) => known.isTrashed === isTrashed && belongs(known),
      );
    },
    /**
     * How many of its 하위 태스크 are closed. `counted` is what its 보드 said
     * `at` that time, `here` of them among its rows: with others, only a list
     * that lacks none can tell the count anew.
     */
    progress(id: TaskId, counted?: { at: number; progress: Progress | null; here: number }): Progress | null {
      let children = below.get(id) ?? [];
      if (counted) {
        const { at, progress, here } = counted;
        const isListed = listedAt !== -1 && listedAt < at && cap === NO_CAP;
        if ((progress?.total ?? 0) > here && !isListed) {
          return progress;
        }
        children = children.filter(({ wholeAt = Number.POSITIVE_INFINITY }) => wholeAt <= at);
      }
      const closed = children.filter(({ values }) => isClosed(values.status)).length;
      return children.length === 0 ? null : { closed, total: children.length };
    },
  };
}
interface Progress {
  closed: number;
  total: number;
}

/** By 태스크. `answers` are the newest first. */
function mergedFrom(answers: Answer[]): Map<TaskId, Known> {
  const tasks = new Map<TaskId, Known>();
  for (const [at, { key, value }] of answers.entries()) {
    if (value === null) {
      continue;
    }
    for (const told of sure(readingOf(key), "the reading of an answer").tells(value)) {
      const id = told.values._id;
      const newer = tasks.get(id);
      if (newer?.wholeAt !== undefined) {
        continue;
      }
      const values = { ...told.values, ...newer?.values };
      // When and why it was closed is of the status it had then.
      if (values.status !== told.values.status) {
        Object.assign(values, { closedAt: undefined, closedReason: undefined, duplicateOf: undefined });
      }
      tasks.set(id, {
        values,
        isTrashed: newer?.isTrashed ?? told.isTrashed,
        seenAt: newer?.seenAt ?? at,
        home: newer?.home ?? (told.home && { at, ...told.home }),
        wholeAt: told.isWhole ? at : undefined,
      });
    }
  }
  return tasks;
}

/** Marks as in the 휴지통 those last seen before the whole list, which has no gap after `cap`, that it would have if they were not. */
function trashLost(tasks: Map<TaskId, Known>, answers: Answer[], cap: number, listedAt: number): void {
  for (const known of tasks.values()) {
    const { status, closedAt, updatedAt = 0 } = known.values;
    // What was made here is told of before the server has answered for it.
    if (known.seenAt <= listedAt || answers[known.seenAt].isExpected) {
      continue;
    }
    // One closed since was closed after that.
    if ((closedAt ?? (isClosed(status) ? 0 : updatedAt)) > cap) {
      known.isTrashed = true;
    }
  }
}

const NO_CAP = -1;
/** `list` has every 태스크 closed after this, and every open one. */
function capOf(list: Task[]): number {
  if (list.filter(({ status }) => !isClosed(status)).length >= OPEN_TASK_LIMIT) {
    return Number.POSITIVE_INFINITY;
  }
  const caps = CLOSED_STATUSES.map((closed) => {
    const times = list.flatMap(({ status, closedAt = 0 }) => (status === closed ? closedAt : []));
    return times.length < LIST_LIMIT ? NO_CAP : Math.min(...times);
  });
  return Math.max(...caps);
}

function summaryOf({ values: { _id, title, number, status }, isTrashed }: Known): Summary {
  return { _id, title, number, status, deleted: isTrashed };
}

/** All of a 태스크 told whole. When it went to the 휴지통 may not be known. */
function taskOf({ values, isTrashed }: Known): Task {
  const { deletedAt, ...task } = values as Task;
  return isTrashed ? { ...task, deletedAt: deletedAt ?? task.updatedAt } : task;
}
