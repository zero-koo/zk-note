// convex/dueReminder.ts
//
// The 마감 알림 (ADR-0048): when a device is told of the 태스크 that are due,
// and in what words. Pure functions only, shared with `src/`: the backend
// tells browsers, and the desktop app tells itself.
//
// Days are the 사용자's `YYYY-MM-DD`, and `time` is what their clock says.

import { checkTime } from "./dueTime.ts";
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

/** Throws for a time that is none, or a zone that is none. */
export function checkClock({ time, timeZone }: Clock): void {
  checkTime(time);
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

/** A time as the clock on the wall has it, `YYYY-MM-DDTHH:MM`. They sort as they come. */
export const wallAt = (timeZone: string, at: number): string =>
  new Date(wallTime(timeZone, at)).toISOString().slice(0, "YYYY-MM-DDTHH:MM".length);

/** When a 태스크 with a 시각 is due. */
export const wallOf = ({ dueDate, dueTime }: { dueDate?: string; dueTime?: string }): string | null =>
  dueDate === undefined || dueTime === undefined ? null : `${dueDate}T${dueTime}`;

/** The 기한 and the 시각 of such a time, as a 태스크 has them. */
export function dueOf(wall: string): { dueDate: string; dueTime: string } {
  const [dueDate, dueTime] = wall.split("T");
  return { dueDate, dueTime };
}

export function momentOfWall(timeZone: string, wall: string): number {
  const { dueDate, dueTime } = dueOf(wall);
  return momentOf(timeZone, dueDate, dueTime);
}

/** How long it is worth being told of what was due at `wall`. */
export const lastMomentOf = (timeZone: string, wall: string): number =>
  lastMoment(timeZone, dueOf(wall).dueDate, momentOfWall(timeZone, wall));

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

/**
 * The first time any of `tasks` is due that came after `toldTo`, and is still
 * worth telling of. By the moment and not the wall: an hour the clock is set
 * back over comes twice.
 */
export function timeToTell(
  tasks: readonly { dueDate?: string; dueTime?: string }[],
  { timeZone, toldTo }: { timeZone: string; toldTo: number },
  now: number,
): string | undefined {
  const [from, today] = [dayIn(timeZone, toldTo), dayIn(timeZone, now)];
  return tasks
    .filter(({ dueDate = "" }) => dueDate >= from && dueDate <= today)
    .map((task) => wallOf(task) ?? "")
    .filter((wall) => wall !== "")
    .sort()
    .find((wall) => {
      const at = momentOfWall(timeZone, wall);
      return at > toldTo && at <= now && now <= lastMomentOf(timeZone, wall);
    });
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
  /** It takes the place of the one before with the same. Without one it is the 마감 알림. */
  tag?: string;
  /** What a press opens, when it tells of one 태스크. Otherwise that is all that is due. */
  taskId?: string;
}

const TITLES_SHOWN = 3;
const TITLE_MAX = 60;

const titleOf = (title: string) => {
  const chars = [...title.trim()];
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join("")}…` : chars.join("");
};

/** The titles that fit, a line for each. */
function linesOf(tasks: readonly { title: string }[]): string {
  const lines = tasks.slice(0, TITLES_SHOWN).map(({ title }) => titleOf(title) || "제목 없는 태스크");
  if (tasks.length > TITLES_SHOWN) {
    lines.push(`외 ${tasks.length - TITLES_SHOWN}개`);
  }
  return lines.join("\n");
}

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
  return { title: counts.filter(Boolean).join(" · "), body: showsTitles ? linesOf(all) : "" };
}

/**
 * What to say of the open 태스크 `due` at `wall` (ADR-0055). Null when there are none.
 * The tag is a `Topic` of a push service too, which takes 32 letters and digits.
 */
export function timeNoticeOf(
  due: readonly { _id: string; title: string }[],
  wall: string,
  showsTitles: boolean,
): Notice | null {
  if (due.length === 0) {
    return null;
  }
  return {
    title: `${dueOf(wall).dueTime} 마감 ${due.length}개`,
    body: showsTitles ? linesOf(due) : "",
    tag: `due-${wall.replace(/\D/gu, "")}`,
    ...(due.length === 1 && { taskId: due[0]._id }),
  };
}
