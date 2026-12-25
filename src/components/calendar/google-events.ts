/**
 * Which days the 구글 일정 fall on, and how they say when they are (ADR-0049).
 * An all-day one has its dates from Google. Any other falls on the days it
 * touches where the 사용자 is, which the server cannot know.
 */

import { dayLabel } from "~/components/sidebar/day-label.ts";
import { localDate } from "~/lib/local-date.ts";
import type { GoogleEvent } from "../../../convex/googleEvent.ts";

/** The first and the last day `when` is on. One that ends at midnight is not on the day that begins then. */
export function daysSpanned(when: GoogleEvent["when"]): { first: string; last: string } {
  if (when.kind === "days") {
    return { first: when.from, last: when.to };
  }
  return { first: localDate(new Date(when.from)), last: localDate(new Date(Math.max(when.from, when.to - 1))) };
}

/** Those of each day of `grid`: the all-day ones first, then by when they start. */
export function eventsByDay(events: readonly GoogleEvent[], grid: readonly string[]): Map<string, GoogleEvent[]> {
  const startOf = ({ when }: GoogleEvent) => (when.kind === "days" ? Number.NEGATIVE_INFINITY : when.from);
  // Two all-day ones are as far apart as nothing: `Infinity - Infinity` is no number.
  const sorted = [...events].sort((a, b) => (startOf(a) === startOf(b) ? 0 : startOf(a) - startOf(b)));
  const days = new Map<string, GoogleEvent[]>();
  for (const event of sorted) {
    const { first, last } = daysSpanned(event.when);
    for (const day of grid) {
      if (day < first || day > last) {
        continue;
      }
      const known = days.get(day);
      if (known) {
        known.push(event);
      } else {
        days.set(day, [event]);
      }
    }
  }
  return days;
}

const TIME = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const timeOf = (at: number): string => TIME.format(at);

/** The time a cell says before the title: when it starts, on the day it does. */
export function startTime({ when }: GoogleEvent, day: string): string | null {
  return when.kind === "times" && daysSpanned(when).first === day ? timeOf(when.from) : null;
}

/** All of when it is, for the selected day. */
export function whenLabel({ when }: GoogleEvent): string {
  const { first, last } = daysSpanned(when);
  if (when.kind === "days") {
    return first === last ? "종일" : `${shortDay(first)} – ${shortDay(last)}`;
  }
  if (when.from === when.to) {
    return timeOf(when.from);
  }
  const [from, to] = [timeOf(when.from), timeOf(when.to)];
  // By the day it ends on, which for one until midnight is not one it is on.
  return first === last ? `${from} – ${to}` : `${shortDay(first)} ${from} – ${shortDay(localDate(new Date(when.to)))} ${to}`;
}

const shortDay = (day: string): string => dayLabel(day, "none");
