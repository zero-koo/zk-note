/**
 * What the 캘린더 screen and its right panel share: the selected day, kept in
 * the URL (`/calendar?d=YYYY-MM-DD`) so both read one value, and the shown
 * month's data. Both ask for the same range, so Convex serves them one subscription.
 */
import { useNavigate, useRouter, useSearch, type HistoryState } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { localDate } from "~/lib/local-date";
import { useQueryResult } from "~/lib/query-cache";
import type { FunctionReturnType } from "convex/server";
import { useOpenDaily } from "../notes/use-open-daily";
import { daysOf, isDate, monthGrid, type Day } from "./month";

type MonthRange = FunctionReturnType<typeof api.calendar.range>;
export type CalendarDay = Day<MonthRange["dailyNotes"][number], MonthRange["tasks"][number]>;

export function useSelectedDay(): [string, (date: string) => void] {
  const { d } = useSearch({ strict: false }) as { d?: unknown };
  const navigate = useNavigate();
  const select = (date: string) => void navigate({ to: "/calendar", search: { d: date }, replace: true, resetScroll: false });
  return [isDate(d) ? d : localDate(new Date()), select];
}

export function useMonthData(selected: string) {
  const grid = monthGrid(selected);
  const { value: data, isFromDevice } = useQueryResult(api.calendar.range, { from: grid[0], to: grid[grid.length - 1] });
  return { grid, days: data && daysOf(data.dailyNotes, data.tasks), isFromDevice };
}

/**
 * Open the 데일리 노트 for `date`, `noteId` if known to be there, or else made
 * first. It is not opened if the 사용자 has gone to another screen or day by then.
 */
export function useOpenDay(): (date: string, noteId: Id<"notes"> | null | undefined) => void {
  const open = useOpenDaily();
  const navigate = useNavigate();
  const { history } = useRouter();
  const show = (noteId: Id<"notes">, state?: HistoryState) => navigate({ to: "/notes/$noteId", params: { noteId }, state });
  return (date, noteId) => {
    if (noteId) return void show(noteId);
    const state = noteId === null ? { isNewNote: true as const } : undefined;
    const { href } = history.location;
    void open(date).then(
      (made) => {
        if (history.location.href === href) void show(made, state);
      },
      () => {},
    );
  };
}
