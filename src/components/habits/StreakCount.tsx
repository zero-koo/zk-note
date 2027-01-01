import type { ReactElement, ReactNode } from "react";
import { quarterOf, type Streak } from "../../../convex/habit.ts";
import type { Habit } from "../../../convex/habits.ts";
import { useStreak } from "./use-habits.ts";

interface StreakCountProps {
  habit: Habit;
  today: string;
  /** Draws it once all of it is read. */
  children: (streak: Streak) => ReactNode;
}

/** The 이어진 기록 of a 습관, read a quarter of a year at a time for as far back as it goes. */
export function StreakCount(props: StreakCountProps): ReactElement {
  return <From {...props} quarter={quarterOf(props.today)} later={NOTHING} />;
}

const NOTHING: ReadonlySet<string> = new Set();

function From({
  quarter,
  later,
  ...props
}: StreakCountProps & { quarter: { from: string; to: string }; later: ReadonlySet<string> }): ReactNode {
  const read = useStreak(props.habit, props.today, quarter, later);
  if (read === undefined) {
    return null;
  }
  return read.streak.isOpen ? <From {...props} quarter={read.next} later={read.checked} /> : props.children(read.streak);
}
