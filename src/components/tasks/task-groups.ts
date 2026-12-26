/**
 * How the 태스크 list sorts 태스크 into due groups and narrows them by
 * segment and filter (issue #46, DESIGN.md 「태스크 목록 줄」), sets 하위
 * 태스크 under their 상위 and tells which are 막힘 (ADR-0018). Dates are the
 * 사용자's calendar days as `YYYY-MM-DD` (`localDate`), so comparing the
 * strings compares the days.
 */

import type { NewDue } from "~/lib/due-in-title.ts";
import { localDate } from "~/lib/local-date.ts";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { LIST_LIMIT, OPEN_TASK_LIMIT } from "../../../convex/limits.ts";
import { CLOSED_STATUSES, isClosed, STATUSES, type Status, type TaskKind } from "../../../convex/taskStatus.ts";
import { byDueTime } from "../calendar/month.ts";
import type { Outsiders } from "../projects/use-outsiders.ts";
import { STATUS_LABEL } from "./labels.ts";

/** Each status is a segment of its own; 전체 is every one. */
export type Segment = "all" | Status;

/** In the order the control shows them; `rare` ones only while some 태스크 has that status. */
const SEGMENT_ORDER: readonly { key: Segment; label: string; rare?: true }[] = [
  { key: "all", label: "전체" },
  { key: "draft", label: STATUS_LABEL.draft, rare: true },
  { key: "todo", label: STATUS_LABEL.todo },
  { key: "in_progress", label: STATUS_LABEL.in_progress },
  { key: "in_review", label: STATUS_LABEL.in_review, rare: true },
  { key: "done", label: STATUS_LABEL.done },
  { key: "canceled", label: STATUS_LABEL.canceled, rare: true },
];

/**
 * The segments to show over these 태스크. 초안, 리뷰 중 and 안 하기로 함 come and go with
 * the 태스크 in them, but the chosen one stays so the choice stays visible.
 */
export function segmentsFor(
  tasks: readonly Pick<Doc<"tasks">, "status">[],
  chosen: Segment,
): { key: Segment; label: string }[] {
  return SEGMENT_ORDER.filter(({ key, rare }) => !rare || key === chosen || tasks.some((task) => task.status === key)).map(
    ({ key, label }) => ({ key, label }),
  );
}

const inSegment = (status: Status, segment: Segment) => segment === "all" || segment === status;

export type DueGroup = "overdue" | "today" | "week" | "later" | "none";

/** In the order the list shows them. */
export const DUE_GROUPS: readonly { key: DueGroup; label: string }[] = [
  { key: "overdue", label: "지난 기한" },
  { key: "today", label: "오늘" },
  { key: "week", label: "이번 주" },
  { key: "later", label: "나중" },
  { key: "none", label: "날짜 없음" },
];

/**
 * Narrowing by 선행 작업. 막힘: the row has the 막힘 mark. 시작 가능: 할 일
 * with no open 선행 작업. 태스크 of other statuses that are not 막힘 match neither.
 */
export type BlockerFilter = "blocked" | "ready";

const matchesBlockers = (filter: BlockerFilter | undefined, status: Status, blocked: boolean): boolean =>
  filter === undefined || (filter === "blocked" ? blocked : status === "todo" && !blocked);

/** Narrowing by the filter chips; an absent key does not narrow. */
export interface Filters {
  /** A group, or "byToday" for today's and the overdue: what a 마감 알림 tells of. */
  due?: DueGroup | "byToday";
  /** A 노트, or "none" for 태스크 with no 노트. */
  note?: Id<"notes"> | "none";
  /** A 프로젝트, or "none" for 태스크 in none. */
  project?: Id<"projects"> | "none";
  /** A 종류, or "none" for 태스크 without one. */
  kind?: TaskKind | "none";
  blockers?: BlockerFilter;
}

const matchesDue = (filter: Filters["due"], group: DueGroup): boolean =>
  filter === undefined || filter === group || (filter === "byToday" && (group === "overdue" || group === "today"));

const toDate = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
};

/** The Sunday closing the Monday-first week `today` is in. */
export function weekEnd(today: string): string {
  const date = toDate(today);
  date.setDate(date.getDate() + ((7 - date.getDay()) % 7));
  return localDate(date);
}

export function dueGroup(dueDate: string | undefined, today: string): DueGroup {
  if (!dueDate) {
    return "none";
  }
  if (dueDate < today) {
    return "overdue";
  }
  if (dueDate === today) {
    return "today";
  }
  return dueDate <= weekEnd(today) ? "week" : "later";
}

/** The days a 기한 field takes. One being typed is of the year 2 for a while. */
export const FIRST_DUE_DATE = "1900-01-01";
export const LAST_DUE_DATE = "9999-12-31";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** "오늘", or the day as the list shows it: "12.16 수". */
export function dayInList(day: string, today: string): string {
  if (day === today) {
    return "오늘";
  }
  const date = toDate(day);
  return `${date.getMonth() + 1}.${date.getDate()} ${WEEKDAYS[date.getDay()]}`;
}

/** The same with the 시각 of a 기한 that has one: "오늘 15:00". */
export const dueLabel = ({ dueDate, dueTime }: NewDue, today: string): string =>
  [dayInList(dueDate, today), dueTime].filter(Boolean).join(" ");

/** A row of a list, set in `depth` steps under the row of its 상위. */
export type Nested<R> = R & { depth: number };

export interface Grouped<T> {
  /** Open 태스크 by due group, in `DUE_GROUPS` order, empty groups left out. */
  open: { key: DueGroup; label: string; rows: Nested<{ task: T }>[] }[];
  /** Closed 태스크, or null when the segment shows only open ones. */
  closed: Nested<{ task: T }>[] | null;
}

type Groupable = Pick<
  Doc<"tasks">,
  "_id" | "status" | "dueDate" | "dueTime" | "sortOrder" | "linkedNoteId" | "projectId" | "kind" | "parentId" | "blockedBy"
> & { followedProjectId?: Id<"projects"> };

/**
 * The 태스크 in view that have a row (ADR-0023). The rows, the counts and the
 * sidebar all read this, so a number is always one of rows. A 하위 태스크
 * goes without one, counted by the row of its 상위 instead, when it is in no
 * 프로젝트, has no 기한 or 노트 of its own to look for it by, and its 상위 is
 * in view. An open one keeps its row under a closed 상위, or it would be lost
 * among the closed.
 */
function withRow<T extends Groupable>(inView: readonly T[]): T[] {
  const viewed = new Map(inView.map((t) => [t._id, t]));
  return inView.filter((task) => {
    const parent = task.parentId && viewed.get(task.parentId);
    if (!parent) {
      return true;
    }
    // A checkbox typed in the 상위's detail is given the 상위's 노트, which is not its own.
    const ownNote = task.linkedNoteId !== undefined && task.linkedNoteId !== parent.linkedNoteId;
    const inProject = (task.projectId ?? task.followedProjectId) !== undefined;
    return inProject || task.dueDate !== undefined || ownNote || (isClosed(parent.status) && !isClosed(task.status));
  });
}

/** How many rows the list has under 전체 with no filter, and how many of them are open. */
export function countTasks(tasks: readonly Groupable[]): { total: number; remaining: number } {
  const rows = withRow(tasks);
  return { total: rows.length, remaining: rows.filter((t) => !isClosed(t.status)).length };
}

/** How many open 태스크 each 프로젝트 has, those that only follow it too, as its own page counts them. */
export function openByProject(
  tasks: readonly Pick<Groupable, "status" | "projectId" | "followedProjectId">[],
): ReadonlyMap<Id<"projects">, number> {
  const counts = new Map<Id<"projects">, number>();
  for (const { status, projectId, followedProjectId } of tasks) {
    const id = projectId ?? followedProjectId;
    if (id !== undefined && !isClosed(status)) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** Whether `tasks.list` reached what it reads of the open 태스크, or of a closed status: there may be more. */
export function cutShort(tasks: readonly Pick<Doc<"tasks">, "status">[]): { open: boolean; closed: boolean } {
  const count = (has: (status: Status) => boolean) => tasks.filter((t) => has(t.status)).length;
  return {
    open: count((status) => !isClosed(status)) >= OPEN_TASK_LIMIT,
    closed: CLOSED_STATUSES.some((closed) => count((status) => status === closed) >= LIST_LIMIT),
  };
}

/** Each row right after that of its 상위, one step in, when both are here. Otherwise the order given. */
function nest<R extends { task: Groupable }>(rows: readonly R[]): Nested<R>[] {
  const here = new Set(rows.map(({ task }) => task._id));
  const below = new Map<Id<"tasks"> | undefined, R[]>();
  for (const row of rows) {
    const { parentId } = row.task;
    const parent = parentId !== undefined && here.has(parentId) ? parentId : undefined;
    below.set(parent, [...(below.get(parent) ?? []), row]);
  }
  const under = (id: Id<"tasks"> | undefined, depth: number): Nested<R>[] =>
    (below.get(id) ?? []).flatMap((row) => [{ ...row, depth }, ...under(row.task._id, depth + 1)]);
  return under(undefined, 0);
}

/**
 * The rows of the list by due group. A 하위 태스크 with no 기한 goes in the
 * group of its open 상위, to sit under it, and the due filter goes by that
 * group too. Pass the whole list: a 선행 작업 that the segment or filters hide
 * still blocks.
 */
export function groupTasks<T extends Groupable>(
  tasks: readonly T[],
  segment: Segment,
  filters: Filters,
  today: string,
): Grouped<T> {
  const { blocked } = relationsOf(tasks);
  const matching = tasks.filter(
    (t) =>
      inSegment(t.status, segment) &&
      (filters.note === undefined || (t.linkedNoteId ?? "none") === filters.note) &&
      (filters.project === undefined || (t.projectId ?? t.followedProjectId ?? "none") === filters.project) &&
      (filters.kind === undefined || (t.kind ?? "none") === filters.kind) &&
      matchesBlockers(filters.blockers, t.status, blocked.has(t._id)),
  );
  const openById = new Map(matching.filter((t) => !isClosed(t.status)).map((t) => [t._id, t]));
  const groupOf = (task: T): DueGroup => {
    const parent =
      !isClosed(task.status) && task.dueDate === undefined && task.parentId ? openById.get(task.parentId) : undefined;
    return parent ? groupOf(parent) : dueGroup(task.dueDate, today);
  };
  const inView = matching
    .filter((t) => matchesDue(filters.due, groupOf(t)))
    .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || byDueTime(a, b) || a.sortOrder - b.sortOrder);
  const rows = withRow(inView);
  const nested = (some: readonly T[]) => nest(some.map((task) => ({ task })));

  const open = DUE_GROUPS.map(({ key, label }) => ({
    key,
    label,
    rows: nested(rows.filter((t) => !isClosed(t.status) && groupOf(t) === key)),
  })).filter((g) => g.rows.length > 0);

  const closed = segment === "all" || isClosed(segment) ? nested(rows.filter((t) => isClosed(t.status))) : null;
  return { open, closed };
}

/** Narrowing on a 프로젝트's page; an absent key does not narrow. */
export type ProjectFilters = Pick<Filters, "kind" | "blockers">;

interface ProjectRow {
  task: Groupable;
  blocked: boolean;
}

/** Those the segment and the filters of a 프로젝트's page leave. */
export const inProjectView = <R extends ProjectRow>(rows: readonly R[], segment: Segment, filters: ProjectFilters): R[] =>
  rows.filter(
    ({ task, blocked }) =>
      inSegment(task.status, segment) &&
      (filters.kind === undefined || (task.kind ?? "none") === filters.kind) &&
      matchesBlockers(filters.blockers, task.status, blocked),
  );

/** The rows of a 프로젝트's page: in the order given, but a 하위 태스크 under its 상위. */
export function projectRows<R extends ProjectRow>(
  rows: readonly R[],
  segment: Segment,
  filters: ProjectFilters,
): { open: Nested<R>[]; closed: Nested<R>[] } {
  const inView = inProjectView(rows, segment, filters);
  return {
    open: nest(inView.filter(({ task }) => !isClosed(task.status))),
    closed: nest(inView.filter(({ task }) => isClosed(task.status))),
  };
}

export interface BoardColumn<R> {
  status: Status;
  rows: R[];
}

/**
 * The same rows as the columns of the 보드 (DESIGN.md 「프로젝트 보드」): one
 * for each status in view, empty or not, the latest changed first and the
 * latest closed first. 안 하기로 함 has one only when the segment asks for it.
 */
export function boardColumns<R extends ProjectRow & { task: Pick<Doc<"tasks">, "updatedAt" | "closedAt"> }>(
  rows: readonly R[],
  segment: Segment,
  filters: ProjectFilters,
): BoardColumn<R>[] {
  const inView = inProjectView(rows, segment, filters);
  // One closed before `closedAt` was kept, or here and not on the server yet, has none.
  const at = ({ task }: R) => (isClosed(task.status) ? (task.closedAt ?? task.updatedAt) : task.updatedAt);
  return STATUSES.filter((status) => (segment === "all" ? status !== "canceled" : status === segment)).map((status) => ({
    status,
    rows: inView.filter(({ task }) => task.status === status).sort((a, b) => at(b) - at(a)),
  }));
}

/** How many of a 태스크's 하위 태스크 are closed, of how many. */
export interface Progress {
  closed: number;
  total: number;
}

/** What a row says about a 태스크's ties to others (ADR-0018). */
export interface Relations {
  /** Open 태스크 with a 선행 작업 that is neither closed nor in the 휴지통. */
  blocked: ReadonlySet<Id<"tasks">>;
  /** 하위 태스크 counts by 상위, for those that have any. */
  progress: ReadonlyMap<Id<"tasks">, Progress>;
}

/**
 * Read from the list itself, which leaves out the 휴지통: a 선행 작업
 * missing from it is in the 휴지통 or gone, and blocks nothing.
 */
export function relationsOf(tasks: readonly Pick<Doc<"tasks">, "_id" | "status" | "parentId" | "blockedBy">[]): Relations {
  const statusOf = new Map(tasks.map((t) => [t._id, t.status]));
  const blocked = new Set<Id<"tasks">>();
  const progress = new Map<Id<"tasks">, Progress>();
  for (const task of tasks) {
    const open = (id: Id<"tasks">) => {
      const status = statusOf.get(id);
      return status !== undefined && !isClosed(status);
    };
    if (!isClosed(task.status) && task.blockedBy?.some(open)) {
      blocked.add(task._id);
    }
    if (task.parentId !== undefined) {
      const counted = progress.get(task.parentId) ?? { closed: 0, total: 0 };
      progress.set(task.parentId, {
        closed: counted.closed + (isClosed(task.status) ? 1 : 0),
        total: counted.total + 1,
      });
    }
  }
  return { blocked, progress };
}

/**
 * The rows of a 프로젝트 this device kept, with what `list`, all of
 * `tasks.list`, knows of their 선행 작업: it is always held, and so is newer.
 */
export function withLatestBlockers<R extends { task: Doc<"tasks"> }>(
  rows: readonly R[],
  list: readonly Doc<"tasks">[] | undefined,
): R[] {
  const listed = new Map(list?.map((task) => [task._id, task]));
  return rows.map((row) => {
    const latest = listed.get(row.task._id);
    if (!latest) {
      return row;
    }
    const updatedAt = Math.max(row.task.updatedAt, latest.updatedAt);
    return { ...row, task: { ...row.task, blockedBy: latest.blockedBy, updatedAt } };
  });
}

/**
 * The rows of a 프로젝트 with 막힘 told from the 선행 작업 as they are shown,
 * which may have changes the server has yet to count. While nothing is known
 * of one, what the server counted holds.
 */
export function withBlocked<R extends { task: Doc<"tasks">; blocked: boolean }>(
  rows: readonly R[],
  { find, hasAllOpen }: Pick<Outsiders, "find" | "hasAllOpen">,
): R[] {
  const statusHere = new Map(rows.map(({ task }) => [task._id, task.status]));
  /** Undefined when it is not known. */
  const isOpen = (id: Id<"tasks">): boolean | undefined => {
    const found = find(id);
    const status = statusHere.get(id) ?? (found === "gone" ? undefined : found?.status);
    if (status !== undefined) {
      return !isClosed(status);
    }
    return found === "gone" || hasAllOpen ? false : undefined;
  };
  return rows.map((row) => {
    const { status, blockedBy = [] } = row.task;
    const blockers = isClosed(status) ? [] : blockedBy.map(isOpen);
    return { ...row, blocked: blockers.includes(true) || (blockers.includes(undefined) && row.blocked) };
  });
}

/** What a 태스크 made from the 태스크 탭 is created with. It has no 노트 (ADR-0017). */
export interface NewTask extends Partial<NewDue> {
  status: Status;
  projectId?: Id<"projects">;
  kind?: TaskKind;
}

/**
 * A 태스크 made at the top of the list takes the segment's status (전체
 * makes 할 일), the due filter's day when that filter names one day or
 * none (today, for 오늘까지), and the 프로젝트 and 종류 the filters name. A filter it cannot meet
 * is dropped, so the new 태스크 is in view. A `due` of its own goes before the due filter's.
 */
export function newTask(
  segment: Segment,
  filters: Filters,
  today: string,
  due?: NewDue,
): { task: NewTask; filters: Filters } {
  const task: NewTask = { status: segment === "all" ? "todo" : segment };
  const kept: Filters = {};
  if (due !== undefined) {
    Object.assign(task, due);
  } else if (filters.due === "today" || filters.due === "byToday") {
    task.dueDate = today;
  }
  if (matchesDue(filters.due, dueGroup(task.dueDate, today))) {
    kept.due = filters.due;
  }
  if (filters.note === "none") {
    kept.note = "none";
  }
  if (filters.project !== undefined) {
    kept.project = filters.project;
  }
  if (filters.project !== undefined && filters.project !== "none") {
    task.projectId = filters.project;
  }
  if (filters.kind !== undefined) {
    kept.kind = filters.kind;
  }
  if (filters.kind !== undefined && filters.kind !== "none") {
    task.kind = filters.kind;
  }
  // A new 태스크 has no 선행 작업, so it is never 막힘.
  if (matchesBlockers(filters.blockers, task.status, false)) {
    kept.blockers = filters.blockers;
  }
  return { task, filters: kept };
}
