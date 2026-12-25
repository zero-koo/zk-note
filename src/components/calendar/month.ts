/**
 * The 캘린더 월간 뷰's arithmetic (issue #51). Days are the 사용자's local
 * `YYYY-MM-DD` strings (`localDate`), so comparing them as strings orders them
 * and nothing here touches a time zone.
 */
import { localDate } from "~/lib/local-date.ts";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";

export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** Six weeks always fit a month and keep the grid from jumping in height between months. */
const GRID_DAYS = 42;

const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const parse = (date: string): Date => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export function isDate(value: unknown): value is string {
  return typeof value === "string" && DATE.test(value) && localDate(parse(value)) === value;
}

export function addDays(date: string, days: number): string {
  const d = parse(date);
  d.setDate(d.getDate() + days);
  return localDate(d);
}

/** The same day `months` away, pulled back to the month's last day when it has no such day. */
export function addMonths(date: string, months: number): string {
  const d = parse(date);
  const first = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  first.setDate(Math.min(d.getDate(), last));
  return localDate(first);
}

export const monthOf = (date: string): string => date.slice(0, 7);

/** The 42 days shown for `date`'s month, Sunday first. */
export function monthGrid(date: string): string[] {
  const first = parse(`${monthOf(date)}-01`);
  const start = addDays(localDate(first), -first.getDay());
  return Array.from({ length: GRID_DAYS }, (_, i) => addDays(start, i));
}

/** The order a day lists its 태스크 in: what is nearest to closing first, the closed ones last. */
const RANK: Record<Status, number> = { in_review: 0, in_progress: 1, todo: 2, draft: 3, done: 4, canceled: 5 };

export interface Day<N, T> {
  note?: N;
  open: T[];
  closed: T[];
}

/** Each day's 데일리 노트 and its due 태스크, keyed by date; a day with neither is absent. */
export function daysOf<N extends { date: string }, T extends { status: Status; dueDate: string }>(
  dailyNotes: readonly N[],
  tasks: readonly T[],
): Map<string, Day<N, T>> {
  const days = new Map<string, Day<N, T>>();
  const at = (date: string): Day<N, T> => {
    const day = days.get(date) ?? { open: [], closed: [] };
    days.set(date, day);
    return day;
  };
  for (const note of dailyNotes) {
    at(note.date).note = note;
  }
  for (const task of [...tasks].sort((a, b) => RANK[a.status] - RANK[b.status])) {
    const day = at(task.dueDate);
    (isClosed(task.status) ? day.closed : day.open).push(task);
  }
  return days;
}

const CELL_LINES = 3;

/** How many of the open 태스크 and the 구글 일정 there is room for: the 태스크 come first, but one 일정 always shows. */
export function share(tasks: number, events: number, room: number): { tasks: number; events: number } {
  const shownTasks = Math.min(tasks, events > 0 ? room - 1 : room);
  return { tasks: shownTasks, events: Math.min(events, room - shownTasks) };
}

/** The open 태스크 and 구글 일정 a cell names, and what its last line counts instead: a cell fits three lines, that one included. */
export function cellLines<T, E>(
  { open, closed }: Pick<Day<unknown, T>, "open" | "closed">,
  events: readonly E[],
): { tasks: T[]; events: E[]; footer: string; isAllClosed: boolean } {
  const hasFooter = open.length + events.length > CELL_LINES || closed.length > 0;
  const shown = share(open.length, events.length, hasFooter ? CELL_LINES - 1 : CELL_LINES);
  const more = open.length + events.length - shown.tasks - shown.events;
  const areTasksClosed = open.length === 0 && closed.length > 0;
  const footer = [
    more > 0 && `+${more}개 더`,
    closed.length > 0 && `${areTasksClosed ? "모두 닫음" : "닫힘"} ${closed.length}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    tasks: open.slice(0, shown.tasks),
    events: events.slice(0, shown.events),
    footer,
    isAllClosed: areTasksClosed && more === 0,
  };
}

export const isOverdue = (date: string, day: Pick<Day<unknown, unknown>, "open">, today: string): boolean =>
  date < today && day.open.length > 0;
