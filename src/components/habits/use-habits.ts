/** The 습관 and their 체크 as the screens read them (ADR-0061), with what is not sent yet in them. */
import { useEffect, useMemo, useState } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { withUnsentChecks } from "~/lib/drafts/overlay.ts";
import { localDate } from "~/lib/local-date.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { quarterOf, type Streak, streakOf, weekStart } from "../../../convex/habit.ts";
import type { Habit } from "../../../convex/habits.ts";
import { addDays } from "../../../convex/taskRepeat.ts";
import { useOutbox } from "../drafts/drafts-context.ts";

export const useHabits = (): Habit[] | undefined => useQuery(api.habits.list, {});

const NOT_DONE: ReadonlySet<string> = new Set();

/**
 * The days each 습관 was done on in the week of `date`, or undefined until that
 * is known. Out of the server's reach, a week this device never saw has what
 * was checked here: without it none could be.
 */
export function useWeek(date: string): ((habit: Habit) => ReadonlySet<string>) | undefined {
  const from = weekStart(date);
  const served = useQuery(api.habits.week, { from });
  const { isOffline } = useConnection();
  const unsent = useOutbox((outbox) => outbox.unsent());
  return useMemo(() => {
    const checks = served ?? (isOffline ? withUnsentChecks([], unsent, from) : undefined);
    if (checks === undefined) {
      return;
    }
    const done = new Map<string, Set<string>>();
    for (const { habitId, date: day } of checks) {
      done.set(habitId, (done.get(habitId) ?? new Set()).add(day));
    }
    return ({ _id }) => done.get(_id) ?? NOT_DONE;
  }, [served, isOffline, unsent, from]);
}

/**
 * The days from `from` to `to` one 습관 was done on, or undefined until that is
 * known. This week's are those of `habits.week`, which the 오늘 screen keeps
 * newer on this device than what a 기록 opened days ago left there.
 */
export function useChecksOf(
  { _id: habitId }: Habit,
  today: string,
  { from, to }: { from: string; to: string },
): ReadonlySet<string> | undefined {
  const dates = useQuery(api.habits.checksOf, { habitId, from, to });
  const week = useQuery(api.habits.week, { from: weekStart(today) });
  return useMemo(() => {
    if (dates === undefined || week === undefined) {
      return dates && new Set(dates);
    }
    const inWeek = week.filter((check) => check.habitId === habitId && check.date >= from && check.date <= to);
    const before = dates.filter((date) => weekStart(date) !== weekStart(today));
    return new Set([...before, ...inWeek.map(({ date }) => date)]);
  }, [dates, week, habitId, today, from, to]);
}

/** Today, also once midnight has gone by with the screen open. */
export function useToday(): string {
  const [today, setToday] = useState(() => localDate(new Date()));
  // `today` has it wait for the midnight after, too.
  useEffect(() => {
    const look = () => setToday(localDate(new Date()));
    const midnight = new Date().setHours(24, 0, 0, 0);
    // A timer may be a little early, and sleeps with the computer.
    const timer = setTimeout(look, midnight - Date.now() + 100);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [today]);
  return today;
}

/**
 * One quarter of the 기록 a 이어진 기록 is counted from, going back from today's.
 * `next` is the quarter it goes on in, where the count did not end in this one:
 * a 체크 is read again with no more than its own quarter.
 */
export function useStreak(
  habit: Habit,
  today: string,
  { from, to }: { from: string; to: string },
  later: ReadonlySet<string>,
): { streak: Streak; checked: ReadonlySet<string>; next: { from: string; to: string } } | undefined {
  const dates = useChecksOf(habit, today, { from, to });
  return useMemo(() => {
    if (dates === undefined) {
      return;
    }
    const checked = new Set([...dates, ...later]);
    return { streak: streakOf(habit, checked, today, from), checked, next: quarterOf(addDays(from, -1)) };
  }, [habit, dates, later, today, from]);
}
