/**
 * How the 태스크 list sorts 태스크 into due groups and narrows them by
 * segment and filter (issue #46, DESIGN.md 「태스크 목록 줄」), folds 하위
 * 태스크 under their 상위 and tells which are 막힘 (ADR-0018). Dates are the
 * 사용자's calendar days as `YYYY-MM-DD` (`localDate`), so comparing the
 * strings compares the days.
 */

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { isClosed, type Status, type TaskKind } from "../../../convex/taskStatus";
import { localDate } from "~/lib/local-date";
import { STATUS_LABEL } from "./labels";

export type { Status };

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
  return SEGMENT_ORDER.filter(
    ({ key, rare }) => !rare || key === chosen || tasks.some((task) => task.status === key),
  ).map(({ key, label }) => ({ key, label }));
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

/** Narrowing by the filter chips; an absent key does not narrow. */
export interface Filters {
  due?: DueGroup;
  /** A 노트, or "none" for 태스크 with no 노트. */
  note?: Id<"notes"> | "none";
  /** A 프로젝트, or "none" for 태스크 in none. */
  project?: Id<"projects"> | "none";
  /** A 종류, or "none" for 태스크 without one. */
  kind?: TaskKind | "none";
}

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
  if (!dueDate) return "none";
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "today";
  return dueDate <= weekEnd(today) ? "week" : "later";
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

/** "오늘", or the day as the list shows it: "12.16 수". */
export function dueLabel(dueDate: string, today: string): string {
  if (dueDate === today) return "오늘";
  const date = toDate(dueDate);
  return `${date.getMonth() + 1}.${date.getDate()} ${WEEKDAYS[date.getDay()]}`;
}

export interface Grouped<T> {
  /** Open 태스크 by due group, in `DUE_GROUPS` order, empty groups left out. */
  open: { key: DueGroup; label: string; tasks: T[] }[];
  /** Closed 태스크, or null when the segment shows only open ones. */
  closed: T[] | null;
  /** 완료 조건 whose 상위 is out of view, open or closed (`isCriterion`). */
  criteria: T[];
}

type Groupable = Pick<
  Doc<"tasks">,
  "_id" | "status" | "dueDate" | "sortOrder" | "linkedNoteId" | "projectId" | "kind" | "parentId"
> & { followedProjectId?: Id<"projects"> };

/**
 * Whether a 태스크 only says when a 티켓 is done: it follows its 상위 into a
 * 프로젝트 (ADR-0018), and has neither a 기한 nor a 노트 of its own that
 * someone would look for it by. A checkbox typed in the 티켓's detail is
 * given the 티켓's 노트, which is not its own.
 */
const isCriterion = (task: Groupable, parent: Groupable | undefined) =>
  task.followedProjectId !== undefined &&
  !task.dueDate &&
  (task.linkedNoteId === undefined || task.linkedNoteId === parent?.linkedNoteId);

/**
 * The rows of the list. A 하위 태스크 whose 상위 is in view, in a group
 * folded away or not, takes no row of its own: its 상위's row counts it
 * (ADR-0018). One whose 상위 is filtered out has its own row, or is among
 * `criteria` when it is a 완료 조건.
 */
export function groupTasks<T extends Groupable>(
  tasks: readonly T[],
  segment: Segment,
  filters: Filters,
  today: string,
): Grouped<T> {
  const inView = tasks.filter(
    (t) =>
      inSegment(t.status, segment) &&
      (filters.due === undefined || dueGroup(t.dueDate, today) === filters.due) &&
      (filters.note === undefined || (t.linkedNoteId ?? "none") === filters.note) &&
      (filters.project === undefined || (t.projectId ?? t.followedProjectId ?? "none") === filters.project) &&
      (filters.kind === undefined || (t.kind ?? "none") === filters.kind),
  );
  const viewed = new Set(inView.map((t) => t._id));
  const unfolded = inView
    .filter((t) => t.parentId === undefined || !viewed.has(t.parentId))
    .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || a.sortOrder - b.sortOrder);

  const byId = new Map(tasks.map((t) => [t._id, t]));
  const criteria = unfolded.filter((t) => isCriterion(t, t.parentId && byId.get(t.parentId)));
  const apart = new Set(criteria);
  const rows = unfolded.filter((t) => !apart.has(t));

  const open = DUE_GROUPS.map(({ key, label }) => ({
    key,
    label,
    tasks: rows.filter((t) => !isClosed(t.status) && dueGroup(t.dueDate, today) === key),
  })).filter((g) => g.tasks.length > 0);

  const closed = segment === "all" || isClosed(segment) ? rows.filter((t) => isClosed(t.status)) : null;
  return { open, closed, criteria };
}

/** Narrowing on a 프로젝트's page; an absent key does not narrow. */
export interface ProjectFilters extends Pick<Filters, "kind"> {
  blocked?: true;
}

/**
 * The rows of a 프로젝트's page, in the order given. A 티켓 under another
 * has its own row here, unlike in `groupTasks`: the page lists every 번호.
 */
export function projectRows<R extends { task: Groupable; blocked: boolean }>(
  rows: readonly R[],
  segment: Segment,
  filters: ProjectFilters,
): { open: R[]; closed: R[] } {
  const inView = rows.filter(
    ({ task, blocked }) =>
      inSegment(task.status, segment) &&
      (filters.kind === undefined || (task.kind ?? "none") === filters.kind) &&
      (filters.blocked === undefined || blocked),
  );
  return {
    open: inView.filter(({ task }) => !isClosed(task.status)),
    closed: inView.filter(({ task }) => isClosed(task.status)),
  };
}

/** How many of a 태스크's 하위 태스크 are closed, of how many. */
export interface Progress {
  closed: number;
  total: number;
}

/** What a row says about a 태스크's ties to others (ADR-0018). */
export interface Relations {
  /** 태스크 with a 선행 작업 that is neither closed nor in the 휴지통. */
  blocked: ReadonlySet<Id<"tasks">>;
  /** 하위 태스크 counts by 상위, for those that have any. */
  progress: ReadonlyMap<Id<"tasks">, Progress>;
}

/**
 * Read from the list itself, which leaves out the 휴지통: a 선행 작업
 * missing from it is in the 휴지통 or gone, and blocks nothing.
 */
export function relationsOf(
  tasks: readonly Pick<Doc<"tasks">, "_id" | "status" | "parentId" | "blockedBy">[],
): Relations {
  const statusOf = new Map(tasks.map((t) => [t._id, t.status]));
  const blocked = new Set<Id<"tasks">>();
  const progress = new Map<Id<"tasks">, Progress>();
  for (const task of tasks) {
    const open = (id: Id<"tasks">) => {
      const status = statusOf.get(id);
      return status !== undefined && !isClosed(status);
    };
    if (task.blockedBy?.some(open)) blocked.add(task._id);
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

/** What a 태스크 made from the 태스크 탭 is created with. It has no 노트 (ADR-0017). */
export interface NewTask {
  status: Status;
  dueDate?: string;
  projectId?: Id<"projects">;
  kind?: TaskKind;
}

/**
 * A 태스크 made at the top of the list takes the segment's status (전체
 * makes 할 일), the due filter's day when that filter names one day or
 * none, and the 프로젝트 and 종류 the filters name. A filter it cannot meet
 * is dropped, so the new 태스크 is in view.
 */
export function newTask(segment: Segment, filters: Filters, today: string): { task: NewTask; filters: Filters } {
  const task: NewTask = { status: segment === "all" ? "todo" : segment };
  const kept: Filters = {};
  if (filters.due === "today" || filters.due === "none") kept.due = filters.due;
  if (kept.due === "today") task.dueDate = today;
  if (filters.note === "none") kept.note = "none";
  if (filters.project !== undefined) kept.project = filters.project;
  if (filters.project !== undefined && filters.project !== "none") task.projectId = filters.project;
  if (filters.kind !== undefined) kept.kind = filters.kind;
  if (filters.kind !== undefined && filters.kind !== "none") task.kind = filters.kind;
  return { task, filters: kept };
}
