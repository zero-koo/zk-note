/** A 데일리 노트 date (YYYY-MM-DD) as people read it: "12월 14일 월", "12월 14일 월요일" or "12월 14일". */

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

export function dayLabel(date: string, weekday: "short" | "long" | "none"): string {
  const [y, m, d] = date.split("-").map(Number);
  if (weekday === "none") {
    return `${m}월 ${d}일`;
  }
  const day = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  return `${m}월 ${d}일 ${weekday === "long" ? `${day}요일` : day}`;
}

/** A 데일리 노트's date as its title: "12월 14일 월요일", "2025년 12월 14일 일요일" in another year. */
export function dayTitle(date: string): string {
  const year = Number(date.slice(0, 4));
  const day = dayLabel(date, "long");
  return year === new Date().getFullYear() ? day : `${year}년 ${day}`;
}
