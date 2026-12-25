/**
 * What the 그래프 of a 프로젝트 shows (DESIGN.md 「프로젝트 그래프」): which
 * 태스크, the lines from each 선행 작업 to those that wait on it, and the ones
 * with no such tie, which are listed apart. The data may be in any state: a
 * 선행 작업 gone for good, or 태스크 that wait on each other.
 */
import { known } from "~/lib/known.ts";
import type { Doc, Id } from "../../../../convex/_generated/dataModel.js";
import { isClosed, type Status } from "../../../../convex/taskStatus.ts";

type TaskId = Id<"tasks">;

/** A 선행 작업 that is not one of the 프로젝트's own 태스크. */
interface Outsider {
  title: string;
  status: Status;
  /** Null while only its title is known. */
  task: (Pick<Doc<"tasks">, "number" | "projectId" | "blockedBy"> & { followedProjectId?: Id<"projects"> }) | null;
}

/** What is known of a 선행 작업 from elsewhere. "gone" is in the 휴지통 or no more. Undefined while nothing is. */
export type FindOutsider = (id: TaskId) => Outsider | "gone" | undefined;

interface Row {
  task: Pick<Doc<"tasks">, "_id" | "status" | "blockedBy">;
  blocked: boolean;
}

export type GraphNode<R> = { id: TaskId; status: Status; blocked: boolean } & (
  | { row: R; outsider?: undefined }
  | { row?: undefined; outsider: Outsider }
);

/** From a 선행 작업 to one that waits on it. */
export interface GraphEdge {
  from: TaskId;
  to: TaskId;
}

interface TaskGraph<R> {
  nodes: GraphNode<R>[];
  edges: GraphEdge[];
  /** Those with no tie at all. */
  apart: R[];
  /** How many closed 태스크 `showsClosed` would add. */
  hidden: number;
}

/**
 * Without `showsClosed`, the open 태스크 and the closed ones tied straight to
 * one of them. 막힘 is told from the 선행 작업 here, which know of a change the
 * server does not have yet; only while one of them is unknown is it the row's.
 */
export function taskGraph<R extends Row>(rows: readonly R[], findOutsider: FindOutsider, showsClosed: boolean): TaskGraph<R> {
  const all = new Map<TaskId, GraphNode<R>>(
    rows.map((row) => [row.task._id, { id: row.task._id, status: row.task.status, blocked: false, row }]),
  );
  const blockersOf = new Map<TaskId, readonly TaskId[]>(rows.map(({ task }) => [task._id, task.blockedBy ?? []]));
  const unknown = new Set<TaskId>();
  for (const { task } of rows) {
    for (const id of task.blockedBy ?? []) {
      if (all.has(id)) {
        continue;
      }
      const outsider = findOutsider(id);
      if (outsider === undefined) {
        unknown.add(task._id);
      }
      if (outsider === undefined || outsider === "gone") {
        continue;
      }
      all.set(id, { id, status: outsider.status, blocked: false, outsider });
      blockersOf.set(id, outsider.task?.blockedBy ?? []);
    }
  }

  const edges: GraphEdge[] = [];
  for (const [to, blockers] of blockersOf) {
    for (const from of new Set(blockers)) {
      if (from !== to && all.has(from)) {
        edges.push({ from, to });
      }
    }
  }
  const nodeOf = (id: TaskId) => known(all.get(id), "a 태스크 of the 그래프");
  const isOpen = (id: TaskId) => !isClosed(nodeOf(id).status);
  for (const { from, to } of edges) {
    if (isOpen(from) && isOpen(to)) {
      nodeOf(to).blocked = true;
    }
  }
  // What one from elsewhere waits on need not be here itself.
  const isOpenAway = (id: TaskId) => {
    const found = all.has(id) ? undefined : findOutsider(id);
    return found !== undefined && found !== "gone" && !isClosed(found.status);
  };
  for (const node of all.values()) {
    if (node.outsider && isOpen(node.id)) {
      node.blocked ||= (node.outsider.task?.blockedBy ?? []).some(isOpenAway);
    }
  }
  for (const node of all.values()) {
    if (unknown.has(node.id) && node.row) {
      node.blocked ||= node.row.blocked;
    }
  }

  const tied = new Set(edges.flatMap(({ from, to }) => [from, to]));
  const shown = new Set(
    showsClosed ? all.keys() : edges.flatMap(({ from, to }) => (isOpen(from) || isOpen(to) ? [from, to] : [])),
  );
  for (const id of all.keys()) {
    if (isOpen(id)) {
      shown.add(id);
    }
  }
  return {
    nodes: [...all.values()].filter(({ id }) => tied.has(id) && shown.has(id)),
    edges: edges.filter(({ from, to }) => shown.has(from) && shown.has(to)),
    apart: rows.flatMap((row) => {
      const { blocked } = nodeOf(row.task._id);
      return tied.has(row.task._id) || !shown.has(row.task._id) ? [] : { ...row, blocked };
    }),
    hidden: all.size - shown.size,
  };
}

/** The 태스크 right before and right after each. */
export interface Neighbors {
  before: ReadonlyMap<TaskId, readonly TaskId[]>;
  after: ReadonlyMap<TaskId, readonly TaskId[]>;
}

export function neighborsOf(edges: readonly GraphEdge[]): Neighbors {
  const before = new Map<TaskId, TaskId[]>();
  const after = new Map<TaskId, TaskId[]>();
  for (const { from, to } of edges) {
    before.set(to, [...(before.get(to) ?? []), from]);
    after.set(from, [...(after.get(from) ?? []), to]);
  }
  return { before, after };
}

/** Itself, all that has to come before it and all that waits on it, however many steps away. */
export function lineOf(id: TaskId, { before, after }: Neighbors): ReadonlySet<TaskId> {
  const line = new Set([id]);
  for (const next of [before, after]) {
    const reached = new Set([id]);
    // A set takes what is added while it is walked, and nothing twice, so a circle ends.
    for (const at of reached) {
      for (const found of next.get(at) ?? []) {
        reached.add(found);
      }
    }
    for (const found of reached) {
      line.add(found);
    }
  }
  return line;
}
