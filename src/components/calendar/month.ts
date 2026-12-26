/**
 * The 캘린더's arithmetic (issue #51). Days are the 사용자's local
 * `YYYY-MM-DD` strings (`localDate`), so comparing them as strings orders them
 * and nothing here touches a time zone.
 */
import { localDate } from "~/lib/local-date.ts";
import { byCodeUnit } from "../../../convex/codeUnitOrder.ts";
import { isClosed, type Status } from "../../../convex/taskStatus.ts";

export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** Six weeks always fit a month and keep the grid from jumping in height between months. */
const GRID_DAYS = 42;

export type CalendarView = "month" | "week";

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

/** Those without a 시각 first. */
export const byDueTime = (a: { dueTime?: string }, b: { dueTime?: string }): number =>
  byCodeUnit(a.dueTime ?? "", b.dueTime ?? "");

export const monthOf = (date: string): string => date.slice(0, 7);

/** The 42 days shown for `date`'s month, Sunday first. */
export function monthGrid(date: string): string[] {
  const first = parse(`${monthOf(date)}-01`);
  const start = addDays(localDate(first), -first.getDay());
  return Array.from({ length: GRID_DAYS }, (_, i) => addDays(start, i));
}

/** The seven days of `date`'s week, Sunday first. The `monthGrid` of the first has them all. */
export function weekOf(date: string): string[] {
  const start = addDays(date, -parse(date).getDay());
  return Array.from({ length: WEEKDAYS.length }, (_, i) => addDays(start, i));
}

const dayParts = (date: string) => {
  const [year, month, day] = date.split("-").map(Number);
  return { year: `${year}년 `, month: `${month}월 `, day: `${day}일` };
};

/** "2026년 12월", or the days of a week without saying a month or a year twice. */
export function titleOf(shown: CalendarView, date: string): string {
  if (shown === "month") {
    const { year, month } = dayParts(date);
    return (year + month).trim();
  }
  const week = weekOf(date);
  const [from, to] = [dayParts(week[0]), dayParts(week[6])];
  const isSameYear = from.year === to.year;
  const toMonth = isSameYear && from.month === to.month ? "" : to.month;
  return `${from.year}${from.month}${from.day} – ${isSameYear ? "" : to.year}${toMonth}${to.day}`;
}

/**
 * The order a day lists its 태스크 in, the closed ones last: those without a
 * 시각 first, as the 종일 일정 of Google are, then by the 시각. Of the same,
 * what is nearest to closing first.
 */
const RANK: Record<Status, number> = { in_review: 0, in_progress: 1, todo: 2, draft: 3, done: 4, canceled: 5 };

export interface Day<N, T> {
  note?: N;
  open: T[];
  closed: T[];
}

/** Each day's 데일리 노트 and its due 태스크, keyed by date; a day with neither is absent. */
export function daysOf<N extends { date: string }, T extends { status: Status; dueDate: string; dueTime?: string }>(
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
  for (const task of [...tasks].sort((a, b) => byDueTime(a, b) || RANK[a.status] - RANK[b.status])) {
    const day = at(task.dueDate);
    (isClosed(task.status) ? day.closed : day.open).push(task);
  }
  return days;
}

/** How many lines a day has room for. */
const CELL_LINES: Record<CalendarView, number> = { month: 3, week: 20 };

/** How many of the open 태스크 and the 구글 일정 there is room for: the 태스크 come first, but one 일정 always shows. */
export function share(tasks: number, events: number, room: number): { tasks: number; events: number } {
  const shownTasks = Math.min(tasks, events > 0 ? room - 1 : room);
  return { tasks: shownTasks, events: Math.min(events, room - shownTasks) };
}

/**
 * The 태스크 and 구글 일정 a cell names, and what its last line, one of those it
 * has room for, counts instead. A month's names the open 태스크 only.
 */
export function cellLines<T, E>(
  { open, closed }: Pick<Day<unknown, T>, "open" | "closed">,
  events: readonly E[],
  view: CalendarView,
): { tasks: T[]; events: E[]; footer: string; isAllClosed: boolean } {
  const [named, counted] = view === "week" ? [[...open, ...closed], 0] : [open, closed.length];
  const room = CELL_LINES[view];
  const hasFooter = named.length + events.length > room || counted > 0;
  const shown = share(named.length, events.length, hasFooter ? room - 1 : room);
  const more = named.length + events.length - shown.tasks - shown.events;
  const areTasksClosed = open.length === 0 && counted > 0;
  const footer = [more > 0 && `+${more}개 더`, counted > 0 && `${areTasksClosed ? "모두 닫음" : "닫힘"} ${counted}`]
    .filter(Boolean)
    .join(" · ");
  return {
    tasks: named.slice(0, shown.tasks),
    events: events.slice(0, shown.events),
    footer,
    isAllClosed: areTasksClosed && more === 0,
  };
}

export const isOverdue = (date: string, day: Pick<Day<unknown, unknown>, "open">, today: string): boolean =>
  date < today && day.open.length > 0;
