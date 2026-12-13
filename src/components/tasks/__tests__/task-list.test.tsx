/**
 * The 태스크 list (issue #9): every 태스크 with the 노트 it came from, and
 * a checkbox that changes the 태스크 itself. A 노트 showing that checkbox
 * follows through the editor's own sync, tested in note-editor.test.tsx.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import React from "react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { TaskList } from "../TaskList";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children }: { params: { noteId: string }; children: React.ReactNode }) => (
    <a href={`/notes/${params.noteId}`}>{children}</a>
  ),
}));

const setStatus = vi.fn();

function task(id: string, title: string, status: string, sortOrder: number, linkedNoteId?: string) {
  return { _id: id, _creationTime: 0, title, status, sortOrder, linkedNoteId, tags: [], updatedAt: 0 };
}

beforeEach(() => {
  vi.mocked(useMutation).mockReturnValue(setStatus as never);
  vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) => {
    if (args === "skip") return undefined;
    if (getFunctionName(ref) === "tasks:list") {
      return [
        task("t2", "보고서 쓰기", "done", 2),
        task("t1", "장보기", "todo", 1, "n1"),
      ];
    }
    return [{ noteId: "n1", title: "2026-12-13" }];
  }) as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("<TaskList />", () => {
  it("lists 태스크 in order with their status and the 노트 they came from", () => {
    render(<TaskList />);

    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => [b.getAttribute("aria-label"), b.checked])).toEqual([
      ["장보기", false],
      ["보고서 쓰기", true],
    ]);
    expect(screen.getByRole("link", { name: "2026-12-13" }).getAttribute("href")).toBe("/notes/n1");
  });

  it("marks a 태스크 done, and back, from its checkbox", () => {
    render(<TaskList />);

    fireEvent.click(screen.getByRole("checkbox", { name: "장보기" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "보고서 쓰기" }));

    expect(setStatus.mock.calls).toEqual([
      [{ taskId: "t1", status: "done" }],
      [{ taskId: "t2", status: "todo" }],
    ]);
  });
});
