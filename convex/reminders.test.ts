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
let sent: { url: string; body: Uint8Array; ttl: number }[];
/** What they answer, 201 once this runs out. */
let answers: number[];

beforeEach(async () => {
  // Christmas noon in Seoul, a Friday.
  vi.useFakeTimers({ now: at("2026-12-25T12:00:00+09:00") });
  vi.stubEnv("PUSH_VAPID_KEY", await newVapidKey());
  vi.spyOn(console, "error").mockImplementation(() => {});
  [sent, answers] = [[], []];
  vi.stubGlobal("fetch", async (url: string, { headers, body }: { headers: Record<string, string>; body: Uint8Array }) => {
    sent.push({ url, body, ttl: Number(headers.TTL) });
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
  const rows = () => t.run((ctx) => ctx.db.query("dueReminders").collect());
  return { t, me, them, device, task, until, rows };
}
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
