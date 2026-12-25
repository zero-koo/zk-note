/** Turning the 마감 알림 of this device on and off, and why it cannot be (ADR-0048). */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useConvex } from "convex/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readDueReminder, timeZoneHere } from "~/lib/due-reminder.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import type { NoticePermission } from "~/lib/platform/types.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { draftsWrapper } from "../../drafts/testing.tsx";
import { ReminderSettings } from "../ReminderSettings.tsx";

vi.mock("convex/react", async (importOriginal) => ({ ...(await importOriginal<object>()), useConvex: vi.fn() }));
vi.mock("~/lib/platform", () => ({ usePlatform: vi.fn() }));
vi.mock("~/lib/query-cache", async (importOriginal) => ({ ...(await importOriginal<object>()), useQueryResult: vi.fn() }));

const TARGET = { endpoint: "https://push.example/1", p256dh: "p", auth: "a" };
let permission: NoticePermission;
let answer: NoticePermission;
const query = vi.fn();
const mutation = vi.fn();
const subscribe = vi.fn();
const unsubscribe = vi.fn();
const asked = {
  permission: async () => permission,
  ask: async () => {
    permission = answer;
    return permission;
  },
  onOpened: () => () => {},
};

function onPlatform(by: "server" | "app" | null) {
  const notices = by && { ...asked, by, ...(by === "server" && { subscribe, unsubscribe }) };
  vi.mocked(usePlatform).mockReturnValue({ notices } as never);
}
const withKey = (value: string | null) => {
  query.mockResolvedValue(value);
  vi.mocked(useQueryResult).mockReturnValue({ value, isFromDevice: false } as never);
};
const open = () => act(async () => void render(<ReminderSettings />, { wrapper: draftsWrapper() }));
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const isPressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true";
const sent = () => mutation.mock.calls.map(([, args]) => args);

beforeEach(() => {
  localStorage.clear();
  permission = "notAsked";
  answer = "granted";
  for (const mock of [query, mutation, subscribe, unsubscribe]) {
    mock.mockReset();
  }
  mutation.mockResolvedValue(Date.now() + 1000);
  subscribe.mockResolvedValue(TARGET);
  unsubscribe.mockResolvedValue(TARGET.endpoint);
  vi.mocked(useConvex).mockReturnValue({ query, mutation } as never);
  onPlatform("server");
  withKey("key");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("is off at first, and turned on asks and tells the server when, at nine", async () => {
  await open();
  expect(isPressed("끔")).toBe(true);
  expect(screen.queryByLabelText("시각")).toBeNull();
  await press("켬");
  expect(isPressed("켬")).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(subscribe).toHaveBeenCalledWith("key");
  expect(sent()).toEqual([{ ...TARGET, time: "09:00", timeZone: timeZoneHere(), showsTitles: true }]);
  expect(readDueReminder("user")).toMatchObject({ time: "09:00", showsTitles: true });
});

it("takes a new time once the typing stops, and only the last of what was typed", async () => {
  await open();
  await press("켬");
  vi.useFakeTimers();
  for (const value of ["01:00", "10:00", "10:30"]) {
    fireEvent.change(screen.getByLabelText("시각"), { target: { value } });
  }
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(sent().map(({ time }) => time)).toEqual(["09:00", "10:30"]);
  expect(readDueReminder("user")?.time).toBe("10:30");
});

it("shows the time in force again when a new one could not be set", async () => {
  await open();
  await press("켬");
  mutation.mockRejectedValue(new Error("no"));
  vi.spyOn(console, "error").mockImplementationOnce(() => {});
  const field = screen.getByLabelText<HTMLInputElement>("시각");
  fireEvent.change(field, { target: { value: "10:30" } });
  await act(async () => void fireEvent.blur(field));
  expect(screen.getByRole("alert").textContent).toContain("켜지 못했습니다");
  expect(field.value).toBe("09:00");
});

it("can leave the titles out", async () => {
  await open();
  await press("켬");
  await press("개수만");
  expect(sent().at(-1)).toMatchObject({ time: "09:00", showsTitles: false });
  expect(isPressed("개수만")).toBe(true);
});

it("turned off, has the browser and the server forget it", async () => {
  await open();
  await press("켬");
  await press("끔");
  expect(unsubscribe).toHaveBeenCalled();
  expect(sent().at(-1)).toEqual({ endpoint: TARGET.endpoint });
  expect(readDueReminder("user")).toBeNull();
  expect(isPressed("끔")).toBe(true);
});

it.each([
  ["denied", "막고 있습니다"],
  ["notAsked", "허용하지 않아"],
] as const)("stays off and says why when the answer is %s", async (given, why) => {
  answer = given;
  await open();
  await press("켬");
  expect(screen.getByRole("alert").textContent).toContain(why);
  expect(isPressed("끔")).toBe(true);
  expect(mutation).not.toHaveBeenCalled();
});

it.each([
  ["unsupported", "지원하지 않습니다"],
  ["notInstalled", "홈 화면에 추가"],
] as const)("says why where it is %s, with nothing to press", async (now, why) => {
  permission = now;
  await open();
  expect(screen.getByText(why, { exact: false, selector: "p" })).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "켬" }).disabled).toBe(true);
});

it("says it cannot be used yet on a server without a key", async () => {
  withKey(null);
  await open();
  expect(screen.getByText(/아직 쓸 수 없습니다/u)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "켬" }).disabled).toBe(true);
});

it("says so when it is on and the browser has blocked it since", async () => {
  await open();
  await press("켬");
  permission = "denied";
  await act(async () => void globalThis.dispatchEvent(new Event("focus")));
  expect(screen.getByRole("alert").textContent).toContain("막고 있습니다");
  expect(isPressed("켬")).toBe(true);
  permission = "granted";
  await press("켬");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(sent()).toHaveLength(2);
});

it("cannot be pressed while the server is out of reach, and says why", async () => {
  vi.mocked(useQueryResult).mockReturnValue({ value: "key", isFromDevice: true } as never);
  await open();
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "켬" });
  expect(button.disabled).toBe(true);
  expect(button.title).toBe("연결되면 할 수 있습니다");
});

it("in the desktop app needs no key and tells no server", async () => {
  onPlatform("app");
  withKey(null);
  await open();
  await press("켬");
  expect(readDueReminder("user")).toMatchObject({ time: "09:00" });
  expect(query).not.toHaveBeenCalled();
  expect(mutation).not.toHaveBeenCalled();
});

it("says so in a desktop app that has no notices", async () => {
  onPlatform(null);
  await open();
  expect(screen.getByText(/이 데스크톱 앱은 알림을 지원하지 않습니다/u)).toBeTruthy();
});
