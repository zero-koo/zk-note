/**
 * 데일리 노트 on the client (issue #8): `/daily` opens today's 노트 by the
 * 사용자's local date, and the sidebar lists past days to open again.
 *
 * `convex/react` and the router are mocked; get-or-create and the
 * one-per-date rule are tested against convex-test in convex/dailyNotes.test.ts.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import React from "react";
import { useConvex, useQuery } from "convex/react";
import { DailyNotes, RECENT_DAYS } from "../DailyNotes";
import { DailyPage } from "~/routes/daily";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection";
import type { Drafts } from "~/lib/drafts/drafts";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing";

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
    const Drafts = draftsWrapper(drafts);

    render(
      <ConnectionProvider isConfirmed={false}>
        <Drafts>
          <DailyPage />
        </Drafts>
      </ConnectionProvider>,
    );
    expect(navigate).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));

    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(navigate.mock.calls[0][0].params.noteId).toMatch(/^local-/);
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

    render(<DailyNotes />);

    expect(dayLinks()).toEqual([
      ["12월 13일 일", "/notes/n-1213"],
      ["12월 12일 토", "/notes/n-1212"],
    ]);
    expect(screen.getByRole("link", { current: "page" }).textContent).toBe("12월 12일 토");
  });

  it("shows how many of a day's 태스크 are done, and nothing for a day without any", () => {
    serve(DAYS.slice(1, 3), { "2026-12-13": ["done", "todo", "in_progress"] });

    render(<DailyNotes />);

    expect(screen.getByRole("link", { name: "12월 13일 일 태스크 3개 중 1개 완료" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "12월 12일 토" })).toBeTruthy();
    expect(screen.getByText("1/3")).toBeTruthy();
  });

  it("shows the five most recent days and reaches the older ones on request", () => {
    serve(DAYS);

    render(<DailyNotes />);

    expect(dayLinks()).toHaveLength(RECENT_DAYS);
    fireEvent.click(screen.getByRole("button", { name: "지난 날 모두 보기 (6)" }));
    expect(dayLinks().at(-1)).toEqual(["12월 9일 수", "/notes/n-1209"]);
  });

  it("links back to today", () => {
    serve([]);

    render(<DailyNotes />);

    expect(screen.getByRole("link", { name: "오늘의 데일리 노트 열기" }).getAttribute("href")).toBe("/daily");
  });
});
