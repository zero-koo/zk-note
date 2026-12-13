/**
 * 데일리 노트 on the client (issue #8): `/daily` opens today's 노트 by the
 * 사용자's local date, and the sidebar lists past days to open again.
 *
 * `convex/react` and the router are mocked; get-or-create and the
 * one-per-date rule are tested against convex-test in convex/dailyNotes.test.ts.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import React from "react";
import { useMutation, useQuery } from "convex/react";
import { DailyNotes } from "../DailyNotes";
import { DailyPage } from "~/routes/daily";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params?: { noteId: string };
    children: React.ReactNode;
  }) => (
    <a href={params ? `/notes/${params.noteId}` : to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useParams: () => ({ noteId: "n-1212" }),
}));

const openDaily = vi.fn();

beforeEach(() => {
  vi.mocked(useMutation).mockReturnValue(openDaily as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("DailyPage", () => {
  it("opens the 데일리 노트 for the local date and replaces /daily with it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 13, 23, 30));
    openDaily.mockResolvedValue("n-today");

    render(<DailyPage />);

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: "/notes/$noteId",
        params: { noteId: "n-today" },
        replace: true,
      }),
    );
    expect(openDaily).toHaveBeenCalledWith({ date: "2026-12-13" });
  });

  it("says so when the 노트 cannot be opened", async () => {
    openDaily.mockRejectedValue(new Error("offline"));

    render(<DailyPage />);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "열지 못했습니다",
    );
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("DailyNotes", () => {
  it("lists each day's 노트 as a link and marks the open one", () => {
    vi.mocked(useQuery).mockReturnValue([
      { _id: "n-1213", date: "2026-12-13" },
      { _id: "n-1212", date: "2026-12-12" },
    ]);

    render(<DailyNotes />);

    const links = screen
      .getByRole("list", { name: "날짜별 데일리 노트" })
      .querySelectorAll("a");
    expect([...links].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["2026-12-13", "/notes/n-1213"],
      ["2026-12-12", "/notes/n-1212"],
    ]);
    expect(screen.getByRole("link", { current: "page" }).textContent).toBe("2026-12-12");
  });

  it("links back to today", () => {
    vi.mocked(useQuery).mockReturnValue([]);

    render(<DailyNotes />);

    expect(screen.getByRole("link", { name: "오늘" }).getAttribute("href")).toBe("/daily");
  });
});
