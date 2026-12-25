/**
 * What the 캘린더 screen and its right panel share: the selected day, kept in
 * the URL (`/calendar?d=YYYY-MM-DD`) so both read one value, and the shown
 * month's data. Both ask for the same range, so Convex serves them one subscription.
 */

import { type HistoryState, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { known } from "~/lib/known.ts";
import { localDate } from "~/lib/local-date.ts";
import { noop } from "~/lib/noop.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { readStored, writeStored } from "../layout/use-stored-open.ts";
import { useOpenDaily } from "../notes/use-open-daily.ts";
import { type CalendarView, type Day, daysOf, isDate, monthGrid } from "./month.ts";

type MonthRange = FunctionReturnType<typeof api.calendar.range>;
export type CalendarTask = MonthRange["tasks"][number];
export type CalendarDay = Day<MonthRange["dailyNotes"][number], CalendarTask>;

/** In the order the control shows them. */
export const VIEWS = [
  { key: "month", label: "월간" },
  { key: "week", label: "주간" },
] as const;
const VIEW_KEY = "zk-note.calendar.view";

/** This device remembers it. */
export function useCalendarView(): [view: CalendarView, choose: (view: CalendarView) => void] {
  const [view, setView] = useState(() => {
    const stored = readStored(VIEW_KEY);
    // One that another version of the app has and this one does not reads as none.
    return VIEWS.find(({ key }) => key === stored)?.key ?? "month";
  });
  const choose = (next: CalendarView) => {
    writeStored(VIEW_KEY, next);
    setView(next);
  };
  return [view, choose];
}

export function useSelectedDay(): [string, (date: string) => void] {
  const { d } = useSearch({ strict: false }) as { d?: unknown };
  const navigate = useNavigate();
  const select = (date: string) => void navigate({ to: "/calendar", search: { d: date }, replace: true, resetScroll: false });
  return [isDate(d) ? d : localDate(new Date()), select];
}

/** The six weeks of the month `date` is in. */
export function useMonthData(date: string) {
  const grid = monthGrid(date);
  const { value: data, isFromDevice } = useQueryResult(api.calendar.range, {
    from: grid[0],
    to: known(grid.at(-1), "the last day of the grid"),
  });
  return { grid, tasks: data?.tasks, days: data && daysOf(data.dailyNotes, data.tasks), isFromDevice };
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
    if (noteId) {
      return void show(noteId);
    }
    const state = noteId === null ? { isNewNote: true as const } : undefined;
    const { href } = history.location;
    void open(date).then((made) => {
      if (history.location.href === href) {
        void show(made, state);
      }
    }, noop);
  };
}
