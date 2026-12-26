/**
 * The 태스크 page (issue #71, ADR-0018): what it shows of a 태스크 and its
 * ties, and which backend change each control asks for.
 */

import { act, cleanup, fireEvent, render as renderBare, screen, within } from "@testing-library/react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { type ReactElement, type ReactNode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection.tsx";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { mutationOf } from "~/test-mutation.ts";
import type { TaskChange } from "../../../../convex/taskChange.ts";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing.tsx";
import { TaskPage } from "../TaskPage.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params = {}, children }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a href={to.replace(/\$(?<name>\w+)/gu, (_, key: string) => params[key])}>{children}</a>
  ),
}));

const openExternal = vi.fn();
vi.mock("~/lib/platform", () => ({ usePlatform: () => ({ openExternal }) }));

// The detail editor is the 태스크 목록's and tested there.
vi.mock("../TaskDetailEditor", () => ({
  TaskDetailEditor: ({ onFilled }: { onFilled: () => void }) => {
    useEffect(onFilled);
    return <div>상세 편집기</div>;
  },
}));

let drafts: Drafts;
/** Each change of a 태스크 the server was sent. */
let sent: ({ taskId: string } & TaskChange)[];
const render = (ui: ReactElement) => renderBare(ui, { wrapper: draftsWrapper(drafts) });

const NOW = new Date(2026, 11, 21, 19, 0).getTime();

const summary = (_id: string, title: string, status: string, number?: number) => ({
  _id,
  title,
  status,
  number,
  deleted: false,
});

function taskDoc(more: Record<string, unknown> = {}) {
  return {
    _id: "t1",
    _creationTime: 0,
    userId: "u1",
    title: "로그인 고치기",
    status: "in_progress",
    sortOrder: 1,
    tags: [],
    updatedAt: 0,
    number: 12,
    projectId: "p1",
    kind: "bug",
    parentId: "t9",
    blockedBy: ["t3"],
    links: [{ url: "https://github.com/zero-koo/zk-note/pull/75", title: "세션 고침" }],
    ...more,
  };
}

let page: Record<string, unknown>;
let events: Record<string, unknown>[];

/** tasks.list: every live 태스크, the pickers' candidates. */
const LIST = [
  { _id: "t1", title: "로그인 고치기", status: "in_progress", number: 12, projectId: "p1", parentId: "t9" },
  { _id: "t2", title: "재현 조건 적기", status: "done", parentId: "t1" },
  { _id: "t3", title: "세션 정리", status: "todo", number: 3, projectId: "p1" },
  { _id: "t4", title: "문서 쓰기", status: "todo", number: 4, projectId: "p1" },
  { _id: "t5", title: "하위의 하위", status: "todo", parentId: "t2" },
  { _id: "t9", title: "인증 개편", status: "todo", number: 9, projectId: "p1" },
];

const mutations: Record<string, ReturnType<typeof vi.fn>> = {};
const called = (name: string) => mutations[name];

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  drafts = await testDrafts();
  sent = [];
  drafts.outbox.connect(
    takingAll({
      task: ({ taskId, change }) => {
        sent.push({ taskId, ...change });
        return new Promise(() => {});
      },
    }),
  );
  page = {
    task: taskDoc(),
    project: { _id: "p1", name: "zk-note" },
    followedProject: null,
    parent: summary("t9", "인증 개편", "todo", 9),
    duplicateOf: null,
    blockers: [summary("t3", "세션 정리", "todo", 3)],
    children: [summary("t2", "재현 조건 적기", "done"), summary("t6", "테스트 추가", "todo")],
  };
  events = [
    { _id: "e1", _creationTime: NOW - 3 * 3_600_000, kind: "status", from: "todo", to: "in_progress" },
    { _id: "e2", _creationTime: NOW - 5 * 60_000, kind: "comment", body: "재현했다" },
    { _id: "e3", _creationTime: NOW - 60_000 * 2, kind: "comment", body: "PR 올림", author: "codex" },
  ];
  for (const name of Object.keys(mutations)) {
    delete mutations[name];
  }
  vi.mocked(useMutation).mockImplementation(((ref: never) => {
    const name = getFunctionName(ref);
    mutations[name] ??= vi.fn().mockResolvedValue(name === "projects:create" ? "p-new" : null);
    return mutationOf(mutations[name]);
  }) as never);
  vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) => {
    if (args === "skip") {
      return;
    }
    switch (getFunctionName(ref)) {
      case "tasks:get":
        return page;
      case "tasks:list":
        return LIST;
      case "projects:list":
        return [
          { _id: "p1", name: "zk-note", nextNumber: 13 },
          { _id: "p2", name: "blog", nextNumber: 1 },
          { _id: "p3", name: "old", nextNumber: 4, archivedAt: 1 },
        ];
      case "taskEvents:list":
        return events;
    }
  }) as never);
});

afterEach(() => {
  drafts.outbox.close();
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const property = (name: string) => screen.getByText(name, { selector: "dt" }).parentElement as HTMLElement;

async function pick(trigger: HTMLElement, query: string, option: RegExp) {
  fireEvent.click(trigger);
  await act(() => vi.advanceTimersByTimeAsync(0));
  const input = await screen.findByPlaceholderText(/찾기/u);
  fireEvent.change(input, { target: { value: query } });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

describe("<TaskPage />", () => {
  it("shows the 태스크's title, 번호, 프로젝트 and every property", () => {
    render(<TaskPage taskId="t1" />);

    expect((screen.getByRole("textbox", { name: "태스크 제목" }) as HTMLTextAreaElement).value).toBe("로그인 고치기");
    expect(screen.getByText("#12")).toBeTruthy();
    expect(within(property("상태")).getByRole("button", { name: "상태 바꾸기" }).textContent).toContain("진행 중");
    expect(within(property("프로젝트")).getByText("zk-note")).toBeTruthy();
    expect(within(property("종류")).getByText("버그")).toBeTruthy();
    expect(within(property("상위")).getByRole("link").getAttribute("href")).toBe("/tasks/t9");
    expect(within(property("선행 작업")).getByRole("link").textContent).toContain("세션 정리");
    expect(within(property("링크")).getByRole("link").textContent).toBe("PR #75세션 고침");
    expect(screen.getByRole("img", { name: "하위 태스크 2개 중 1개 닫힘" })).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "하위 태스크" }))
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["재현 조건 적기", "테스트 추가"]);
  });

  describe("완료 조건", () => {
    const CRITERIA = [
      { id: "c1", text: "재현된다", done: true },
      { id: "c2", text: "고쳐진다", done: false },
      { id: "c3", text: "테스트가 있다", done: false },
    ];
    const menu = async (name: string, item: string) => {
      fireEvent.click(screen.getByRole("button", { name: `${name} 메뉴` }));
      fireEvent.click(await screen.findByRole("menuitem", { name: item }));
    };
    const section = () => within(screen.getByRole("region", { name: "완료 조건" }));

    beforeEach(() => {
      page = { ...page, task: taskDoc({ criteria: CRITERIA }) };
      render(<TaskPage taskId="t1" />);
    });

    it("lists them in order with how many are checked, apart from the 하위 태스크", () => {
      expect(
        section()
          .getAllByRole("checkbox")
          .map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-checked")]),
      ).toEqual([
        ["재현된다", "true"],
        ["고쳐진다", "false"],
        ["테스트가 있다", "false"],
      ]);
      expect(section().getByRole("img", { name: "완료 조건 3개 중 1개 체크" })).toBeTruthy();
      expect(screen.getByRole("img", { name: "하위 태스크 2개 중 1개 닫힘" })).toBeTruthy();
    });

    it("checks one, naming only that one, and leaves the 태스크's status alone", () => {
      fireEvent.click(section().getByRole("checkbox", { name: "고쳐진다" }));
      expect(sent).toEqual([
        {
          taskId: "t1",
          kind: "criterion",
          id: "c2",
          from: { text: "고쳐진다", done: false },
          to: { text: "고쳐진다", done: true },
        },
      ]);
      expect(section().getByRole("checkbox", { name: "고쳐진다" }).getAttribute("aria-checked")).toBe("true");
    });

    it("adds one on Enter", () => {
      const input = section().getByRole("textbox", { name: "완료 조건 추가" });
      fireEvent.change(input, { target: { value: " 문서가 맞다 " } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(sent).toEqual([
        {
          taskId: "t1",
          kind: "criterion",
          id: expect.any(String),
          from: null,
          to: { text: "문서가 맞다", done: false },
        },
      ]);
      expect((input as HTMLInputElement).value).toBe("");
      expect(section().getByRole("checkbox", { name: "문서가 맞다" })).toBeTruthy();
    });

    it("rewords one when it loses focus, but not to nothing", () => {
      const text = section().getByRole("textbox", { name: "완료 조건 고치기: 고쳐진다" });
      fireEvent.change(text, { target: { value: "  " } });
      fireEvent.blur(text);
      expect(sent).toEqual([]);
      expect((text as HTMLTextAreaElement).value).toBe("고쳐진다");

      fireEvent.change(text, { target: { value: "다시 고쳐진다" } });
      fireEvent.blur(text);
      expect(sent).toMatchObject([{ id: "c2", from: { text: "고쳐진다" }, to: { text: "다시 고쳐진다", done: false } }]);
    });

    it("moves one up and down and deletes it from its menu, all shown before the backend answers", async () => {
      const shown = () =>
        section()
          .getAllByRole("checkbox")
          .map((box) => box.getAttribute("aria-label"));
      await menu("고쳐진다", "위로");
      expect(shown()).toEqual(["고쳐진다", "재현된다", "테스트가 있다"]);
      await menu("재현된다", "아래로");
      expect(shown()).toEqual(["고쳐진다", "테스트가 있다", "재현된다"]);
      await menu("테스트가 있다", "지우기");
      expect(shown()).toEqual(["고쳐진다", "재현된다"]);
      expect(drafts.outbox.unsent().taskChanges.map(({ change }) => change)).toEqual([
        { kind: "criterionMove", id: "c2", beforeId: "c1" },
        { kind: "criterionMove", id: "c1", beforeId: null },
        { kind: "criterion", id: "c3", from: { text: "테스트가 있다", done: false }, to: null },
      ]);
    });
  });

  it("says when the 태스크 cannot be found", () => {
    page = null as never;
    render(<TaskPage taskId="nope" />);
    expect(screen.getByText("이 태스크를 찾을 수 없습니다.")).toBeTruthy();
  });

  it("sets any of the six statuses from the status menu", async () => {
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "상태 바꾸기" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "리뷰 중" }));

    expect(sent).toEqual([{ taskId: "t1", kind: "status", from: "in_progress", to: "in_review" }]);
  });

  it("sets, changes and takes away the 기한, but not one of a year half typed", () => {
    render(<TaskPage taskId="t1" />);
    const date = () => screen.getByLabelText<HTMLInputElement>("기한");
    fireEvent.change(date(), { target: { value: "0002-12-24" } });
    expect(sent).toEqual([]);
    fireEvent.change(date(), { target: { value: "2026-12-24" } });
    fireEvent.blur(date());
    expect(date().value).toBe("2026-12-24");
    fireEvent.click(screen.getByRole("button", { name: "기한 빼기" }));
    expect(date().value).toBe("");
    expect(sent).toEqual([{ taskId: "t1", kind: "dueDate", from: null, to: "2026-12-24" }]);
    expect(drafts.outbox.unsent().taskChanges.at(-1)?.change).toEqual({ kind: "dueDate", from: "2026-12-24", to: null });
  });

  it("adds, changes and takes away the 시각 of a 기한, and offers none without one", () => {
    const { unmount } = render(<TaskPage taskId="t1" />);
    expect(screen.queryByRole("button", { name: "시각" })).toBeNull();
    unmount();

    page = { ...page, task: taskDoc({ dueDate: "2026-12-24" }) };
    render(<TaskPage taskId="t1" />);
    const time = () => screen.getByLabelText<HTMLInputElement>("기한의 시각");
    const last = () => drafts.outbox.unsent().taskChanges.at(-1)?.change;
    const day = { kind: "dueDate", from: "2026-12-24", to: "2026-12-24" };
    fireEvent.click(screen.getByRole("button", { name: "시각" }));
    expect(document.activeElement).toBe(time());
    fireEvent.blur(time());
    expect(screen.queryByLabelText("기한의 시각")).toBeNull();
    expect(sent).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "시각" }));
    fireEvent.change(time(), { target: { value: "15:00" } });
    fireEvent.blur(time());
    expect(time().value).toBe("15:00");
    expect(last()).toEqual({ ...day, time: { from: null, to: "15:00" } });
    fireEvent.change(time(), { target: { value: "" } });
    fireEvent.blur(time());
    expect(time().value).toBe("15:00");
    fireEvent.click(screen.getByRole("button", { name: "시각 빼기" }));
    expect(screen.queryByLabelText("기한의 시각")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("기한").value).toBe("2026-12-24");
  });

  describe("반복", () => {
    const shown = () => within(property("반복"));
    const menu = async () => fireEvent.click(await shown().findByRole("button", { name: "반복 바꾸기" }));
    const show = (more: Record<string, unknown>) => {
      page = { ...page, task: taskDoc(more) };
      render(<TaskPage taskId="t1" />);
    };
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    const weekly = { rule: { every: "week", on: [1] }, timeZone };

    it("is chosen from the days the 기한 falls on", async () => {
      show({ dueDate: "2027-02-28" });
      await menu();
      const options = await screen.findAllByRole("menuitemradio");
      expect(options.map((option) => option.textContent)).toEqual([
        ...["매일", "평일", "매주 일요일", "매달 28일", "매달 마지막 날", "매년 2월 28일"],
      ]);
      fireEvent.click(options[4]);
      expect(called("tasks:setRepeat")).toHaveBeenCalledWith({
        taskId: "t1",
        repeat: { rule: { every: "month", day: 31 }, timeZone },
      });
    });

    it("takes more days of the week, each choice on top of the last, and never none", () => {
      show({ dueDate: "2026-12-28", repeat: weekly });
      expect(shown().getByRole("button", { name: "반복 바꾸기" }).textContent).toBe("매주 월요일");
      fireEvent.click(shown().getByRole("button", { name: "월요일" }));
      expect(called("tasks:setRepeat")).not.toHaveBeenCalled();
      fireEvent.click(shown().getByRole("button", { name: "금요일" }));
      fireEvent.click(shown().getByRole("button", { name: "수요일" }));
      expect(called("tasks:setRepeat")).toHaveBeenLastCalledWith({
        taskId: "t1",
        repeat: { rule: { every: "week", on: [1, 3, 5] }, timeZone },
      });
      expect(shown().getByRole("button", { name: "반복 바꾸기" }).textContent).toBe("매주 월·수·금");
    });

    it("is ended apart from closing", async () => {
      show({ dueDate: "2026-12-28", repeat: weekly });
      await menu();
      fireEvent.click(await screen.findByRole("menuitem", { name: "반복 끝내기" }));
      expect(called("tasks:setRepeat")).toHaveBeenCalledWith({ taskId: "t1", repeat: null });
    });

    it("needs a 기한", () => {
      show({});
      expect(shown().queryByRole("button")).toBeNull();
      expect(shown().getByText("기한을 정하면 반복할 수 있습니다")).toBeTruthy();
    });

    it("of a closed 태스크 is only shown, with the way to the next", () => {
      show({ status: "done", dueDate: "2026-12-28", repeat: weekly, next: { taskId: "t7", madeAt: 1 } });
      expect(shown().getByText("매주 월요일")).toBeTruthy();
      expect(shown().queryByRole("button")).toBeNull();
      expect(shown().getByRole("link", { name: "다음 태스크 열기" }).getAttribute("href")).toBe("/tasks/t7");
    });

    it("goes with the 기한 before the server has answered", () => {
      show({ dueDate: "2026-12-28", repeat: weekly });
      fireEvent.click(screen.getByRole("button", { name: "기한 빼기" }));
      expect(shown().queryByText("매주 월요일")).toBeNull();
    });
  });

  it("offline takes edits of the 태스크's own values, and none of what ties it to others", async () => {
    vi.mocked(useConvex).mockReturnValue({
      connectionState: () => ({ isWebSocketConnected: false }),
      subscribeToConnectionState: () => () => {},
    } as never);
    render(
      <ConnectionProvider isConfirmed={true}>
        <TaskPage taskId="t1" />
      </ConnectionProvider>,
    );
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    const isDisabled = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name }).disabled;
    expect(isDisabled("상태 바꾸기")).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>("기한").disabled).toBe(false);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "완료 조건 추가" }).disabled).toBe(false);
  });

  it("closes the 태스크 as a 중복 of the one picked", async () => {
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "상태 바꾸기" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "중복으로 닫기…" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.change(await screen.findByPlaceholderText(/찾기/u), { target: { value: "#4" } });
    fireEvent.click(await screen.findByRole("option", { name: /문서 쓰기/u }));

    expect(called("tasks:updateStatus")).toHaveBeenCalledWith({
      taskId: "t1",
      status: "canceled",
      closedReason: "duplicate",
      duplicateOf: "t4",
    });
  });

  it("shows why and when a closed 태스크 was closed", () => {
    page = {
      ...page,
      task: taskDoc({ status: "canceled", closedReason: "duplicate", duplicateOf: "t4", closedAt: NOW - 2 * 3_600_000 }),
      duplicateOf: summary("t4", "문서 쓰기", "todo", 4),
    };
    render(<TaskPage taskId="t1" />);

    const status = property("상태");
    expect(within(status).getByRole("button", { name: "상태 바꾸기" }).textContent).toContain("중복");
    expect(within(status).getByRole("link").textContent).toContain("문서 쓰기");
    expect(within(status).getByText("2시간 전 닫음")).toBeTruthy();
  });

  it("names no 원본 of one opened again, though the kept answer still has it", () => {
    page = { ...page, task: taskDoc({ status: "todo" }), duplicateOf: summary("t4", "문서 쓰기", "todo", 4) };
    render(<TaskPage taskId="t1" />);
    expect(within(property("상태")).queryByText("원본")).toBeNull();
  });

  it("moves the 태스크 to another 프로젝트, to a new one, or out of any", async () => {
    render(<TaskPage taskId="t1" />);
    await pick(screen.getByRole("button", { name: "프로젝트 바꾸기" }), "bl", /blog/u);
    expect(called("tasks:setProject")).toHaveBeenLastCalledWith({ taskId: "t1", projectId: "p2" });

    await pick(screen.getByRole("button", { name: "프로젝트 바꾸기" }), "dotfiles", /새 프로젝트/u);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(called("projects:create")).toHaveBeenCalledWith({ name: "dotfiles" });
    expect(called("tasks:setProject")).toHaveBeenLastCalledWith({ taskId: "t1", projectId: "p-new" });

    await pick(screen.getByRole("button", { name: "프로젝트 바꾸기" }), "", /프로젝트에서 빼기/u);
    expect(called("tasks:setProject")).toHaveBeenLastCalledWith({ taskId: "t1", projectId: null });
  });

  it("offers a new 프로젝트 before anything is typed, though there are some already", async () => {
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "프로젝트 바꾸기" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual([
      "blog",
      "zk-note",
      "프로젝트에서 빼기",
      "새 프로젝트 만들기…",
    ]);

    fireEvent.click(screen.getByRole("option", { name: "새 프로젝트 만들기…" }));
    const input = screen.getByPlaceholderText("새 프로젝트 이름");
    fireEvent.change(input, { target: { value: "blo" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["새 프로젝트 “blo” 만들기"]);
    fireEvent.click(screen.getByRole("option"));
    expect(called("projects:create")).toHaveBeenCalledWith({ name: "blo" });
  });

  it("offers no 보관 프로젝트, and says so when its name is typed", async () => {
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "프로젝트 바꾸기" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.change(await screen.findByPlaceholderText(/찾기/u), { target: { value: "old" } });
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(screen.getByRole("alert").textContent).toContain("보관한 프로젝트");
  });

  it("shows the 프로젝트 a 하위 태스크 follows, without a 번호", () => {
    page = {
      ...page,
      task: taskDoc({ projectId: undefined, number: undefined }),
      project: null,
      followedProject: { _id: "p1", name: "zk-note" },
    };
    render(<TaskPage taskId="t1" />);
    expect(within(property("프로젝트")).getByText("zk-note")).toBeTruthy();
    expect(within(property("프로젝트")).getByText("상위 태스크의 프로젝트를 따릅니다")).toBeTruthy();
    expect(screen.getByRole("link", { name: "zk-note" }).getAttribute("href")).toBe("/projects/p1");
  });

  it("sets and clears the 종류", async () => {
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "종류 바꾸기" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "문서" }));
    expect(called("tasks:update")).toHaveBeenLastCalledWith({ taskId: "t1", kind: "docs" });

    fireEvent.click(screen.getByRole("button", { name: "종류 바꾸기" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "종류 없음" }));
    expect(called("tasks:update")).toHaveBeenLastCalledWith({ taskId: "t1", kind: null });
  });

  it("offers as 상위 only what is not this 태스크 or below it, and clears it", async () => {
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "상위 바꾸기" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    const offered = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(offered).toEqual(["#3세션 정리zk-note", "#4문서 쓰기zk-note", "#9인증 개편zk-note"]);
    fireEvent.click(screen.getByRole("option", { name: /세션 정리/u }));
    expect(called("tasks:update")).toHaveBeenLastCalledWith({ taskId: "t1", parentId: "t3" });

    fireEvent.click(screen.getByRole("button", { name: "상위 풀기" }));
    expect(called("tasks:update")).toHaveBeenLastCalledWith({ taskId: "t1", parentId: null });
  });

  it("adds a 선행 작업 from the picker and takes one away", async () => {
    render(<TaskPage taskId="t1" />);
    await pick(screen.getByRole("button", { name: "선행 작업 추가" }), "문서", /문서 쓰기/u);
    expect(called("tasks:addBlocker")).toHaveBeenCalledWith({ taskId: "t1", blockerId: "t4" });

    fireEvent.click(screen.getByRole("button", { name: "선행 작업 빼기: 세션 정리" }));
    expect(called("tasks:removeBlocker")).toHaveBeenCalledWith({ taskId: "t1", blockerId: "t3" });
  });

  it("does not offer a 태스크 the server has not made yet", async () => {
    drafts.outbox.connect(takingAll({ newTask: () => new Promise(() => {}) }));
    drafts.outbox.makeTask({ title: "문서 고치기" });
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "선행 작업 추가" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "문서" } });
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["#4문서 쓰기zk-note"]);
  });

  it("adds a link with a title, removes one, and opens one outside the app", () => {
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "링크 추가" }));
    fireEvent.change(screen.getByRole("textbox", { name: "주소" }), {
      target: { value: " https://github.com/zero-koo/zk-note/tree/main " },
    });
    fireEvent.click(screen.getByRole("button", { name: "추가" }));
    expect(called("tasks:update")).toHaveBeenLastCalledWith({
      taskId: "t1",
      links: [
        { url: "https://github.com/zero-koo/zk-note/pull/75", title: "세션 고침" },
        { url: "https://github.com/zero-koo/zk-note/tree/main" },
      ],
    });

    fireEvent.click(screen.getByRole("button", { name: "링크 빼기: PR #75" }));
    expect(called("tasks:update")).toHaveBeenLastCalledWith({ taskId: "t1", links: [] });

    fireEvent.click(within(property("링크")).getByRole("link"));
    expect(openExternal).toHaveBeenCalledWith("https://github.com/zero-koo/zk-note/pull/75");
  });

  it("refuses a link that is not an http or https address, saying so, until it is fixed", () => {
    render(<TaskPage taskId="t1" />);
    fireEvent.click(screen.getByRole("button", { name: "링크 추가" }));
    const address = screen.getByRole("textbox", { name: "주소" });
    fireEvent.change(address, { target: { value: "main" } });
    fireEvent.click(screen.getByRole("button", { name: "추가" }));

    expect(called("tasks:update")).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("https://");
    expect(address.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(address, { target: { value: "https://github.com/zero-koo/zk-note/tree/main" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "추가" }));
    expect(called("tasks:update")).toHaveBeenCalledTimes(1);
  });

  it("lists status changes and comments with who and when", () => {
    render(<TaskPage taskId="t1" />);
    const lines = within(screen.getByRole("list", { name: "타임라인" })).getAllByRole("listitem");

    expect(lines[0].textContent).toBe("나상태를 할 일 → 진행 중으로 바꿈3시간 전");
    expect(lines[1].textContent).toContain("나5분 전");
    expect(lines[1].textContent).toContain("재현했다");
    expect(lines[2].textContent).toContain("codex2분 전");
    expect(within(lines[2]).queryByRole("button", { name: "댓글 지우기" })).toBeNull();
  });

  it("posts a comment on ⌘↵ and removes one of the 소유자's", async () => {
    render(<TaskPage taskId="t1" />);
    const box = screen.getByRole("textbox", { name: "댓글" });
    fireEvent.change(box, { target: { value: "  리뷰 반영함  " } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(called("taskEvents:addComment")).toHaveBeenCalledWith({ taskId: "t1", body: "리뷰 반영함" });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect((box as HTMLTextAreaElement).value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "댓글 지우기" }));
    expect(called("taskEvents:removeComment")).toHaveBeenCalledWith({ eventId: "e2" });
  });

  it("posts a comment once however often it is pressed, and again when it could not be", async () => {
    render(<TaskPage taskId="t1" />);
    let refuse = (_: Error) => {};
    called("taskEvents:addComment").mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          refuse = reject;
        }),
    );
    const box = screen.getByRole("textbox", { name: "댓글" }) as HTMLTextAreaElement;
    const button = screen.getByRole("button", { name: "댓글 달기" }) as HTMLButtonElement;
    fireEvent.change(box, { target: { value: "리뷰 반영함" } });
    fireEvent.click(button);
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    expect(button.disabled).toBe(true);
    expect(called("taskEvents:addComment")).toHaveBeenCalledTimes(1);

    refuse(new Error("500"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(box.value).toBe("리뷰 반영함");
    fireEvent.click(button);
    expect(called("taskEvents:addComment")).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(box.value).toBe("");
  });

  it("renames the 태스크 when the title loses focus", () => {
    render(<TaskPage taskId="t1" />);
    const title = screen.getByRole("textbox", { name: "태스크 제목" });
    fireEvent.change(title, { target: { value: "로그인 세션 고치기" } });
    fireEvent.blur(title);

    expect(sent).toEqual([{ taskId: "t1", kind: "title", from: "로그인 고치기", to: "로그인 세션 고치기" }]);
  });
});
