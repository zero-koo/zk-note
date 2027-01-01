import type { HabitRule } from "../../../convex/habit.ts";
import { MONDAY_TO_FRIDAY } from "../../../convex/taskRepeat.ts";
import { WEEKDAYS } from "../calendar/month.ts";

/** 「매일」, 「평일」, 「월·수·금」 or 「일주일에 3번」. */
export function ruleText(rule: HabitRule): string {
  if (rule.kind === "daily" || (rule.kind === "days" && rule.days.length === WEEKDAYS.length)) {
    return "매일";
  }
  if (rule.kind === "weekly") {
    return `일주일에 ${rule.times}번`;
  }
  return rule.days.join() === MONDAY_TO_FRIDAY.join() ? "평일" : rule.days.map((day) => WEEKDAYS[day]).join("·");
}

/** What 이어진 기록 is counted in, by the 횟수. */
export const STREAK_UNIT: Record<HabitRule["kind"], string> = { daily: "일", days: "번", weekly: "주" };
