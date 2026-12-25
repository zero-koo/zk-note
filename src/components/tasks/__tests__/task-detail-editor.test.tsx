/** A 태스크's detail opened from what this device kept (ADR-0026). How it is edited is tested through the screens. */

import { act, cleanup, render, screen } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { useMutation, useQuery } from "convex/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditLock } from "~/lib/connection.tsx";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { noteExtensions } from "~/lib/editor/extensions.ts";
import { detailCodec } from "~/lib/editor/task-detail.ts";
import { mutationOf } from "~/test-mutation.ts";
import type { Doc, Id } from "../../../../convex/_generated/dataModel.js";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing.tsx";
import { TaskDetailEditor } from "../TaskDetailEditor.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(useQuery).mockReturnValue(undefined);
  vi.mocked(useMutation).mockReturnValue(mutationOf(vi.fn()) as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const headless = new Editor({ extensions: noteExtensions(), content: "" });
const task = (detail: string, detailVersion: number) => {
  headless.commands.setContent(`<p>${detail}</p>`);
  return {
    _id: "t1" as Id<"tasks">,
    title: "장보기",
    status: "todo",
    detail: detailCodec(headless).write(headless.state.doc.content),
    detailVersion,
  } as Doc<"tasks">;
};

describe("<TaskDetailEditor />", () => {
  it("takes no edit on an old detail, and saves on the version the server has", async () => {
    const ui = (isOld: boolean, shown: Doc<"tasks">) => (
      <EditLock on={isOld}>
        <TaskDetailEditor task={shown} />
      </EditLock>
    );
    const { outbox } = await testDrafts();
    const view = render(ui(true, task("옛 상세", 2)), { wrapper: draftsWrapper({ outbox } as Drafts) });
    const dom = await screen.findByLabelText("장보기 상세");
    const { editor } = dom as unknown as { editor: Editor };
    expect(editor.getText()).toBe("옛 상세");
    expect(editor.isEditable).toBe(false);

    view.rerender(ui(false, task("새 상세", 5)));
    expect(editor.getText()).toBe("새 상세");
    expect(editor.isEditable).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(outbox.details().size).toBe(0);

    act(() => void editor.commands.insertContentAt(1, "더 쓴 "));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(outbox.details().get("t1")).toMatchObject({
      base: { version: 5 },
      doc: expect.stringContaining("더 쓴 새 상세"),
      seen: { title: "장보기", status: "todo", isInTrash: false },
    });
    outbox.close();
  });

  it("leaves a detail just saved, and the caret in it, until the 태스크 that has it is shown", async () => {
    const drafts = await testDrafts();
    let land!: () => void;
    const saved = new Promise<void>((resolve) => {
      land = resolve;
    });
    drafts.outbox.connect(takingAll({ detail: () => saved.then(() => ({ status: "saved", isInTrash: false })) }));
    const view = render(<TaskDetailEditor task={task("우유", 2)} />, { wrapper: draftsWrapper(drafts) });
    const { editor } = (await screen.findByLabelText("장보기 상세")) as unknown as { editor: Editor };
    act(() => void editor.chain().setTextSelection(3).insertContent(" 두 통").run());
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(drafts.outbox.details().size).toBe(1);

    act(() => {
      editor.commands.insertContent("!");
      editor.commands.deleteRange({ from: 7, to: 8 });
      editor.commands.setTextSelection(4);
    });
    // Typing pauses with the answer here, and not yet on screen.
    const stop = drafts.outbox.subscribe(() => {
      if (drafts.outbox.details().size > 0) {
        return;
      }
      stop();
      vi.advanceTimersByTime(500);
      view.rerender(<TaskDetailEditor task={task("우유 두 통", 3)} />);
    });
    await act(async () => land());

    expect(drafts.outbox.details().size).toBe(0);
    expect(editor.getText()).toBe("우유 두 통");
    expect(editor.state.selection.from).toBe(4);
    drafts.outbox.close();
  });

  it("goes on from what an app from before colors left unsent, with the colors it dropped (ADR-0034)", async () => {
    const line = (text: string, more = {}) => ({ type: "paragraph", content: [{ type: "text", text, ...more }] });
    const { outbox } = await testDrafts();
    const kept = { ...task("", 2), detail: JSON.stringify([line("여권", { color: "red" }), line("약")]) };
    const old = JSON.stringify([line("여권"), line("약 두 통")]);
    outbox.changeDetail(kept._id, { title: "장보기", status: "todo", isInTrash: false }, old, { version: 2, saveKey: "old" });
    render(<TaskDetailEditor task={kept} />, { wrapper: draftsWrapper({ outbox } as Drafts) });
    const { editor } = (await screen.findByLabelText("장보기 상세")) as unknown as { editor: Editor };
    act(() => void editor.commands.insertContentAt(editor.state.doc.content.size - 1, "!"));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(JSON.parse(outbox.details().get("t1")!.doc)).toEqual([
      { ...line("여권", { color: "red" }), knowsTones: true },
      line("약 두 통!"),
    ]);
    outbox.close();
  });
});
