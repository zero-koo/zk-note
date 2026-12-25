/**
 * The 캘린더 월간 뷰 and the selected day on the client (issues #51, #81). `convex/react` and the router
 * are mocked; the range read is tested against convex-test in convex/calendar.test.ts.
 */

import { cleanup, fireEvent, render as renderBare, screen, waitFor, within } from "@testing-library/react";
import { useQuery } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { type ReactElement, type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftsWrapper, takingAll, testDrafts } from "~/components/drafts/testing.tsx";
import { CalendarPanelContext, RightPanelShownContext } from "~/components/layout/right-panel.ts";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { noop } from "~/lib/noop.ts";
import { PlatformProvider } from "~/lib/platform/index.tsx";
import { setViewportWidth } from "~/test-viewport.ts";
import { CalendarMonth } from "../CalendarMonth.tsx";
import { DayDetail } from "../DayDetail.tsx";
import type { DayMoves } from "../use-day-moves.ts";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: () => look,
}));

const look = vi.fn(async () => {});
const navigate = vi.fn();
let search: { d?: string } = {};
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useRouter: () => ({ history: { location: { href: "/calendar" } } }),
  useSearch: () => search,
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

const toggle = vi.fn();
const setDueDate = vi.fn();
vi.mock("~/components/drafts/use-task-edits", () => ({
  useTaskEdits: () => ({ toggle, make: createTask, setDueDate }),
}));

const openDaily = vi.fn();
const createTask = vi.fn();
let drafts: Drafts;
const render = (ui: ReactElement) => renderBare(ui, { wrapper: draftsWrapper(drafts) });

const STILL: DayMoves = {
  notice: null,
  dismiss: noop,
  move: noop,
  drag: { dragged: null, onPointerDown: undefined },
};

const BODY = JSON.stringify({
  type: "doc",
  content: [
    { type: "heading", content: [{ type: "text", text: "아침 정리" }] },
    { type: "paragraph", content: [{ type: "text", text: "리뷰부터 본다" }] },
    { type: "taskList", content: [{ type: "taskItem", attrs: { taskId: "t3" }, content: [{ type: "paragraph" }] }] },
  ],
});
const queries: Record<string, unknown> = {
  "calendar:range": {
    dailyNotes: [{ _id: "n-1213", date: "2026-12-13" }],
    tasks: [
      { _id: "t1", title: "지난 일", status: "todo", dueDate: "2026-12-12" },
      { _id: "t2", title: "끝낸 일", status: "done", dueDate: "2026-12-14" },
      { _id: "t3", title: "남은 일", status: "in_progress", dueDate: "2026-12-14", projectId: "p1" },
    ],
  },
  "projects:list": [{ _id: "p1", name: "이사" }],
  "tasks:list": [{ _id: "t3", number: 77 }],
  "tasks:lookup": [{ taskId: "t3", task: { _id: "t3", title: "남은 일", status: "in_progress" } }],
  "notes:getBody": { doc: BODY, version: 1 },
};

const googleOf = (trouble: string | null): Record<string, unknown> => ({
  "googleCalendar:status": {
    isAvailable: true,
    connection: { trouble, calendars: [{ _id: "c1", name: "팀", isPrimary: false, isShown: true }] },
  },
  "googleCalendar:page": {
    isCut: false,
    events: [
      {
        calendarId: "c1",
        title: "주간 회의",
        when: { kind: "times", from: new Date(2026, 11, 14, 10).getTime(), to: new Date(2026, 11, 14, 11, 30).getTime() },
        url: "https://www.google.com/calendar/event?eid=1",
      },
      { calendarId: "c1", title: "출장", when: { kind: "days", from: "2026-12-13", to: "2026-12-14" } },
    ],
  },
});
let google: Record<string, unknown> = {};

beforeEach(async () => {
  drafts = await testDrafts();
  drafts.outbox.connect(takingAll({ newDay: ({ date }) => openDaily({ date }) }));
  setViewportWidth(1024);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 14, 9));
  search = {};
  google = {};
  vi.mocked(useQuery).mockImplementation(((fn: FunctionReference<"query">, args: unknown) =>
    args === "skip" ? undefined : { ...queries, ...google }[getFunctionName(fn)]) as never);
});

afterEach(() => {
  drafts.outbox.close();
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const day = (label: RegExp) => screen.getByRole("button", { name: label });
const sheet = () => screen.queryByRole("dialog", { name: "선택한 날" });

describe("CalendarMonth", () => {
  it("asks for the six weeks shown and names the open 태스크, counting the closed", () => {
    render(<CalendarMonth />);

    expect(screen.getByRole("heading").textContent).toBe("2026년 12월");
    expect(vi.mocked(useQuery).mock.calls[0][1]).toEqual({ from: "2026-11-29", to: "2027-01-09" });
    expect(day(/^12월 13일/u).getAttribute("aria-label")).toBe("12월 13일 일요일, 데일리 노트 있음");
    expect(day(/^12월 14일/u).getAttribute("aria-label")).toBe("12월 14일 월요일, 오늘, 태스크 2개 중 1개 남음");
    expect(day(/^12월 12일/u).getAttribute("aria-label")).toContain("기한 지남");
    expect(day(/^12월 14일/u).textContent).toContain("남은 일");
    expect(day(/^12월 14일/u).textContent).toContain("닫힘 1");
    expect(day(/^12월 14일/u).textContent).not.toContain("끝낸 일");
  });

  it("selects the day clicked and stays on the 캘린더", () => {
    render(<CalendarMonth />);

    fireEvent.click(day(/^12월 20일/u), { detail: 1 });

    expect(navigate.mock.calls).toEqual([
      [{ to: "/calendar", search: { d: "2026-12-20" }, replace: true, resetScroll: false }],
    ]);
    expect(openDaily).not.toHaveBeenCalled();
  });

  it("opens the selected day's 데일리 노트 with Enter", async () => {
    search = { d: "2026-12-20" };
    openDaily.mockResolvedValue("n-1220");
    render(<CalendarMonth />);

    fireEvent.keyDown(day(/^12월 20일/u), { key: "Enter" });

    expect(openDaily).toHaveBeenCalledWith({ date: "2026-12-20" });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/notes/$noteId", params: { noteId: "n-1220" } }));
  });

  it("opens the day a double-click began on, though its first click turned the month", () => {
    openDaily.mockResolvedValue("n-0102");
    const { rerender } = render(<CalendarMonth />);

    fireEvent.click(day(/^1월 2일/u), { detail: 1 });
    search = { d: "2027-01-02" };
    rerender(<CalendarMonth />);
    fireEvent.click(day(/^2월 6일/u), { detail: 2 });

    expect(openDaily.mock.calls).toEqual([[{ date: "2027-01-02" }]]);
  });

  it("moves the selected day with arrows and the month with PageDown and the month buttons", () => {
    search = { d: "2026-12-31" };
    render(<CalendarMonth />);
    const grid = screen.getByRole("grid");

    fireEvent.keyDown(grid, { key: "ArrowRight" });
    fireEvent.keyDown(grid, { key: "ArrowUp" });
    fireEvent.keyDown(grid, { key: "PageDown" });
    fireEvent.click(screen.getByRole("button", { name: "이전 달" }));
    fireEvent.click(screen.getByRole("button", { name: "오늘" }));

    expect(navigate.mock.calls.map(([to]) => to.search.d)).toEqual([
      "2027-01-01",
      "2026-12-24",
      "2027-01-31",
      "2026-11-30",
      "2026-12-14",
    ]);
  });
});

function WithPanel(): ReactElement {
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  return (
    <RightPanelShownContext value={true}>
      <CalendarPanelContext value={panel}>
        <CalendarMonth />
        <aside ref={setPanel} />
      </CalendarPanelContext>
    </RightPanelShownContext>
  );
}

describe("the week", () => {
  afterEach(() => localStorage.clear());
  const choose = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const days = () => screen.getAllByRole("gridcell").length;

  it("shows seven days with every 태스크 named, and is still there when opened again", () => {
    const { unmount } = render(<CalendarMonth />);
    expect(days()).toBe(42);
    choose("주간");
    expect(screen.getByRole("heading").textContent).toBe("2026년 12월 13일 – 19일");
    expect(days()).toBe(7);
    expect(day(/^12월 14일/u).textContent).toMatch(/남은 일.*끝낸 일/u);
    unmount();

    render(<CalendarMonth />);
    expect(days()).toBe(7);
    choose("월간");
    expect(days()).toBe(42);
  });

  it("turns by the week", () => {
    search = { d: "2027-01-01" };
    render(<CalendarMonth />);
    choose("주간");
    choose("다음 주");
    fireEvent.keyDown(screen.getByRole("grid"), { key: "PageUp" });
    expect(navigate.mock.calls.map(([to]) => to.search.d)).toEqual(["2027-01-08", "2026-12-25"]);
  });

  it.each(["2026-12-31", "2027-01-01"])("in two months, reads one month for all of it with %s selected", (d) => {
    localStorage.setItem("zk-note.calendar.view", "week");
    search = { d };
    google = googleOf(null);
    render(<WithPanel />);
    const asked = vi.mocked(useQuery).mock.calls.flatMap(([, args]) => (args as { from?: string }).from ?? []);
    expect(new Set(asked)).toEqual(new Set(["2026-11-29"]));
    expect(look.mock.calls).toEqual([[{ from: "2026-11-29" }]]);
  });

  it("takes a view this version does not know for the month", () => {
    localStorage.setItem("zk-note.calendar.view", "year");
    render(<CalendarMonth />);
    expect(days()).toBe(42);
  });
});

describe("moving a 태스크 by its button", () => {
  const TASK = { _id: "t3", title: "남은 일", status: "in_progress", dueDate: "2026-12-14", projectId: "p1" };
  const moveTo = (to: string) => {
    fireEvent.click(screen.getByRole("button", { name: "남은 일 다른 날로 옮기기" }));
    const field = screen.getByLabelText<HTMLInputElement>("옮길 날");
    expect(field.value).toBe("2026-12-14");
    fireEvent.change(field, { target: { value: to } });
    fireEvent.submit(field.form!);
  };
  /** The calendar as it is once `dueDate` of the 태스크 is known. */
  const known = (dueDate: string) => {
    google = { "calendar:range": { dailyNotes: [], tasks: [{ ...TASK, dueDate }] } };
  };

  it("changes its 기한, and back", () => {
    const { rerender } = render(<WithPanel />);
    moveTo("2026-12-18");
    expect(setDueDate.mock.calls).toEqual([[TASK, "2026-12-18"]]);
    expect(screen.getByText(/기한을 12\.18 금요일로 옮겼습니다\./u)).toBeTruthy();

    known("2026-12-18");
    rerender(<WithPanel />);
    fireEvent.click(screen.getByRole("button", { name: /되돌리기/u }));
    expect(setDueDate).toHaveBeenLastCalledWith({ ...TASK, dueDate: "2026-12-18" }, "2026-12-14");
    expect(screen.getByText(/되돌렸습니다/u)).toBeTruthy();
  });

  it("does nothing on its own day", () => {
    render(<WithPanel />);
    moveTo("2026-12-14");
    expect(setDueDate).not.toHaveBeenCalled();
    expect(screen.queryByText(/옮겼습니다/u)).toBeNull();
  });

  it("leaves one changed again since where it is", () => {
    const { rerender } = render(<WithPanel />);
    moveTo("2026-12-18");
    known("2026-12-20");
    rerender(<WithPanel />);
    fireEvent.click(screen.getByRole("button", { name: /되돌리기/u }));
    expect(setDueDate).toHaveBeenCalledOnce();
    expect(screen.getByText(/그대로 두었습니다/u)).toBeTruthy();
  });

  it("brings one back from a day that is not on screen", () => {
    const { rerender } = render(<WithPanel />);
    moveTo("2027-05-01");
    google = { "calendar:range": { dailyNotes: [], tasks: [] } };
    rerender(<WithPanel />);
    fireEvent.click(screen.getByRole("button", { name: /되돌리기/u }));
    expect(setDueDate).toHaveBeenLastCalledWith({ ...TASK, dueDate: "2027-05-01" }, "2026-12-14");
  });
});

describe("the 구글 일정", () => {
  it("are named after the 태스크 of their days, and counted apart", () => {
    google = googleOf(null);
    render(<CalendarMonth />);

    expect(day(/^12월 14일/u).getAttribute("aria-label")).toBe(
      "12월 14일 월요일, 오늘, 태스크 2개 중 1개 남음, 구글 일정 2개",
    );
    expect(day(/^12월 14일/u).textContent).toMatch(/남은 일.*출장.*\+1개 더 · 닫힘 1/u);
    expect(day(/^12월 13일/u).textContent).toContain("출장");
    expect(day(/^12월 15일/u).getAttribute("aria-label")).toBe("12월 15일 화요일");
  });

  it("are listed apart from the 태스크 of the selected day, without a box to check", async () => {
    google = googleOf(null);
    render(
      <PlatformProvider>
        <DayDetail monthDay={search.d ?? "2026-12-14"} moves={STILL} />
      </PlatformProvider>,
    );

    const list = await screen.findByRole("list", { name: "구글 일정" });
    expect(within(list).queryByRole("checkbox")).toBeNull();
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["출장12월 13일 – 12월 14일 · 팀", "주간 회의10:00 – 11:30 · 팀"]);
    expect(within(list).getByRole("link", { name: "주간 회의" }).getAttribute("href")).toContain("google.com/calendar");
  });

  it("are asked for anew while they are looked at, and not once the connection is lost", () => {
    google = googleOf(null);
    const { unmount } = render(<CalendarMonth />);
    expect(look.mock.calls).toEqual([[{ from: "2026-11-29" }]]);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(look).toHaveBeenCalledTimes(2);
    unmount();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(look).toHaveBeenCalledTimes(2);

    google = googleOf("lost");
    render(<CalendarMonth />);
    expect(look).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/구글 캘린더의 연결이 풀렸습니다/u).textContent).toContain("다시 연결");
    expect(day(/^12월 13일/u).textContent).toContain("출장");
  });
});

describe("CalendarMonth at 760px and below", () => {
  beforeEach(() => setViewportWidth(760));

  it("shows the day pressed in a sheet, which pressing it again or Esc closes", async () => {
    render(<CalendarMonth />);
    expect(sheet()).toBeNull();

    fireEvent.click(day(/^12월 14일/u), { detail: 1 });
    expect(within(sheet()!).getByText("남은 일")).toBeTruthy();
    fireEvent.click(day(/^12월 14일/u), { detail: 1 });
    await waitFor(() => expect(sheet()).toBeNull());

    fireEvent.click(day(/^12월 14일/u), { detail: 1 });
    fireEvent.keyDown(sheet()!, { key: "Escape" });
    await waitFor(() => expect(sheet()).toBeNull());
  });

  const press = (target: Element) => {
    fireEvent.pointerDown(target, { pointerType: "mouse", button: 0 });
    fireEvent.mouseDown(target, { button: 0 });
    fireEvent.pointerUp(target, { pointerType: "mouse", button: 0 });
    fireEvent.mouseUp(target, { button: 0 });
    fireEvent.click(target, { detail: 1, button: 0 });
  };

  it("closes on a press outside, and only turns to another day pressed", async () => {
    const { rerender } = render(<CalendarMonth />);
    press(day(/^12월 14일/u));
    // The sheet starts listening for presses outside it a moment after it opens.
    await new Promise((r) => setTimeout(r, 50));

    const sameSheet = sheet();
    press(day(/^12월 12일/u));
    search = { d: "2026-12-12" };
    rerender(<CalendarMonth />);
    expect(sheet()).toBe(sameSheet);
    expect(within(sheet()!).getByText("지난 일")).toBeTruthy();

    press(day(/^12월 12일/u));
    await waitFor(() => expect(sheet()).toBeNull());

    press(day(/^12월 12일/u));
    await new Promise((r) => setTimeout(r, 50));
    press(screen.getByRole("heading", { level: 1 }));
    await waitFor(() => expect(sheet()).toBeNull());
  });
});

describe("CalendarMonth beside the right panel", () => {
  const month = (panelShown: boolean) => (
    <RightPanelShownContext value={panelShown}>
      <CalendarMonth />
    </RightPanelShownContext>
  );

  it("shows the day pressed in a sheet while the panel is collapsed, and keeps the arrows on the grid", async () => {
    render(month(false));

    fireEvent.click(day(/^12월 14일/u), { detail: 1 });
    expect(within(sheet()!).getByText("남은 일")).toBeTruthy();
    // The sheet moves the focus, when it does, a moment after it opens.
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });

    expect(navigate).toHaveBeenLastCalledWith({
      to: "/calendar",
      search: { d: "2026-12-15" },
      replace: true,
      resetScroll: false,
    });
  });

  it("scrolls the day pressed clear of the sheet", () => {
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });
    render(month(false));

    fireEvent.click(day(/^12월 14일/u), { detail: 1 });

    expect(scrolled).toEqual([day(/^12월 14일/u)]);
  });

  it("leaves the focus where the 사용자 moved it while the sheet closes", async () => {
    render(
      <>
        {month(false)}
        <input aria-label="검색어" />
      </>,
    );
    fireEvent.click(day(/^12월 14일/u), { detail: 1 });
    const field = screen.getByRole("textbox", { name: "검색어" });

    fireEvent.keyDown(sheet()!, { key: "Escape" });
    field.focus();
    await waitFor(() => expect(sheet()).toBeNull());
    await new Promise((r) => setTimeout(r, 50));

    expect(document.activeElement).toBe(field);
  });

  it("leaves the day to the panel while it is open", () => {
    render(month(true));

    fireEvent.click(day(/^12월 14일/u), { detail: 1 });

    expect(sheet()).toBeNull();
  });

  it("closes the sheet for good when the panel opens", () => {
    const { rerender } = render(month(false));
    fireEvent.click(day(/^12월 14일/u), { detail: 1 });

    rerender(month(true));
    expect(sheet()).toBeNull();
    rerender(month(false));
    expect(sheet()).toBeNull();
  });

  it("opens the day double-clicked though the sheet came under the second click", () => {
    openDaily.mockResolvedValue("n-1214");
    render(month(false));

    fireEvent.click(day(/^12월 14일/u), { detail: 1 });
    fireEvent.click(within(sheet()!).getByRole("checkbox", { name: "남은 일" }), { detail: 2 });

    expect(openDaily.mock.calls).toEqual([[{ date: "2026-12-14" }]]);
    expect(toggle).not.toHaveBeenCalled();
  });
});

describe("DayDetail", () => {
  it("previews the day's 데일리 노트 and opens it from the card", () => {
    search = { d: "2026-12-13" };
    render(<DayDetail monthDay={search.d ?? "2026-12-14"} moves={STILL} />);

    fireEvent.click(screen.getByRole("button", { name: "데일리 노트 아침 정리 리뷰부터 본다 남은 일" }));

    expect(navigate).toHaveBeenCalledWith({ to: "/notes/$noteId", params: { noteId: expect.any(String) } });
    expect(openDaily).not.toHaveBeenCalled();
    expect(screen.getByText("이날이 기한인 태스크가 없습니다")).toBeTruthy();
  });

  it("lists the day's 태스크, open ones first, and checks them", () => {
    render(<DayDetail monthDay={search.d ?? "2026-12-14"} moves={STILL} />);

    expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-label"))).toEqual(["남은 일", "끝낸 일"]);
    expect(screen.getByRole("link").textContent).toBe("#77");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["남은 일이사#77", "끝낸 일"]);
    expect(screen.getByRole("button", { name: "데일리 노트 만들기" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "남은 일" }));
    expect(toggle).toHaveBeenCalledWith(expect.objectContaining({ _id: "t3", status: "in_progress" }));
  });

  it("makes a 태스크 due on the selected day", () => {
    search = { d: "2026-12-21" };
    render(<DayDetail monthDay={search.d ?? "2026-12-14"} moves={STILL} />);
    const input = screen.getByRole<HTMLInputElement>("textbox", { name: "새 태스크 · 12월 21일 기한" });

    fireEvent.change(input, { target: { value: " 회의 안건 " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(createTask).toHaveBeenCalledWith({ title: "회의 안건", dueDate: "2026-12-21" });
    expect(input.value).toBe("");

    fireEvent.change(input, { target: { value: "12월 30일 회의" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(createTask).toHaveBeenLastCalledWith({ title: "회의", dueDate: "2026-12-30" });
  });
});
