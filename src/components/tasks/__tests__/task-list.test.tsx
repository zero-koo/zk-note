/**
 * The 태스크 list (issue #9): every 태스크 with the 노트 it came from, and
 * a checkbox that changes the 태스크 itself. A 노트 showing that checkbox
 * follows through the editor's own sync, tested in note-editor.test.tsx.
 * A 태스크 opens here to edit its detail (issue #12).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import { Editor as HeadlessEditor, type Editor } from "@tiptap/core";
import React from "react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { TaskList } from "../TaskList";
import { noteExtensions } from "~/lib/editor/extensions";
import { detailCodec } from "~/lib/editor/task-detail";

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

const headless = new HeadlessEditor({ extensions: noteExtensions(), content: "" });

/** A detail as `tasks.detail` stores it, written as markdown. */
function detailOf(markdown: string): string {
  headless.commands.setContent(markdown);
  return detailCodec(headless).write(headless.state.doc.content);
}

/** tasks.lookup's answer: the 태스크 a detail's checkboxes refer to. */
let referred: Record<string, { title: string; status: string }>;

const setStatus = vi.fn();
const updateTask = vi.fn();

function task(
  id: string,
  title: string,
  status: string,
  sortOrder: number,
  linkedNoteId?: string,
  detail?: string,
) {
  return { _id: id, _creationTime: 0, title, status, sortOrder, linkedNoteId, detail, tags: [], updatedAt: 0 };
}

/** The 장보기 태스크's detail as the backend holds it. */
let shoppingDetail: string | undefined;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  shoppingDetail = detailOf("우유");
  referred = {};
  updateTask.mockResolvedValue(null);
  vi.mocked(useMutation).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "tasks:update" ? updateTask : setStatus) as never);
  vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) => {
    if (args === "skip") return undefined;
    if (getFunctionName(ref) === "tasks:list") {
      return [
        task("t2", "보고서 쓰기", "done", 2),
        task("t1", "장보기", "todo", 1, "n1", shoppingDetail),
      ];
    }
    if (getFunctionName(ref) === "tasks:lookup") {
      return (args as { taskIds: string[] }).taskIds.map((taskId) => {
        const t = referred[taskId];
        return { taskId, task: t ? { _id: taskId, detailFolded: false, ...t } : null };
      });
    }
    return [{ noteId: "n1", title: "2026-12-13" }];
  }) as never);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function openDetail(title: string): Promise<Editor> {
  fireEvent.click(screen.getByRole("button", { name: `${title} 상세` }));
  const el = await screen.findByLabelText(`${title} 상세`, { selector: "[contenteditable]" });
  return (el as unknown as { editor: Editor }).editor;
}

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

  it("keeps every 태스크 closed until it is opened", () => {
    render(<TaskList />);

    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    expect(document.querySelector("[contenteditable]")).toBeNull();
  });

  it("opens a 태스크 to show its detail, and closes it again", async () => {
    render(<TaskList />);

    const editor = await openDetail("장보기");
    expect(editor.getText()).toBe("우유");
    expect(screen.getByRole("button", { name: "장보기 상세" }).getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "장보기 상세" }));
    expect(document.querySelector("[contenteditable]")).toBeNull();
  });

  it("saves what is written in the detail once typing pauses", async () => {
    render(<TaskList />);
    const editor = await openDetail("장보기");

    act(() => {
      editor.chain().focus("end").insertContent(" 두 통").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(updateTask).toHaveBeenCalledWith({ taskId: "t1", detail: detailOf("우유 두 통") });
  });

  it("starts a detail for a 태스크 that has none", async () => {
    shoppingDetail = undefined;
    render(<TaskList />);
    const editor = await openDetail("장보기");

    act(() => {
      editor.chain().focus().insertContent("새 메모").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(updateTask).toHaveBeenCalledWith({ taskId: "t1", detail: detailOf("새 메모") });
  });

  it("shows a detail changed elsewhere while it is open", async () => {
    const { rerender } = render(<TaskList />);
    const editor = await openDetail("장보기");

    shoppingDetail = detailOf("우유와 **빵**");
    rerender(<TaskList />);

    expect(editor.getHTML()).toContain("<strong>빵</strong>");
    expect(updateTask).not.toHaveBeenCalled();
  });

  it("sends a closing edit before the pause is over", async () => {
    render(<TaskList />);
    const editor = await openDetail("장보기");

    act(() => {
      editor.chain().focus("end").insertContent("!").run();
    });
    fireEvent.click(screen.getByRole("button", { name: "장보기 상세" }));

    expect(updateTask).toHaveBeenCalledWith({ taskId: "t1", detail: detailOf("우유!") });
  });

  it("shows a checkbox in the detail as its own 태스크, and sends the detail holding only its reference", async () => {
    shoppingDetail = detailOf("우유\n\n- [ ] <!-- task:c -->");
    referred = { c: { title: "빵 사기", status: "done" } };
    render(<TaskList />);
    const editor = await openDetail("장보기");
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(editor.getHTML()).toMatch(/data-task-id="c"[^>]*>.*빵 사기/);
    expect(editor.getHTML()).toContain('data-checked="true"');

    act(() => {
      editor.chain().focus().setTextSelection(1).insertContent("저지방 ").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(updateTask).toHaveBeenCalledWith({
      taskId: "t1",
      detail: detailOf("저지방 우유\n\n- [ ] <!-- task:c -->"),
    });
  });

  it("stores a detail still in markdown as JSON when it is opened, losing nothing", async () => {
    shoppingDetail = "우유와 **빵**\n\n- [ ] 빵 사기 <!-- task:c -->";
    referred = { c: { title: "빵 사기", status: "todo" } };
    render(<TaskList />);
    const editor = await openDetail("장보기");
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(updateTask).toHaveBeenCalledTimes(1);
    expect(updateTask).toHaveBeenCalledWith({
      taskId: "t1",
      detail: detailOf("우유와 **빵**\n\n- [ ] 빵 사기 <!-- task:c -->"),
    });
    expect(editor.getHTML()).toContain("<strong>빵</strong>");
    expect(editor.getText()).toContain("빵 사기");
  });
});
