/**
 * The 휴지통 (ADR-0017): deleted 태스크, each with the days left before it
 * is purged, and a 복원 that brings it back.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { TrashList } from "../TrashList";
import { daysLeft } from "../../trash/days-left";
import { mutationOf } from "~/test-mutation";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 21, 10).getTime();

const restore = vi.fn();
let trashed: { _id: string; title: string; status: string; deletedAt: number; purgeAt: number }[] | undefined;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  restore.mockResolvedValue(null);
  vi.mocked(useMutation).mockImplementation(((ref: never) =>
    mutationOf(getFunctionName(ref) === "tasks:restore" ? restore : vi.fn())) as never);
  vi.mocked(useQuery).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "tasks:trashed" ? trashed : undefined) as never);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("<TrashList />", () => {
  it("lists each deleted 태스크 with the days left before it is gone", () => {
    trashed = [
      { _id: "t1", title: "어제 지운", status: "done", deletedAt: NOW - DAY, purgeAt: NOW + 29 * DAY },
      { _id: "t2", title: "곧 사라질", status: "todo", deletedAt: NOW - 30 * DAY, purgeAt: NOW - 1 },
    ];
    render(<TrashList />);

    const rows = within(screen.getByRole("list", { name: "휴지통" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual(["어제 지운29일 뒤 완전 삭제복원", "곧 사라질곧 완전 삭제복원"]);
  });

  it("brings a 태스크 back with 복원", () => {
    trashed = [{ _id: "t1", title: "어제 지운", status: "todo", deletedAt: NOW - DAY, purgeAt: NOW + 29 * DAY }];
    render(<TrashList />);

    fireEvent.click(screen.getByRole("button", { name: "어제 지운 복원" }));

    expect(restore).toHaveBeenCalledWith({ taskId: "t1" });
  });

  it("brings the 노트's checkboxes back at once on 복원", () => {
    let update: ((store: unknown, args: { taskId: string }) => void) | undefined;
    vi.mocked(useMutation).mockImplementation((() =>
      Object.assign(restore, {
        withOptimisticUpdate: (fn: typeof update) => {
          update = fn;
          return restore;
        },
      })) as never);
    trashed = [{ _id: "t1", title: "어제 지운", status: "todo", deletedAt: NOW - DAY, purgeAt: NOW + 29 * DAY }];
    render(<TrashList />);
    const cached = new Map<string, unknown>([
      ["tasks:trashed", trashed],
      ["tasks:lookup", [{ taskId: "t1", task: { _id: "t1", title: "어제 지운", status: "todo", deleted: true } }]],
    ]);
    const store = {
      getQuery: (ref: never) => cached.get(getFunctionName(ref)),
      getAllQueries: (ref: never) => [{ args: {}, value: cached.get(getFunctionName(ref)) }],
      setQuery: (ref: never, _args: unknown, value: unknown) => cached.set(getFunctionName(ref), value),
    };

    update!(store, { taskId: "t1" });

    expect(cached.get("tasks:trashed")).toEqual([]);
    expect(cached.get("tasks:lookup")).toEqual([
      { taskId: "t1", task: { _id: "t1", title: "어제 지운", status: "todo", deleted: false } },
    ]);
  });

  it("says when the 휴지통 is empty", () => {
    trashed = [];
    render(<TrashList />);

    expect(screen.getByText("휴지통이 비어 있습니다.")).toBeTruthy();
  });
});

describe("daysLeft", () => {
  it("rounds a part of a day up, and stops at zero", () => {
    expect(daysLeft(NOW + DAY + 1, NOW)).toBe(2);
    expect(daysLeft(NOW + DAY, NOW)).toBe(1);
    expect(daysLeft(NOW - DAY, NOW)).toBe(0);
  });
});
