/**
 * The 캘린더 월간 뷰 on the client (issue #51). `convex/react` and the router
 * are mocked; the range read is tested against convex-test in convex/calendar.test.ts.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { useMutation, useQuery } from "convex/react";
import { CalendarMonth } from "../CalendarMonth";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

const navigate = vi.fn();
let search: { d?: string } = {};
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useSearch: () => search,
}));

const openDaily = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 14, 9));
  search = {};
  vi.mocked(useMutation).mockReturnValue(openDaily as never);
  vi.mocked(useQuery).mockReturnValue({
    dailyNotes: [{ _id: "n-1213", date: "2026-12-13" }],
    tasks: [
      { _id: "t1", title: "지난 일", status: "todo", dueDate: "2026-12-12" },
      { _id: "t2", title: "끝낸 일", status: "done", dueDate: "2026-12-14" },
      { _id: "t3", title: "남은 일", status: "in_progress", dueDate: "2026-12-14" },
    ],
  } as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const day = (label: RegExp) => screen.getByRole("button", { name: label });

describe("CalendarMonth", () => {
  it("asks for the six weeks shown and marks 데일리 노트, due counts, today and overdue days", () => {
    render(<CalendarMonth />);

    expect(screen.getByRole("heading").textContent).toBe("2026년 12월");
    expect(vi.mocked(useQuery).mock.calls[0][1]).toEqual({ from: "2026-11-29", to: "2027-01-09" });
    expect(day(/^12월 13일/).getAttribute("aria-label")).toBe("12월 13일 일요일, 데일리 노트 있음");
    expect(day(/^12월 14일/).getAttribute("aria-label")).toBe(
      "12월 14일 월요일, 오늘, 태스크 2개 중 1개 남음",
    );
    expect(day(/^12월 12일/).getAttribute("aria-label")).toContain("기한 지남");
    expect(day(/^12월 14일/).textContent).toContain("1/2");
  });

  it("opens the 데일리 노트 of the day clicked", async () => {
    openDaily.mockResolvedValue("n-1220");
    render(<CalendarMonth />);

    fireEvent.click(day(/^12월 20일/));

    expect(openDaily).toHaveBeenCalledWith({ date: "2026-12-20" });
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({ to: "/notes/$noteId", params: { noteId: "n-1220" } }),
    );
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
