/**
 * What the 캘린더 screen and its right panel share: the selected day, kept in
 * the URL (`/calendar?d=YYYY-MM-DD`) so both read one value, and the shown
 * month's data. Both ask for the same range, so Convex serves them one subscription.
 */
import { useMutation } from "convex/react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import { localDate } from "~/lib/local-date";
import { useQuery } from "~/lib/query-cache";
import type { FunctionReturnType } from "convex/server";
import { daysOf, isDate, monthGrid, type Day } from "./month";

type MonthRange = FunctionReturnType<typeof api.calendar.range>;
export type CalendarDay = Day<MonthRange["dailyNotes"][number], MonthRange["tasks"][number]>;

export function useSelectedDay(): [string, (date: string) => void] {
  const { d } = useSearch({ strict: false }) as { d?: unknown };
  const navigate = useNavigate();
  const select = (date: string) => void navigate({ to: "/calendar", search: { d: date }, replace: true });
  return [isDate(d) ? d : localDate(new Date()), select];
}

export function useMonthData(selected: string) {
  const grid = monthGrid(selected);
  const data = useQuery(api.calendar.range, { from: grid[0], to: grid[grid.length - 1] });
  return { grid, days: data && daysOf(data.dailyNotes, data.tasks) };
}

/** Open the 데일리 노트 for `date`, making it first when the day has none. */
export function useOpenDay(): (date: string) => void {
  const open = useMutation(api.dailyNotes.open);
  const navigate = useNavigate();
  return (date) =>
    void open({ date }).then(
      (noteId) => navigate({ to: "/notes/$noteId", params: { noteId } }),
      () => {},
    );
}
