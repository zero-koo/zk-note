/** 데일리 노트 by month, and the months of other years by year. */

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../convex/_generated/api.js";
import { monthOf } from "../calendar/month.ts";

export type Day = FunctionReturnType<typeof api.dailyNotes.list>[number];
/** `month` is `YYYY-MM`. */
export interface Month {
  month: string;
  days: Day[];
}
export interface Year {
  year: string;
  months: Month[];
}

/** Groups `days` in the order they come. */
export function foldDays(days: readonly Day[], thisYear: number): { months: Month[]; years: Year[] } {
  const months = groupBy(days, ({ date }) => monthOf(date)).map(([month, itsDays]) => ({ month, days: itsDays }));
  const years = groupBy(months, ({ month }) => month.slice(0, 4)).map(([year, itsMonths]) => ({ year, months: itsMonths }));
  const isThisYear = ({ year }: Year) => Number(year) === thisYear;
  return {
    months: years.filter(isThisYear).flatMap((year) => year.months),
    years: years.filter((year) => !isThisYear(year)),
  };
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): [key: string, items: T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(keyOf(item));
    if (group) {
      group.push(item);
    } else {
      groups.set(keyOf(item), [item]);
    }
  }
  return [...groups];
}
