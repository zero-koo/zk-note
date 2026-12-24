/**
 * Tests for <Sidebar /> — issue #7: the tree shows 폴더 and 노트 as a
 * hierarchy, and every create / rename / move / delete reaches the outbox or
 * the right mutation with the right arguments.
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
import type { Id } from "../../../../convex/_generated/dataModel";
import { PlatformProvider, getPlatform } from "~/lib/platform";
import { draftsWrapper, madeId, takingAll, testDrafts } from "../../drafts/testing";
import type { Drafts } from "~/lib/drafts/drafts";
import type { SendEdit } from "~/lib/drafts/outbox";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection";
// The first export loads this, with the whole editor. Loaded here it is not on the clock of the test that exports.
import "~/lib/editor/export-note";
import { Sidebar, NEW_FOLDER_NAME, NEW_NOTE_TITLE } from "../Sidebar";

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
  vi.mocked(useQuery).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "notes:trashed" ? trashed : DATA) as never);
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
/** The 폴더's button and the 노트's link are what a row is known by. */
const named = (name: string) => screen.queryByRole("link", { name }) ?? screen.queryByRole("button", { name });
const row = (name: string) => named(name)!.closest("li")!;

describe("Sidebar", () => {
  it("shows a loading state until the tree arrives", () => {
    vi.mocked(useQuery).mockReturnValue(undefined);
    show();
    expect(document.querySelector("[data-loading]")).toBeTruthy();
    expect(screen.queryByText("아직 노트가 없습니다.")).toBeNull();
  });

  it("draws 폴더 and 노트 as a hierarchy", () => {
    show();

    const work = row("업무");
    expect(work.contains(row("프로젝트"))).toBe(true);
    expect(row("프로젝트").contains(row("계획"))).toBe(true);
    expect(within(row("개인")).queryByRole("listitem")).toBeNull();
    // the root 노트 is not inside any 폴더
    expect(work.contains(row("루트 노트"))).toBe(false);
  });

  it("links each 노트 to the 노트 화면", () => {
    show();

    const link = within(row("계획")).getByRole("link");
    expect(link.getAttribute("href")).toBe("/notes/n-plan");
  });

  it("collapses and expands a 폴더", () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "업무", expanded: true }));
    expect(named("프로젝트")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "업무, 노트 1개", expanded: false }));
    expect(row("프로젝트")).toBeTruthy();
  });

  it("creates a 노트 at root and opens it", async () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "새 노트" }));

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    const [[{ noteId, title, folderId }]] = sent.newNote.mock.calls;
    expect([title, folderId]).toEqual([NEW_NOTE_TITLE, null]);
    expect(navigate).toHaveBeenCalledWith({
      to: "/notes/$noteId",
      params: { noteId: madeId(noteId) },
      state: { isNewNote: true },
    });
  });

  it("creates a 노트 inside a 폴더", async () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "개인에 새 노트" }));

    await waitFor(() => expect(sent.newNote).toHaveBeenCalledWith(expect.objectContaining({ folderId: "f-home" })));
  });

  it("creates a sub-폴더 and puts it straight into rename", async () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "업무에 새 폴더" }));

    await waitFor(() =>
      expect(mutations["folders:create"]).toHaveBeenCalledWith({
        name: NEW_FOLDER_NAME,
        parentId: "f-work",
      }),
    );
  });

  it("renames a 폴더 on Enter, trimming the name", async () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "개인 이름 변경" }));
    const input = screen.getByRole("textbox", { name: "새 이름" });
    fireEvent.change(input, { target: { value: "  가족  " } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(mutations["folders:rename"]).toHaveBeenCalledWith({
        folderId: "f-home",
        name: "가족",
      }),
    );
    expect(screen.queryByRole("textbox")).toBeNull();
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

  it("does not rename on Escape or to an empty name", () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "개인 이름 변경" }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "개인 이름 변경" }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(mutations["folders:rename"]).not.toHaveBeenCalled();
  });

  it("moves a 노트 to another 폴더 through the picker", async () => {
    show();

    await choose("루트 노트", "이동");
    fireEvent.change(screen.getByRole("combobox", { name: "이동할 위치" }), {
      target: { value: "f-home" },
    });

    await waitFor(() =>
      expect(sent.move).toHaveBeenCalledWith(
        expect.objectContaining({ noteId: "n-root", to: { id: "f-home", name: "개인" } }),
      ),
    );
  });

  it("moves a 노트 back to root", async () => {
    show();

    await choose("계획", "이동");
    fireEvent.change(screen.getByRole("combobox", { name: "이동할 위치" }), {
      target: { value: "" },
    });

    await waitFor(() => expect(sent.move).toHaveBeenCalledWith(expect.objectContaining({ noteId: "n-plan", to: null })));
  });

  it("does not offer a 폴더 its own subtree as a destination", () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "업무 이동" }));
    const options = within(screen.getByRole("combobox", { name: "이동할 위치" })).getAllByRole("option");

    expect(options.map((o) => o.textContent?.trim())).toEqual(["최상위", "개인"]);
  });

  it("moves a 폴더 into another 폴더", async () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "개인 이동" }));
    fireEvent.change(screen.getByRole("combobox", { name: "이동할 위치" }), {
      target: { value: "f-proj" },
    });

    await waitFor(() =>
      expect(mutations["folders:move"]).toHaveBeenCalledWith({
        folderId: "f-home",
        parentId: "f-proj",
      }),
    );
  });

  it("keeps what a key chose until Enter, and Escape gives it up", async () => {
    show();
    const pick = () => screen.getByRole("combobox", { name: "이동할 위치" });

    fireEvent.click(screen.getByRole("button", { name: "개인 이동" }));
    fireEvent.keyDown(pick(), { key: "p" });
    fireEvent.change(pick(), { target: { value: "f-work" } });
    fireEvent.keyDown(pick(), { key: "Escape" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(document.activeElement).toBe(named("개인"));

    fireEvent.click(screen.getByRole("button", { name: "개인 이동" }));
    fireEvent.keyDown(pick(), { key: "ArrowDown" });
    fireEvent.change(pick(), { target: { value: "f-work" } });
    fireEvent.keyDown(pick(), { key: "ArrowDown" });
    fireEvent.change(pick(), { target: { value: "f-proj" } });
    expect(mutations["folders:move"]).not.toHaveBeenCalled();
    fireEvent.keyDown(pick(), { key: "Enter" });

    await waitFor(() => expect(mutations["folders:move"].mock.calls).toEqual([[{ folderId: "f-home", parentId: "f-proj" }]]));
  });

  it("deletes a 폴더 only after confirming", async () => {
    show();

    fireEvent.click(screen.getByRole("button", { name: "업무 삭제" }));
    expect(mutations["folders:remove"]).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "삭제 확인" }));

    await waitFor(() =>
      expect(mutations["folders:remove"]).toHaveBeenCalledWith({
        folderId: "f-work",
      }),
    );
  });

  it("shows an error when the backend refuses a move", async () => {
    show();
    mutations["folders:move"] = vi.fn(async () => {
      throw new Error("Not found or not owned: folders");
    });

    fireEvent.click(screen.getByRole("button", { name: "프로젝트 이동" }));
    fireEvent.change(screen.getByRole("combobox", { name: "이동할 위치" }), {
      target: { value: "f-home" },
    });

    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});

describe("Sidebar drag and drop", () => {
  /** happy-dom has no DataTransfer, so the drop carries a minimal stand-in. */
  function dataTransfer() {
    const store = new Map<string, string>();
    return {
      get types() {
        return [...store.keys()];
      },
      setData: (k: string, v: string) => void store.set(k, v),
      getData: (k: string) => store.get(k) ?? "",
      effectAllowed: "",
    };
  }

  function drag(from: HTMLElement, onto: HTMLElement) {
    const dt = dataTransfer();
    fireEvent.dragStart(from.querySelector("[draggable]")!, { dataTransfer: dt });
    fireEvent.dragOver(onto, { dataTransfer: dt });
    fireEvent.drop(onto, { dataTransfer: dt });
  }

  it("moves a dropped 노트 into the 폴더 it lands on", async () => {
    show();

    drag(row("루트 노트"), row("개인").querySelector("[draggable]")!);

    await waitFor(() =>
      expect(sent.move).toHaveBeenCalledWith(
        expect.objectContaining({ noteId: "n-root", to: { id: "f-home", name: "개인" } }),
      ),
    );
  });

  it("ignores a 폴더 dropped into its own descendant", () => {
    show();

    drag(row("업무"), row("프로젝트").querySelector("[draggable]")!);

    expect(mutations["folders:move"]).not.toHaveBeenCalled();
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
    // A 폴더 is the server's to change.
    expect(screen.getByRole("button", { name: "새 폴더" })).toHaveProperty("disabled", true);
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
