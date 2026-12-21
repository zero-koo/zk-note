/**
 * The 태스크 list (issues #9, #46): every 태스크 in its due group with the
 * 노트 it came from, and a checkbox, a menu and a title that change the
 * 태스크 itself. A 노트 showing that checkbox follows through the editor's
 * own sync, tested in note-editor.test.tsx. A 태스크 opens here to edit its
 * detail (issue #12).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render as renderBare, screen, cleanup, fireEvent, act, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { draftsWrapper } from "../../drafts/testing";
import { Editor as HeadlessEditor, type Editor } from "@tiptap/core";
import React from "react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { TaskList } from "../TaskList";
import { noteExtensions } from "~/lib/editor/extensions";
import { detailCodec } from "~/lib/editor/task-detail";
import * as h from "~/lib/editor/__tests__/html";
import { mutationOf } from "~/test-mutation";

const render = (ui: ReactElement) => renderBare(ui, { wrapper: draftsWrapper() });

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

/** A detail as `tasks.detail` stores it: one paragraph of text, or the blocks `html` holds. */
function detailOf(html: string): string {
  headless.commands.setContent(html.startsWith("<") ? html : `<p>${html}</p>`);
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
  more: { linkedNoteId?: string; linkedDate?: string; detail?: string; dueDate?: string } = {},
) {
  return { _id: id, _creationTime: 0, title, status, sortOrder, tags: [], updatedAt: 0, ...more };
}

/** The 장보기 태스크's detail as the backend holds it. */
let shoppingDetail: string | undefined;

/** tasks.list's answer beside 장보기, which tests that need more add to. */
let others: ReturnType<typeof task>[];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Monday 2026-12-14: its week runs to Sunday 12-20.
  vi.setSystemTime(new Date(2026, 11, 14, 10));
  shoppingDetail = detailOf("우유");
  others = [task("t2", "보고서 쓰기", "done", 2)];
  referred = {};
  updateTask.mockResolvedValue(null);
  vi.mocked(useMutation).mockImplementation(((ref: never) =>
    mutationOf(getFunctionName(ref) === "tasks:update" ? updateTask : setStatus)) as never);
  vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) => {
    if (args === "skip") return undefined;
    if (getFunctionName(ref) === "tasks:list") {
      return [...others, task("t1", "장보기", "todo", 1, { linkedNoteId: "n1", detail: shoppingDetail })];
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
  it("puts each 태스크 in its due group, overdue first, with done ones folded away", () => {
    others = [
      task("t2", "보고서 쓰기", "done", 2),
      task("t3", "회고 쓰기", "todo", 3, { dueDate: "2026-12-12" }),
      task("t4", "리뷰 반영", "in_progress", 4, { dueDate: "2026-12-14" }),
      task("t5", "설계 초안", "todo", 5, { dueDate: "2026-12-20" }),
      task("t6", "여행 계획", "todo", 6, { dueDate: "2026-12-21" }),
    ];
    render(<TaskList />);

    const groups = screen.getAllByRole("list").map((list) => [
      list.getAttribute("aria-label"),
      within(list).getAllByRole("checkbox").map((b) => b.getAttribute("aria-label")),
    ]);
    expect(groups).toEqual([
      ["지난 기한", ["회고 쓰기"]],
      ["오늘", ["리뷰 반영"]],
      ["이번 주", ["설계 초안"]],
      ["나중", ["여행 계획"]],
      ["날짜 없음", ["장보기"]],
    ]);
    expect(screen.getByText("12.12 토").className).toContain("text-warning");
    expect(screen.getByText("5개 남음 · 노트의 체크박스가 모두 여기 모인다")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "완료 1" }));
    expect(within(screen.getByRole("list", { name: "완료" })).getByRole("checkbox").getAttribute("aria-label")).toBe(
      "보고서 쓰기",
    );
  });

  it("narrows the list to one status with the segment", () => {
    others = [task("t2", "보고서 쓰기", "done", 2), task("t4", "리뷰 반영", "in_progress", 4)];
    render(<TaskList />);
    const shown = () => screen.getAllByRole("checkbox").map((b) => b.getAttribute("aria-label"));

    fireEvent.click(screen.getByRole("button", { name: "진행 중" }));
    expect(shown()).toEqual(["리뷰 반영"]);
    fireEvent.click(screen.getByRole("button", { name: "할 일" }));
    expect(shown()).toEqual(["장보기"]);
    fireEvent.click(screen.getByRole("button", { name: "완료" }));
    expect(shown()).toEqual(["보고서 쓰기"]);
    fireEvent.click(screen.getByRole("button", { name: "전체 3" }));
    expect(shown()).toEqual(["장보기", "리뷰 반영"]);
  });

  it("links each 태스크 to the 노트 it came from, or says it has none", () => {
    others = [task("t3", "회고 쓰기", "todo", 3)];
    render(<TaskList />);

    expect(screen.getByRole("link", { name: "2026-12-13" }).getAttribute("href")).toBe("/notes/n1");
    expect(screen.getByText("노트 없음")).toBeTruthy();
  });

  it("marks a 태스크 done, and back, from its checkbox", () => {
    render(<TaskList />);
    fireEvent.click(screen.getByRole("button", { name: "완료 1" }));

    fireEvent.click(screen.getByRole("checkbox", { name: "장보기" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "보고서 쓰기" }));

    expect(setStatus.mock.calls).toEqual([
      [{ taskId: "t1", status: "done" }],
      [{ taskId: "t2", status: "todo" }],
    ]);
  });

  it("shows an in-progress 태스크's checkbox as neither done nor not", () => {
    others = [task("t4", "리뷰 반영", "in_progress", 4)];
    render(<TaskList />);

    expect(screen.getByRole("checkbox", { name: "리뷰 반영" }).getAttribute("aria-checked")).toBe("mixed");
  });

  it("sets a 태스크 in progress from its menu", async () => {
    render(<TaskList />);

    fireEvent.click(screen.getByRole("button", { name: "장보기 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "진행 중" }));

    expect(setStatus).toHaveBeenCalledWith({ taskId: "t1", status: "in_progress" });
  });

  it("renames a 태스크 in place, for every checkbox showing it", () => {
    render(<TaskList />);

    fireEvent.click(screen.getByRole("button", { name: "장보기" }));
    const input = screen.getByRole("textbox", { name: "태스크 제목" });
    fireEvent.change(input, { target: { value: "  장보기 (마트)  " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(updateTask).toHaveBeenCalledWith({ taskId: "t1", title: "장보기 (마트)" });
    expect(screen.queryByRole("textbox", { name: "태스크 제목" })).toBeNull();
  });

  it("leaves the title alone when renaming is cancelled or emptied", () => {
    render(<TaskList />);

    fireEvent.click(screen.getByRole("button", { name: "장보기" }));
    const input = screen.getByRole("textbox", { name: "태스크 제목" });
    fireEvent.change(input, { target: { value: "다른 이름" } });
    fireEvent.keyDown(input, { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "장보기" }));
    const again = screen.getByRole("textbox", { name: "태스크 제목" });
    fireEvent.change(again, { target: { value: "   " } });
    fireEvent.keyDown(again, { key: "Enter" });

    expect(updateTask).not.toHaveBeenCalled();
  });

  it("keeps every 태스크 closed until it is opened", () => {
    render(<TaskList />);

    expect(screen.getByRole("button", { name: "장보기 상세" }).getAttribute("aria-expanded")).toBe("false");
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

    shoppingDetail = detailOf("<p>우유와 <strong>빵</strong></p>");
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
    shoppingDetail = detailOf("<p>우유</p>" + h.tasks(h.task("", { id: "c" })));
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
      detail: detailOf("<p>저지방 우유</p>" + h.tasks(h.task("", { id: "c" }))),
    });
  });
});
