/** What the open app does for the 마감 알림: the desktop app tells by its own clock, and a browser keeps the server told of itself (ADR-0048). */
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { useConvex } from "convex/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConnection } from "~/lib/connection.tsx";
import { keepDueReminder, readDueReminder, timeZoneHere } from "~/lib/due-reminder.ts";
import { localDate } from "~/lib/local-date.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import { useQuery } from "~/lib/query-cache.tsx";
import { setAlarm } from "../../../../convex/dueReminder.ts";
import { draftsWrapper } from "../../drafts/testing.tsx";
import { KeepDueReminder } from "../KeepDueReminder.tsx";
import { useReminderSwitch } from "../use-reminder-switch.ts";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("convex/react", async (importOriginal) => ({ ...(await importOriginal<object>()), useConvex: vi.fn() }));
vi.mock("~/lib/platform", () => ({ usePlatform: vi.fn() }));
vi.mock("~/lib/query-cache", async (importOriginal) => ({ ...(await importOriginal<object>()), useQuery: vi.fn() }));
vi.mock("~/lib/connection", async (importOriginal) => ({ ...(await importOriginal<object>()), useConnection: vi.fn() }));

const ON_SERVER = { title: "오늘 마감 1개", body: "서버의 태스크" };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const show = vi.fn();
const query = vi.fn();
const onOpened = vi.fn((_listener: (taskId?: string) => void) => () => {});
const connect = (isReachable: boolean) =>
  vi.mocked(useConnection).mockReturnValue({ isReachable, isConfirmed: isReachable, isOffline: !isReachable });

/** On the 사용자's own clock. */
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const wakeAt = async (time: Date) => {
  vi.setSystemTime(time);
  await pass(15_000);
};
const turnOn = (time = "09:00", showsTitles = true) =>
  keepDueReminder({ ...setAlarm({ time, timeZone: timeZoneHere() }, Date.now()), userId: "user", showsTitles });
const open = () => render(<KeepDueReminder />, { wrapper: draftsWrapper() });

beforeEach(() => {
  vi.useFakeTimers({ now: at(10, 8) });
  localStorage.clear();
  for (const mock of [show, query, navigate]) {
    mock.mockReset();
  }
  show.mockResolvedValue(undefined);
  query.mockResolvedValue(ON_SERVER);
  vi.mocked(useConvex).mockReturnValue({ query } as never);
  vi.mocked(useQuery).mockReturnValue([]);
  vi.mocked(usePlatform).mockReturnValue({ notices: { by: "app", show, onOpened } } as never);
  connect(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("tells once at the time that was set, of what the server says is due that day", async () => {
  turnOn();
  open();
  await pass(59 * MINUTE);
  expect(show).not.toHaveBeenCalled();
  await pass(2 * MINUTE);
  expect(show.mock.calls).toEqual([[ON_SERVER]]);
  expect(query.mock.calls.map(([, args]) => args)).toEqual([{ day: localDate(at(10, 9)), showsTitles: true }]);
  await pass(10 * HOUR);
  expect(show).toHaveBeenCalledTimes(1);
  await wakeAt(at(11, 9, 1));
  expect(show).toHaveBeenCalledTimes(2);
});

it("tells nobody who has not turned it on, nor another 사용자 of this device", async () => {
  keepDueReminder({
    ...setAlarm({ time: "09:00", timeZone: timeZoneHere() }, Date.now()),
    userId: "other",
    showsTitles: true,
  });
  open();
  await pass(2 * HOUR);
  expect(show).not.toHaveBeenCalled();
});

it("does not tell when nothing is due, nor asks again that day", async () => {
  query.mockResolvedValue(null);
  turnOn();
  open();
  await pass(5 * HOUR);
  expect(show).not.toHaveBeenCalled();
  expect(query).toHaveBeenCalledTimes(1);
});

it("tells late the same day on a computer that slept, and not of a day that is over", async () => {
  turnOn();
  open();
  await wakeAt(at(10, 14));
  expect(show).toHaveBeenCalledTimes(1);
  await wakeAt(at(12, 7));
  expect(show).toHaveBeenCalledTimes(1);
  await wakeAt(at(12, 9, 1));
  expect(show).toHaveBeenCalledTimes(2);
});

it("does not tell twice for being started again", async () => {
  turnOn();
  open();
  await wakeAt(at(10, 9, 1));
  cleanup();
  open();
  await pass(HOUR);
  expect(show).toHaveBeenCalledTimes(1);
});

it("waits a minute for the server, then tells what this device has", async () => {
  const day = localDate(at(10, 9));
  connect(false);
  vi.mocked(useQuery).mockReturnValue([
    { title: "열린 것", dueDate: day, status: "todo" },
    { title: "닫힌 것", dueDate: day, status: "done" },
  ]);
  turnOn("09:00", false);
  open();
  await wakeAt(at(10, 9, 1));
  await pass(30_000);
  expect(show).not.toHaveBeenCalled();
  await pass(45_000);
  expect(show.mock.calls).toEqual([[{ title: "오늘 마감 1개", body: "" }]]);
});

it("does not tell when it is turned off while the server is asked", async () => {
  let answer = (_notice: object) => {};
  query.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  turnOn();
  open();
  await wakeAt(at(10, 9, 1));
  localStorage.clear();
  answer(ON_SERVER);
  await pass(MINUTE);
  expect(show).not.toHaveBeenCalled();
});

it("goes by the time zone the computer has moved to", async () => {
  const there = timeZoneHere() === "Pacific/Kiritimati" ? "UTC" : "Pacific/Kiritimati";
  keepDueReminder({ ...setAlarm({ time: "09:00", timeZone: there }, Date.now()), userId: "user", showsTitles: true });
  open();
  await pass(15_000);
  expect(readDueReminder("user")).toMatchObject({ timeZone: timeZoneHere(), nextAt: at(10, 9).getTime() });
  await pass(HOUR);
  expect(show).toHaveBeenCalledTimes(1);
});

it("still tells of today when it wakes in another time zone after the time there", async () => {
  // An hour ahead or behind, where it is no other day.
  const there = timeZoneHere() === "Asia/Tokyo" ? "Asia/Seoul" : "Asia/Tokyo";
  const alarm = setAlarm({ time: "09:00", timeZone: timeZoneHere() }, Date.now());
  keepDueReminder({ ...alarm, timeZone: there, userId: "user", showsTitles: true });
  open();
  await wakeAt(at(10, 10));
  expect(show).toHaveBeenCalledTimes(1);
  expect(readDueReminder("user")).toMatchObject({ timeZone: timeZoneHere(), nextAt: at(11, 9).getTime() });
});

it("opens the 태스크 a pressed notice told of", () => {
  open();
  onOpened.mock.calls.at(-1)![0]();
  expect(navigate).toHaveBeenCalledWith({ to: "/tasks", search: { due: "byToday" } });
});

it("opens the one 태스크 a pressed notice told of", () => {
  open();
  onOpened.mock.calls.at(-1)![0]("k57");
  expect(navigate).toHaveBeenCalledWith({ to: "/tasks/$taskId", params: { taskId: "k57" } });
});

/** ADR-0055, zk-note#187. The 마감 알림 is out of the way at 23:00. */
describe("at a 시각", () => {
  const AT_THREE = { title: "15:00 마감 1개", body: "서버의 태스크", tag: "due-202612101500", taskId: "k57" };
  const TODAY = localDate(at(10, 9));
  const timed = (dueTime: string, more: object = {}) => ({
    ...{ _id: dueTime, title: `${dueTime} 것`, dueDate: TODAY, dueTime, status: "todo" },
    ...more,
  });
  const has = (...tasks: object[]) => vi.mocked(useQuery).mockReturnValue(tasks);
  const asked = () => query.mock.calls.map(([, args]) => args);

  beforeEach(() => {
    query.mockResolvedValue(AT_THREE);
    turnOn("23:00");
  });

  it("tells once at the time, of what the server says is due then", async () => {
    has(timed("15:00"));
    open();
    await wakeAt(at(10, 14, 59));
    expect(query).not.toHaveBeenCalled();
    await pass(MINUTE);
    expect(show.mock.calls).toEqual([[AT_THREE]]);
    expect(asked()).toEqual([{ wall: `${TODAY}T15:00`, showsTitles: true }]);
    await pass(5 * HOUR);
    cleanup();
    open();
    await pass(HOUR);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("tells late of each time a computer slept through, but not once their day is over", async () => {
    has(timed("15:00"), timed("16:00"), timed("16:00"), timed("20:00", { status: "done" }));
    open();
    await pass(MINUTE);
    await wakeAt(at(10, 21));
    await pass(MINUTE);
    expect(asked().map(({ wall }) => wall)).toEqual([`${TODAY}T15:00`, `${TODAY}T16:00`]);
    has(timed("22:00"));
    cleanup();
    vi.setSystemTime(at(11, 8));
    open();
    await pass(HOUR);
    expect(asked().filter(({ wall }) => wall?.endsWith("22:00"))).toEqual([]);
  });

  it("tells of one made elsewhere while it slept, though the list comes after it wakes", async () => {
    has();
    open();
    await pass(5 * MINUTE);
    await wakeAt(at(10, 16));
    has(timed("15:00"));
    cleanup();
    open();
    await pass(MINUTE);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("does not tell of one given a time gone by, now or once started again", async () => {
    has();
    open();
    await wakeAt(at(10, 16));
    await pass(5 * MINUTE);
    has(timed("15:00"));
    cleanup();
    open();
    await pass(HOUR);
    expect(query).not.toHaveBeenCalled();
  });

  it("says nothing of one the server has closed by then", async () => {
    query.mockResolvedValue(null);
    has(timed("15:00"));
    open();
    await pass(0);
    await wakeAt(at(10, 15));
    await pass(HOUR);
    expect(show).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("tells what this device has a minute after the server does not answer", async () => {
    connect(false);
    keepDueReminder({ ...readDueReminder("user")!, showsTitles: false });
    has(timed("15:00"), timed("15:00", { status: "done" }), timed("18:00"));
    open();
    await pass(0);
    await wakeAt(at(10, 15));
    expect(show).not.toHaveBeenCalled();
    await pass(75_000);
    expect(show.mock.calls).toEqual([[{ title: "15:00 마감 1개", body: "", tag: "due-202612101500", taskId: "15:00" }]]);
  });

  it("does not lose one that is due as its settings are changed", async () => {
    vi.mocked(usePlatform).mockReturnValue({
      notices: { by: "app", show, onOpened, ask: async () => "granted" },
    } as never);
    vi.setSystemTime(at(10, 14, 59));
    const { result } = renderHook(() => useReminderSwitch(usePlatform().notices!), { wrapper: draftsWrapper() });
    await act(() => result.current.turnOn({ time: "22:30", showsTitles: true }));
    vi.setSystemTime(at(10, 15));
    await act(() => result.current.turnOn({ time: "22:00", showsTitles: true }));
    has(timed("15:00"));
    open();
    await pass(MINUTE);
    expect(show.mock.calls).toEqual([[AT_THREE]]);
  });

  it("tells of none that came before it was turned on", async () => {
    has(timed("07:00"));
    open();
    await pass(HOUR);
    expect(query).not.toHaveBeenCalled();
  });
});

describe("in a browser", () => {
  const TARGET = { endpoint: "https://push.example/1", p256dh: "p", auth: "a" };
  const mutation = vi.fn();
  let permission: string;
  let isSubscribed: boolean;
  const sent = () => mutation.mock.calls.map(([, args]) => args);
  const comeBack = () => act(async () => void globalThis.dispatchEvent(new Event("focus")));

  beforeEach(() => {
    permission = "granted";
    isSubscribed = true;
    mutation.mockReset().mockResolvedValue(at(11, 9).getTime());
    query.mockResolvedValue("key");
    vi.mocked(useConvex).mockReturnValue({ query, mutation } as never);
    const notices = {
      ...{ by: "server", onOpened, permission: async () => permission, isSubscribed: async () => isSubscribed },
      subscribe: async () => {
        isSubscribed = true;
        return TARGET;
      },
    };
    vi.mocked(usePlatform).mockReturnValue({ notices } as never);
  });

  it("tells the server of itself as it opens, for a login or a key that is new", async () => {
    turnOn("07:30", false);
    await act(async () => void open());
    expect(sent()).toEqual([{ ...TARGET, time: "07:30", timeZone: timeZoneHere(), showsTitles: false }]);
    await comeBack();
    expect(sent()).toHaveLength(1);
  });

  it("does so again once notices, blocked for a while, are allowed", async () => {
    turnOn();
    await act(async () => void open());
    [permission, isSubscribed] = ["denied", false];
    await comeBack();
    expect(sent()).toHaveLength(1);
    permission = "granted";
    await comeBack();
    expect(sent()).toHaveLength(2);
  });

  it("does so again in another time zone", async () => {
    turnOn();
    await act(async () => void open());
    keepDueReminder({ ...readDueReminder("user")!, timeZone: "Pacific/Kiritimati" });
    await comeBack();
    expect(sent().at(-1)).toMatchObject({ timeZone: timeZoneHere() });
    expect(sent()).toHaveLength(2);
  });

  it("does nothing before the server has taken the login, nor for one that is off", async () => {
    await act(async () => void open());
    cleanup();
    turnOn();
    connect(false);
    await act(async () => void open());
    expect(mutation).not.toHaveBeenCalled();
  });
});
