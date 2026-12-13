/**
 * <NoteEditor /> against a stand-in for the backend: `useQuery` serves one
 * 노트 and `useMutation` records what would be saved. The round trip that
 * matters to the 사용자 — open, edit, save, open again — runs through the
 * real editor and extension set; only Convex is replaced.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, fireEvent } from "@testing-library/react";
import React from "react";
import type { Editor } from "@tiptap/core";
import { useMutation, useQuery } from "convex/react";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { NoteEditor } from "../NoteEditor";
import { getMarkdown } from "~/lib/editor/extensions";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

const NOTE_ID = "note1" as Id<"notes">;

const BODY = [
  "# 회의",
  "",
  "- [ ] 장보기 <!-- task:abc123 -->",
  "",
  "[[회의록]] 참고.",
  "",
  "![스크린샷](https://example.convex.cloud/storage/abc)",
  "",
  "| 항목 | 값 |",
  "| --- | --- |",
  "| 가 | 1 |",
].join("\n");

function note(content: string, title = "회의"): Doc<"notes"> {
  return {
    _id: NOTE_ID,
    _creationTime: 0,
    userId: "u1" as Id<"users">,
    title,
    content,
    tags: [],
    linkedNoteIds: [],
    isDailyNote: false,
    updatedAt: 0,
  };
}

let update: ReturnType<typeof vi.fn>;

function serve(doc: Doc<"notes"> | undefined) {
  vi.mocked(useQuery).mockReturnValue(doc as never);
}

/** TipTap hangs the editor instance on its root element. */
async function editorInstance(): Promise<Editor> {
  const el = await screen.findByLabelText("노트 본문");
  return (el as unknown as { editor: Editor }).editor;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  update = vi.fn().mockResolvedValue(null);
  vi.mocked(useMutation).mockReturnValue(update as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("<NoteEditor />", () => {
  it("shows a loading line until the 노트 arrives", () => {
    serve(undefined);
    render(<NoteEditor noteId={NOTE_ID} />);

    expect(screen.getByText("불러오는 중…")).toBeTruthy();
  });

  it("opens the 노트's markdown with 태스크, 위키링크, 이미지 and 표 intact", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} />);

    const root = await screen.findByLabelText("노트 본문");
    expect(root.querySelector('ul[data-type="taskList"] > li[data-task-id="abc123"]')).toBeTruthy();
    expect(root.querySelector('[data-wiki-link][data-target="회의록"]')).toBeTruthy();
    expect(root.querySelector('img[src="https://example.convex.cloud/storage/abc"]')).toBeTruthy();
    expect(root.querySelector("table")).toBeTruthy();
    expect((screen.getByLabelText("노트 제목") as HTMLInputElement).value).toBe("회의");
  });

  it("does not save just because the 노트 was opened", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} />);
    await editorInstance();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(update).not.toHaveBeenCalled();
  });

  it("saves an edit as markdown after the debounce", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>추가한 줄</p>");
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(update).toHaveBeenCalledTimes(1);
    const saved = update.mock.calls[0][0];
    expect(saved.noteId).toBe(NOTE_ID);
    expect(saved.content).toContain("추가한 줄");
    // Everything that was there survives the save.
    expect(saved.content).toContain("- [ ] 장보기 <!-- task:abc123 -->");
    expect(saved.content).toContain("[[회의록]]");
    expect(saved.content).toContain("![스크린샷](https://example.convex.cloud/storage/abc)");
    expect(saved.content).toContain("| 가 | 1 |");
  });

  it("reopens a saved 노트 with the edit in place", async () => {
    serve(note(BODY));
    const first = render(<NoteEditor noteId={NOTE_ID} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>다시 열어도 남는다</p>");
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    const saved: string = update.mock.calls[0][0].content;
    first.unmount();

    serve(note(saved));
    render(<NoteEditor noteId={NOTE_ID} />);
    const reopened = await editorInstance();

    expect(reopened.getText()).toContain("다시 열어도 남는다");
    expect(getMarkdown(reopened)).toBe(saved);
  });

  it("saves a title change", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} />);
    await editorInstance();

    fireEvent.change(screen.getByLabelText("노트 제목"), { target: { value: "새 제목" } });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(update).toHaveBeenCalledWith({ noteId: NOTE_ID, title: "새 제목" });
  });

  it("saves pending edits right away when the 노트 is closed", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} />);
    await editorInstance();

    fireEvent.change(screen.getByLabelText("노트 제목"), { target: { value: "닫기 직전" } });
    view.unmount();
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(update).toHaveBeenCalledWith({ noteId: NOTE_ID, title: "닫기 직전" });
  });

  it("does not reset the editor when the live query echoes a save", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>입력 중</p>");
    });
    serve(note("서버가 돌려준 옛 본문"));
    view.rerender(<NoteEditor noteId={NOTE_ID} />);

    expect((await editorInstance()).getText()).toContain("입력 중");
  });
});
