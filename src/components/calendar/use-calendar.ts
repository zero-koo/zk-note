/**
 * What the 캘린더 screen and its right panel share: the selected day, kept in
 * the URL (`/calendar?d=YYYY-MM-DD`) so both read one value, and the shown
 * month's data. Both ask for the same range, so Convex serves them one subscription.
 */
import { useMutation, useQuery } from "convex/react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import { localDate } from "~/lib/local-date";
import { isDate, monthGrid } from "./month";

export function useSelectedDay(): [string, (date: string) => void] {
  const { d } = useSearch({ strict: false }) as { d?: unknown };
  const navigate = useNavigate();
  const select = (date: string) => void navigate({ to: "/calendar", search: { d: date }, replace: true });
  return [isDate(d) ? d : localDate(new Date()), select];
}

export function useMonthData(selected: string) {
  const grid = monthGrid(selected);
  const data = useQuery(api.calendar.range, { from: grid[0], to: grid[grid.length - 1] });
  return { grid, data };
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
