/// <reference types="vite/client" />
/** A browser is told once a day of what is due, from turning it on to logging out (ADR-0048, zk-note#142). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedTask, twoOwners } from "./fixtures.test.ts";
import { REMINDER_DEVICE_LIMIT } from "./limits.ts";
import { type Browser, browser, newVapidKey } from "./push.fixtures.test.ts";
import type { Status } from "./taskStatus.ts";

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;
const at = (iso: string) => Date.parse(iso);

/** What the push services were sent. */
let sent: { url: string; body: Uint8Array; ttl: number; topic: string }[];
/** What they answer, 201 once this runs out. */
let answers: number[];

beforeEach(async () => {
  // Christmas noon in Seoul, a Friday.
  vi.useFakeTimers({ now: at("2026-12-25T12:00:00+09:00") });
  vi.stubEnv("PUSH_VAPID_KEY", await newVapidKey());
  vi.spyOn(console, "error").mockImplementation(() => {});
  [sent, answers] = [[], []];
  vi.stubGlobal("fetch", async (url: string, { headers, body }: { headers: Record<string, string>; body: Uint8Array }) => {
    sent.push({ url, body, ttl: Number(headers.TTL), topic: headers.Topic });
    return new Response(null, { status: answers.shift() ?? 201 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setUp() {
  const { t, me, them } = await twoOwners();
  /** A browser `user` is logged in with. */
  const device = async (user: Id<"users">, endpoint: string) => {
    const phone = await browser(endpoint);
    const logIn = async () => {
      const expirationTime = Date.now() + MONTH_MS;
      const sessionId = await t.run((ctx) => ctx.db.insert("authSessions", { userId: user, expirationTime }));
      return { sessionId, as: t.withIdentity({ subject: `${user}|${sessionId}` }) };
    };
    const { sessionId, as } = await logIn();
    const turnOn = (more: Partial<typeof DEFAULTS> = {}, caller = as) =>
      caller.mutation(api.reminders.turnOn, { ...phone.target, ...DEFAULTS, ...more });
    return { ...phone, sessionId, as, logIn, turnOn };
  };
  const task = async (title: string, dueDate?: string, status: Status = "todo", user = me) => {
    const id = await seedTask(t, user, title);
    await t.run((ctx) => ctx.db.patch(id, { dueDate, status }));
    return id;
  };
  /** Lets the scheduler run all it has until `iso`. */
  const until = async (iso: string) => {
    while (true) {
      const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
      const pending = jobs.filter(({ state }) => state.kind === "pending");
      const next = Math.min(...pending.map(({ scheduledTime }) => scheduledTime));
      // With none pending it is `Infinity`.
      if (next > at(iso)) {
        break;
      }
      vi.advanceTimersByTime(Math.max(0, next - Date.now()));
      await t.finishInProgressScheduledFunctions();
    }
    vi.advanceTimersByTime(at(iso) - Date.now());
  };
  /** A 태스크 made as the app makes it, due on the 25th if not told. */
  const timed = (title: string, dueTime: string, dueDate = TODAY, user = me) =>
    t.withIdentity({ subject: `${user}|test` }).mutation(api.tasks.create, { title, dueDate, dueTime });
  const mine = t.withIdentity({ subject: `${me}|test` });
  const rows = () => t.run((ctx) => ctx.db.query("dueReminders").collect());
  return { t, me, them, mine, device, task, timed, until, rows };
}
const TODAY = "2026-12-25";
const DEFAULTS = { time: "09:00", timeZone: "Asia/Seoul", showsTitles: true };

const said = async (phone: Browser) =>
  Promise.all(
    sent.filter(({ url }) => url === phone.target.endpoint).map(async ({ body }) => JSON.parse(await phone.read(body))),
  );

describe("telling", () => {
  it("tells once, at the time set, of what is due and overdue together, and again the next day", async () => {
    const { me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오늘까지", "2026-12-26");
    await task("지난 것", "2026-12-20", "in_progress");
    await task("내일까지", "2026-12-27");
    await task("끝낸 것", "2026-12-26", "done");
    await task("안 하는 것", "2026-12-26", "canceled");
    await task("언젠가");
    expect(await phone.turnOn()).toBe(at("2026-12-26T09:00:00+09:00"));

    await until("2026-12-26T08:59:59+09:00");
    expect(sent).toHaveLength(0);
    await until("2026-12-26T23:59:59+09:00");
    expect(await said(phone)).toEqual([{ title: "오늘 마감 1개 · 지난 기한 1개", body: "오늘까지\n지난 것" }]);
    // Kept for a phone that is off until the day is over.
    expect(sent[0].ttl).toBe(15 * 60 * 60);

    await until("2026-12-27T09:01:00+09:00");
    expect((await said(phone))[1]).toMatchObject({ title: "오늘 마감 1개 · 지난 기한 2개" });
  });

  it("says nothing on a day with nothing due", async () => {
    const { t, me, them, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("남의 것", "2026-12-26", "todo", them);
    const trashed = await task("버린 것", "2026-12-26");
    await t.run((ctx) => ctx.db.patch(trashed, { deletedAt: 1 }));
    await task("모레", "2026-12-28");
    await phone.turnOn();
    await until("2026-12-27T23:00:00+09:00");
    expect(sent).toHaveLength(0);
    await until("2026-12-28T10:00:00+09:00");
    expect(sent).toHaveLength(1);
  });

  it("sends no title to one that shows only the numbers", async () => {
    const { me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("비밀 약속", "2026-12-26");
    await phone.turnOn({ showsTitles: false });
    await until("2026-12-26T10:00:00+09:00");
    expect(await said(phone)).toEqual([{ title: "오늘 마감 1개", body: "" }]);
  });

  it("tells each device at its own time, in its own time zone", async () => {
    const { me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    const laptop = await device(me, "https://push.example/laptop");
    await task("26일까지", "2026-12-26");
    await phone.turnOn({ time: "00:00" });
    expect(await laptop.turnOn({ timeZone: "America/New_York" })).toBe(at("2026-12-25T09:00:00-05:00"));
    // The 26th begins in Seoul, and is the 25th in New York until long after.
    await until("2026-12-26T01:00:00+09:00");
    expect(await said(phone)).toMatchObject([{ title: "오늘 마감 1개" }]);
    expect(await said(laptop)).toEqual([]);
    await until("2026-12-26T09:00:00-05:00");
    expect(await said(laptop)).toMatchObject([{ title: "오늘 마감 1개" }]);
  });

  it("keeps to the clock as summer time begins", async () => {
    vi.setSystemTime(at("2027-03-13T12:00:00-05:00"));
    const { me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("일요일까지", "2027-03-14");
    await phone.turnOn({ timeZone: "America/New_York" });
    await until("2027-03-14T08:59:00-04:00");
    expect(sent).toHaveLength(0);
    await until("2027-03-14T09:00:00-04:00");
    expect(sent).toHaveLength(1);
  });

  it("does not come a second time on a day the time is set later", async () => {
    const { me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오늘까지", "2026-12-26");
    await phone.turnOn();
    await until("2026-12-26T10:00:00+09:00");
    expect(await phone.turnOn({ time: "15:00" })).toBe(at("2026-12-27T15:00:00+09:00"));
    await until("2026-12-27T14:59:00+09:00");
    expect(sent).toHaveLength(1);
  });

  it("comes only at the last of the times set", async () => {
    const { me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오늘까지", "2026-12-26");
    for (const time of ["09:00", "10:00", "11:00"]) {
      await phone.turnOn({ time });
    }
    await until("2026-12-26T10:59:00+09:00");
    expect(sent).toHaveLength(0);
    await until("2026-12-26T23:00:00+09:00");
    expect(sent).toHaveLength(1);
  });
});

describe("what stops it", () => {
  it("is turning it off, on that device alone", async () => {
    const { me, them, device, task, until } = await setUp();
    const [phone, laptop] = [await device(me, "https://push.example/phone"), await device(me, "https://push.example/laptop")];
    const stranger = await device(them, "https://push.example/theirs");
    await task("오늘까지", "2026-12-26");
    await Promise.all([phone.turnOn(), laptop.turnOn()]);
    await phone.as.mutation(api.reminders.turnOff, { endpoint: phone.target.endpoint });
    await stranger.as.mutation(api.reminders.turnOff, { endpoint: laptop.target.endpoint });
    await until("2026-12-26T10:00:00+09:00");
    expect(await said(phone)).toEqual([]);
    expect(await said(laptop)).toHaveLength(1);
  });

  it("is logging out there", async () => {
    const { t, me, device, task, until, rows } = await setUp();
    const [phone, laptop] = [await device(me, "https://push.example/phone"), await device(me, "https://push.example/laptop")];
    await task("오늘까지", "2026-12-26");
    await Promise.all([phone.turnOn(), laptop.turnOn()]);
    // What the auth library does at a logout.
    await t.run((ctx) => ctx.db.delete(phone.sessionId));
    await until("2026-12-26T10:00:00+09:00");
    expect(sent.map(({ url }) => url)).toEqual([laptop.target.endpoint]);
    expect(await rows()).toHaveLength(1);
    await expect(phone.turnOn()).rejects.toThrow(/session/iu);
  });

  it("is logging out while a push service is being tried again", async () => {
    const { t, me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오늘까지", "2026-12-26");
    await phone.turnOn();
    answers = [503];
    await until("2026-12-26T09:00:30+09:00");
    expect(sent).toHaveLength(1);
    await t.run((ctx) => ctx.db.delete(phone.sessionId));
    await until("2026-12-26T12:00:00+09:00");
    expect(sent).toHaveLength(1);
  });

  it("is a session that ran out, until the same browser logs in again", async () => {
    const { me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오래된 것", "2026-12-26");
    await phone.turnOn();
    await until("2027-01-24T10:00:00+09:00");
    const before = sent.length;
    await until("2027-01-26T10:00:00+09:00");
    expect(sent).toHaveLength(before);
    const { as } = await phone.logIn();
    await phone.turnOn({}, as);
    await until("2027-01-27T10:00:00+09:00");
    expect(sent).toHaveLength(before + 1);
  });

  it("is another 사용자 of the same browser", async () => {
    const { me, them, device, task, until, rows } = await setUp();
    const mine = await device(me, "https://push.example/shared");
    await task("내 것", "2026-12-26");
    await mine.turnOn();
    const theirs = await device(them, "https://push.example/shared");
    await theirs.turnOn();
    await until("2026-12-26T10:00:00+09:00");
    expect(sent).toHaveLength(0);
    expect(await rows()).toMatchObject([{ userId: them }]);
  });

  it("is a browser that takes no more", async () => {
    const { me, device, task, until, rows } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오늘까지", "2026-12-26");
    await phone.turnOn();
    answers = [410];
    await until("2026-12-28T10:00:00+09:00");
    expect(sent).toHaveLength(1);
    expect(await rows()).toEqual([]);
  });
});

describe("when something is amiss", () => {
  it("tries a push service that is down again, and gives up after a while", async () => {
    const { me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오늘까지", "2026-12-26");
    await phone.turnOn();
    answers = [503, 429];
    await until("2026-12-26T12:00:00+09:00");
    expect(sent).toHaveLength(3);
    answers = new Array(10).fill(503);
    await until("2026-12-27T23:00:00+09:00");
    expect(sent).toHaveLength(3 + 4);
  });

  it("tells late one whose run was lost, but not once the day is over", async () => {
    const { t, me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오늘까지", "2026-12-26");
    await phone.turnOn();
    const lose = async () => {
      const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
      const pending = jobs.filter(({ state }) => state.kind === "pending");
      await t.run(async (ctx) => {
        for (const { _id } of pending) {
          await ctx.scheduler.cancel(_id);
        }
      });
    };
    await lose();
    await until("2026-12-26T11:30:00+09:00");
    expect(sent).toHaveLength(0);
    await t.mutation(internal.reminderJobs.tellLate, {});
    await t.mutation(internal.reminderJobs.tellLate, {});
    await until("2026-12-26T12:00:00+09:00");
    expect(sent).toHaveLength(1);

    await lose();
    vi.setSystemTime(at("2026-12-28T08:00:00+09:00"));
    await t.mutation(internal.reminderJobs.tellLate, {});
    await until("2026-12-28T08:30:00+09:00");
    expect(sent).toHaveLength(1);
    await until("2026-12-28T09:00:00+09:00");
    expect(sent).toHaveLength(2);
  });

  it("does nothing and breaks nothing without a key", async () => {
    vi.stubEnv("PUSH_VAPID_KEY", "");
    const { t, me, device, task, until } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await task("오늘까지", "2026-12-26");
    expect(await phone.as.query(api.reminders.pushKey, {})).toBeNull();
    await phone.turnOn();
    await until("2026-12-26T10:00:00+09:00");
    await t.mutation(internal.reminderJobs.tellLate, {});
    expect(sent).toHaveLength(0);
    expect(console.error).not.toHaveBeenCalled();
  });
});

describe("turnOn", () => {
  it("asked again as the app opens, changes nothing and schedules no more", async () => {
    const { t, me, device, rows } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    const next = await phone.turnOn();
    const before = await rows();
    expect(await phone.turnOn()).toBe(next);
    expect(await rows()).toEqual(before);
    expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toHaveLength(1);
  });

  it("refuses what it could never tell", async () => {
    const { me, device } = await setUp();
    const phone = await device(me, "https://push.example/phone");
    await expect(phone.turnOn({ time: "25:00" })).rejects.toThrow();
    await expect(phone.turnOn({ timeZone: "Mars/Olympus" })).rejects.toThrow();
    for (const endpoint of ["nowhere", "http://push.example/phone", "https://me:secret@push.example/phone"]) {
      const asked = { ...phone.target, ...DEFAULTS, endpoint };
      await expect(phone.as.mutation(api.reminders.turnOn, asked)).rejects.toThrow("Not the address of a push service");
    }
  });

  it("keeps the last devices turned on", async () => {
    const { me, device, rows } = await setUp();
    for (let n = 0; n <= REMINDER_DEVICE_LIMIT; n++) {
      await (await device(me, `https://push.example/${n}`)).turnOn();
    }
    const kept = (await rows()).map(({ endpoint }) => endpoint);
    expect(kept).toHaveLength(REMINDER_DEVICE_LIMIT);
    expect(kept).not.toContain("https://push.example/0");
  });
});

describe("due", () => {
  it("says what the desktop app tells by itself", async () => {
    const { me, device, task } = await setUp();
    const { as } = await device(me, "https://push.example/unused");
    const ask = (showsTitles: boolean) => as.query(api.reminders.due, { day: "2026-12-26", showsTitles });
    expect(await ask(true)).toBeNull();
    await task("오늘까지", "2026-12-26");
    expect(await ask(true)).toEqual({ title: "오늘 마감 1개", body: "오늘까지" });
    expect(await ask(false)).toEqual({ title: "오늘 마감 1개", body: "" });
  });
});

/** ADR-0055, zk-note#187. */
describe("telling at a 시각", () => {
  const PHONE = "https://push.example/phone";
  const titles = async (phone: Browser) => (await said(phone)).map(({ title }) => title);

  it("tells of a 태스크 at its time, once, and which it is", async () => {
    const { me, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    const taskId = await timed("치과", "15:00");
    await until("2026-12-25T14:59:59+09:00");
    expect(sent).toHaveLength(0);
    await until("2026-12-25T23:59:59+09:00");
    expect(await said(phone)).toEqual([{ title: "15:00 마감 1개", body: "치과", tag: "due-202612251500", taskId }]);
    // Kept until the day is over, beside the 마감 알림 and not in its place.
    expect(sent[0]).toMatchObject({ ttl: 9 * 60 * 60, topic: "due-202612251500" });
  });

  it("tells of those at one time together, and of each time by itself", async () => {
    const { me, them, device, task, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    await timed("셋", "18:30");
    await timed("하나", "15:00");
    await timed("둘", "15:00");
    await timed("남의 것", "15:00", TODAY, them);
    await task("시각 없는 것", TODAY);
    await until("2026-12-25T15:00:00+09:00");
    expect(await said(phone)).toEqual([{ title: "15:00 마감 2개", body: "하나\n둘", tag: "due-202612251500" }]);
    await until("2026-12-25T23:00:00+09:00");
    expect(await titles(phone)).toEqual(["15:00 마감 2개", "18:30 마감 1개"]);
  });

  it("sends no title to one that shows only the numbers", async () => {
    const { me, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn({ showsTitles: false });
    await timed("비밀 약속", "15:00");
    await until("2026-12-25T16:00:00+09:00");
    expect(await said(phone)).toMatchObject([{ title: "15:00 마감 1개", body: "" }]);
  });

  it("leaves the 마감 알림 as it was, and goes on the day after without being asked", async () => {
    const { me, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    await timed("내일 일찍", "07:00", "2026-12-26");
    await timed("내일 오후", "15:00", "2026-12-26");
    await timed("모레", "08:00", "2026-12-27");
    await until("2026-12-27T08:30:00+09:00");
    expect(await titles(phone)).toEqual(["07:00 마감 1개", "오늘 마감 2개", "15:00 마감 1개", "08:00 마감 1개"]);
    expect((await said(phone))[1]).toEqual({ title: "오늘 마감 2개", body: expect.stringContaining("내일 일찍") });
    expect(sent[1].topic).toBe("due");
  });

  it.each<[string, (as: Awaited<ReturnType<typeof setUp>>["mine"], taskId: Id<"tasks">) => Promise<unknown>]>([
    ["done", (as, taskId) => as.mutation(api.tasks.updateStatus, { taskId, status: "done" })],
    ["canceled", (as, taskId) => as.mutation(api.tasks.updateStatus, { taskId, status: "canceled" })],
    ["trashed", (as, taskId) => as.mutation(api.tasks.trash, { taskId })],
    ["left without a 시각", (as, taskId) => as.mutation(api.tasks.update, { taskId, dueTime: null })],
    ["left without a 기한", (as, taskId) => as.mutation(api.tasks.update, { taskId, dueDate: null })],
    ["moved to another day", (as, taskId) => as.mutation(api.tasks.update, { taskId, dueDate: "2027-01-20" })],
  ])("says nothing of one %s, and still tells of the next", async (_, change) => {
    const { me, mine, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    const taskId = await timed("바뀌는 것", "15:00");
    await timed("그대로", "16:00");
    await change(mine, taskId);
    await until("2026-12-25T23:00:00+09:00");
    expect(await titles(phone)).toEqual(["16:00 마감 1개"]);
  });

  it("tells at the new time alone, earlier or later", async () => {
    const { me, mine, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    const [earlier, later] = [await timed("당긴 것", "15:00"), await timed("미룬 것", "15:30")];
    await mine.mutation(api.tasks.update, { taskId: earlier, dueTime: "13:00" });
    await mine.mutation(api.tasks.update, { taskId: later, dueTime: "20:00" });
    await until("2026-12-25T23:00:00+09:00");
    expect(await titles(phone)).toEqual(["13:00 마감 1개", "20:00 마감 1개"]);
  });

  it("tells of one opened or restored again in time, and of none whose time has gone by", async () => {
    const { me, mine, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    const [opened, restored, late] = [
      await timed("다시 연 것", "15:00"),
      await timed("되살린 것", "16:00"),
      await timed("늦은 것", "12:30"),
    ];
    await mine.mutation(api.tasks.updateStatus, { taskId: opened, status: "done" });
    await mine.mutation(api.tasks.updateStatus, { taskId: late, status: "done" });
    await mine.mutation(api.tasks.trash, { taskId: restored });
    await until("2026-12-25T14:00:00+09:00");
    await mine.mutation(api.tasks.updateStatus, { taskId: opened, status: "todo" });
    await mine.mutation(api.tasks.updateStatus, { taskId: late, status: "todo" });
    await mine.mutation(api.tasks.restore, { taskId: restored });
    await until("2026-12-25T23:00:00+09:00");
    expect(await titles(phone)).toEqual(["15:00 마감 1개", "16:00 마감 1개"]);
  });

  it("tells of the next 태스크 of a 반복 that is made as one is done", async () => {
    const { me, mine, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    const taskId = await timed("약", "20:00");
    await mine.mutation(api.tasks.setRepeat, { taskId, repeat: { rule: { every: "day" }, timeZone: "Asia/Seoul" } });
    await mine.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    await until("2026-12-26T21:00:00+09:00");
    expect(await titles(phone)).toEqual(["오늘 마감 1개", "20:00 마감 1개"]);
    expect((await said(phone))[1].taskId).not.toBe(taskId);
  });

  it("tells each device at that time where it is", async () => {
    const { me, device, timed, until } = await setUp();
    const [phone, laptop] = [await device(me, PHONE), await device(me, "https://push.example/laptop")];
    await phone.turnOn();
    await laptop.turnOn({ timeZone: "America/New_York" });
    await timed("치과", "15:00");
    await until("2026-12-25T15:00:00+09:00");
    expect(sent.map(({ url }) => url)).toEqual([phone.target.endpoint]);
    // Flown there, the phone is told as the clock says it again.
    await phone.turnOn({ timeZone: "America/New_York" });
    await until("2026-12-25T14:59:00-05:00");
    expect((await titles(laptop)).filter((title) => title.startsWith("15:00"))).toEqual([]);
    await until("2026-12-25T15:00:00-05:00");
    for (const each of [phone, laptop]) {
      expect((await titles(each)).at(-1)).toBe("15:00 마감 1개");
    }
  });

  it("needs nothing done for what had a 시각 before: opening the app will do, and so will the next morning", async () => {
    const { t, me, device, timed, until, rows } = await setUp();
    const [phone, laptop] = [await device(me, PHONE), await device(me, "https://push.example/laptop")];
    await Promise.all([phone.turnOn(), laptop.turnOn()]);
    await timed("오늘", "15:00");
    await timed("내일", "15:00", "2026-12-26");
    // As the rows and the schedule were before this was there.
    const waiting = await rows();
    await t.run(async (ctx) => {
      for (const { _id } of waiting) {
        await ctx.db.patch(_id, { nextTime: undefined });
      }
    });
    await phone.turnOn();
    await until("2026-12-25T23:00:00+09:00");
    expect(await titles(phone)).toEqual(["15:00 마감 1개"]);
    expect(await titles(laptop)).toEqual([]);
    await until("2026-12-26T16:00:00+09:00");
    expect((await titles(laptop)).at(-1)).toBe("15:00 마감 1개");
  });

  it("goes on in the morning after a run that was lost", async () => {
    const { t, me, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await timed("잃은 것", "15:00");
    await timed("내일", "15:00", "2026-12-26");
    await phone.turnOn();
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
        if (job.name.includes("tellAtTime")) {
          await ctx.scheduler.cancel(job._id);
        }
      }
    });
    await until("2026-12-26T16:00:00+09:00");
    expect(await titles(phone)).toEqual(["오늘 마감 1개 · 지난 기한 1개", "15:00 마감 1개"]);
  });

  it("does not try again of one closed since, and says what is still due", async () => {
    const { me, mine, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    const [first, second] = [await timed("하나", "15:00"), await timed("둘", "15:00")];
    answers = [503, 503];
    await until("2026-12-25T15:00:10+09:00");
    await mine.mutation(api.tasks.updateStatus, { taskId: first, status: "done" });
    await until("2026-12-25T15:02:00+09:00");
    expect((await said(phone))[1]).toMatchObject({ title: "15:00 마감 1개", body: "둘", taskId: second });
    await mine.mutation(api.tasks.updateStatus, { taskId: second, status: "done" });
    await until("2026-12-25T23:00:00+09:00");
    expect(sent).toHaveLength(2);
  });

  it("goes on to the next time when there was no key for one", async () => {
    const { me, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn();
    await timed("키가 없을 때", "15:00");
    await timed("돌아온 뒤", "18:00");
    const key = process.env.PUSH_VAPID_KEY!;
    vi.stubEnv("PUSH_VAPID_KEY", "");
    await until("2026-12-25T15:05:00+09:00");
    vi.stubEnv("PUSH_VAPID_KEY", key);
    await until("2026-12-25T23:00:00+09:00");
    expect(await titles(phone)).toEqual(["18:00 마감 1개"]);
  });

  it("tells once in an hour the clock is set back over, though the app is opened in the second", async () => {
    vi.setSystemTime(at("2026-11-01T00:30:00-04:00"));
    const { me, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    await phone.turnOn({ timeZone: "America/New_York" });
    await timed("한밤", "01:30", "2026-11-01");
    await until("2026-11-01T01:10:00-05:00");
    expect(sent).toHaveLength(1);
    await phone.turnOn({ timeZone: "America/New_York" });
    await until("2026-11-01T03:00:00-05:00");
    expect(sent).toHaveLength(1);
  });

  it("stops with a logout, and with turning it off", async () => {
    const { t, me, device, timed, until, rows } = await setUp();
    const [phone, laptop] = [await device(me, PHONE), await device(me, "https://push.example/laptop")];
    await Promise.all([phone.turnOn(), laptop.turnOn()]);
    await timed("치과", "15:00");
    await t.run((ctx) => ctx.db.delete(phone.sessionId));
    await laptop.as.mutation(api.reminders.turnOff, { endpoint: laptop.target.endpoint });
    await until("2026-12-25T16:00:00+09:00");
    expect(sent).toHaveLength(0);
    expect(await rows()).toEqual([]);
  });

  it("tells once however often the app is opened, or the time set back and forth", async () => {
    const { me, mine, device, timed, until } = await setUp();
    const phone = await device(me, PHONE);
    const taskId = await timed("치과", "15:00");
    await phone.turnOn();
    await phone.turnOn();
    for (const dueTime of ["14:00", "15:00", "14:00", "15:00"]) {
      await mine.mutation(api.tasks.update, { taskId, dueTime });
    }
    await phone.turnOn();
    await until("2026-12-25T23:00:00+09:00");
    expect(await titles(phone)).toEqual(["15:00 마감 1개"]);
  });

  it("runs no more than was reckoned, for ten times and three devices", async () => {
    const { t, me, device, timed, until } = await setUp();
    for (const n of [1, 2, 3]) {
      await (await device(me, `https://push.example/${n}`)).turnOn();
    }
    // Made from the last to the first, which has the most runs scheduled for nothing.
    for (let hour = 22; hour > 12; hour--) {
      await timed(`${hour}시`, `${hour}:00`);
    }
    await until("2026-12-25T23:30:00+09:00");
    expect(sent).toHaveLength(30);
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const ran = (name: string) => jobs.filter((job) => job.name.includes(name) && job.state.kind === "success").length;
    // `send` reads the address with one more, `target`.
    expect(ran("send")).toBe(30);
    // Nine a device find another time in their place, whose own run comes at the time itself.
    expect(ran("tellAtTime")).toBeLessThanOrEqual(30 + 27);
  });

  it("says to the desktop app what is due at a time", async () => {
    const { mine, timed } = await setUp();
    const taskId = await timed("치과", "15:00");
    const ask = (wall: string, showsTitles = true) => mine.query(api.reminders.dueAt, { wall, showsTitles });
    expect(await ask("2026-12-25T15:00")).toMatchObject({ title: "15:00 마감 1개", body: "치과", taskId });
    expect(await ask("2026-12-25T15:00", false)).toMatchObject({ body: "" });
    expect(await ask("2026-12-25T15:01")).toBeNull();
    for (const wall of ["2026-12-25", "2026-12-25T25:00", "T15:00"]) {
      await expect(ask(wall)).rejects.toThrow();
    }
    await mine.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    expect(await ask("2026-12-25T15:00")).toBeNull();
  });
});
