/** 태그 on screen (ADR-0038): the list that leads to one, its 노트, and what a rename says before it is done. */

import { cleanup, fireEvent, render as renderBare, screen, waitFor, within } from "@testing-library/react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { baseAt } from "~/lib/drafts/edits.ts";
import { mutationOf } from "~/test-mutation.ts";
import { draftsWrapper, testDrafts } from "../../drafts/testing.tsx";
import { SidebarTags } from "../SidebarTags.tsx";
import { TagPage } from "../TagPage.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: vi.fn(),
}));

const navigate = vi.fn();
let search: { tag?: string } = {};
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params = {},
    search: query,
    children,
    "aria-current": current,
  }: {
    to: string;
    params?: Record<string, string>;
    search?: { tag: string };
    children: ReactNode;
    "aria-current"?: "page";
  }) => (
    <a
      href={to.replace(/\$(?<name>\w+)/gu, (_, key: string) => params[key]) + (query ? `?tag=${query.tag}` : "")}
      aria-current={current}
    >
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useSearch: () => search,
}));

const NOTES = [
  { _id: "n1", title: "제주 일정", isDailyNote: false, tags: ["여행/제주"] },
  { _id: "n2", title: "2026-12-25", isDailyNote: true, tags: ["여행", "일"] },
];

let drafts: Drafts;
let tagged: { notes: typeof NOTES; cut: boolean } | undefined;
let rename: ReturnType<typeof vi.fn>;
const render = (ui: ReactElement) => renderBare(ui, { wrapper: draftsWrapper(drafts) });

beforeEach(async () => {
  drafts = await testDrafts();
  tagged = { notes: NOTES, cut: false };
  search = {};
  rename = vi.fn().mockResolvedValue(null);
  vi.mocked(useConvex).mockReturnValue({} as never);
  vi.mocked(useMutation).mockReturnValue(mutationOf(rename) as never);
  vi.mocked(useQuery).mockImplementation(((ref: never) => {
    switch (getFunctionName(ref)) {
      case "tags:list":
        return tagged;
      case "tags:usage":
        return { notes: 3, inTrash: 1 };
    }
  }) as never);
});

afterEach(() => {
  cleanup();
  navigate.mockReset();
  localStorage.clear();
});

describe("태그 in the sidebar", () => {
  const list = () => screen.getByRole("list", { name: "태그 바로가기" });

  it("leads to each 태그, marks the open one, and folds", () => {
    search = { tag: "여행/제주" };
    render(<SidebarTags />);
    const links = within(list()).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/tags?tag=여행", "/tags?tag=여행/제주", "/tags?tag=일"]);
    expect(links.filter((link) => link.getAttribute("aria-current") === "page")).toEqual([links[1]]);
    fireEvent.click(screen.getByRole("button", { name: "태그" }));
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("says how to make the first one, and when not all are there", () => {
    tagged = { notes: [], cut: true };
    render(<SidebarTags />);
    expect(screen.getByText("노트에 #태그를 적으면 모입니다.")).toBeTruthy();
    expect(screen.getByText("태그가 많아 일부만 보입니다.")).toBeTruthy();
  });
});

describe("a 태그's screen", () => {
  const openMenu = async (item: string) => {
    fireEvent.click(screen.getByRole("button", { name: "#여행 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
    return screen.findByRole("alertdialog");
  };

  it("lists the 노트 with it and with those under it", () => {
    render(<TagPage tag="여행" />);
    const links = within(screen.getByRole("list", { name: "#여행 노트" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/notes/n1", "/notes/n2"]);
    expect(links[0].textContent).toContain("#제주");
  });

  it("leads back to the 태그 it is under", () => {
    render(<TagPage tag="여행/제주" />);
    expect(screen.getByRole("link", { name: "#여행" }).getAttribute("href")).toBe("/tags?tag=여행");
  });

  it("says how many 노트 a rename changes, then renames and goes on to the new name", async () => {
    render(<TagPage tag="여행" />);
    const dialog = await openMenu("이름 바꾸기");
    expect(dialog.textContent).toContain("노트 3개(휴지통의 1개 포함)의 글에서 #여행 태그가 바뀝니다.");
    const input = within(dialog).getByRole("textbox", { name: "태그 이름" });
    fireEvent.change(input, { target: { value: "일" } });
    expect(dialog.textContent).toContain("#일 태그가 이미 있어 둘이 합쳐지고");
    fireEvent.change(input, { target: { value: "#휴가" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "이름 바꾸기" }));
    expect(rename).toHaveBeenCalledWith({ from: "여행", to: "휴가" });
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ search: { tag: "휴가" } })));
  });

  it("waits to rename until what was written here has arrived", async () => {
    const noteId = drafts.outbox.makeNote("새 노트", null);
    const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "#여행/짐" }] }] };
    drafts.outbox.changeBody(noteId, "새 노트", JSON.stringify(doc), baseAt(1));
    render(<TagPage tag="여행" />);
    const dialog = await openMenu("이름 바꾸기");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "휴가" } });
    expect(dialog.textContent).toContain("아직 보내지 못했습니다");
    expect(within(dialog).getByRole("button", { name: "이름 바꾸기" })).toHaveProperty("disabled", true);
  });

  it("does not call the 사용자 back who left before the server was done", async () => {
    let finish = () => {};
    rename.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const { unmount } = render(<TagPage tag="여행" />);
    const dialog = await openMenu("지우기");
    fireEvent.click(within(dialog).getByRole("button", { name: "태그 지우기" }));
    unmount();
    finish();
    await Promise.resolve();
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each(["여 행", "12", "fff", "a//b"])("does not take %s for a name", async (name) => {
    render(<TagPage tag="여행" />);
    const dialog = await openMenu("이름 바꾸기");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: name } });
    expect(within(dialog).getByRole("alert").textContent).toContain("띄어쓰기 없이");
    expect(within(dialog).getByRole("button", { name: "이름 바꾸기" })).toHaveProperty("disabled", true);
  });

  it("deletes a 태그 with a rename to nothing, and stays open when that failed", async () => {
    rename.mockRejectedValueOnce(new Error("no"));
    render(<TagPage tag="여행" />);
    const dialog = await openMenu("지우기");
    const remove = within(dialog).getByRole("button", { name: "태그 지우기" });
    fireEvent.click(remove);
    expect((await within(dialog).findByRole("alert")).textContent).toContain("지우지 못했습니다");
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(remove);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/notes" })));
    expect(rename).toHaveBeenLastCalledWith({ from: "여행", to: null });
  });
});
