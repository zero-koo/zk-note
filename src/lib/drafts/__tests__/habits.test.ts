/** What is done to 습관 with no connection: kept, shown, and sent once there is one (ADR-0061). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { type HabitValues, newHabit } from "../../../../convex/habit.ts";
import { type Outbox, openOutbox, RETRY_MS, type SendEdit } from "../outbox.ts";
import { overlayOf } from "../overlay.ts";
import { type DraftStorage, memoryDraftStorage } from "../storage.ts";
import { UNANSWERING } from "./unanswering.ts";

const TODAY = "2026-12-23";
const WEEK = { from: "2026-12-20" };
const READ = { _id: "h1" as Id<"habits">, name: "책" };
const SERVED = { _id: READ._id, ...newHabit({ name: "책", icon: "book", rule: { kind: "daily" } }, "2026-12-01") };

let storage: DraftStorage;
const opened: Outbox[] = [];

async function open(): Promise<Outbox> {
  const outbox = await openOutbox(storage, "user");
  opened.push(outbox);
  return outbox;
}
/** The app closed and opened again. */
async function reopen(outbox: Outbox): Promise<Outbox> {
  await outbox.untilKept();
  outbox.stop();
  outbox.close();
  return await open();
}

function server() {
  const log: string[] = [];
  const send: SendEdit = {
    ...UNANSWERING,
    newHabit: async ({ habit, today }) => {
      log.push(`new ${habit.name} ${today}`);
      return "made" as Id<"habits">;
    },
    habit: async ({ habitId, change, today }) => log.push(`change ${habitId} ${JSON.stringify(change)} ${today}`),
    habitCheck: async ({ habitId, date, isDone }) => log.push(`check ${habitId} ${date} ${isDone}`),
  };
  return { log, send };
}

const shown = (outbox: Outbox, query: string, value: unknown, args: Record<string, unknown> = {}) =>
  overlayOf(outbox.unsent()).shown<unknown>(query, value, args, value === undefined);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T03:00:00Z") });
  storage = memoryDraftStorage();
});
afterEach(() => {
  for (const outbox of opened.splice(0)) {
    outbox.close();
  }
  vi.useRealTimers();
});

describe("a 체크 made offline", () => {
  it("is shown, is there when the app opens again, and then sent once", async () => {
    let outbox = await open();
    outbox.checkHabit(READ, TODAY, true);
    outbox = await reopen(outbox);
    expect(shown(outbox, "habits:week", [], WEEK)).toEqual([{ habitId: "h1", date: TODAY }]);
    expect(shown(outbox, "habits:week", [], { from: "2026-12-27" })).toEqual([]);
    expect(shown(outbox, "habits:checksOf", ["2026-12-21"], { habitId: "h1", from: "2026-12-01", to: TODAY })).toEqual([
      "2026-12-21",
      TODAY,
    ]);

    const { log, send } = server();
    outbox.connect(send);
    await vi.runAllTimersAsync();
    expect(log).toEqual([`check h1 ${TODAY} true`]);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("is taken off what the server has", async () => {
    const outbox = await open();
    outbox.checkHabit(READ, TODAY, false);
    const served = [
      { habitId: "h1", date: TODAY },
      { habitId: "h2", date: TODAY },
    ];
    expect(shown(outbox, "habits:week", served, WEEK)).toEqual([served[1]]);
  });

  it("is sent as it was left, as what was seen here may be old", async () => {
    const outbox = await open();
    outbox.checkHabit(READ, TODAY, true);
    outbox.checkHabit(READ, TODAY, false);
    const { log, send } = server();
    outbox.connect(send);
    await vi.runAllTimersAsync();
    expect(log).toEqual([`check h1 ${TODAY} false`]);
  });

  it("is sent as it was last pressed, when pressed again on its way", async () => {
    const outbox = await open();
    const { log, send } = server();
    let answer = () => {};
    outbox.connect({
      ...send,
      habitCheck: async (edit) => {
        await send.habitCheck(edit);
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
      },
    });
    outbox.checkHabit(READ, TODAY, true);
    await vi.advanceTimersByTimeAsync(10);
    outbox.checkHabit(READ, TODAY, false);
    expect(shown(outbox, "habits:week", [], WEEK)).toEqual([]);
    answer();
    await vi.advanceTimersByTimeAsync(10);
    answer();
    await vi.advanceTimersByTimeAsync(10);
    expect(log).toEqual([`check h1 ${TODAY} true`, `check h1 ${TODAY} false`]);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("stays to be looked at where the server does not know of 습관", async () => {
    const outbox = await open();
    vi.spyOn(console, "error").mockImplementation(() => {});
    outbox.connect({ ...server().send, habitCheck: () => Promise.reject(new Error("Could not find public function")) });
    outbox.checkHabit(READ, TODAY, true);
    await vi.advanceTimersByTimeAsync(RETRY_MS.reduce((total, ms) => total + ms, 100));
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "failed" }, edit: { kind: "habitCheck" } }]);
  });
});

describe("a 습관 made offline", () => {
  it("is listed, changed and checked at once, and goes up before what is of it", async () => {
    let outbox = await open();
    const habitId = outbox.makeHabit({ name: "달리기", icon: "activity", rule: { kind: "daily" } }, TODAY);
    outbox.changeHabit({ _id: habitId, name: "달리기" }, { rule: { kind: "weekly", times: 3 } }, TODAY);
    outbox.checkHabit({ _id: habitId, name: "달리기" }, TODAY, true);
    outbox = await reopen(outbox);

    expect(shown(outbox, "habits:list", [SERVED])).toMatchObject([
      { name: "책" },
      { _id: habitId, name: "달리기", rules: [{ rule: { kind: "weekly", times: 3 } }], spans: [{ from: TODAY }] },
    ]);
    const quarter = { habitId, from: "2026-10-01", to: "2026-12-31" };
    expect(shown(outbox, "habits:checksOf", undefined, quarter)).toEqual([TODAY]);

    const { log, send } = server();
    outbox.connect(send);
    await vi.runAllTimersAsync();
    expect(log[0]).toBe(`new 달리기 ${TODAY}`);
    expect(log.slice(1).sort()).toEqual([
      `change made {"rule":{"kind":"weekly","times":3}} ${TODAY}`,
      `check made ${TODAY} true`,
    ]);
    expect(outbox.idOf(habitId)).toBe("made");
  });

  it("takes what is of it along when it is given up", async () => {
    const outbox = await open();
    vi.spyOn(console, "error").mockImplementation(() => {});
    outbox.connect({ ...server().send, newHabit: () => Promise.reject(new Error("full")) });
    const habitId = outbox.makeHabit({ name: "달리기", icon: "activity", rule: { kind: "daily" } }, TODAY);
    outbox.checkHabit({ _id: habitId, name: "달리기" }, TODAY, true);
    await vi.advanceTimersByTimeAsync(RETRY_MS.reduce((total, ms) => total + ms, 100));
    outbox.drop(outbox.issues()[0].key);
    expect(outbox.hasUnsent()).toBe(false);
  });
});

describe("a 습관 changed offline", () => {
  it("is one edit for a day, and another for the next: from when a 횟수 counts depends on it", async () => {
    const outbox = await open();
    outbox.changeHabit(READ, { rule: { kind: "weekly", times: 2 } }, "2026-12-19");
    outbox.changeHabit(READ, { icon: "sun" }, "2026-12-19");
    outbox.changeHabit(READ, { name: "독서" }, "2026-12-20");
    const [habit] = shown(outbox, "habits:list", [SERVED]) as HabitValues[];
    expect(habit).toMatchObject({ name: "독서", icon: "sun" });
    expect(habit.rules.at(-1)).toEqual({ from: "2026-12-13", rule: { kind: "weekly", times: 2 } });

    const { log, send } = server();
    outbox.connect(send);
    await vi.runAllTimersAsync();
    expect(log).toEqual([
      'change h1 {"rule":{"kind":"weekly","times":2},"icon":"sun"} 2026-12-19',
      'change h1 {"name":"독서"} 2026-12-20',
    ]);
  });
});
