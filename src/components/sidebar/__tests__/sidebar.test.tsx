/**
 * Tests for <Sidebar /> — issue #7: the tree shows 폴더 and 노트 as a
 * hierarchy, and every create / rename / move / delete reaches the right
 * mutation with the right arguments.
 *
 * `convex/react` and the router are external boundaries and are mocked: the
 * backend's own rules (ownership, cycles, the delete policy) are tested
 * against convex-test in convex/*.test.ts, not here.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import React from "react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Sidebar, NEW_FOLDER_NAME, NEW_NOTE_TITLE } from "../Sidebar";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    children,
    className,
  }: {
    params: { noteId: string };
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={`/notes/${params.noteId}`} className={className}>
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

/** One mock per backend function, keyed by its "module:name". */
let mutations: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  mutations = {};
  vi.mocked(useQuery).mockReturnValue(DATA);
  vi.mocked(useMutation).mockImplementation(((ref: never) => {
    const name = getFunctionName(ref);
    mutations[name] ??= vi.fn(async () =>
      name === "notes:create" ? "n-new" : name === "folders:create" ? "f-new" : null,
    );
    return mutations[name];
  }) as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const row = (name: string) => screen.getByRole("treeitem", { name });

describe("Sidebar", () => {
  it("shows a loading state until the tree arrives", () => {
    vi.mocked(useQuery).mockReturnValue(undefined);
    render(<Sidebar />);
    expect(screen.getByText("불러오는 중…")).toBeTruthy();
  });

  it("draws 폴더 and 노트 as a hierarchy", () => {
    render(<Sidebar />);

    const work = row("업무");
    const proj = within(work).getByRole("treeitem", { name: "프로젝트" });
    within(proj).getByRole("treeitem", { name: "계획" });
    expect(within(row("개인")).queryByRole("treeitem")).toBeNull();
    // the root 노트 is not inside any 폴더
    expect(within(work).queryByRole("treeitem", { name: "루트 노트" })).toBeNull();
    expect(row("루트 노트")).toBeTruthy();
  });

  it("links each 노트 to the 노트 화면", () => {
    render(<Sidebar />);

    const link = within(row("계획")).getByRole("link");
    expect(link.getAttribute("href")).toBe("/notes/n-plan");
  });

  it("collapses and expands a 폴더", () => {
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "업무 접기" }));
    expect(screen.queryByRole("treeitem", { name: "프로젝트" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "업무 펼치기" }));
    expect(row("프로젝트")).toBeTruthy();
  });

  it("creates a 노트 at root and opens it", async () => {
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "새 노트" }));

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: "/notes/$noteId",
        params: { noteId: "n-new" },
      }),
    );
    expect(mutations["notes:create"]).toHaveBeenCalledWith({
      title: NEW_NOTE_TITLE,
      content: "",
      folderId: undefined,
    });
  });

  it("creates a 노트 inside a 폴더", async () => {
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "개인에 새 노트" }));

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(mutations["notes:create"]).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: "f-home" }),
    );
  });

  it("creates a sub-폴더 and puts it straight into rename", async () => {
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "업무에 새 폴더" }));

    await waitFor(() =>
      expect(mutations["folders:create"]).toHaveBeenCalledWith({
        name: NEW_FOLDER_NAME,
        parentId: "f-work",
      }),
    );
  });

  it("renames a 폴더 on Enter, trimming the name", async () => {
    render(<Sidebar />);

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
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "계획 이름 변경" }));
    const input = screen.getByRole("textbox", { name: "새 이름" });
    fireEvent.change(input, { target: { value: "새 계획" } });
    fireEvent.blur(input);

    await waitFor(() =>
      expect(mutations["notes:update"]).toHaveBeenCalledWith({
        noteId: "n-plan",
        title: "새 계획",
      }),
    );
  });

  it("does not rename on Escape or to an empty name", () => {
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "개인 이름 변경" }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "개인 이름 변경" }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(mutations["folders:rename"]).not.toHaveBeenCalled();
  });

  it("moves a 노트 to another 폴더 through the picker", async () => {
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "루트 노트 이동" }));
    fireEvent.change(screen.getByRole("combobox", { name: "이동할 위치" }), {
      target: { value: "f-home" },
    });

    await waitFor(() =>
      expect(mutations["notes:move"]).toHaveBeenCalledWith({
        noteId: "n-root",
        folderId: "f-home",
      }),
    );
  });

  it("moves a 노트 back to root", async () => {
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "계획 이동" }));
    fireEvent.change(screen.getByRole("combobox", { name: "이동할 위치" }), {
      target: { value: "" },
    });

    await waitFor(() =>
      expect(mutations["notes:move"]).toHaveBeenCalledWith({
        noteId: "n-plan",
        folderId: undefined,
      }),
    );
  });

  it("does not offer a 폴더 its own subtree as a destination", () => {
    render(<Sidebar />);

    fireEvent.click(screen.getByRole("button", { name: "업무 이동" }));
    const options = within(
      screen.getByRole("combobox", { name: "이동할 위치" }),
    ).getAllByRole("option");

    expect(options.map((o) => o.textContent?.trim())).toEqual(["최상위", "개인"]);
  });

  it("moves a 폴더 into another 폴더", async () => {
    render(<Sidebar />);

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

  it("deletes a 폴더 only after confirming", async () => {
    render(<Sidebar />);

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
    render(<Sidebar />);
    mutations["notes:move"] = vi.fn(async () => {
      throw new Error("Not found or not owned: folders");
    });

    fireEvent.click(screen.getByRole("button", { name: "루트 노트 이동" }));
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
    render(<Sidebar />);

    drag(row("루트 노트"), row("개인").querySelector("[draggable]")!);

    await waitFor(() =>
      expect(mutations["notes:move"]).toHaveBeenCalledWith({
        noteId: "n-root",
        folderId: "f-home",
      }),
    );
  });

  it("ignores a 폴더 dropped into its own descendant", () => {
    render(<Sidebar />);

    drag(row("업무"), row("프로젝트").querySelector("[draggable]")!);

    expect(mutations["folders:move"]).not.toHaveBeenCalled();
  });
});
