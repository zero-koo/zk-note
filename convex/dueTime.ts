// convex/dueTime.ts
//
// The 시각 of a 기한 (ADR-0054), and any other time of a day: `HH:MM`, 00:00
// to 23:59, on the clock where the 사용자 is. It carries no time zone, as the
// 기한 itself carries none.

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

export const isTime = (time: string): boolean => TIME.test(time);

/** `time`, once it is one. */
export function checkTime(time: string): string {
  if (!isTime(time)) {
    throw new Error("A time is HH:MM, 00:00 to 23:59");
  }
  return time;
}
