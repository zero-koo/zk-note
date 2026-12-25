/**
 * Tests for <Sidebar /> — issue #7: every 노트 is listed, and each create /
 * rename / 휴지통 reaches the outbox with the right arguments.
 *
 * `convex/react` and the router are external boundaries and are mocked: the
 * backend's own rules (ownership, cycles, the delete policy) are tested
 * against convex-test in convex/*.test.ts, not here.
 */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from "vitest";
import { act, render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import React from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { NOTE_LIST_LIMIT } from "../../../../convex/limits";
import type { Id } from "../../../../convex/_generated/dataModel";
import { PlatformProvider, getPlatform } from "~/lib/platform";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing";
import type { Drafts } from "~/lib/drafts/drafts";
import type { SendEdit } from "~/lib/drafts/outbox";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection";
// The first export loads this, with the whole editor. Loaded here it is not on the clock of the test that exports.
import "~/lib/editor/export-note";
import { Sidebar, NEW_NOTE_TITLE } from "../Sidebar";

// Few enough rows to draw in a test.
vi.mock("../../../../convex/limits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../convex/limits")>()),
  NOTE_LIST_LIMIT: 3,
}));

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: vi.fn(),
}));

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    children,
    className,
    to,
  }: {
    to: string;
    params?: { noteId: string };
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={params ? `/notes/${params.noteId}` : to} className={className}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useParams: () => ({}),
}));

const fid = (s: string) => s as Id<"folders">;
const nid = (s: string) => s as Id<"notes">;

const DATA = {
  folders: [
    { _id: fid("f-work"), name: "업무", sortOrder: 1 },
    { _id: fid("f-proj"), name: "프로젝트", parentId: fid("f-work"), sortOrder: 1 },
    { _id: fid("f-home"), name: "개인", sortOrder: 2 },
  ],
  notes: [
    { _id: nid("n-root"), title: "루트 노트" },
    { _id: nid("n-plan"), title: "계획", folderId: fid("f-proj") },
  ],
};

/** What the 휴지통 holds. */
let trashed: object[];

/** One mock per backend function, keyed by its "module:name". */
let mutations: Record<string, ReturnType<typeof vi.fn>>;

// Resolved up front, so the provider shows its children on the first render.
beforeAll(async () => void (await getPlatform()));

let drafts: Drafts;
/** What the outbox has the server do, all of which it takes. */
const sent = { newNote: vi.fn(), title: vi.fn(), move: vi.fn(), trash: vi.fn() };

beforeEach(async () => {
  drafts = await testDrafts();
  const taking = takingAll();
  const sending = Object.fromEntries(
    Object.entries(sent).map(([kind, seen]) => [
      kind,
      (edit: never) => seen(edit) ?? taking[kind as keyof typeof sent](edit),
    ]),
  ) as Partial<SendEdit>;
  drafts.outbox.connect({ ...taking, ...sending });
  mutations = {};
  trashed = [];
  vi.mocked(useQuery).mockImplementation(((ref: never) => {
    const name = getFunctionName(ref);
    return name === "notes:trashed" ? trashed : name === "favorites:list" ? [] : DATA;
  }) as never);
  vi.mocked(useMutation).mockImplementation(((ref: never) => {
    const name = getFunctionName(ref);
    mutations[name] ??= vi.fn(async () => (name === "folders:create" ? "f-new" : null));
    return mutations[name];
  }) as never);
});

afterEach(() => {
  drafts.outbox.close();
  cleanup();
  vi.clearAllMocks();
});

const show = (sidebar = <Sidebar />) => {
  const Drafts = draftsWrapper(drafts);
  return render(
    <PlatformProvider>
      <Drafts>{sidebar}</Drafts>
    </PlatformProvider>,
  );
};
const openMenu = (title: string) => fireEvent.click(screen.getByRole("button", { name: `${title} 메뉴` }));
const choose = async (title: string, item: string) => {
  openMenu(title);
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};
/** The 노트's link is what a row is known by. */
const named = (name: string) => screen.queryByRole("link", { name });
const row = (name: string) => named(name)!.closest("li")!;

describe("Sidebar", () => {
  it("shows a loading state until the tree arrives", () => {
    vi.mocked(useQuery).mockReturnValue(undefined);
    show();
    expect(document.querySelector("[data-loading]")).toBeTruthy();
    expect(screen.queryByText("아직 노트가 없습니다.")).toBeNull();
  });

  it("lists every 노트 by title, one in a 폴더 among the others, and no 폴더", () => {
    show();

    const list = screen.getByRole("list", { name: "노트 목록" });
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["계획", "루트 노트"]);
    expect(screen.queryByText("업무")).toBeNull();
    expect(screen.queryByRole("button", { name: /폴더/ })).toBeNull();
  });

  it("says where to look for older 노트 once the list is as long as it gets, and that it takes a connection", async () => {
    const upTo = (count: number) => {
      const notes = Array.from({ length: count }, (_, i) => ({ _id: `n${i}`, title: `노트 ${i}` }));
      vi.mocked(useQuery).mockImplementation(((ref: never) =>
        getFunctionName(ref) === "notes:trashed" ? trashed : { folders: [], notes }) as never);
    };
    upTo(NOTE_LIST_LIMIT - 1);
    show();
    expect(screen.queryByText(/검색에서 찾습니다/)).toBeNull();
    cleanup();

    upTo(NOTE_LIST_LIMIT);
    show();
    expect(screen.getByText(/최근에 만든 노트 3개까지만 보입니다. 더 오래된 것은 검색에서 찾습니다/)).toBeTruthy();
    cleanup();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(useConvex).mockReturnValue({
      connectionState: () => ({ isWebSocketConnected: false }),
      subscribeToConnectionState: () => () => {},
    } as never);
    show(
      <ConnectionProvider isConfirmed={false}>
        <Sidebar />
      </ConnectionProvider>,
    );
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    vi.useRealTimers();
    expect(screen.getByText(/연결되면 검색에서 찾습니다/)).toBeTruthy();
  });

  it("links each 노트 to the 노트 화면", () => {
    show();

    const link = within(row("계획")).getByRole("link");
    expect(link.getAttribute("href")).toBe("/notes/n-plan");
  });

  it("creates a 노트 at root and opens it, without waiting for the server's answer", async () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "새 노트" }));

    expect(navigate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sent.newNote).toHaveBeenCalled());
    const [[{ noteId, title, folderId }]] = sent.newNote.mock.calls;
    expect([title, folderId]).toEqual([NEW_NOTE_TITLE, null]);
    expect(navigate).toHaveBeenCalledWith({
      to: "/notes/$noteId",
      params: { noteId },
      state: { isNewNote: true },
    });
  });

  it("renames a 노트's title", async () => {
    show();

    await choose("계획", "이름 변경");
    const input = screen.getByRole("textbox", { name: "새 이름" });
    fireEvent.change(input, { target: { value: "새 계획" } });
    fireEvent.blur(input);

    await waitFor(() =>
      expect(sent.title).toHaveBeenCalledWith(expect.objectContaining({ noteId: "n-plan", from: "계획", to: "새 계획" })),
    );
  });

  it("does not rename on Escape or to an empty name", async () => {
    show();

    await choose("계획", "이름 변경");
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });

    await choose("계획", "이름 변경");
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(sent.title).not.toHaveBeenCalled();
  });
});

describe("휴지통", () => {
  it("moves a 노트 there from its menu, before the server has answered", async () => {
    sent.trash.mockReturnValue(new Promise(() => {}));
    show();
    await choose("계획", "휴지통으로 옮기기");
    await waitFor(() => expect(sent.trash).toHaveBeenCalledWith(expect.objectContaining({ noteId: "n-plan", to: true })));
    expect(named("계획")).toBeNull();
  });

  it("links to it, with how many 노트 it holds", () => {
    trashed = [{ _id: "x1" }, { _id: "x2" }];
    show();
    expect(screen.getByRole("link", { name: /휴지통/ }).getAttribute("href")).toBe("/notes/trash");
    expect(screen.getByRole("link", { name: "휴지통 휴지통의 노트 2개" })).toBeTruthy();
  });

  it("takes a 노트 with the server out of reach, and makes one", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(useConvex).mockReturnValue({
      connectionState: () => ({ isWebSocketConnected: false }),
      subscribeToConnectionState: () => () => {},
    } as never);
    drafts.outbox.close();
    drafts = await testDrafts();
    show(
      <ConnectionProvider isConfirmed={false}>
        <Sidebar />
      </ConnectionProvider>,
    );
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    await choose("계획", "휴지통으로 옮기기");
    fireEvent.click(screen.getByRole("button", { name: "새 노트" }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    vi.useRealTimers();

    expect(named("계획")).toBeNull();
    expect(row(NEW_NOTE_TITLE)).toBeTruthy();
    expect(navigate.mock.calls[0][0].params.noteId).toMatch(/^local-/);
  });
});

describe("내보내기", () => {
  const BODY = {
    version: 3,
    doc: JSON.stringify({
      type: "doc",
      content: [
        { type: "taskList", content: [{ type: "taskItem", attrs: { taskId: "t1" }, content: [{ type: "paragraph" }] }] },
      ],
    }),
  };

  function serve(answers: Record<string, unknown>) {
    vi.mocked(useConvex).mockReturnValue({
      query: async (ref: never) => {
        const name = getFunctionName(ref);
        if (!(name in answers)) throw new Error(`cannot answer ${name}`);
        return answers[name];
      },
    } as never);
  }
  const exportPlan = () => choose("계획", "마크다운으로 내보내기");

  it("saves the stored 노트 as .md without opening it", async () => {
    const saveFile = vi.spyOn(await getPlatform(), "saveFile").mockResolvedValue();
    serve({
      "notes:get": { title: "계획" },
      "notes:getBody": BODY,
      "tasks:lookup": [{ taskId: "t1", task: { title: "다른 곳에서 바꾼 제목", status: "done" } }],
    });
    show();

    await exportPlan();

    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    const [name, blob] = saveFile.mock.calls[0];
    expect(name).toBe("계획.md");
    expect(await blob.text()).toBe("- [x] 다른 곳에서 바꾼 제목\n");
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so when the 노트 could not be read, and saves nothing", async () => {
    const saveFile = vi.spyOn(await getPlatform(), "saveFile").mockResolvedValue();
    serve({ "notes:get": { title: "계획" } });
    show();

    await exportPlan();

    expect((await screen.findByRole("alert")).textContent).toContain("노트를 내보내지 못했습니다.");
    expect(saveFile).not.toHaveBeenCalled();
  });
});
