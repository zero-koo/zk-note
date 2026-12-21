/**
 * The 캘린더 월간 뷰's arithmetic (issue #51). Days are the 사용자's local
 * `YYYY-MM-DD` strings (`localDate`), so comparing them as strings orders them
 * and nothing here touches a time zone.
 */
import { localDate } from "~/lib/local-date";
import { isClosed, type Status } from "../../../convex/taskStatus";

export const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

/** Six weeks always fit a month and keep the grid from jumping in height between months. */
const GRID_DAYS = 42;

const parse = (date: string): Date => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export function isDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && localDate(parse(value)) === value;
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

export interface DayTask {
  status: Status;
  dueDate: string;
}

export interface DaySummary {
  hasNote: boolean;
  total: number;
  left: number;
}

const EMPTY: DaySummary = { hasNote: false, total: 0, left: 0 };

/** Each day's 데일리 노트 and its due 태스크 counted, keyed by date; a day with neither is absent. */
export function summarize(
  dailyNotes: readonly { date: string }[],
  tasks: readonly DayTask[],
): Map<string, DaySummary> {
  const days = new Map<string, DaySummary>();
  const at = (date: string) => days.get(date) ?? EMPTY;
  for (const { date } of dailyNotes) days.set(date, { ...at(date), hasNote: true });
  for (const task of tasks) {
    const day = at(task.dueDate);
    days.set(task.dueDate, {
      ...day,
      total: day.total + 1,
      left: day.left + (isClosed(task.status) ? 0 : 1),
    });
  }
  return days;
}

export const isOverdue = (date: string, day: DaySummary, today: string): boolean =>
  date < today && day.left > 0;
