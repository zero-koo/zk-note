/** A 데일리 노트 date (YYYY-MM-DD) as people read it: "12월 14일 월" or "12월 14일 월요일". */

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

export function dayLabel(date: string, weekday: "short" | "long"): string {
  const [y, m, d] = date.split("-").map(Number);
  const day = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  return `${m}월 ${d}일 ${weekday === "long" ? `${day}요일` : day}`;
}
