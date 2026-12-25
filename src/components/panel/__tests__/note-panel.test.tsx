/**
 * The 노트 screen's right panel (issue #45): this 노트's 태스크 with a
 * progress bar and checkboxes, the 노트 linking here (#49), and an outline that
 * scrolls the editor. `convex/react` is the external boundary and is mocked;
 * the editor is stood in for by the DOM it draws, which is what the outline reads.
 */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { mutationOf } from "~/test-mutation.ts";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { draftsWrapper, testDrafts } from "../../drafts/testing.tsx";
import { NotePanel } from "../NotePanel.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children }: { params: { noteId: string }; children: React.ReactNode }) => (
    <a href={`/notes/${params.noteId}`}>{children}</a>
  ),
}));

let answer: unknown;
let backlinks: unknown;
const mutations: Record<string, ReturnType<typeof vi.fn>> = {};

beforeEach(async () => {
  drafts = await testDrafts();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 26) });
  answer = [
    { _id: "t-review", title: "PR 리뷰 반영", status: "in_progress" },
    { _id: "t-done", title: "회의록 정리", status: "done" },
    { _id: "t-key", title: "서명 키 교체", status: "todo" },
    { _id: "t-book", title: "다음 책 고르기", status: "todo" },
  ];
  backlinks = {
    title: "계획",
    links: [
      { noteId: "n-meeting", title: "주간 회의", isDailyNote: false, before: "…다음 주까지 ", after: " 대로 진행" },
      { noteId: "n-day", title: "2026-12-14", isDailyNote: true, before: "", after: "" },
    ],
  };
  vi.mocked(useQuery).mockImplementation(
    ((ref: never) => ({ "tasks:forNote": answer, "notes:backlinks": backlinks })[getFunctionName(ref)]) as never,
  );
  vi.mocked(useMutation).mockImplementation(((ref: never) => {
    const name = getFunctionName(ref);
    mutations[name] ??= mutationOf(vi.fn().mockResolvedValue(null));
    return mutations[name];
  }) as never);
});

afterEach(() => {
  drafts.outbox.close();
  vi.useRealTimers();
  cleanup();
  vi.clearAllMocks();
  for (const name of Object.keys(mutations)) {
    delete mutations[name];
  }
  document.body.innerHTML = "";
});

let drafts: Drafts;
const panel = () => render(<NotePanel noteId={"n-plan" as Id<"notes">} />, { wrapper: draftsWrapper(drafts) });
/** The status each 태스크 was given. */
const changes = () =>
  drafts.outbox.unsent().taskChanges.map(({ taskId, change }) => [taskId, change.kind === "status" && change.to]);

const section = (name: string) => screen.getByRole("region", { name });

describe("NotePanel", () => {
  it("shows the 노트's progress and the 태스크 still left, done ones hidden", () => {
    panel();

    const tasks = section("이 노트의 태스크");
    expect(within(tasks).getByRole("heading", { name: "이 노트의 태스크 4개 중 1개 완료" }).textContent).toContain("1/4");
    expect(within(tasks).getByRole("img").getAttribute("aria-label")).toBe("4개 중 1개 완료, 1개 진행 중");
    expect(
      within(tasks)
        .getAllByRole("checkbox")
        .map((c) => c.getAttribute("aria-label")),
    ).toEqual(["PR 리뷰 반영", "서명 키 교체", "다음 책 고르기"]);
  });

  it("tells a screen reader that a 태스크 진행 중 is half checked (zk-note#155)", () => {
    panel();

    expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))).toEqual([
      "mixed",
      "false",
      "false",
    ]);
  });

  it("marks a 태스크 done when its checkbox is checked", () => {
    panel();

    fireEvent.click(screen.getByRole("checkbox", { name: "서명 키 교체" }));

    expect(changes()).toEqual([["t-key", "done"]]);
  });

  it("sets a 태스크's status from its row's menu (issue #69)", async () => {
    panel();

    fireEvent.click(screen.getByRole("button", { name: "서명 키 교체 메뉴" }));
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual(["초안", "할 일", "진행 중", "리뷰 중", "완료", "안 하기로 함"]);
    fireEvent.click(items[2]);

    expect(changes()).toEqual([["t-key", "in_progress"]]);
  });

  it("opens the same menu on a right click on the row", async () => {
    panel();

    fireEvent.contextMenu(screen.getByText("PR 리뷰 반영"));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "할 일" }));

    expect(changes()).toEqual([["t-review", "todo"]]);
  });

  it("says so when the 노트 has no 태스크", () => {
    answer = [];
    panel();

    expect(within(section("이 노트의 태스크")).getByText("이 노트에는 태스크가 없습니다")).toBeTruthy();
    expect(within(section("이 노트의 태스크")).queryByRole("img")).toBeNull();
  });

  it("lists the 노트 linking here, each previewing its link by this 노트's title", () => {
    panel();

    const list = section("백링크");
    expect(within(list).getByRole("heading").textContent).toBe("백링크2");
    const items = within(list).getAllByRole("listitem");
    expect(within(items[0]).getByRole("link").getAttribute("href")).toBe("/notes/n-meeting");
    expect(items[0].querySelector("p")?.textContent).toBe("…다음 주까지 계획 대로 진행");
    expect(items[0].querySelector("mark")?.textContent).toBe("계획");
    expect(within(items[1]).getByRole("link").textContent).toBe("12월 14일 월요일");
  });

  it("marks a link to a 데일리 노트 by its date, as the body says it", () => {
    backlinks = {
      title: "2026-12-14",
      links: [{ noteId: "n-meeting", title: "주간 회의", isDailyNote: false, before: "", after: " 참고" }],
    };
    panel();

    expect(section("백링크").querySelector("mark")?.textContent).toBe("2026-12-14");
  });

  it("says so when no 노트 links here", () => {
    backlinks = { title: "계획", links: [] };
    panel();

    expect(within(section("백링크")).getByText("아직 이 노트를 가리키는 노트가 없습니다")).toBeTruthy();
  });

  it("scrolls the editor to an outline heading, skipping headings in a 태스크's detail", () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="note-body">
        <h2>배경</h2>
        <ul><li data-task-id="t-key"><h1>상세 속 제목</h1></li></ul>
        <h3>세부</h3>
      </div>`,
    );
    const [background, , detail] = [...document.querySelectorAll("h1, h2, h3")] as HTMLElement[];
    for (const h of [background, detail]) {
      h.scrollIntoView = vi.fn();
    }
    panel();

    fireEvent.click(within(section("아웃라인")).getByRole("button", { name: "세부" }));

    expect(
      within(section("아웃라인"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["배경", "세부"]);
    expect(detail.scrollIntoView).toHaveBeenCalled();
    expect(background.scrollIntoView).not.toHaveBeenCalled();
  });

  it("lists every heading of the body, the largest in use at the left edge", () => {
    const insets = () =>
      within(section("아웃라인"))
        .getAllByRole("button")
        .map((b) => [b.textContent, b.style.paddingLeft]);
    document.body.insertAdjacentHTML("beforeend", `<div class="note-body"><h2>배경</h2><h3>세부</h3></div>`);
    const { unmount } = panel();
    expect(insets()).toEqual([
      ["배경", "8px"],
      ["세부", "22px"],
    ]);

    unmount();
    document.querySelector(".note-body")!.innerHTML = "<h2>배경</h2><h1>계획</h1><h3>세부</h3><h4>더 세부</h4>";
    panel();
    expect(insets()).toEqual([
      ["배경", "22px"],
      ["계획", "8px"],
      ["세부", "36px"],
      ["더 세부", "50px"],
    ]);
  });

  it("follows a heading typed into the editor before it is saved", async () => {
    document.body.insertAdjacentHTML("beforeend", `<div class="note-body"><h2>배경</h2></div>`);
    panel();

    await act(async () => {
      document.querySelector(".note-body")!.insertAdjacentHTML("afterbegin", "<h2>새 제목</h2>");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });

    expect(
      within(section("아웃라인"))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["새 제목", "배경"]);
  });

  it("shows nothing for a 노트 that is not the 소유자's", () => {
    answer = null;
    const { container } = panel();

    expect(container.textContent).toBe("");
  });
});
