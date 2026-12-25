/**
 * The ⌘K palette (issue #48): what it lists for a query and where Enter
 * takes the 사용자. The backend read is tested in convex/search.test.ts;
 * here `convex/react` and the router are mocked boundaries.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftsWrapper } from "../../drafts/testing.tsx";
import { SearchPalette } from "../SearchPalette.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
}));

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
}));

const TAGGED = {
  notes: [
    { _id: "n-1", title: "제주", isDailyNote: false, updatedAt: 2, tags: ["여행/제주"] },
    { _id: "n-2", title: "짐", isDailyNote: false, updatedAt: 1, tags: ["여행", "목록"] },
  ],
  cut: false,
};

const RESULTS: Record<string, unknown> = {
  "": {
    notes: [{ _id: "n-recent", title: "어제 쓴 것", place: null, excerpt: null }],
    tasks: [],
  },
  보고: {
    notes: [
      { _id: "n-report", title: "주간 보고", place: "업무", excerpt: null },
      { _id: "n-body", title: "잡동사니", place: null, excerpt: "…다음 보고 때 낼 것" },
    ],
    tasks: [
      { _id: "t-in-note", title: "보고서 쓰기", status: "todo", noteId: "n-report", dueDate: "2026-12-20" },
      { _id: "t-alone", title: "보고 일정 잡기", status: "done", noteId: null, dueDate: null },
      {
        ...{ _id: "t-detail", title: "회의 준비", status: "todo", noteId: null, dueDate: null },
        excerpt: "…지난 보고 를 읽는다",
      },
    ],
  },
  "2026-12": {
    notes: [
      { _id: "n-day", title: "2026-12-14", place: "2026-12-14", excerpt: null },
      { _id: "n-named", title: "2026-12-14 회고", place: "2026-12-14", excerpt: null },
      { _id: "n-copy", title: "2026-12-14", place: null, excerpt: null },
    ],
    tasks: [],
  },
  단축: { notes: [], tasks: [] },
  없는말: { notes: [], tasks: [] },
  여행: { notes: [{ _id: "n-1", title: "여행 계획", place: null, excerpt: null }], tasks: [] },
  "#여행": { notes: [{ _id: "n-1", title: "여행 계획", place: null, excerpt: null }], tasks: [] },
};

const onOpenChange = vi.fn();
const onListShortcuts = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26) });
  vi.mocked(useQuery).mockImplementation(((ref: never, args: { query: string }) =>
    getFunctionName(ref) === "search:palette" ? RESULTS[args.query] : TAGGED) as never);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
});

const open = () =>
  render(<SearchPalette open={true} onOpenChange={onOpenChange} onListShortcuts={onListShortcuts} />, {
    wrapper: draftsWrapper(),
  });
const input = () => screen.getByRole("combobox", { name: "검색어" });
const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
const key = (k: string) => fireEvent.keyDown(input(), { key: k });

describe("SearchPalette", () => {
  it("offers the recent 노트 before anything is typed", () => {
    open();

    expect(screen.getByText("최근 노트")).toBeTruthy();
    expect(screen.getByRole("option", { name: /어제 쓴 것/u })).toBeTruthy();
  });

  it("lists 노트 and 태스크 under their own headings, the match highlighted", () => {
    open();
    type("보고");

    expect(screen.getByText("노트")).toBeTruthy();
    expect(screen.getByText("태스크")).toBeTruthy();
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "주간 보고",
      "잡동사니…다음 보고 때 낼 것",
      "보고서 쓰기2026-12-20",
      "보고 일정 잡기",
      "회의 준비…지난 보고 를 읽는다",
    ]);
    const marks = [...document.querySelectorAll("mark")].map((m) => m.textContent);
    expect(marks).toEqual(["보고", "보고", "보고", "보고", "보고"]);
  });

  it("names a 데일리 노트 by its day beside the date it is found by, and only while it is titled by it", () => {
    open();
    type("2026-12");

    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "12월 14일 월요일2026-12-14",
      "2026-12-14 회고2026-12-14",
      "2026-12-14",
    ]);
  });

  it("lists the shortcuts when asked for them", () => {
    open();
    expect(screen.getAllByRole("option").at(-1)!.textContent).toBe("단축키 보기");
    type("단축");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["단축키 보기"]);
    key("Enter");

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onListShortcuts).toHaveBeenCalledOnce();
  });

  it("opens the first 노트 on Enter and closes", () => {
    open();
    type("보고");
    key("Enter");

    expect(navigate).toHaveBeenCalledWith({ to: "/notes/$noteId", params: { noteId: "n-report" } });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("moves with the arrow keys and opens a 태스크 at its line in its 노트", () => {
    open();
    type("보고");
    key("ArrowDown");
    key("ArrowDown");
    key("Enter");

    expect(navigate).toHaveBeenCalledWith({
      to: "/notes/$noteId",
      params: { noteId: "n-report" },
      hash: "task-t-in-note",
    });
  });

  it("opens a 태스크 that is in no 노트 on its own page", () => {
    open();
    type("보고");
    key("ArrowUp");
    key("Enter");

    expect(navigate).toHaveBeenCalledWith({ to: "/tasks/$taskId", params: { taskId: "t-detail" } });
  });

  it("says so when nothing matches", () => {
    open();
    type("없는말");

    expect(screen.getByText("찾은 것이 없습니다")).toBeTruthy();
    expect(screen.queryAllByRole("option")).toEqual([]);
  });

  it("finds a 태그 after the 노트, or before them when a # is typed", () => {
    open();
    type("여행");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["여행 계획", "#여행", "#여행/제주"]);

    type("#여행");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["#여행", "#여행/제주", "여행 계획"]);
    key("ArrowDown");
    key("Enter");
    expect(navigate).toHaveBeenCalledWith({ to: "/tags", search: { tag: "여행/제주" } });
  });
});
