/**
 * How the 태스크 list sorts 태스크 into due groups and narrows them by
 * segment and filter (issue #46, DESIGN.md 「태스크 목록 줄」). Dates are the
 * 사용자's calendar days as `YYYY-MM-DD` (`localDate`), so comparing the
 * strings compares the days.
 */

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { isClosed, type Status } from "../../../convex/taskStatus";
import { localDate } from "~/lib/local-date";

export type { Status };

export type Segment = "all" | Status;

export const SEGMENTS: readonly { key: Segment; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "todo", label: "할 일" },
  { key: "in_progress", label: "진행 중" },
  { key: "done", label: "완료" },
];

export const STATUSES: readonly { key: Status; label: string }[] = [
  { key: "todo", label: "할 일" },
  { key: "in_progress", label: "진행 중" },
  { key: "done", label: "완료" },
];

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
  /** Closed 태스크 (done or canceled), or null when the segment hides them. */
  done: T[] | null;
}

type Groupable = Pick<Doc<"tasks">, "status" | "dueDate" | "sortOrder" | "linkedNoteId">;

export function groupTasks<T extends Groupable>(
  tasks: readonly T[],
  segment: Segment,
  filters: Filters,
  today: string,
): Grouped<T> {
  const shown = tasks
    .filter(
      (t) =>
        (filters.due === undefined || dueGroup(t.dueDate, today) === filters.due) &&
        (filters.note === undefined || (t.linkedNoteId ?? "none") === filters.note),
    )
    .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? "") || a.sortOrder - b.sortOrder);

  const open = DUE_GROUPS.map(({ key, label }) => ({
    key,
    label,
    tasks: shown.filter(
      (t) =>
        !isClosed(t.status) &&
        (segment === "all" || segment === t.status) &&
        dueGroup(t.dueDate, today) === key,
    ),
  })).filter((g) => g.tasks.length > 0);

  const done = segment === "all" || segment === "done" ? shown.filter((t) => isClosed(t.status)) : null;
  return { open, done };
}

/** What a 태스크 made from the 태스크 탭 is created with. It has no 노트 (ADR-0017). */
export interface NewTask {
  status: Status;
  dueDate?: string;
}

/**
 * A 태스크 made at the top of the list takes the segment's status (전체
 * makes 할 일) and the due filter's day when that filter names one day or
 * none. A filter it cannot meet is dropped, so the new 태스크 is in view.
 */
export function newTask(segment: Segment, filters: Filters, today: string): { task: NewTask; filters: Filters } {
  const status = segment === "all" ? "todo" : segment;
  const kept: Filters = {};
  if (filters.due === "today" || filters.due === "none") kept.due = filters.due;
  if (filters.note === "none") kept.note = "none";
  return { task: kept.due === "today" ? { status, dueDate: today } : { status }, filters: kept };
}
