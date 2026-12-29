/** The 휴지통 of 노트 (ADR-0029): each can be read, and brought back. */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing.tsx";
import { NoteTrash } from "../NoteTrash.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: () => vi.fn(),
  useConvex: () => ({}),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children }: { params: { noteId: string }; children: ReactNode }) => (
    <a href={`/notes/${params.noteId}`}>{children}</a>
  ),
}));

const DAY = 24 * 60 * 60 * 1000;
let drafts: Drafts;
const show = () => render(<NoteTrash />, { wrapper: draftsWrapper(drafts) });

beforeEach(async () => {
  drafts = await testDrafts();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26) });
  const purgeAt = Date.now() + 29 * DAY;
  vi.mocked(useQuery).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "notes:trashed"
      ? [
          { _id: "n1", title: "2026-12-24", isDailyNote: true, deletedAt: 1, purgeAt },
          { _id: "n2", title: "", isDailyNote: false, deletedAt: 1, purgeAt },
        ]
      : undefined) as never);
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
});

describe("<NoteTrash />", () => {
  it("lists each deleted 노트, linked to what it says", () => {
    show();
    const rows = within(screen.getByRole("list", { name: "휴지통" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "12월 24일 목요일29일 뒤 완전 삭제복원",
      "제목 없음29일 뒤 완전 삭제복원",
    ]);
    expect(screen.getByRole("link", { name: "제목 없음" }).getAttribute("href")).toBe("/notes/n2");
  });

  it("brings one back at once, and sends that", async () => {
    const trash = vi.fn(takingAll().trash);
    drafts.outbox.connect(takingAll({ trash }));
    show();
    fireEvent.click(screen.getByRole("button", { name: "제목 없음 복원" }));

    expect(screen.queryByRole("link", { name: "제목 없음" })).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    await vi.waitFor(() =>
      expect(trash).toHaveBeenCalledWith(expect.objectContaining({ kind: "noteTrash", noteId: "n2", to: false })),
    );
  });
});
