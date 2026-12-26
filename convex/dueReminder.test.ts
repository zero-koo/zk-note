/** When a 마감 알림 comes and in what words (ADR-0048, zk-note#142). */
import { describe, expect, it } from "vitest";
import {
  type Alarm,
  checkClock,
  dayToTell,
  lastMomentOf,
  momentOfWall,
  nextAt,
  noticeOf,
  setAlarm,
  timeNoticeOf,
  timeToTell,
  wallAt,
  wentOff,
} from "./dueReminder.ts";
import { addDays } from "./taskRepeat.ts";

const at = (moment: string) => Date.parse(moment);
const iso = (time: number) => new Date(time).toISOString().replace(".000", "");
const next = (timeZone: string, time: string, now: string, toldOn?: string) =>
  iso(nextAt({ time, timeZone, toldOn }, at(now)));

const SEOUL = "Asia/Seoul";
const NEW_YORK = "America/New_York";

describe("nextAt", () => {
  it("is the time on the 사용자's own clock, today or tomorrow", () => {
    expect(next(SEOUL, "09:00", "2026-12-25T08:59:00+09:00")).toBe("2026-12-25T00:00:00Z");
    expect(next(SEOUL, "09:00", "2026-12-25T09:00:00+09:00")).toBe("2026-12-26T00:00:00Z");
    expect(next("America/Los_Angeles", "09:00", "2026-12-25T08:59:00+09:00")).toBe("2026-12-25T17:00:00Z");
    expect(next("Asia/Kolkata", "09:00", "2026-12-25T00:00:00Z")).toBe("2026-12-25T03:30:00Z");
  });

  it("skips a day already told of", () => {
    expect(next(SEOUL, "15:00", "2026-12-25T10:00:00+09:00", "2026-12-25")).toBe("2026-12-26T06:00:00Z");
    // Flown west, it is the 24th again.
    expect(next("America/Los_Angeles", "09:00", "2026-12-24T08:00:00-08:00", "2026-12-25")).toBe("2026-12-26T17:00:00Z");
  });

  it("keeps to the clock as summer time begins and ends", () => {
    // New York: forward on 2026-03-08 at 2:00, back on 2026-11-01 at 2:00.
    expect(next(NEW_YORK, "09:00", "2026-03-07T09:00:00-05:00")).toBe("2026-03-08T13:00:00Z");
    expect(next(NEW_YORK, "09:00", "2026-10-31T09:00:00-04:00")).toBe("2026-11-01T14:00:00Z");
  });

  it("comes an hour later on the day the time is skipped", () => {
    expect(next(NEW_YORK, "02:30", "2026-03-07T12:00:00-05:00")).toBe("2026-03-08T07:30:00Z");
    expect(next(NEW_YORK, "02:30", "2026-03-08T07:30:00Z")).toBe("2026-03-09T06:30:00Z");
  });

  it("comes once on the day the time is there twice", () => {
    expect(next(NEW_YORK, "01:30", "2026-10-31T12:00:00-04:00")).toBe("2026-11-01T05:30:00Z");
    expect(next(NEW_YORK, "01:30", "2026-11-01T05:30:00Z")).toBe("2026-11-02T06:30:00Z");
  });

  it("does so where the clock is set forward at midnight", () => {
    // Cairo: forward on 2026-04-24 at 0:00.
    expect(next("Africa/Cairo", "00:00", "2026-04-23T12:00:00Z")).toBe("2026-04-23T22:00:00Z");
    expect(next("Africa/Cairo", "00:00", "2026-04-23T22:00:00Z")).toBe("2026-04-24T21:00:00Z");
  });

  it.each([
    [NEW_YORK, "02:30"],
    ["Africa/Cairo", "00:00"],
    // Forward from 23:00 to midnight, so that 23:30 comes the day after.
    ["America/Nuuk", "23:30"],
    ["Australia/Lord_Howe", "02:00"],
    ["Pacific/Kiritimati", "23:59"],
  ])("comes on every day once, through a year of the clock's changes in %s at %s", (timeZone, time) => {
    let alarm: Alarm = setAlarm({ time, timeZone }, at("2026-01-01T00:30:00Z"));
    const told: string[] = [];
    while (told.length < 365) {
      const now = alarm.nextAt;
      const { day } = dayToTell(alarm, now)!;
      told.push(day);
      alarm = wentOff(alarm, now, day);
    }
    expect(told).toEqual(told.map((_, n) => addDays(told[0], n)));
  });
});

describe("dayToTell", () => {
  const alarm = setAlarm({ time: "09:00", timeZone: SEOUL }, at("2026-12-24T12:00:00+09:00"));
  const day = (now: string, of: Alarm = alarm) => dayToTell(of, at(now))?.day ?? null;

  it("is the day it goes off on, and no day before that", () => {
    expect(day("2026-12-25T08:59:59+09:00")).toBeNull();
    expect(day("2026-12-25T09:00:00+09:00")).toBe("2026-12-25");
  });

  it("is told late the same day, by a computer that slept, and not the day after", () => {
    expect(day("2026-12-25T23:59:00+09:00")).toBe("2026-12-25");
    expect(day("2026-12-26T08:00:00+09:00")).toBeNull();
    expect(day("2026-12-28T10:00:00+09:00")).toBe("2026-12-28");
  });

  it("has an hour left around midnight, still for the day it was set for", () => {
    const late = setAlarm({ time: "23:59", timeZone: SEOUL }, at("2026-12-25T12:00:00+09:00"));
    expect(day("2026-12-26T00:01:00+09:00", late)).toBe("2026-12-25");
    expect(day("2026-12-26T01:00:00+09:00", late)).toBeNull();
    expect(dayToTell(late, late.nextAt)?.until).toBe(at("2026-12-26T00:59:00+09:00"));
  });

  it("is not told of what was missed before it was turned on", () => {
    const afternoon = setAlarm({ time: "09:00", timeZone: SEOUL }, at("2026-12-25T14:00:00+09:00"));
    expect(day("2026-12-25T14:00:30+09:00", afternoon)).toBeNull();
  });
});

describe("setAlarm", () => {
  it("leaves one set to the same time as it was, even when it is just going off", () => {
    const alarm = setAlarm({ time: "09:00", timeZone: SEOUL }, at("2026-12-24T12:00:00+09:00"));
    expect(setAlarm({ time: "09:00", timeZone: SEOUL }, alarm.nextAt + 5000, alarm)).toBe(alarm);
  });

  it("may still come today at a later time, if today was not told of", () => {
    const before = setAlarm({ time: "09:00", timeZone: SEOUL }, at("2026-12-24T12:00:00+09:00"));
    const set = (alarm: Alarm) =>
      iso(setAlarm({ time: "15:00", timeZone: SEOUL }, at("2026-12-25T10:00:00+09:00"), alarm).nextAt);
    expect(set(wentOff(before, before.nextAt))).toBe("2026-12-25T06:00:00Z");
    expect(set(wentOff(before, before.nextAt, "2026-12-25"))).toBe("2026-12-26T06:00:00Z");
  });

  it("refuses what is no time or no time zone", () => {
    for (const time of ["24:00", "9:00", "09:60", ""]) {
      expect(() => checkClock({ time, timeZone: SEOUL })).toThrow();
    }
    expect(() => checkClock({ time: "09:00", timeZone: "Seoul" })).toThrow();
    expect(() => checkClock({ time: "00:00", timeZone: SEOUL })).not.toThrow();
  });
});

describe("noticeOf", () => {
  const DAY = "2026-12-25";
  const task = (title: string, dueDate?: string) => ({ title, dueDate });

  it("counts what is due today and what is overdue, and names three", () => {
    const due = [task("어제", "2026-12-24"), task("그제", "2026-12-23"), task("오늘 하나", DAY), task("오늘 둘", DAY)];
    expect(noticeOf(due, DAY, true)).toEqual({
      title: "오늘 마감 2개 · 지난 기한 2개",
      body: "오늘 하나\n오늘 둘\n어제\n외 1개",
    });
  });

  it("says only the numbers when asked to", () => {
    expect(noticeOf([task("비밀", "2026-12-24")], DAY, false)).toEqual({ title: "지난 기한 1개", body: "" });
  });

  it("is none when nothing is due", () => {
    expect(noticeOf([task("내일", "2026-12-26"), task("언젠가")], DAY, true)).toBeNull();
    expect(noticeOf([], DAY, true)).toBeNull();
  });

  it("cuts a long title, and names one without", () => {
    const { body } = noticeOf([task("가".repeat(200), DAY), task("  ", DAY)], DAY, true)!;
    expect(body).toBe(`${"가".repeat(59)}…\n제목 없는 태스크`);
  });
});

describe("a 시각 on the wall (ADR-0055)", () => {
  it("is a moment of its own in each time zone, and reads as what it was", () => {
    expect(iso(momentOfWall(SEOUL, "2026-12-25T15:00"))).toBe("2026-12-25T06:00:00Z");
    expect(iso(momentOfWall(NEW_YORK, "2026-12-25T15:00"))).toBe("2026-12-25T20:00:00Z");
    expect(wallAt(NEW_YORK, at("2026-12-25T15:00:59-05:00"))).toBe("2026-12-25T15:00");
  });

  it("is worth telling of until the day is over, and for an hour at least", () => {
    expect(iso(lastMomentOf(SEOUL, "2026-12-25T15:00"))).toBe("2026-12-25T15:00:00Z");
    expect(iso(lastMomentOf(SEOUL, "2026-12-25T23:50"))).toBe("2026-12-25T15:50:00Z");
  });
});

describe("timeNoticeOf", () => {
  const WALL = "2026-12-25T15:00";
  const tasks = ["하나", "둘", "셋", "넷"].map((title, n) => ({ _id: `task${n}`, title }));

  it("says how many are due at that time and names three", () => {
    expect(timeNoticeOf(tasks, WALL, true)).toEqual({
      title: "15:00 마감 4개",
      body: "하나\n둘\n셋\n외 1개",
      tag: "due-202612251500",
    });
    expect(timeNoticeOf([], WALL, true)).toBeNull();
  });

  it("names the 태스크 to open when it is of one, titles or not", () => {
    expect(timeNoticeOf(tasks.slice(0, 1), WALL, false)).toMatchObject({ body: "", taskId: "task0" });
  });

  it("has a tag that a push service takes for a topic", () => {
    expect(timeNoticeOf(tasks, WALL, true)?.tag).toMatch(/^[\w-]{1,32}$/u);
  });
});

describe("timeToTell", () => {
  const due = (dueDate: string, dueTime?: string) => ({ dueDate, dueTime });
  const told = (tasks: ReturnType<typeof due>[], timeZone: string, toldTo: string, now: string) =>
    timeToTell(tasks, { timeZone, toldTo: at(toldTo) }, at(now));

  it("is the first that came since, and none to come or of a day that is over", () => {
    const tasks = [due("2026-12-25", "16:00"), due("2026-12-25", "15:00"), due("2026-12-25"), due("2026-12-25", "18:00")];
    const at17 = "2026-12-25T17:00:00+09:00";
    expect(told(tasks, SEOUL, "2026-12-25T12:00:00+09:00", at17)).toBe("2026-12-25T15:00");
    expect(told(tasks, SEOUL, "2026-12-25T15:00:00+09:00", at17)).toBe("2026-12-25T16:00");
    expect(told(tasks, SEOUL, "2026-12-25T16:00:00+09:00", at17)).toBeUndefined();
    expect(told(tasks, SEOUL, "2026-12-25T12:00:00+09:00", "2026-12-26T08:00:00+09:00")).toBeUndefined();
  });

  it("comes once in an hour the clock is set back over", () => {
    const tasks = [due("2026-11-01", "01:30")];
    expect(told(tasks, NEW_YORK, "2026-11-01T01:00:00-04:00", "2026-11-01T01:30:00-04:00")).toBe("2026-11-01T01:30");
    expect(told(tasks, NEW_YORK, "2026-11-01T01:30:00-04:00", "2026-11-01T01:30:00-05:00")).toBeUndefined();
  });
});
