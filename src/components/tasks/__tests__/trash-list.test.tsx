/**
 * The 휴지통 (ADR-0017): deleted 태스크, each with the days left before it
 * is purged, and a 복원 that brings it back.
 */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing.tsx";
import { daysLeft } from "../../trash/days-left.ts";
import { TrashList } from "../TrashList.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: () => vi.fn(),
  useConvex: () => ({}),
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 21, 10).getTime();

let drafts: Drafts;
const show = () => render(<TrashList />, { wrapper: draftsWrapper(drafts) });
let trashed: { _id: string; title: string; status: string; deletedAt: number; purgeAt: number }[] | undefined;

beforeEach(async () => {
  drafts = await testDrafts();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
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
    show();

    const rows = within(screen.getByRole("list", { name: "휴지통" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual(["어제 지운29일 뒤 완전 삭제복원", "곧 사라질곧 완전 삭제복원"]);
  });

  it("brings a 태스크 back with 복원 at once, and sends that", async () => {
    const trash = vi.fn(takingAll().trash);
    drafts.outbox.connect(takingAll({ trash }));
    trashed = [{ _id: "t1", title: "어제 지운", status: "todo", deletedAt: NOW - DAY, purgeAt: NOW + 29 * DAY }];
    show();

    fireEvent.click(screen.getByRole("button", { name: "어제 지운 복원" }));

    expect(screen.getByText("휴지통이 비어 있습니다.")).toBeTruthy();
    await vi.waitFor(() =>
      expect(trash).toHaveBeenCalledWith(expect.objectContaining({ kind: "taskTrash", taskId: "t1", to: false })),
    );
  });

  it("says when the 휴지통 is empty", () => {
    trashed = [];
    show();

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
