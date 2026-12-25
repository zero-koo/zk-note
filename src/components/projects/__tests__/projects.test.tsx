/**
 * The 프로젝트 list and a 프로젝트's page (ADR-0022): what they show, and
 * which backend change each control asks for.
 */

import { cleanup, fireEvent, render as renderBare, screen, waitFor, within } from "@testing-library/react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { mutationOf } from "~/test-mutation.ts";
import { draftsWrapper, testDrafts } from "../../drafts/testing.tsx";
import { ProjectList } from "../ProjectList.tsx";
import { ProjectPage } from "../ProjectPage.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: vi.fn(),
}));

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params = {}, children }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a href={to.replace(/\$(?<name>\w+)/gu, (_, key: string) => params[key])}>{children}</a>
  ),
  useNavigate: () => navigate,
}));

vi.mock("../../tasks/TaskDetailEditor", () => ({ TaskDetailEditor: () => <div>상세 편집기</div> }));

let drafts: Drafts;
const render = (ui: ReactElement) => renderBare(ui, { wrapper: draftsWrapper(drafts) });

const LIST = [
  { _id: "p1", name: "zk-note", nextNumber: 13, color: "green" },
  { _id: "p2", name: "blog", nextNumber: 1 },
  { _id: "p3", name: "old", nextNumber: 4, archivedAt: 1 },
];
const open = (todo: number, inReview = 0) => [
  { status: "draft", count: 0 },
  { status: "todo", count: todo },
  { status: "in_progress", count: 0 },
  { status: "in_review", count: inReview },
];

const task = (number: number, title: string, status: string, more: Record<string, unknown> = {}) => ({
  task: {
    _id: `t${number}`,
    _creationTime: 0,
    title,
    status,
    number,
    projectId: "p1",
    sortOrder: number,
    tags: [],
    updatedAt: 0,
    ...more,
  },
  blocked: false,
  progress: null as null | { closed: number; total: number },
});

let page: { project: Record<string, unknown>; rows: ReturnType<typeof task>[]; cut: boolean } | null;
let contents: { tasks: number; followers: number; stranded: number; tooMany: boolean };
const mutations: Record<string, ReturnType<typeof vi.fn>> = {};
const called = (name: string) => mutations[name];

beforeEach(async () => {
  drafts = await testDrafts();
  page = {
    project: LIST[0],
    rows: [
      { ...task(1, "캘린더 버그", "todo", { kind: "bug", blockedBy: ["elsewhere"] }), blocked: true },
      task(2, "끝난 일", "done"),
      { ...task(3, "문서 쓰기", "in_review", { kind: "docs" }), progress: { closed: 1, total: 3 } },
    ],
    cut: false,
  };
  contents = { tasks: 3, followers: 5, stranded: 0, tooMany: false };
  for (const name of Object.keys(mutations)) {
    delete mutations[name];
  }
  vi.mocked(useConvex).mockReturnValue({} as never);
  vi.mocked(useMutation).mockImplementation(((ref: never) => {
    const name = getFunctionName(ref);
    mutations[name] ??= vi.fn().mockResolvedValue(null);
    return mutationOf(mutations[name]);
  }) as never);
  vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) => {
    if (args === "skip") {
      return;
    }
    switch (getFunctionName(ref)) {
      case "projects:list":
        return LIST;
      case "projects:overview":
        return [
          { _id: "p2", name: "blog", archived: false, open: open(0), activeAt: 2 },
          { _id: "p1", name: "zk-note", archived: false, open: open(3, 1), activeAt: 1 },
          { _id: "p3", name: "old", archived: true, open: open(0), activeAt: 0 },
        ];
      case "projects:get":
        return page;
      case "projects:contents":
        return contents;
    }
  }) as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function choose(project: string, item: string) {
  fireEvent.click(screen.getByRole("button", { name: `${project} 메뉴` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}
const dialog = async () => within(await screen.findByRole("alertdialog"));

describe("<ProjectList />", () => {
  it("lists each 프로젝트 with its open 태스크, 보관 ones folded away", () => {
    render(<ProjectList />);
    const rows = within(screen.getByRole("list", { name: "프로젝트" })).getAllByRole("listitem");
    expect(rows.map((row) => within(row).getByRole("link").textContent)).toEqual(["blog", "zk-note"]);
    expect(within(rows[1]).getByText("4개 열림")).toBeTruthy();
    expect(
      within(rows[1])
        .getAllByRole("img")
        .map((i) => i.getAttribute("aria-label")),
    ).toEqual(["할 일 3개", "리뷰 중 1개"]);
    expect(within(rows[1]).getByRole("link").getAttribute("href")).toBe("/projects/p1");

    expect(screen.queryByText("old")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "보관한 프로젝트 1" }));
    expect(screen.getByText("old")).toBeTruthy();
  });

  it("makes a 프로젝트, and says why when the name is taken", async () => {
    render(<ProjectList />);
    const input = screen.getByRole("textbox", { name: "새 프로젝트 이름" }) as HTMLInputElement;
    const submit = () => fireEvent.submit(screen.getByRole("form", { name: "프로젝트 만들기" }));

    fireEvent.change(input, { target: { value: "old" } });
    submit();
    expect(screen.getByRole("alert").textContent).toContain("보관한 프로젝트 「old」");
    expect(called("projects:create")).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: " dotfiles " } });
    submit();
    expect(called("projects:create")).toHaveBeenCalledWith({ name: "dotfiles" });
    await waitFor(() => expect(input.value).toBe(""));
  });

  it("renames after saying the old address stops working", async () => {
    render(<ProjectList />);
    await choose("zk-note", "이름 바꾸기");
    const ask = await dialog();
    expect(ask.getByText(/옛 이름으로는 찾지 못하니/u).textContent).toContain("「zk-note#번호」");
    const input = ask.getByRole("textbox", { name: "프로젝트 이름" });

    fireEvent.change(input, { target: { value: "blog" } });
    expect(ask.getByRole("alert").textContent).toContain("이미 있습니다");
    fireEvent.change(input, { target: { value: "제로노트" } });
    fireEvent.click(ask.getByRole("button", { name: "이름 바꾸기" }));
    expect(called("projects:rename")).toHaveBeenCalledWith({ projectId: "p1", name: "제로노트" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("puts one in 보관 and brings one back", async () => {
    render(<ProjectList />);
    await choose("zk-note", "보관");
    expect(called("projects:setArchived")).toHaveBeenCalledWith({ projectId: "p1", archived: true });

    fireEvent.click(screen.getByRole("button", { name: "보관한 프로젝트 1" }));
    await choose("old", "보관 해제");
    expect(called("projects:setArchived")).toHaveBeenLastCalledWith({ projectId: "p3", archived: false });
  });

  it("changes the color and takes it away", async () => {
    render(<ProjectList />);
    const colors = async () => {
      fireEvent.click(screen.getByRole("button", { name: "zk-note 메뉴" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "색" }));
      return within(await screen.findByRole("menu", { name: "색" }));
    };

    let menu = await colors();
    expect(menu.getByRole("menuitemradio", { checked: true }).textContent).toBe("초록");
    fireEvent.click(menu.getByRole("menuitemradio", { name: "보라" }));
    expect(called("projects:setColor")).toHaveBeenLastCalledWith({ projectId: "p1", color: "purple" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    menu = await colors();
    fireEvent.click(menu.getByRole("menuitemradio", { name: "색 없음" }));
    expect(called("projects:setColor")).toHaveBeenLastCalledWith({ projectId: "p1", color: null });
  });

  it("deletes one that holds 태스크 only once told where they go", async () => {
    render(<ProjectList />);
    await choose("zk-note", "지우기");
    const ask = await dialog();
    const confirm = ask.getByRole("button", { name: "프로젝트 지우기" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(ask.getByText(/하위 태스크 5개도 함께/u)).toBeTruthy();

    fireEvent.click(ask.getByRole("radio", { name: "다른 프로젝트로 옮기기" }));
    expect(confirm.disabled).toBe(true);
    fireEvent.click(ask.getByRole("button", { name: "옮길 프로젝트" }));
    expect((await screen.findAllByRole("menuitemradio")).map((o) => o.textContent)).toEqual(["blog"]);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "blog" }));
    fireEvent.click(confirm);
    expect(called("projects:remove")).toHaveBeenCalledWith({
      projectId: "p1",
      placement: { to: "project", projectId: "p2" },
    });
  });

  it("deletes an empty one without asking about 태스크", async () => {
    contents = { tasks: 0, followers: 0, stranded: 0, tooMany: false };
    render(<ProjectList />);
    await choose("blog", "지우기");
    const ask = await dialog();
    expect(ask.queryByRole("radio")).toBeNull();
    fireEvent.click(ask.getByRole("button", { name: "프로젝트 지우기" }));
    expect(called("projects:remove")).toHaveBeenCalledWith({ projectId: "p2", placement: undefined });
  });
});

describe("deleting a 프로젝트 that cannot go or takes more along", () => {
  it("says why one past the limit cannot be deleted, and offers no choice", async () => {
    contents = { tasks: 1000, followers: 0, stranded: 0, tooMany: true };
    render(<ProjectList />);
    await choose("zk-note", "지우기");
    const ask = await dialog();
    expect(ask.getByText(/1000개를 넘어/u)).toBeTruthy();
    expect(ask.queryByRole("radio")).toBeNull();
    expect((ask.getByRole("button", { name: "프로젝트 지우기" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("tells of 하위 태스크 that go to the 휴지통 after their 상위", async () => {
    contents = { tasks: 0, followers: 0, stranded: 4, tooMany: false };
    render(<ProjectList />);
    await choose("zk-note", "지우기");
    expect((await dialog()).getByText(/하위 태스크 4개는/u)).toBeTruthy();
  });
});

describe("<ProjectPage />", () => {
  it("says when it does not show every 태스크", () => {
    const { rerender } = render(<ProjectPage projectId="p1" />);
    expect(screen.queryByText("더 있을 수 있음")).toBeNull();
    page = { ...page!, cut: true };
    rerender(<ProjectPage projectId="p1" />);
    expect(screen.getByText("더 있을 수 있음")).toBeTruthy();
  });

  const titles = (list: string) =>
    within(screen.getByRole("list", { name: list }))
      .getAllByRole("checkbox")
      .map((box) => box.getAttribute("aria-label"));

  const narrowTo = async (option: string) => {
    fireEvent.click(screen.getByRole("button", { name: /^선행 작업/u }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: option }));
  };

  it("lists its 태스크 in 번호 order with 막힘 and 하위 진행, closed ones folded away", () => {
    render(<ProjectPage projectId="p1" />);
    expect(titles("열림")).toEqual(["캘린더 버그", "문서 쓰기"]);
    expect(screen.getByText("하위 1/3")).toBeTruthy();
    expect(screen.queryByText("끝난 일")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "닫힘 1" }));
    expect(titles("닫힘")).toEqual(["끝난 일"]);
  });

  it("narrows by status and 선행 작업", async () => {
    page!.rows.push(task(4, "새 화면", "todo"));
    render(<ProjectPage projectId="p1" />);
    await narrowTo("시작 가능");
    expect(titles("열림")).toEqual(["새 화면"]);
    await narrowTo("막힘");
    expect(titles("열림")).toEqual(["캘린더 버그"]);
    fireEvent.click(screen.getByRole("button", { name: "리뷰 중" }));
    expect(screen.getByText("조건에 맞는 태스크가 없습니다.")).toBeTruthy();
  });

  it("makes a new 태스크 in the 프로젝트, dropping 막힘 so it shows", async () => {
    render(<ProjectPage projectId="p1" />);
    await narrowTo("막힘");
    const input = screen.getByRole("textbox", { name: "새 태스크" });
    fireEvent.change(input, { target: { value: "새 일" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect([...drafts.outbox.unsent().made.values()]).toMatchObject([
      { kind: "newTask", task: { title: "새 일", status: "todo", project: { id: "p1", name: "zk-note" } } },
    ]);
    expect(screen.getByRole("button", { name: "선행 작업" })).toBeTruthy();
    expect(titles("열림")).toEqual(["캘린더 버그", "문서 쓰기", "새 일"]);
  });

  it("takes no new 태스크 in 보관 and offers the way back", () => {
    page = { project: LIST[2], rows: [], cut: false };
    render(<ProjectPage projectId="p3" />);
    expect(screen.queryByRole("textbox", { name: "새 태스크" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "보관 해제" }));
    expect(called("projects:setArchived")).toHaveBeenCalledWith({ projectId: "p3", archived: false });
  });

  it("says it is in 보관 in the 그래프 too, which has no way back of its own", () => {
    page = { project: LIST[2], rows: [], cut: false };
    render(<ProjectPage projectId="p3" />);
    fireEvent.click(screen.getByRole("button", { name: "그래프" }));
    expect(screen.queryByRole("button", { name: "보관 해제" })).toBeNull();
    expect(screen.getByText("보관 중 · 열린 태스크 0개")).toBeTruthy();
  });

  it("goes back to the list once the 프로젝트 is deleted", async () => {
    render(<ProjectPage projectId="p1" />);
    await choose("zk-note", "지우기");
    const ask = await dialog();
    fireEvent.click(ask.getByRole("radio", { name: "프로젝트 없이 두기" }));
    fireEvent.click(ask.getByRole("button", { name: "프로젝트 지우기" }));
    expect(called("projects:remove")).toHaveBeenCalledWith({ projectId: "p1", placement: { to: "none" } });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/projects" }));
  });

  it("says when the 프로젝트 cannot be found", () => {
    page = null;
    render(<ProjectPage projectId="nope" />);
    expect(screen.getByText("이 프로젝트를 찾을 수 없습니다.")).toBeTruthy();
  });
});
