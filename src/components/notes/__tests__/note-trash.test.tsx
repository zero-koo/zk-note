/** The 휴지통 of 노트 (ADR-0029): each can be read, and brought back while the server is in reach. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { NoteTrash } from "../NoteTrash";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children }: { params: { noteId: string }; children: ReactNode }) => (
    <a href={`/notes/${params.noteId}`}>{children}</a>
  ),
}));

const DAY = 24 * 60 * 60 * 1000;
const restore = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26) });
  restore.mockResolvedValue(null);
  vi.mocked(useMutation).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "notes:restore" ? restore : undefined) as never);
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
    render(<NoteTrash />);
    const rows = within(screen.getByRole("list", { name: "휴지통" })).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      "12월 24일 목요일29일 뒤 완전 삭제복원",
      "제목 없음29일 뒤 완전 삭제복원",
    ]);
    expect(screen.getByRole("link", { name: "제목 없음" }).getAttribute("href")).toBe("/notes/n2");
  });

  it("brings one back, and says so when it could not", async () => {
    restore.mockRejectedValueOnce(new Error("no"));
    render(<NoteTrash />);
    const button = screen.getByRole("button", { name: "제목 없음 복원" });
    fireEvent.click(button);
    expect(restore).toHaveBeenCalledWith({ noteId: "n2" });
    expect((await screen.findByRole("alert")).textContent).toContain("복원하지 못했습니다");
    fireEvent.click(button);
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
