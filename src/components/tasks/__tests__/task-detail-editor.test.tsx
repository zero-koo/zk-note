/** A 태스크's detail opened from what this device kept (ADR-0026). How it is edited is tested through the screens. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { EditLock } from "~/lib/connection";
import { noteExtensions } from "~/lib/editor/extensions";
import { detailCodec } from "~/lib/editor/task-detail";
import { mutationOf } from "~/test-mutation";
import { draftsWrapper } from "../../drafts/testing";
import { TaskDetailEditor } from "../TaskDetailEditor";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

const saveDetail = vi.fn();
const other = vi.fn();
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  saveDetail.mockResolvedValue({ status: "saved" });
  vi.mocked(useQuery).mockReturnValue(undefined);
  vi.mocked(useMutation).mockImplementation(((ref: never) =>
    mutationOf(getFunctionName(ref) === "tasks:saveDetail" ? saveDetail : other)) as never);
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
    const view = render(ui(true, task("옛 상세", 2)), { wrapper: draftsWrapper() });
    const dom = await screen.findByLabelText("장보기 상세");
    const { editor } = dom as unknown as { editor: Editor };
    expect(editor.getText()).toBe("옛 상세");
    expect(editor.isEditable).toBe(false);

    view.rerender(ui(false, task("새 상세", 5)));
    expect(editor.getText()).toBe("새 상세");
    expect(editor.isEditable).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(saveDetail).not.toHaveBeenCalled();

    act(() => void editor.commands.insertContentAt(1, "더 쓴 "));
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(saveDetail).toHaveBeenCalledOnce();
    expect(saveDetail.mock.calls[0][0]).toMatchObject({ baseVersion: 5, detail: expect.stringContaining("더 쓴 새 상세") });
  });
});
