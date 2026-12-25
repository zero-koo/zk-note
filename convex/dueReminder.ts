// convex/dueReminder.ts
//
// The 마감 알림 (ADR-0048): when a device is told of the 태스크 that are due,
// and in what words. Pure functions only, shared with `src/`: the backend
// tells browsers, and the desktop app tells itself.
//
// Days are the 사용자's `YYYY-MM-DD`, and `time` is what their clock says.

import { addDays, dayIn } from "./taskRepeat.ts";

export const DEFAULT_TIME = "09:00";

/** When a device is told, day after day. */
export interface Clock {
  /** `HH:MM`, 00:00 to 23:59. */
  time: string;
  timeZone: string;
  /** The last day it was told of. A day is told of once, however the clock is set, until it is turned off. */
  toldOn?: string;
}

/** A clock with the moment it goes off next. */
export interface Alarm extends Clock {
  nextAt: number;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** One late in the evening may still come this much later, though the day is over. */
const SHORTEST_MS = HOUR_MS;

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

/** Throws for a time that is none, or a zone that is none. */
export function checkClock({ time, timeZone }: Clock): void {
  if (!TIME.test(time)) {
    throw new Error("A time is HH:MM, 00:00 to 23:59");
  }
  dayIn(timeZone, 0);
}

/** What the clock on the wall says at `at`, read as if it were UTC. */
function wallTime(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    ...{ timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" },
  }).formatToParts(at);
  const part = (type: string) => parts.find((found) => found.type === type)?.value;
  return Date.parse(`${dayIn(timeZone, at)}T${part("hour")}:${part("minute")}:00Z`);
}

/**
 * The moment the clock says `time` on `date`: the first of two where it is
 * set back. Where it is set forward past `time`, as much later as it skips.
 */
function momentOf(timeZone: string, date: string, time: string): number {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const [before, after] = [wall - DAY_MS, wall + DAY_MS].map((at) => wall - (wallTime(timeZone, at) - at));
  return [before, after].find((at) => wallTime(timeZone, at) === wall) ?? before;
}

/** The first time the clock goes off after `now`, but on no day it has told of. */
export function nextAt({ time, timeZone, toldOn = "" }: Clock, now: number): number {
  // Set forward around midnight, yesterday's may be yet to come.
  for (let date = addDays(dayIn(timeZone, now), -1); ; date = addDays(date, 1)) {
    const at = momentOf(timeZone, date, time);
    if (at > now && date > toldOn) {
      return at;
    }
  }
}

/** How long it is worth being told of `date` at `at`: until the day is over. */
const lastMoment = (timeZone: string, date: string, at: number) =>
  Math.max(at + SHORTEST_MS, momentOf(timeZone, addDays(date, 1), "00:00"));

/**
 * The day to tell of now, and until when that is worth it. Null before it is
 * time, and for a day already told of. One that was missed, as by a computer
 * asleep, is told late, unless its day is over.
 */
export function dayToTell(
  { time, timeZone, toldOn = "", nextAt: goesOffAt }: Alarm,
  now: number,
): { day: string; until: number } | null {
  // Asked every few seconds by the desktop app, and working out a day is slow.
  if (now < goesOffAt) {
    return null;
  }
  const today = dayIn(timeZone, now);
  for (const day of [today, addDays(today, -1)]) {
    const at = momentOf(timeZone, day, time);
    const until = lastMoment(timeZone, day, at);
    if (at >= goesOffAt && at <= now && now <= until && day > toldOn) {
      return { day, until };
    }
  }
  return null;
}

/** `clock` as it is set now. Set to what it was, it goes off when it was going to. */
export function setAlarm(clock: Omit<Clock, "toldOn">, now: number, before?: Alarm): Alarm {
  if (before?.time === clock.time && before.timeZone === clock.timeZone) {
    return before;
  }
  const set = { ...clock, ...(before?.toldOn !== undefined && { toldOn: before.toldOn }) };
  return { ...set, nextAt: nextAt(set, now) };
}

/** `alarm` once it has gone off. `toldOn` is the day it told of, if it had something to tell. */
export function wentOff(alarm: Alarm, now: number, toldOn = alarm.toldOn): Alarm {
  const { time, timeZone } = alarm;
  const set = { time, timeZone, ...(toldOn !== undefined && { toldOn }) };
  return { ...set, nextAt: nextAt(set, now) };
}

export interface Notice {
  title: string;
  /** Empty when only the numbers may be seen. */
  body: string;
}

const TITLES_SHOWN = 3;
const TITLE_MAX = 60;

const titleOf = (title: string) => {
  const chars = [...title.trim()];
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join("")}…` : chars.join("");
};

/** What to say on `day` of the open 태스크 due by then. Null when there are none. */
export function noticeOf(
  due: readonly { title: string; dueDate?: string }[],
  day: string,
  showsTitles: boolean,
): Notice | null {
  const today = due.filter(({ dueDate }) => dueDate === day);
  const overdue = due
    .filter((task): task is { title: string; dueDate: string } => task.dueDate !== undefined && task.dueDate < day)
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  const all = [...today, ...overdue];
  if (all.length === 0) {
    return null;
  }
  const counts = [today.length > 0 && `오늘 마감 ${today.length}개`, overdue.length > 0 && `지난 기한 ${overdue.length}개`];
  const lines = all.slice(0, TITLES_SHOWN).map(({ title }) => titleOf(title) || "제목 없는 태스크");
  if (all.length > TITLES_SHOWN) {
    lines.push(`외 ${all.length - TITLES_SHOWN}개`);
  }
  return { title: counts.filter(Boolean).join(" · "), body: showsTitles ? lines.join("\n") : "" };
}
