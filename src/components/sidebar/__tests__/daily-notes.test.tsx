/**
 * 데일리 노트 on the client (issue #8): `/daily` opens today's 노트 by the
 * 사용자's local date, and the sidebar lists past days to open again.
 *
 * `convex/react` and the router are mocked; get-or-create and the
 * one-per-date rule are tested against convex-test in convex/dailyNotes.test.ts.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useConvex, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection.tsx";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { DailyPage } from "~/routes/daily.tsx";
import { LIST_LIMIT } from "../../../../convex/limits.ts";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing.tsx";
import { DailyNotes, RECENT_DAYS } from "../DailyNotes.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useConvex: vi.fn(),
}));

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
  Link: ({ to, params, children, ...rest }: { to: string; params?: { noteId: string }; children: React.ReactNode }) => (
    <a href={params ? `/notes/${params.noteId}` : to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useLocation: ({ select }: { select: (location: { pathname: string }) => unknown }) => select({ pathname: "/daily" }),
  useParams: () => ({ noteId: "n-1212" }),
}));

const openDaily = vi.fn();
let drafts: Drafts;
const showPage = () => render(<DailyPage />, { wrapper: draftsWrapper(drafts) });

beforeEach(async () => {
  vi.mocked(useQuery).mockReturnValue(undefined);
  drafts = await testDrafts();
  drafts.outbox.connect(takingAll({ newDay: ({ date }) => openDaily({ date }) }));
});

afterEach(() => {
  drafts.outbox.close();
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("DailyPage", () => {
  it("opens the 데일리 노트 for the local date and replaces /daily with it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 13, 23, 30));
    openDaily.mockResolvedValue("n-today");

    showPage();

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: "/notes/$noteId",
        params: { noteId: "n-today" },
        replace: true,
      }),
    );
    expect(openDaily).toHaveBeenCalledWith({ date: "2026-12-13" });
  });

  it("opens a 노트 already in the list without the server", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 13, 23, 30));
    serve(DAYS);
    openDaily.mockReturnValue(new Promise(() => {}));

    showPage();

    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(navigate.mock.calls[0][0].params).toEqual({ noteId: "n-1213" });
    expect(openDaily).not.toHaveBeenCalled();
  });

  it("opens one made on this device with the server out of reach", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 13, 23, 30) });
    vi.mocked(useConvex).mockReturnValue({
      connectionState: () => ({ isWebSocketConnected: false }),
      subscribeToConnectionState: () => () => {},
    } as never);
    openDaily.mockReturnValue(new Promise(() => {}));
    const Wrapper = draftsWrapper(drafts);

    render(
      <ConnectionProvider isConfirmed={false}>
        <Wrapper>
          <DailyPage />
        </Wrapper>
      </ConnectionProvider>,
    );
    expect(navigate).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));

    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(navigate.mock.calls[0][0].params.noteId).toMatch(/^local-/u);
    expect([...drafts.outbox.unsent().made.values()]).toMatchObject([{ kind: "newDay", date: "2026-12-13" }]);
  });
});

const DAYS = [
  { _id: "n-1214", date: "2026-12-14" },
  { _id: "n-1213", date: "2026-12-13" },
  { _id: "n-1212", date: "2026-12-12" },
  { _id: "n-1211", date: "2026-12-11" },
  { _id: "n-1210", date: "2026-12-10" },
  { _id: "n-1209", date: "2026-12-09" },
];

/** `dailyNotes.list` gives the days; `tasks.list` gives each day's 태스크. */
function serve(days: typeof DAYS, tasksByDate: Record<string, string[]> = {}) {
  vi.mocked(useQuery).mockImplementation(((ref: never, args?: { linkedDate?: string }) =>
    getFunctionName(ref) === "dailyNotes:list"
      ? days
      : (tasksByDate[args?.linkedDate ?? ""] ?? []).map((status) => ({ status }))) as never);
}

const dayLinks = () =>
  [...screen.getByRole("list", { name: "날짜별 데일리 노트" }).querySelectorAll("a")].map((a) => [
    a.textContent,
    a.getAttribute("href"),
  ]);

describe("DailyNotes", () => {
  it("lists the recent days by date and weekday, and marks the open one", () => {
    serve(DAYS.slice(1, 3));

    render(<DailyNotes />, { wrapper: draftsWrapper() });

    expect(dayLinks()).toEqual([
      ["12월 13일 일", "/notes/n-1213"],
      ["12월 12일 토", "/notes/n-1212"],
    ]);
    expect(screen.getByRole("link", { current: "page" }).textContent).toBe("12월 12일 토");
  });

  it("shows how many of a day's 태스크 are done, and nothing for a day without any", () => {
    serve(DAYS.slice(1, 3), { "2026-12-13": ["done", "todo", "in_progress"] });

    render(<DailyNotes />, { wrapper: draftsWrapper() });

    expect(screen.getByRole("link", { name: "12월 13일 일 태스크 3개 중 1개 완료" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "12월 12일 토" })).toBeTruthy();
    expect(screen.getByText("1/3")).toBeTruthy();
  });

  const inYear = (year: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(year, 11, 14));
  };
  /** `count` days up to the end of `year`, newest first, one a day. */
  const daysTo = (year: number, count: number) =>
    Array.from({ length: count }, (_, i) => {
      const date = new Date(Date.UTC(year, 11, 31 - i)).toISOString().slice(0, 10);
      return { _id: `n-${date}`, date };
    });

  it("shows the five most recent days, and folds the older ones by month", () => {
    inYear(2026);
    serve([...DAYS, { _id: "n-1130", date: "2026-11-30" }, { _id: "n-1101", date: "2026-11-01" }]);

    render(<DailyNotes />, { wrapper: draftsWrapper() });

    expect(dayLinks()).toHaveLength(RECENT_DAYS);
    expect(screen.getByRole("button", { name: "12월, 노트 1개", expanded: false })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "11월, 노트 2개", expanded: false }));
    expect(dayLinks().slice(RECENT_DAYS)).toEqual([
      ["11월 30일 월", "/notes/n-1130"],
      ["11월 1일 일", "/notes/n-1101"],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "11월", expanded: true }));
    expect(dayLinks()).toHaveLength(RECENT_DAYS);
  });

  it("folds the months of another year under it, and keeps what was opened", () => {
    inYear(2027);
    serve([{ _id: "n-0101", date: "2027-01-01" }, ...DAYS]);

    const { unmount } = render(<DailyNotes />, { wrapper: draftsWrapper() });
    expect(screen.queryByRole("button", { name: /12월/u })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "2026년, 노트 2개" }));
    fireEvent.click(screen.getByRole("button", { name: "2026년 12월, 노트 2개" }));
    unmount();
    render(<DailyNotes />, { wrapper: draftsWrapper() });

    expect(dayLinks().at(-1)).toEqual(["12월 9일 수", "/notes/n-1209"]);
  });

  it("marks the folded month or year the open 노트 is in", () => {
    inYear(2027);
    serve([...daysTo(2027, 5), ...DAYS]);

    render(<DailyNotes />, { wrapper: draftsWrapper() });

    const marked = () => [...document.querySelectorAll("[aria-current]")].map((el) => el.textContent);
    expect(marked()).toEqual(["2026년6"]);
    fireEvent.click(screen.getByRole("button", { name: /^2026년/u }));
    expect(marked()).toEqual(["12월6"]);
    fireEvent.click(screen.getByRole("button", { name: /^2026년 12월/u }));
    expect(marked()).toEqual(["12월 12일 토"]);
  });

  it("says there may be more, and where, once the list is full", () => {
    inYear(2026);
    serve(daysTo(2026, LIST_LIMIT - 1));
    const { rerender } = render(<DailyNotes />, { wrapper: draftsWrapper() });
    expect(screen.queryByRole("link", { name: /캘린더/u })).toBeNull();

    serve(daysTo(2026, LIST_LIMIT));
    rerender(<DailyNotes />);

    expect(screen.getByRole("link", { name: /캘린더/u }).getAttribute("href")).toBe("/calendar");
    // 200 days back from 12월 31일 is 6월 15일.
    expect(screen.getByRole("button", { name: "6월, 노트 16개 이상" }).textContent).toBe("6월16+");
    expect(screen.getByRole("button", { name: "7월, 노트 31개" })).toBeTruthy();
  });

  it("links back to today", () => {
    serve([]);

    render(<DailyNotes />, { wrapper: draftsWrapper() });

    expect(screen.getByRole("link", { name: "오늘의 데일리 노트 열기" }).getAttribute("href")).toBe("/daily");
  });
});
