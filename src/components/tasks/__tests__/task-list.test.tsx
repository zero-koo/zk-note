/**
 * The 태스크 list (issues #9, #46): every 태스크 in its due group with the
 * 노트 it came from, and a checkbox, a menu and a title that change the
 * 태스크 itself. A 노트 showing that checkbox follows through the editor's
 * own sync, tested in note-editor.test.tsx. A 태스크 opens here to edit its
 * detail (issue #12).
 */

import { act, cleanup, fireEvent, render as renderBare, screen, within } from "@testing-library/react";
import { type Editor, Editor as HeadlessEditor } from "@tiptap/core";
import { useConvex, useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type React from "react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { baseAt } from "~/lib/drafts/edits.ts";
import * as h from "~/lib/editor/__tests__/html.ts";
import { noteExtensions } from "~/lib/editor/extensions.ts";
import { detailCodec } from "~/lib/editor/task-detail.ts";
import { noop } from "~/lib/noop.ts";
import { mutationOf } from "~/test-mutation.ts";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { draftsWrapper, madeId, takingAll, testDrafts } from "../../drafts/testing.tsx";
import { TaskList } from "../TaskList.tsx";

let drafts: Drafts;
const render = (ui: ReactElement) => renderBare(ui, { wrapper: draftsWrapper(drafts) });

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: vi.fn(),
}));

const navigate = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params = {},
    children,
    ...rest
  }: {
    to: string;
    params?: Record<string, string>;
    children: React.ReactNode;
    "aria-label"?: string;
  }) => (
    <a href={to.replace(/\$(?<name>\w+)/gu, (_, key: string) => params[key])} aria-label={rest["aria-label"]}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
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
const setDueDate = vi.fn();
const saveDetail = vi.fn();
const createTask = vi.fn();
const trashTask = vi.fn();
const restoreTask = vi.fn();
/** tasks.references's answer: how many 노트 have a checkbox for the 태스크. */
const references = vi.fn();
const inNotes = vi.fn();
const applyTogether = vi.fn();

/** Has each save wait. Returns what answers the oldest one still waiting. */
function holdSaves(): () => Promise<void> {
  const waiting: (() => void)[] = [];
  saveDetail.mockImplementation(() => new Promise((resolve) => waiting.push(() => resolve({ status: "saved" }))));
  return () => act(async () => waiting.shift()!());
}

function task(
  id: string,
  title: string,
  status: string,
  {
    sortOrder,
    ...more
  }: {
    sortOrder: number;
    linkedNoteId?: string;
    linkedDate?: string;
    detail?: string;
    detailVersion?: number;
    dueDate?: string;
    number?: number;
    projectId?: string;
    followedProjectId?: string;
    kind?: string;
    parentId?: string;
    blockedBy?: string[];
    closedReason?: string;
    criteria?: { id: string; text: string; done: boolean }[];
  },
) {
  return { _id: id, _creationTime: 0, title, status, sortOrder, tags: [], updatedAt: 0, ...more };
}

/** The 장보기 태스크's detail as the backend holds it. */
let shoppingDetail: string | undefined;
let shoppingVersion: number | undefined;

/** tasks.list's answer beside 장보기, which tests that need more add to. */
let others: ReturnType<typeof task>[];

/** tasks.trashed's answer. */
let trashed: { _id: string }[];

/** The title of the 노트 장보기 is from, null once it is in the 휴지통. */
let linkedTitle: string | null;

/** Whether tasks.list answers with no 태스크 at all. */
let empty: boolean;

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  drafts = await testDrafts();
  drafts.outbox.connect(
    takingAll({
      task: async ({ taskId, change }) => {
        if (change.kind === "title") {
          updateTask({ taskId, title: change.to });
        }
        if (change.kind === "status") {
          setStatus({ taskId, status: change.to });
        }
        if (change.kind === "dueDate") {
          setDueDate({ taskId, dueDate: change.to });
        }
        return { status: "applied", isInTrash: false };
      },
      detail: async ({ taskId, doc, base }) => {
        const result = await saveDetail({ taskId, detail: doc, baseVersion: base.version, saveKey: base.saveKey });
        return result.status === "conflict"
          ? { status: "copied", copyId: result.copyId, isTaskGone: false }
          : { status: "saved", isInTrash: false };
      },
      newTask: async ({ taskId, task: made }) => {
        createTask(made);
        return { status: "made", taskId: madeId(taskId), without: [] };
      },
      trash: async (edit) => {
        if (edit.kind === "taskTrash") {
          (edit.to ? trashTask : restoreTask)({ taskId: edit.taskId });
        }
        return { status: "moved" };
      },
    }),
  );
  // Monday 2026-12-14: its week runs to Sunday 12-20.
  vi.setSystemTime(new Date(2026, 11, 14, 10));
  shoppingDetail = detailOf("우유");
  shoppingVersion = undefined;
  others = [task("t2", "보고서 쓰기", "done", { sortOrder: 2 })];
  trashed = [];
  linkedTitle = "2026-12-13";
  empty = false;
  referred = {};
  saveDetail.mockResolvedValue({ status: "saved" });
  references.mockResolvedValue(0);
  inNotes.mockResolvedValue([]);
  vi.mocked(useMutation).mockImplementation(((ref: never) =>
    mutationOf(getFunctionName(ref) === "tasksTogether:apply" ? applyTogether : setStatus)) as never);
  vi.mocked(useConvex).mockReturnValue({
    query: (ref: never, args: unknown) => {
      const answers: Record<string, typeof references> = { "tasks:references": references, "tasksTogether:inNotes": inNotes };
      return answers[getFunctionName(ref)]?.(args) ?? Promise.reject(new Error("unexpected query"));
    },
  } as never);
  vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) => {
    if (args === "skip") {
      return;
    }
    if (getFunctionName(ref) === "tasks:trashed") {
      return trashed;
    }
    if (getFunctionName(ref) === "projects:list") {
      return [
        { _id: "p1", name: "zk-note", nextNumber: 13 },
        { _id: "p2", name: "old", nextNumber: 4, archivedAt: 1 },
      ];
    }
    if (getFunctionName(ref) === "tasks:list") {
      return empty
        ? []
        : [
            ...others,
            task("t1", "장보기", "todo", {
              sortOrder: 1,
              linkedNoteId: "n1",
              linkedDate: "2026-12-13",
              detail: shoppingDetail,
              detailVersion: shoppingVersion,
            }),
          ];
    }
    if (getFunctionName(ref) === "tasks:lookup") {
      return (args as { taskIds: string[] }).taskIds.map((taskId) => {
        const t = referred[taskId];
        return { taskId, task: t ? { _id: taskId, detailFolded: false, ...t } : null };
      });
    }
    return [{ noteId: "n1", title: linkedTitle }];
  }) as never);
});

afterEach(() => {
  drafts.outbox.close();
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
  it("adds nothing above the placeholder when the 태스크 come before the 프로젝트, so it stays in place", () => {
    const answer = vi.mocked(useQuery).getMockImplementation()! as (ref: never, args: unknown) => unknown;
    let areProjectsHere = false;
    vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) =>
      getFunctionName(ref) === "projects:list" && !areProjectsHere ? undefined : answer(ref, args)) as never);
    const { container, rerender } = render(<TaskList />);
    expect(container.querySelector("[data-loading]")).toBeTruthy();
    expect(screen.queryByText(/개 남음/u)).toBeNull();

    areProjectsHere = true;
    rerender(<TaskList />);
    expect(container.querySelector("[data-loading]")).toBeNull();
    expect(screen.getByText(/개 남음/u)).toBeTruthy();
  });

  it("puts each 태스크 in its due group, overdue first, with done ones folded away", () => {
    others = [
      task("t2", "보고서 쓰기", "done", { sortOrder: 2 }),
      task("t3", "회고 쓰기", "todo", { sortOrder: 3, dueDate: "2026-12-12" }),
      task("t4", "리뷰 반영", "in_progress", { sortOrder: 4, dueDate: "2026-12-14" }),
      task("t5", "설계 초안", "todo", { sortOrder: 5, dueDate: "2026-12-20" }),
      task("t6", "여행 계획", "todo", { sortOrder: 6, dueDate: "2026-12-21" }),
    ];
    render(<TaskList />);

    const groups = screen.getAllByRole("list").map((list) => [
      list.getAttribute("aria-label"),
      within(list)
        .getAllByRole("checkbox")
        .map((b) => b.getAttribute("aria-label")),
    ]);
    expect(groups).toEqual([
      ["지난 기한", ["회고 쓰기"]],
      ["오늘", ["리뷰 반영"]],
      ["이번 주", ["설계 초안"]],
      ["나중", ["여행 계획"]],
      ["날짜 없음", ["장보기"]],
    ]);
    expect(screen.getByText("12.12 토").className).toContain("text-warning");
    expect(screen.getByText("5개 남음 · 노트의 태스크가 모두 여기 모인다")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "닫힘 1" }));
    expect(
      within(screen.getByRole("list", { name: "닫힘" }))
        .getByRole("checkbox")
        .getAttribute("aria-label"),
    ).toBe("보고서 쓰기");
  });

  describe("moving what is overdue", () => {
    const overdue = () => [
      task("t3", "회고 쓰기", "todo", { sortOrder: 3, dueDate: "2026-12-12", kind: "docs" }),
      task("t4", "리뷰 반영", "in_progress", { sortOrder: 4, dueDate: "2026-12-10" }),
      task("t5", "리뷰 답 쓰기", "todo", { sortOrder: 5, parentId: "t4", projectId: "p1" }),
      task("t6", "끝난 일", "done", { sortOrder: 6, dueDate: "2026-12-10" }),
    ];
    const titles = (group: string) => {
      const list = screen.queryByRole("list", { name: group });
      return (
        list &&
        within(list)
          .getAllByRole("checkbox")
          .map((box) => box.getAttribute("aria-label"))
      );
    };
    const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
    const sent = () => setDueDate.mock.calls.map(([{ taskId, dueDate }]) => [taskId, dueDate]);

    it("moves all to today in one press, and back in one", async () => {
      others = overdue();
      const { rerender } = render(<TaskList />);
      fireEvent.click(screen.getByRole("button", { name: "모두 오늘로" }));

      expect(titles("지난 기한")).toBeNull();
      expect(titles("오늘")).toEqual(["회고 쓰기", "리뷰 반영", "리뷰 답 쓰기"]);
      expect(screen.getByText("2개를 오늘로 옮겼습니다.")).toBeTruthy();
      await settle();
      others = others.map((each) => (each.dueDate && each.status !== "done" ? { ...each, dueDate: "2026-12-14" } : each));
      rerender(<TaskList />);
      setDueDate.mockClear();

      fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));
      expect(titles("지난 기한")).toEqual(["리뷰 반영", "리뷰 답 쓰기", "회고 쓰기"]);
      expect(screen.getByText("2개를 되돌렸습니다.")).toBeTruthy();
      await settle();
      expect(sent()).toEqual([
        ["t4", "2026-12-10"],
        ["t3", "2026-12-12"],
      ]);
    });

    it("moves all to a day picked", async () => {
      others = overdue();
      render(<TaskList />);
      fireEvent.click(screen.getByRole("button", { name: "다른 날로" }));
      const day = await screen.findByLabelText<HTMLInputElement>("옮길 날");
      expect(day.value).toBe("2026-12-15");
      fireEvent.change(day, { target: { value: "2026-12-21" } });
      fireEvent.submit(day.form!);
      await settle();
      expect(sent()).toEqual([
        ["t4", "2026-12-21"],
        ["t3", "2026-12-21"],
      ]);
      expect(screen.getByText("2개를 12.21 월요일로 옮겼습니다.")).toBeTruthy();
    });

    it("moves to the day it is when pressed, in a list open since yesterday", async () => {
      others = overdue();
      render(<TaskList />);
      vi.setSystemTime(new Date(2026, 11, 15, 9));
      fireEvent.click(screen.getByRole("button", { name: "모두 오늘로" }));
      await settle();
      expect(sent()).toEqual([
        ["t4", "2026-12-15"],
        ["t3", "2026-12-15"],
      ]);
    });

    it("has the button that takes it back in focus after each move", () => {
      others = overdue();
      const { rerender } = render(<TaskList />);
      const undoButton = () => screen.getByRole("button", { name: "되돌리기" });
      fireEvent.click(screen.getByRole("button", { name: "모두 오늘로" }));
      expect(document.activeElement).toBe(undoButton());
      others = [...others, task("t7", "나중에 밀린 일", "todo", { sortOrder: 7, dueDate: "2026-12-11" })];
      rerender(<TaskList />);
      const again = screen.getByRole("button", { name: "모두 오늘로" });
      again.focus();
      fireEvent.click(again);
      expect(document.activeElement).toBe(undoButton());
    });

    it("moves only what a filter leaves", async () => {
      others = overdue();
      render(<TaskList />);
      fireEvent.click(screen.getByRole("button", { name: "종류" }));
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "문서" }));
      fireEvent.click(screen.getByRole("button", { name: "모두 오늘로" }));
      await settle();
      expect(sent()).toEqual([["t3", "2026-12-14"]]);
    });

    it("leaves one whose 기한 was taken away or that went to the 휴지통 since, and says so", async () => {
      others = [...overdue(), task("t7", "버릴 일", "todo", { sortOrder: 7, dueDate: "2026-12-11" })];
      const { rerender } = render(<TaskList />);
      fireEvent.click(screen.getByRole("button", { name: "모두 오늘로" }));
      await settle();
      others = [
        task("t3", "회고 쓰기", "todo", { sortOrder: 3 }),
        task("t4", "리뷰 반영", "in_progress", { sortOrder: 4, dueDate: "2026-12-14" }),
      ];
      rerender(<TaskList />);
      setDueDate.mockClear();
      fireEvent.keyDown(document.body, { key: "z", code: "KeyZ", ctrlKey: true });
      expect(screen.getByText("1개를 되돌렸습니다. 2개는 그사이 바뀌어 그대로 두었습니다.")).toBeTruthy();
      await settle();
      expect(sent()).toEqual([["t4", "2026-12-10"]]);
    });
  });

  describe("picking several", () => {
    const three = () => [
      task("t3", "회고 쓰기", "todo", { sortOrder: 3, dueDate: "2026-12-12" }),
      task("t4", "리뷰 반영", "in_progress", { sortOrder: 4, dueDate: "2026-12-13" }),
      task("t5", "안 할 일", "canceled", { sortOrder: 5 }),
    ];
    const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
    const title = (name: string) => screen.getByText(name);
    const pickBox = (name: string) => screen.getByRole("checkbox", { name: `${name} 고르기` });
    const picked = () =>
      screen
        .queryAllByRole("checkbox", { name: /고르기$/u, checked: true })
        .map((box) => box.getAttribute("aria-label")?.replace(" 고르기", ""));
    const bar = () => screen.queryByRole("group", { name: "고른 태스크" });
    const openMenu = (name: string) => fireEvent.click(within(bar()!).getByRole("button", { name }));

    it("picks with Ctrl and a click, then with any click, and lets go of all with Escape or beside the rows", () => {
      others = three();
      render(<TaskList />);
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      expect(picked()).toEqual(["회고 쓰기"]);
      // The title is not reworded, and the box of the 상태 is not pressed.
      fireEvent.click(title("장보기"));
      fireEvent.click(screen.getByRole("checkbox", { name: "리뷰 반영" }));
      expect(picked()).toEqual(["회고 쓰기", "리뷰 반영", "장보기"]);
      expect(within(bar()!).getByRole("status").textContent).toBe("3개 고름");
      expect(screen.queryByRole("textbox", { name: "태스크 제목" })).toBeNull();
      expect(setStatus).not.toHaveBeenCalled();
      fireEvent.click(title("장보기"));
      expect(picked()).toEqual(["회고 쓰기", "리뷰 반영"]);

      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(bar()).toBeNull();
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      fireEvent.pointerDown(document.body);
      fireEvent.pointerUp(document.body);
      expect(bar()).toBeNull();
    });

    it("picks all between with Shift, and less again nearer to where it began", () => {
      others = three();
      render(<TaskList />);
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      fireEvent.click(title("장보기"), { shiftKey: true });
      expect(picked()).toEqual(["회고 쓰기", "리뷰 반영", "장보기"]);
      // On the box that picks as anywhere else on the row.
      fireEvent.click(pickBox("리뷰 반영"), { shiftKey: true });
      expect(picked()).toEqual(["회고 쓰기", "리뷰 반영"]);
    });

    it("picks by key alone, whose focus goes along and comes back to the row", () => {
      others = three();
      render(<TaskList />);
      const fold = screen.getByRole("button", { name: "회고 쓰기 상세" });
      fold.focus();
      // As a 한글 keyboard sends it.
      fireEvent.keyDown(fold, { key: "ㅌ", code: "KeyX" });
      expect(document.activeElement).toBe(pickBox("회고 쓰기"));
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", shiftKey: true });
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", shiftKey: true });
      expect(picked()).toEqual(["회고 쓰기", "리뷰 반영", "장보기"]);
      expect(document.activeElement).toBe(pickBox("장보기"));
      fireEvent.keyDown(document.activeElement!, { key: "ArrowUp", shiftKey: true });
      expect(picked()).toEqual(["회고 쓰기", "리뷰 반영"]);
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "리뷰 반영 상세" }));
    });

    it("leaves the focus where it went since, when a row let go moves to another group", () => {
      others = three();
      const { rerender } = render(<TaskList />);
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      fireEvent.keyDown(document.body, { key: "Escape" });
      const field = screen.getByPlaceholderText("새 태스크");
      field.focus();
      others = others.map((each) => (each._id === "t3" ? { ...each, dueDate: "2026-12-14" } : each));
      rerender(<TaskList />);
      expect(document.activeElement).toBe(field);
    });

    it("picks the one pressed with Shift when the last one is off the screen", () => {
      others = three();
      render(<TaskList />);
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      fireEvent.click(title("회고 쓰기"));
      fireEvent.click(screen.getByRole("button", { name: "진행 중" }));
      fireEvent.click(title("리뷰 반영"), { shiftKey: true });
      expect(picked()).toEqual(["리뷰 반영"]);
    });

    it("closes a 중복 as that again when it is taken back", async () => {
      others = [
        { ...task("t3", "겹친 일", "canceled", { sortOrder: 3, closedReason: "duplicate" }), duplicateOf: "t1" } as never,
      ];
      const { rerender } = render(<TaskList />);
      fireEvent.click(screen.getByRole("button", { name: "안 하기로 함" }));
      fireEvent.click(title("겹친 일"), { ctrlKey: true });
      openMenu("상태");
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "할 일" }));
      await settle();
      others = [task("t3", "겹친 일", "todo", { sortOrder: 3 })];
      rerender(<TaskList />);
      fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));
      expect(screen.getByText("중복")).toBeTruthy();
    });

    it("types an x in the title being reworded", () => {
      render(<TaskList />);
      fireEvent.click(title("장보기"));
      fireEvent.keyDown(screen.getByRole("textbox", { name: "태스크 제목" }), { key: "x", code: "KeyX" });
      expect(bar()).toBeNull();
    });

    it("picks by holding a finger on a row, whose lift does not let it go", () => {
      others = three();
      render(<TaskList />);
      const touches = [{ clientX: 5, clientY: 5 }];
      fireEvent.pointerDown(title("회고 쓰기"));
      fireEvent.touchStart(title("회고 쓰기"), { touches });
      act(() => vi.advanceTimersByTime(600));
      fireEvent.touchEnd(title("회고 쓰기"));
      fireEvent.click(title("회고 쓰기"));
      expect(picked()).toEqual(["회고 쓰기"]);
      expect(screen.queryByRole("menu")).toBeNull();
      fireEvent.pointerDown(title("리뷰 반영"));
      fireEvent.click(title("리뷰 반영"));
      expect(picked()).toEqual(["회고 쓰기", "리뷰 반영"]);
    });

    it("lets go of one a filter or a segment takes off the screen", () => {
      others = three();
      render(<TaskList />);
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      fireEvent.click(title("리뷰 반영"));
      fireEvent.click(screen.getByRole("button", { name: "진행 중" }));
      expect(picked()).toEqual(["리뷰 반영"]);
      fireEvent.click(screen.getByRole("button", { name: /^전체/u }));
      expect(picked()).toEqual(["리뷰 반영"]);
    });

    it("picks no more than can be changed at once, nearest first, and says so", () => {
      others = Array.from({ length: 205 }, (_, i) =>
        task(`m${i}`, `일 ${i}`, "todo", { sortOrder: i + 10, dueDate: "2026-12-14" }),
      );
      render(<TaskList />);
      fireEvent.click(title("일 0"), { ctrlKey: true });
      fireEvent.click(title("일 204"), { shiftKey: true });
      expect(picked()).toHaveLength(200);
      expect(within(bar()!).getByRole("status").textContent).toBe("200개 고름 · 한 번에 200개까지");
      expect(pickBox("일 204").getAttribute("aria-checked")).toBe("false");
      fireEvent.keyDown(document.body, { key: "Escape" });
      fireEvent.click(title("일 204"), { ctrlKey: true });
      fireEvent.click(title("일 0"), { shiftKey: true });
      expect(pickBox("일 204").getAttribute("aria-checked")).toBe("true");
      expect(pickBox("일 0").getAttribute("aria-checked")).toBe("false");
    }, 20_000);

    it("changes the 상태 of all, and back in one press, but for one changed since", async () => {
      others = three();
      const { rerender } = render(<TaskList />);
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      fireEvent.click(title("리뷰 반영"));
      // The server has it as it was: someone put it back.
      fireEvent.click(title("장보기"));
      openMenu("상태");
      fireEvent.click(await screen.findByRole("menuitemradio", { name: "진행 중" }));
      await settle();
      expect(setStatus.mock.calls).toEqual([
        [{ taskId: "t3", status: "in_progress" }],
        [{ taskId: "t1", status: "in_progress" }],
      ]);
      expect(screen.getByText("2개를 진행 중으로 바꿨습니다. 1개는 이미 그렇습니다.")).toBeTruthy();
      expect(picked()).toHaveLength(3);

      setStatus.mockClear();
      others = others.map((each) => (each._id === "t3" ? { ...each, status: "in_progress" } : each));
      rerender(<TaskList />);
      fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));
      await settle();
      expect(setStatus.mock.calls).toEqual([[{ taskId: "t3", status: "todo" }]]);
      expect(screen.getByText("1개를 되돌렸습니다. 1개는 그사이 바뀌어 그대로 두었습니다.")).toBeTruthy();
    });

    it("asks once of those 노트 show, moves all to the 휴지통, and back", async () => {
      others = three();
      inNotes.mockResolvedValue(["t4"]);
      const { rerender } = render(<TaskList />);
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      fireEvent.click(title("리뷰 반영"));
      openMenu("휴지통");
      const dialog = await screen.findByRole("alertdialog", { name: "고른 태스크 2개를 휴지통으로 옮길까요?" });
      expect(dialog.textContent).toContain("그중 1개가 노트에 있습니다.");
      expect(trashTask).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole("button", { name: "휴지통으로 옮기기" }));
      await settle();
      expect(trashTask.mock.calls).toEqual([[{ taskId: "t3" }], [{ taskId: "t4" }]]);
      expect(bar()).toBeNull();
      others = [];
      rerender(<TaskList />);
      fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));
      await settle();
      expect(restoreTask.mock.calls).toEqual([[{ taskId: "t3" }], [{ taskId: "t4" }]]);
      expect(screen.getByText("2개를 되돌렸습니다.")).toBeTruthy();
    });

    it("puts all in a 프로젝트 and gives them a 태그 through the server, and says of those it left", async () => {
      others = [task("t3", "회고 쓰기", "todo", { sortOrder: 3 }), task("t4", "리뷰 반영", "todo", { sortOrder: 4 })];
      const undo = [{ taskId: "t3", change: { kind: "project", to: null, back: { from: "p1" } } }];
      applyTogether.mockResolvedValueOnce({ undo, left: ["t4"] });
      render(<TaskList />);
      fireEvent.click(title("회고 쓰기"), { ctrlKey: true });
      fireEvent.click(title("리뷰 반영"));
      openMenu("프로젝트");
      fireEvent.click(await screen.findByRole("option", { name: "zk-note" }));
      await settle();
      const change = { kind: "project", to: "p1" };
      expect(applyTogether).toHaveBeenLastCalledWith({
        changes: [
          { taskId: "t3", change },
          { taskId: "t4", change },
        ],
      });
      expect(screen.getByText("1개를 zk-note 프로젝트로 옮겼습니다. 1개는 바꾸지 못했습니다.")).toBeTruthy();

      // One that fails can be tried again.
      applyTogether.mockRejectedValueOnce(new Error("down"));
      fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));
      await settle();
      let answer: (result: object) => void = noop;
      applyTogether.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: "되돌리기" }));
      // Nothing else is done meanwhile, whose 되돌리기 the answer would take away.
      expect(within(bar()!).getByRole<HTMLButtonElement>("button", { name: "상태" }).disabled).toBe(true);
      await act(async () => answer({ undo: [], left: [] }));
      expect(applyTogether).toHaveBeenLastCalledWith({ changes: undo });
      expect(screen.getByText("1개를 되돌렸습니다.")).toBeTruthy();

      applyTogether.mockRejectedValueOnce(new Error("down"));
      openMenu("태그");
      fireEvent.change(await screen.findByPlaceholderText("태그 찾기 또는 새로 적기"), { target: { value: "#급함" } });
      fireEvent.click(screen.getByRole("option", { name: "새 태그 “급함” 달기" }));
      await settle();
      expect(applyTogether.mock.lastCall?.[0].changes[0].change).toEqual({ kind: "tags", add: ["급함"], remove: [] });
      expect(screen.getByText("바꾸지 못했습니다. 바뀐 것은 없습니다.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "되돌리기" })).toBeNull();
    });
  });

  it("narrows the list to one status with the segment, 완료 and 안 하기로 함 apart", () => {
    others = [
      task("t2", "보고서 쓰기", "done", { sortOrder: 2 }),
      task("t4", "리뷰 반영", "in_progress", { sortOrder: 4 }),
      task("t5", "안 할 일", "canceled", { sortOrder: 5 }),
    ];
    render(<TaskList />);
    const shown = () => screen.getAllByRole("checkbox").map((b) => b.getAttribute("aria-label"));

    fireEvent.click(screen.getByRole("button", { name: "진행 중" }));
    expect(shown()).toEqual(["리뷰 반영"]);
    fireEvent.click(screen.getByRole("button", { name: "할 일" }));
    expect(shown()).toEqual(["장보기"]);
    fireEvent.click(screen.getByRole("button", { name: "완료" }));
    expect(shown()).toEqual(["보고서 쓰기"]);
    fireEvent.click(screen.getByRole("button", { name: "안 하기로 함" }));
    expect(shown()).toEqual(["안 할 일"]);
    fireEvent.click(screen.getByRole("button", { name: "전체 4" }));
    expect(shown()).toEqual(["장보기", "리뷰 반영"]);
  });

  it("links each 태스크 to the 노트 it came from, or says it has none", () => {
    others = [task("t3", "회고 쓰기", "todo", { sortOrder: 3 })];
    render(<TaskList />);

    expect(screen.getByRole("link", { name: "12월 13일 일요일" }).getAttribute("href")).toBe("/notes/n1");
    expect(screen.getByText("노트 없음")).toBeTruthy();
  });

  it("finds a 태스크 whose 노트 is in the 휴지통 as one without a 노트", async () => {
    linkedTitle = null;
    render(<TaskList />);
    fireEvent.click(screen.getByRole("button", { name: "노트" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "노트 없음" }));

    expect(screen.getByRole("checkbox", { name: "장보기" })).toBeTruthy();
  });

  it("marks a 태스크 done, and back, from its checkbox", async () => {
    render(<TaskList />);
    fireEvent.click(screen.getByRole("button", { name: "닫힘 1" }));

    fireEvent.click(screen.getByRole("checkbox", { name: "장보기" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "보고서 쓰기" }));
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(setStatus.mock.calls).toEqual([[{ taskId: "t1", status: "done" }], [{ taskId: "t2", status: "todo" }]]);
  });

  it("shows an in-progress 태스크's checkbox as neither done nor not", () => {
    others = [task("t4", "리뷰 반영", "in_progress", { sortOrder: 4 })];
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

    expect(saveDetail).toHaveBeenCalledWith(expect.objectContaining({ taskId: "t1", detail: detailOf("우유 두 통") }));
  });

  it("starts a detail for a 태스크 that has none", async () => {
    shoppingDetail = undefined;
    render(<TaskList />);
    const editor = await openDetail("장보기");

    act(() => {
      editor.chain().focus().insertContent("새 메모").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveDetail).toHaveBeenCalledWith(expect.objectContaining({ taskId: "t1", detail: detailOf("새 메모") }));
  });

  it("shows a detail changed elsewhere while it is open", async () => {
    const { rerender } = render(<TaskList />);
    const editor = await openDetail("장보기");

    shoppingDetail = detailOf("<p>우유와 <strong>빵</strong></p>");
    rerender(<TaskList />);

    expect(editor.getHTML()).toContain("<strong>빵</strong>");
    expect(saveDetail).not.toHaveBeenCalled();
  });

  it("sends a closing edit before the pause is over", async () => {
    render(<TaskList />);
    const editor = await openDetail("장보기");

    act(() => {
      editor.chain().focus("end").insertContent("!").run();
    });
    fireEvent.click(screen.getByRole("button", { name: "장보기 상세" }));

    expect(saveDetail).toHaveBeenCalledWith(expect.objectContaining({ taskId: "t1", detail: detailOf("우유!") }));
  });

  it("reopened before its save lands, keeps that save under the next edit", async () => {
    const land = holdSaves();
    render(<TaskList />);
    const first = await openDetail("장보기");
    act(() => {
      first.chain().focus("end").insertContent(" 두 통").run();
    });
    fireEvent.click(screen.getByRole("button", { name: "장보기 상세" }));

    const again = await openDetail("장보기");
    expect(again.getText()).toBe("우유 두 통");
    act(() => {
      again.chain().focus("end").insertContent("과 빵").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    await land();

    expect(saveDetail).toHaveBeenLastCalledWith(
      expect.objectContaining({ taskId: "t1", detail: detailOf("우유 두 통과 빵") }),
    );
  });

  it("shows a checkbox in the detail as its own 태스크, and sends the detail holding only its reference", async () => {
    shoppingDetail = detailOf(`<p>우유</p>${h.tasks(h.task("", { id: "c" }))}`);
    referred = { c: { title: "빵 사기", status: "done" } };
    render(<TaskList />);
    const editor = await openDetail("장보기");
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(editor.getHTML()).toMatch(/data-task-id="c"[^>]*>.*빵 사기/u);
    expect(editor.getHTML()).toContain('data-checked="true"');

    act(() => {
      editor.chain().focus().setTextSelection(1).insertContent("저지방 ").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveDetail).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: "t1",
        detail: detailOf(`<p>저지방 우유</p>${h.tasks(h.task("", { id: "c" }))}`),
      }),
    );
  });

  describe("a detail saved on another device in the meantime", () => {
    const write = (editor: Editor, text: string) =>
      act(() => {
        editor.chain().focus("end").insertContent(text).run();
      });
    const pause = () => act(() => vi.advanceTimersByTimeAsync(500));
    const savedElsewhere = (text: string, version: number) => {
      shoppingDetail = detailOf(text);
      shoppingVersion = version;
    };
    const sent = () => saveDetail.mock.calls.map(([args]) => args);

    beforeEach(() => {
      shoppingVersion = 4;
    });

    it("is not overwritten: the edit names the version it was made on, and the other device's text is shown again", async () => {
      const { rerender } = render(<TaskList />);
      const editor = await openDetail("장보기");
      saveDetail.mockResolvedValue({ status: "conflict", copyId: "copy1" });

      write(editor, " 두 통");
      savedElsewhere("빵", 5);
      rerender(<TaskList />);
      expect(editor.getText()).toBe("우유 두 통");
      await pause();

      expect(sent()).toEqual([{ taskId: "t1", baseVersion: 4, detail: detailOf("우유 두 통"), saveKey: expect.any(String) }]);
      expect(editor.getText()).toBe("빵");
    });

    it("shows the other device's text as soon as the refusal comes, with nothing typed since", async () => {
      const { rerender } = render(<TaskList />);
      const editor = await openDetail("장보기");
      let refuse!: () => void;
      saveDetail.mockReturnValue(
        new Promise((resolve) => {
          refuse = () => resolve({ status: "conflict", copyId: "copy1" });
        }),
      );
      write(editor, " 두 통");
      await pause();
      savedElsewhere("빵", 5);
      rerender(<TaskList />);
      expect(editor.getText()).toBe("우유 두 통");

      await act(async () => refuse());
      expect(editor.getText()).toBe("빵");
    });

    it("sends what was typed while the refusal was on its way to the same 충돌 사본", async () => {
      const { rerender } = render(<TaskList />);
      const editor = await openDetail("장보기");
      let refuse!: () => void;
      saveDetail.mockReturnValueOnce(
        new Promise((resolve) => {
          refuse = () => resolve({ status: "conflict", copyId: "copy1" });
        }),
      );
      saveDetail.mockResolvedValue({ status: "conflict", copyId: "copy1" });

      savedElsewhere("빵", 5);
      write(editor, " 두 통");
      await pause();
      write(editor, "과 치즈");
      rerender(<TaskList />);
      await act(async () => refuse());
      await pause();

      expect(sent().map((s) => s.detail)).toEqual([detailOf("우유 두 통"), detailOf("우유 두 통과 치즈")]);
      expect(sent()[1]).toMatchObject({ baseVersion: 4, saveKey: sent()[0].saveKey });
      expect(editor.getText()).toBe("빵");
    });

    it("does not refuse an edit made on the same text when only its version moved", async () => {
      const { rerender } = render(<TaskList />);
      const editor = await openDetail("장보기");
      write(editor, " 두 통");
      savedElsewhere("우유", 6);
      rerender(<TaskList />);
      await pause();

      expect(sent()[0]).toMatchObject({ baseVersion: 6, detail: detailOf("우유 두 통") });
    });

    it("shows the other device's text in a detail reopened before the refusal", async () => {
      const { rerender } = render(<TaskList />);
      let refuse!: () => void;
      saveDetail.mockReturnValue(
        new Promise((resolve) => {
          refuse = () => resolve({ status: "conflict", copyId: "copy1" });
        }),
      );
      write(await openDetail("장보기"), " 두 통");
      fireEvent.click(screen.getByRole("button", { name: "장보기 상세" }));
      const again = await openDetail("장보기");
      savedElsewhere("빵", 5);
      rerender(<TaskList />);
      expect(again.getText()).toBe("우유 두 통");

      await act(async () => refuse());
      expect(again.getText()).toBe("빵");
    });

    it("starts from the other device's text for the next edit", async () => {
      const { rerender } = render(<TaskList />);
      const editor = await openDetail("장보기");
      saveDetail.mockResolvedValueOnce({ status: "conflict", copyId: "copy1" });
      write(editor, " 두 통");
      savedElsewhere("빵", 5);
      rerender(<TaskList />);
      await pause();

      write(editor, "과 잼");
      await pause();

      expect(sent()[1]).toMatchObject({ baseVersion: 5, detail: detailOf("빵과 잼") });
      expect(sent()[1].saveKey).not.toBe(sent()[0].saveKey);
    });
  });

  describe("a detail open in two views at once", () => {
    const openTwice = async () => {
      render(
        <>
          <TaskList />
          <TaskList />
        </>,
      );
      for (const button of screen.getAllByRole("button", { name: "장보기 상세" })) {
        fireEvent.click(button);
      }
      const views = await screen.findAllByLabelText("장보기 상세", { selector: "[contenteditable]" });
      return views.map((el) => (el as unknown as { editor: Editor }).editor);
    };
    const type = (editor: Editor, text: string) =>
      act(() => {
        editor
          .chain()
          .insertContentAt(editor.state.doc.content.size - 1, text)
          .run();
      });
    const pause = () => act(() => vi.advanceTimersByTimeAsync(500));

    beforeEach(() => {
      shoppingVersion = 4;
    });

    it("shows in one what was written in the other before it is saved", async () => {
      const land = holdSaves();
      const [a, b] = await openTwice();
      type(a, " 가");
      await pause();
      expect(b.getText()).toBe("우유 가");
      type(b, " 나");
      await pause();

      expect(a.getText()).toBe("우유 가 나");
      await land();
      expect(saveDetail).toHaveBeenCalledTimes(2);
    });

    it("sends edits made in both before either was seen as separate runs, so neither overwrites the other", async () => {
      const land = holdSaves();
      const [a, b] = await openTwice();
      type(a, " 가");
      await pause();
      type(a, " 나");
      type(b, " 다");
      await pause();
      await land();
      await land();

      const calls = saveDetail.mock.calls.map(([args]) => args);
      expect(calls.map((c) => c.detail).slice(1)).toEqual([detailOf("우유 가 나"), detailOf("우유 가 다")]);
      expect(calls[1].saveKey).toBe(calls[0].saveKey);
      expect(calls[2].saveKey).not.toBe(calls[0].saveKey);
      expect(calls[2].baseVersion).toBe(4);
    });
  });

  it("does not take its own quick saves for another device's", async () => {
    shoppingVersion = 4;
    const { rerender } = render(<TaskList />);
    const editor = await openDetail("장보기");
    const land = holdSaves();
    for (const text of [" 두", " 통"]) {
      act(() => {
        editor.chain().focus("end").insertContent(text).run();
      });
      await act(() => vi.advanceTimersByTimeAsync(500));
      rerender(<TaskList />);
    }
    await land();

    const [first, second] = saveDetail.mock.calls.map(([args]) => args);
    expect(second).toMatchObject({ baseVersion: 4, saveKey: first.saveKey, detail: detailOf("우유 두 통") });
  });

  it("sends an edit made after reopening in the run of the save still on its way", async () => {
    shoppingVersion = 4;
    const land = holdSaves();
    render(<TaskList />);
    const first = await openDetail("장보기");
    act(() => {
      first.chain().focus("end").insertContent(" 두 통").run();
    });
    fireEvent.click(screen.getByRole("button", { name: "장보기 상세" }));
    shoppingDetail = detailOf("빵");
    shoppingVersion = 5;
    const again = await openDetail("장보기");
    act(() => {
      again.chain().focus("end").insertContent("과 치즈").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    await land();

    const [one, two] = saveDetail.mock.calls.map(([args]) => args);
    expect(two).toEqual({ ...one, detail: detailOf("우유 두 통과 치즈") });
    expect(two.baseVersion).toBe(4);
  });

  it("makes a 태스크 on Enter, then clears the line for the next one", () => {
    render(<TaskList />);
    const input = screen.getByRole("textbox", { name: "새 태스크" });
    input.focus();

    fireEvent.change(input, { target: { value: "  우유 사기  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "빵 사" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(createTask.mock.calls).toEqual([[{ title: "우유 사기", status: "todo" }]]);
    expect((input as HTMLInputElement).value).toBe("   ");
    expect(document.activeElement).toBe(input);
  });

  it("makes the 태스크 in the segment's status, due today under the 오늘 filter", async () => {
    render(<TaskList />);
    fireEvent.click(screen.getByRole("button", { name: "진행 중" }));
    fireEvent.click(screen.getByRole("button", { name: "기한" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "오늘" }));

    const input = screen.getByRole("textbox", { name: "새 태스크" });
    fireEvent.change(input, { target: { value: "회의 준비" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(createTask).toHaveBeenCalledWith({ title: "회의 준비", status: "in_progress", dueDate: "2026-12-14" });
    expect(screen.getByRole("button", { name: "기한: 오늘" })).toBeTruthy();
  });

  describe("a day in the title of a new 태스크", () => {
    const line = () => screen.getByRole<HTMLInputElement>("textbox", { name: "새 태스크" });
    const type = (value: string) => {
      fireEvent.change(line(), { target: { value } });
      line().setSelectionRange(value.length, value.length);
    };
    const chip = () => screen.queryByRole("button", { name: /기한으로 쓰지 않기$/u });
    const make = () => fireEvent.keyDown(line(), { key: "Enter" });

    it("shows as its 기한 before it is made, and is not in the title after", () => {
      render(<TaskList />);
      type("내일 회의 준비");
      expect(chip()?.textContent).toBe("내일12.15 화");
      expect(line().value).toBe("내일 회의 준비");

      type("1월 4일까지 회의 준비");
      expect(chip()?.textContent).toBe("1월 4일까지2027.1.4 월");
      make();

      expect(createTask.mock.calls).toEqual([[{ title: "회의 준비", status: "todo", dueDate: "2027-01-04" }]]);
      expect(line().value).toBe("");
      expect(chip()).toBeNull();
    });

    it("stays as it was typed once the chip is pressed, however the title goes on", () => {
      render(<TaskList />);
      type("월요일 회의록");
      fireEvent.click(chip()!);
      expect(chip()).toBeNull();
      expect(document.activeElement).toBe(line());

      type("월요일 회의록 정리");
      make();
      expect(createTask.mock.calls).toEqual([[{ title: "월요일 회의록 정리", status: "todo" }]]);

      type("월요일 회의");
      expect(chip()).not.toBeNull();
    });

    it("is taken back by Backspace right after it, which else deletes", () => {
      render(<TaskList />);
      type("회의 내일");
      line().setSelectionRange(2, 2);
      expect(fireEvent.keyDown(line(), { key: "Backspace" })).toBe(true);
      line().setSelectionRange(5, 5);
      expect(fireEvent.keyDown(line(), { key: "Backspace", isComposing: true })).toBe(true);
      expect(fireEvent.keyDown(line(), { key: "Backspace", repeat: true })).toBe(true);
      expect(chip()).not.toBeNull();

      expect(fireEvent.keyDown(line(), { key: "Backspace" })).toBe(false);
      expect(chip()).toBeNull();
      expect(line().value).toBe("회의 내일");
      expect(fireEvent.keyDown(line(), { key: "Backspace" })).toBe(true);

      type("회의 모레");
      make();
      expect(createTask.mock.calls).toEqual([[{ title: "회의", status: "todo", dueDate: "2026-12-16" }]]);
    });
  });

  it("lets go of a filter the new 태스크 cannot meet, so it shows", async () => {
    render(<TaskList />);
    fireEvent.click(screen.getByRole("button", { name: "노트" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "12월 13일 일요일" }));

    const input = screen.getByRole("textbox", { name: "새 태스크" });
    fireEvent.change(input, { target: { value: "회의 준비" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(createTask).toHaveBeenCalledWith({ title: "회의 준비", status: "todo" });
    expect(screen.getByRole("button", { name: "노트" })).toBeTruthy();
  });

  it("offers the line to make a 태스크 when there are none yet", () => {
    empty = true;
    render(<TaskList />);
    expect(screen.getByText(/아직 태스크가 없습니다/u)).toBeTruthy();

    const input = screen.getByRole("textbox", { name: "새 태스크" });
    fireEvent.change(input, { target: { value: "첫 태스크" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(createTask).toHaveBeenCalledWith({ title: "첫 태스크", status: "todo" });
  });

  it("moves a 태스크 no 노트 shows to the 휴지통 without asking", async () => {
    render(<TaskList />);

    fireEvent.click(screen.getByRole("button", { name: "장보기 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "휴지통으로 옮기기" }));
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(references).toHaveBeenCalledWith({ taskId: "t1" });
    expect(trashTask).toHaveBeenCalledWith({ taskId: "t1" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks before moving a 태스크 that 노트 show, saying how many", async () => {
    references.mockResolvedValue(2);
    render(<TaskList />);

    fireEvent.click(screen.getByRole("button", { name: "장보기 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "휴지통으로 옮기기" }));
    const dialog = await screen.findByRole("alertdialog");

    expect(dialog.textContent).toContain("이 태스크가 노트 2곳에 있습니다");
    expect(trashTask).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "휴지통으로 옮기기" }));
    expect(trashTask).toHaveBeenCalledWith({ taskId: "t1" });
  });

  it.each([
    [0, "이 태스크가 노트 1곳에 있습니다"],
    // The saved one may be the same 노트.
    [1, "이 태스크가 노트에 있습니다"],
  ])("asks about a 태스크 in a 노트 not saved yet, with %i saved", async (saved, says) => {
    drafts.outbox.connect(takingAll({ body: () => new Promise(() => {}) }));
    const doc = { type: "doc", content: [{ type: "taskList", content: [{ type: "taskItem", attrs: { taskId: "t1" } }] }] };
    drafts.outbox.changeBody("n1" as Id<"notes">, "회의", JSON.stringify(doc), baseAt(1));
    references.mockResolvedValue(saved);
    render(<TaskList />);

    fireEvent.click(screen.getByRole("button", { name: "장보기 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "휴지통으로 옮기기" }));

    expect((await screen.findByRole("alertdialog")).textContent).toContain(says);
    expect(trashTask).not.toHaveBeenCalled();
  });

  it("keeps the 태스크 when the question is cancelled", async () => {
    references.mockResolvedValue(1);
    render(<TaskList />);

    fireEvent.click(screen.getByRole("button", { name: "장보기 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "휴지통으로 옮기기" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "취소" }));

    expect(trashTask).not.toHaveBeenCalled();
  });

  it("says a row's 번호, 종류, 막힘 and 하위 progress, and folds its 하위 태스크 under it", () => {
    others = [
      task("t2", "로그인 고치기", "todo", {
        sortOrder: 2,
        number: 12,
        projectId: "p1",
        kind: "bug",
        blockedBy: ["t3", "t4"],
      }),
      task("t3", "세션 정리", "in_progress", { sortOrder: 3 }),
      task("t4", "버린 일", "canceled", { sortOrder: 4, closedReason: "duplicate" }),
      task("t5", "재현 조건 적기", "done", { sortOrder: 5, parentId: "t2" }),
      task("t6", "테스트 추가", "todo", { sortOrder: 6, parentId: "t2" }),
    ];
    render(<TaskList />);

    const list = screen.getByRole("list", { name: "날짜 없음" });
    expect(
      within(list)
        .getAllByRole("checkbox")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["장보기", "로그인 고치기", "세션 정리"]);
    const row = within(list).getByRole("checkbox", { name: "로그인 고치기" }).closest("li")!;
    expect(within(row).getByText("#12")).toBeTruthy();
    expect(within(row).getByText("버그")).toBeTruthy();
    expect(within(row).getByText("막힘")).toBeTruthy();
    expect(within(row).getByText("하위 태스크 2개 중 1개 닫힘")).toBeTruthy();
    expect(within(row).getByText("하위 1/2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /닫힘/u, expanded: false }));
    const closed = screen.getByRole("list", { name: "닫힘" });
    expect(within(closed).getByText("중복")).toBeTruthy();
  });

  it("names the 프로젝트 a row is in, its own or the one it follows", () => {
    others = [
      task("t2", "로그인 고치기", "todo", { sortOrder: 2, number: 12, projectId: "p1" }),
      task("t3", "테스트 추가", "todo", { sortOrder: 3, parentId: "t2", followedProjectId: "p1" }),
    ];
    render(<TaskList />);

    const named = (title: string) =>
      within(screen.getByRole("checkbox", { name: title }).closest("li")!).queryByText("zk-note") !== null;
    expect(["로그인 고치기", "테스트 추가", "장보기"].map(named)).toEqual([true, true, false]);
  });

  it("opens a 태스크's page from its 번호, its open link and its menu", async () => {
    others = [task("t2", "로그인 고치기", "todo", { sortOrder: 2, number: 12 })];
    render(<TaskList />);

    expect(screen.getByRole("link", { name: "#12" }).getAttribute("href")).toBe("/tasks/t2");
    expect(screen.getByRole("link", { name: "장보기 열기" }).getAttribute("href")).toBe("/tasks/t1");
    fireEvent.click(screen.getByRole("button", { name: "장보기 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "열기" }));
    expect(navigate).toHaveBeenCalledWith({ to: "/tasks/$taskId", params: { taskId: "t1" } });
  });

  it("is not 막힘 once every 선행 작업 is closed", () => {
    others = [
      task("t2", "로그인 고치기", "todo", { sortOrder: 2, blockedBy: ["t3"] }),
      task("t3", "세션 정리", "done", { sortOrder: 3 }),
    ];
    render(<TaskList />);

    expect(screen.queryByText("막힘")).toBeNull();
  });

  it("narrows by 선행 작업, showing a 태스크 as 시작 가능 once what blocks it is closed", async () => {
    const waiting = task("t2", "로그인 고치기", "todo", { sortOrder: 2, blockedBy: ["t3"] });
    others = [waiting, task("t3", "세션 정리", "in_progress", { sortOrder: 3 })];
    const { rerender } = render(<TaskList />);
    const shown = () => screen.getAllByRole("checkbox").map((b) => b.getAttribute("aria-label"));
    const choose = async (role: string, name: string) => {
      fireEvent.click(screen.getByRole("button", { name: /^선행 작업/u }));
      fireEvent.click(await screen.findByRole(role, { name }));
    };

    await choose("menuitemradio", "막힘");
    expect(shown()).toEqual(["로그인 고치기"]);
    await choose("menuitemradio", "시작 가능");
    expect(shown()).toEqual(["장보기"]);

    others = [waiting, task("t3", "세션 정리", "done", { sortOrder: 3 })];
    rerender(<TaskList />);
    expect(shown()).toEqual(["장보기", "로그인 고치기"]);

    await choose("menuitem", "선행 작업 필터 해제");
    expect(screen.getByRole("button", { name: "닫힘 1" })).toBeTruthy();
  });

  it("shows 초안, 리뷰 중 and 안 하기로 함 segments only when some 태스크 is in them", () => {
    const segments = () =>
      within(screen.getByRole("group", { name: "상태" }))
        .getAllByRole("button")
        .map((b) => b.firstChild?.textContent);
    render(<TaskList />);
    expect(segments()).toEqual(["전체", "할 일", "진행 중", "완료"]);
    cleanup();

    others = [
      task("t2", "설계 메모", "draft", { sortOrder: 2 }),
      task("t3", "PR 보기", "in_review", { sortOrder: 3 }),
      task("t4", "안 할 일", "canceled", { sortOrder: 4 }),
    ];
    render(<TaskList />);
    expect(segments()).toEqual(["전체", "초안", "할 일", "진행 중", "리뷰 중", "완료", "안 하기로 함"]);
  });

  it("makes a 태스크 in the 프로젝트 and 종류 the filters name", async () => {
    render(<TaskList />);
    fireEvent.click(screen.getByRole("button", { name: "프로젝트" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "zk-note" }));
    fireEvent.click(screen.getByRole("button", { name: "종류" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "문서" }));

    const input = screen.getByRole("textbox", { name: "새 태스크" });
    fireEvent.change(input, { target: { value: "ADR 쓰기" } });
    fireEvent.keyDown(input, { key: "Enter" });

    const project = { id: "p1", name: "zk-note" };
    expect(createTask).toHaveBeenCalledWith({ title: "ADR 쓰기", status: "todo", project, kind: "docs" });
    expect(screen.getByRole("button", { name: "프로젝트: zk-note" })).toBeTruthy();
  });

  it("offers no 보관 프로젝트 to filter by", async () => {
    render(<TaskList />);
    fireEvent.click(screen.getByRole("button", { name: "프로젝트" }));
    await screen.findByRole("menuitemradio", { name: "zk-note" });
    expect(screen.queryByRole("menuitemradio", { name: "old" })).toBeNull();
  });

  it("shows how far a 태스크's 완료 조건 are on its row, and none of them as a row or in a count", () => {
    others = [
      task("t2", "로그인 고치기", "todo", {
        sortOrder: 2,
        criteria: [
          { id: "c1", text: "재현된다", done: true },
          { id: "c2", text: "고쳐진다", done: false },
        ],
      }),
    ];
    render(<TaskList />);

    expect(screen.getByText("완료 조건 2개 중 1개 체크")).toBeTruthy();
    expect(screen.getByText("완료 조건 1/2")).toBeTruthy();
    expect(screen.getAllByRole("checkbox").map((b) => b.getAttribute("aria-label"))).toEqual(["장보기", "로그인 고치기"]);
    expect(screen.getByRole("button", { name: "전체 2" })).toBeTruthy();
    expect(screen.getByText(/^2개 남음/u)).toBeTruthy();
  });

  it("draws the 하위 태스크 of a 티켓 right under it and counts them", () => {
    others = [
      task("t2", "로그인 고치기", "todo", { sortOrder: 2, number: 12, projectId: "p1" }),
      task("t3", "세션 정리", "todo", { sortOrder: 3 }),
      task("t4", "문구 고치기", "todo", { sortOrder: 4, parentId: "t2", followedProjectId: "p1" }),
    ];
    render(<TaskList />);

    const rows = within(screen.getByRole("list", { name: "날짜 없음" })).getAllByRole("listitem");
    expect(
      rows.map((row) => [
        within(row).getByRole("checkbox").getAttribute("aria-label"),
        within(row).queryByText("하위 태스크") !== null,
      ]),
    ).toEqual([
      ["장보기", false],
      ["로그인 고치기", false],
      ["문구 고치기", true],
      ["세션 정리", false],
    ]);
    expect(screen.getByText(/^4개 남음/u)).toBeTruthy();
  });

  it("says that older closed 태스크 are left out once a closed status fills its share, whatever is filtered", async () => {
    const closed = (count: number) =>
      Array.from({ length: count }, (_, i) => task(`c${i}`, `끝남 ${i}`, "done", { sortOrder: i }));
    const note = () => screen.queryByText(/최근에 닫은 200개까지만 보이고/u);
    others = closed(199);
    const { rerender } = render(<TaskList />);
    expect(note()).toBeNull();

    others = closed(200);
    rerender(<TaskList />);
    expect(note()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "할 일" }));
    expect(note()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "완료" }));
    fireEvent.click(screen.getByRole("button", { name: "종류" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "버그" }));
    expect(screen.getByText("조건에 맞는 태스크가 없습니다.")).toBeTruthy();
    expect(note()).toBeTruthy();
  });

  it("links to the 휴지통 with how many 태스크 are in it", () => {
    trashed = [{ _id: "x1" }, { _id: "x2" }];
    render(<TaskList />);

    expect(screen.getByRole("link", { name: "휴지통 2" }).getAttribute("href")).toBe("/tasks/trash");
  });
});
