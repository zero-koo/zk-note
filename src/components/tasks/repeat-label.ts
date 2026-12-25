/** The 반복 of a 태스크 as it is chosen and said (ADR-0042). */
import { MONDAY_TO_FRIDAY, partsOf, type RepeatRule } from "../../../convex/taskRepeat.ts";
import { WEEKDAYS } from "../calendar/month.ts";

export function repeatLabel(rule: RepeatRule): string {
  switch (rule.every) {
    case "day":
      return "매일";
    case "week":
      if (rule.on.join() === MONDAY_TO_FRIDAY.join()) {
        return "평일";
      }
      return rule.on.length === 1
        ? `매주 ${WEEKDAYS[rule.on[0]]}요일`
        : `매주 ${rule.on.map((day) => WEEKDAYS[day]).join("·")}`;
    case "month":
      return rule.day === 31 ? "매달 마지막 날" : `매달 ${rule.day}일`;
    case "year":
      return `매년 ${rule.month}월 ${rule.day}일`;
  }
}

/** What a 태스크 due on `dueDate` may repeat by, the rule it has among them. */
export function repeatOptions(dueDate: string, current: RepeatRule | undefined): RepeatRule[] {
  const { month, day, weekday, last } = partsOf(dueDate);
  const options: RepeatRule[] = [
    { every: "day" },
    { every: "week", on: MONDAY_TO_FRIDAY },
    { every: "week", on: [weekday] },
    { every: "month", day },
    // The last day of a shorter month could mean either.
    ...(day === last && day < 31 ? [{ every: "month", day: 31 } as const] : []),
    { every: "year", month, day },
  ];
  const isOffered = current === undefined || options.some((rule) => repeatLabel(rule) === repeatLabel(current));
  return isOffered ? options : [...options, current];
}
