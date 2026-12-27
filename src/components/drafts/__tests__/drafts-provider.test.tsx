/** Edits of an earlier run are sent, and what became of them is told: a 충돌 사본, or a question in 「확인할 것」 (ADR-0026). */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheKey } from "~/lib/cache-key.ts";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection.tsx";
import { createDeviceCache } from "~/lib/device-cache.ts";
import { memoryDraftStorage } from "~/lib/drafts/storage.ts";
import { getPlatform, PlatformProvider } from "~/lib/platform/index.tsx";
import { QueryCacheProvider } from "~/lib/query-cache.tsx";
import { isSafeToReload } from "~/lib/reload.ts";
import { memoryCacheStorage } from "~/test-cache-storage.ts";
import { api } from "../../../../convex/_generated/api.js";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { GrowingText } from "../../tasks/page-parts.tsx";
import { DraftsProvider } from "../DraftsProvider.tsx";
import { useDrafts } from "../drafts-context.ts";
import { ReloadGuard } from "../ReloadGuard.tsx";
import { ToCheckRow } from "../to-check.tsx";
import { useTaskEdits } from "../use-task-edits.ts";

/** What the server answers to a query subscribed to in the background, by the query's name. */
const answers = vi.hoisted(() => new Map<string, unknown>());

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: () => ({
    connectionState: () => ({ isWebSocketConnected: false }),
    subscribeToConnectionState: () => () => {},
    watchQuery: (query: never) => ({
      onUpdate: () => () => {},
      localQueryResult: () => answers.get(getFunctionName(query)),
    }),
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children }: { params: { noteId: string }; children: ReactNode }) => (
    <a href={`/notes/${params.noteId}`}>{children}</a>
  ),
}));

const DETAIL = { detail: "[]", baseVersion: 2, saveKey: "d1" };
const applyDetail = vi.fn();

let storage: ReturnType<typeof memoryDraftStorage>;

beforeEach(async () => {
  // happy-dom has no IndexedDB.
  storage = memoryDraftStorage();
  const { drafts } = await getPlatform();
  for (const method of ["list", "put", "remove"] as const) {
    vi.spyOn(drafts, method).mockImplementation(storage[method] as never);
  }
  applyDetail.mockResolvedValue({ status: "copied", copyId: "copy1", isTaskGone: false });
  vi.mocked(useMutation).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "taskEdits:applyDetail" ? applyDetail : vi.fn()) as never);
  vi.mocked(useQuery).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "auth:currentUser"
      ? { _id: "u1" }
      : [{ noteId: "copy1", title: "장보기 상세 (충돌 사본)" }]) as never);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "storage");
  vi.restoreAllMocks();
  applyDetail.mockReset();
  answers.clear();
});

function Editing(): ReactElement {
  const { saveDetail } = useTaskEdits();
  const task = { _id: "t1" as Id<"tasks">, title: "장보기", status: "todo" } as const;
  return (
    <button type="button" onClick={() => saveDetail(task, "[]", { version: 2, saveKey: "d1" })}>
      저장
    </button>
  );
}

const wholeApp = () => (
  <PlatformProvider>
    <DraftsProvider>
      <Editing />
      <ToCheckRow />
      <ReloadGuard />
    </DraftsProvider>
  </PlatformProvider>
);
const open = () => render(wholeApp());
/**
 * Resolves once the effects have run too. Whether a reload is safe is told in
 * one, and on a busy machine `findBy…` finds the screen before it.
 */
const withEffects = (show: () => unknown) => act(async () => void show());

function Title(): ReactElement {
  const { rename } = useTaskEdits();
  const task = { _id: "t1" as Id<"tasks">, title: "장보기", status: "todo" } as const;
  return <GrowingText label="제목" text="장보기" className="" onSave={({ to }) => rename(task, to)} />;
}
/** Does what the app does before it quits. */
async function quitting(): Promise<() => Promise<void>> {
  let save = async () => {};
  vi.spyOn(await getPlatform(), "onQuit").mockImplementation((asked) => {
    save = asked;
    return () => {};
  });
  return () => save();
}
const openToCheck = async () => fireEvent.click(await screen.findByRole("button", { name: /확인할 것/u }));

const link = () => screen.findByRole("link", { name: "장보기 상세 (충돌 사본) 열기" });

describe("<DraftsProvider />", () => {
  it("has a title typed the moment it shows, before the app quits at once", async () => {
    const quit = await quitting();
    const container = document.body.appendChild(document.createElement("div"));
    // It hears of the field before any effect that waits for the screen to be drawn.
    const hasQuit = new Promise<void>((resolve) => {
      const seen = new MutationObserver(() => {
        const field = screen.queryByRole("textbox", { name: "제목" });
        if (!field) {
          return;
        }
        seen.disconnect();
        fireEvent.change(field, { target: { value: "장보기 목록" } });
        void quit().then(resolve);
      });
      seen.observe(container, { childList: true, subtree: true });
    });
    render(
      <PlatformProvider>
        <DraftsProvider>
          <Title />
        </DraftsProvider>
      </PlatformProvider>,
      { container },
    );
    await waitFor(() => hasQuit);
    expect(JSON.stringify(await storage.list("u1"))).toContain("장보기 목록");
  });

  it("announces the 충돌 사본 a 태스크's detail went into, with a way to it", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "저장" }));

    expect((await link()).getAttribute("href")).toBe("/notes/copy1");
  });

  it("sends a detail left from an earlier run with its version, and announces its 충돌 사본", async () => {
    await storage.put("u1", "task-t1", JSON.stringify({ kind: "task", taskId: "t1", detail: DETAIL }));
    open();

    expect(await link()).toBeTruthy();
    expect(applyDetail).toHaveBeenCalledWith({ key: expect.any(String), taskId: "t1", title: expect.any(String), ...DETAIL });
    await waitFor(async () => expect(await storage.list("u1")).toEqual([]), { timeout: 2000 });
  });

  it("asks the server for what is made, by its own names, leaving a 데일리 노트 in the 휴지통 there", async () => {
    const calls = vi.fn();
    vi.mocked(useMutation).mockImplementation(((ref: never) => async (args: object) => {
      const name = getFunctionName(ref);
      calls(name, args);
      return name === "dailyNotes:open" ? "n9" : { status: "made", taskId: "t9", without: [] };
    }) as never);
    function Making(): ReactElement {
      const { outbox } = useDrafts();
      const make = () => {
        const linkedNoteId = outbox.makeDay("2026-12-24");
        const [project, parent] = [
          { id: "p1" as Id<"projects">, name: "일" },
          { id: "t1" as Id<"tasks">, title: "여행", status: "todo" as const },
        ];
        outbox.makeTask({ title: "짐 싸기", project, parent, linkedNoteId, linkedDate: "2026-12-24" });
      };
      return (
        <button type="button" onClick={make}>
          만들기
        </button>
      );
    }
    render(
      <PlatformProvider>
        <DraftsProvider>
          <Making />
        </DraftsProvider>
      </PlatformProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "만들기" }));

    await waitFor(() => expect(calls).toHaveBeenCalledTimes(2));
    expect(calls).toHaveBeenNthCalledWith(1, "dailyNotes:open", {
      date: "2026-12-24",
      leaveInTrash: true,
      withTemplate: true,
    });
    const task = { title: "짐 싸기", projectId: "p1", parentId: "t1", linkedNoteId: "n9" };
    expect(calls).toHaveBeenNthCalledWith(2, "taskEdits:applyCreate", { key: expect.any(String), ...task });
  });

  it("keeps how a new 태스크 was made only until the server says how it is, though no 노트 with it is open", async () => {
    vi.mocked(useMutation).mockImplementation((() => async () => ({ status: "made", taskId: "t9", without: [] })) as never);
    const device = createDeviceCache("u1", memoryCacheStorage());
    const lookup = cacheKey(api.tasks.lookup, { taskIds: ["t9"] });
    const expected = vi.spyOn(device, "expect");
    const put = vi.spyOn(device, "put");
    const titles = () =>
      [...expected.mock.calls, ...put.mock.calls].flatMap(([key, value]) =>
        key === lookup ? (value as { task: { title: string } }[]).map(({ task }) => task.title) : [],
      );
    answers.set("tasks:lookup", [{ taskId: "t9", task: { title: "장보기 목록" } }]);
    function Making(): ReactElement {
      const { outbox } = useDrafts();
      return (
        <button type="button" onClick={() => outbox.makeTask({ title: "장보기" })}>
          만들기
        </button>
      );
    }
    render(
      <PlatformProvider>
        <QueryCacheProvider device={device}>
          <DraftsProvider>
            <Making />
          </DraftsProvider>
        </QueryCacheProvider>
      </PlatformProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "만들기" }));

    await waitFor(() => expect(titles()).toEqual(["장보기", "장보기 목록"]));
    expect(device.get(lookup)).toEqual(answers.get("tasks:lookup"));
  });

  it("opens before the session is confirmed, says what is unsent, has it spared, and sends it only after", async () => {
    const persist = vi.fn(async () => true);
    Object.defineProperty(navigator, "storage", { configurable: true, value: { persist } });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await storage.put("u1", "task-t1", JSON.stringify({ kind: "task", taskId: "t1", detail: DETAIL }));
    const device = createDeviceCache("u1", memoryCacheStorage());
    device.put(cacheKey(api.auth.currentUser, {}), { _id: "u1" });
    const answered = vi.mocked(useQuery).getMockImplementation()!;
    vi.mocked(useQuery).mockImplementation(((ref: never, args: never) =>
      args === "skip" ? undefined : answered(ref, args)) as never);
    const app = (isConfirmed: boolean) => (
      <PlatformProvider>
        <ConnectionProvider isConfirmed={isConfirmed}>
          <QueryCacheProvider device={device}>
            <DraftsProvider>
              <Editing />
            </DraftsProvider>
          </QueryCacheProvider>
        </ConnectionProvider>
      </PlatformProvider>
    );
    const view = render(app(false));
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    await screen.findByText(/보내지 못한 편집 1개가 이 기기에 있습니다/u);
    expect(applyDetail).not.toHaveBeenCalled();
    // Asked for in an effect, which on a busy machine runs after the screen is found.
    await waitFor(() => expect(persist).toHaveBeenCalledOnce());

    view.rerender(app(true));
    await waitFor(() => expect(applyDetail).toHaveBeenCalledOnce());
    expect(screen.queryByText(/보내지 못한 편집 1개가 이 기기에 있습니다/u)).toBeNull();
  });

  describe("an edit of a 노트 left from an earlier run", () => {
    const applyBody = vi.fn();
    const applyTitle = vi.fn();
    const leave = (key: string, edit: object) =>
      storage.put("u1", `edit-${key}`, JSON.stringify({ kind: "edit", key, seq: 1, list: "gone", trouble: null, edit }));
    const DOC = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "쓴 글" }] }] });
    const BODY = { kind: "body", noteId: "n1", title: "회의", base: { version: 3, saveKey: "s1" }, doc: DOC };

    beforeEach(() => {
      vi.mocked(useMutation).mockImplementation(
        ((ref: never) =>
          ({ "notes:applyBody": applyBody, "notes:applyTitle": applyTitle })[getFunctionName(ref)] ?? vi.fn()) as never,
      );
    });
    afterEach(() => {
      applyBody.mockReset();
      applyTitle.mockReset();
    });

    it("is sent by its key, and its copy announced when the 노트 is gone", async () => {
      applyBody.mockResolvedValue({ status: "copied", copyId: "copy1", isNoteGone: true });
      await leave("k1", BODY);
      open();
      expect(await screen.findByText(/다른 곳에서 지운 노트에 쓴 글이 있습니다/u)).toBeTruthy();
      expect(await link()).toBeTruthy();
      expect(applyBody).toHaveBeenCalledWith({
        key: "k1",
        noteId: "n1",
        title: "회의",
        baseVersion: 3,
        saveKey: "s1",
        doc: DOC,
      });
    });

    it("that lost its title to another says so, with a way to the 노트", async () => {
      applyTitle.mockResolvedValue({ status: "kept", title: "먼저 저장된 제목" });
      await leave("k1", { kind: "title", noteId: "n1", from: "회의", to: "내 제목" });
      open();
      await openToCheck();
      expect((await screen.findByRole("link", { name: "먼저 저장된 제목" })).getAttribute("href")).toBe("/notes/n1");
      expect(screen.getByText("내 제목")).toBeTruthy();

      applyTitle.mockResolvedValue({ status: "renamed" });
      fireEvent.click(screen.getByRole("button", { name: "내 값으로 바꾸기" }));
      await waitFor(() => expect(applyTitle).toHaveBeenCalledTimes(2));
      expect(applyTitle.mock.calls[1][0]).toMatchObject({ from: "먼저 저장된 제목", to: "내 제목" });
      expect(screen.queryByRole("button", { name: /확인할 것/u })).toBeNull();
    });

    it("shows the text of a 태스크's detail that is too large", async () => {
      const doc = JSON.stringify([{ type: "paragraph", content: [{ type: "text", text: "가".repeat(400_000) }] }]);
      const seen = { title: "장보기", status: "todo", isInTrash: false };
      await leave("k1", { kind: "detail", taskId: "t1", seen, base: { version: 1, saveKey: "s1" }, doc });
      open();
      await openToCheck();
      expect((await screen.findByRole("definition")).textContent).toMatch(/^가+$/u);
    });

    it("of a 데일리 노트 names it by its day", async () => {
      vi.setSystemTime(new Date(2026, 11, 26));
      const answered = vi.mocked(useQuery).getMockImplementation()!;
      vi.mocked(useQuery).mockImplementation(((ref: never, args: never) =>
        getFunctionName(ref) === "dailyNotes:list" ? [{ _id: "n1", date: "2026-12-24" }] : answered(ref, args)) as never);
      const tooLarge = { ...BODY, title: "2026-12-24", doc: "가".repeat(400_000) };
      await leave("k1", tooLarge);
      await leave("k2", { ...tooLarge, noteId: "n2" });
      open();
      await openToCheck();
      const names = () => screen.getAllByRole("listitem").map((item) => within(item).getByRole("link").textContent);
      await waitFor(() => expect(names().sort()).toEqual(["12월 24일 목요일", "2026-12-24"]));
    });

    it("that is too large can be thrown away", async () => {
      await leave("k1", { ...BODY, doc: "가".repeat(400_000) });
      open();
      await openToCheck();
      expect(await screen.findByText(/너무 커서 저장하지 못했습니다/u)).toBeTruthy();
      expect(applyBody).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "버리기" }));
      await waitFor(() => expect(screen.queryByText(/너무 커서/u)).toBeNull());
      await waitFor(async () => expect(await storage.list("u1")).toEqual([]), { timeout: 2000 });
    });
  });

  describe("an edit of a 태스크 the server did not take", () => {
    const apply = vi.fn();
    const restore = vi.fn();
    const leave = (change: object) =>
      storage.put(
        "u1",
        "edit-k1",
        JSON.stringify({
          kind: "edit",
          key: "k1",
          seq: 1,
          list: "gone",
          trouble: null,
          edit: { kind: "task", taskId: "t1", seen: { title: "장보기", status: "todo", isInTrash: false }, change },
        }),
      );

    beforeEach(() => {
      vi.mocked(useMutation).mockImplementation(
        ((ref: never) =>
          ({ "taskEdits:apply": apply, "taskEdits:applyTrash": restore })[getFunctionName(ref)] ?? vi.fn()) as never,
      );
    });
    afterEach(() => {
      apply.mockReset();
      restore.mockReset();
    });

    it("shows both values under the 태스크's title of now, and puts the 사용자's when told to", async () => {
      const answered = vi.mocked(useQuery).getMockImplementation()!;
      vi.mocked(useQuery).mockImplementation(((ref: never, args: never) =>
        getFunctionName(ref) === "tasks:lookup"
          ? [{ taskId: "t1", task: { _id: "t1", title: "장보기 목록", status: "in_review" } }]
          : answered(ref, args)) as never);
      apply.mockResolvedValueOnce({ status: "kept", value: "in_review" });
      await leave({ kind: "status", from: "todo", to: "done" });
      open();
      await openToCheck();
      const item = within(await screen.findByRole("listitem"));
      expect(item.getByRole("link", { name: "장보기 목록" })).toBeTruthy();
      expect(item.getAllByRole("definition").map((value) => value.textContent)).toEqual(["완료", "리뷰 중"]);

      apply.mockResolvedValueOnce({ status: "applied", isInTrash: false });
      fireEvent.click(item.getByRole("button", { name: "내 값으로 바꾸기" }));
      await waitFor(() => expect(apply).toHaveBeenCalledTimes(2));
      expect(apply.mock.calls[1][0].change).toEqual({ kind: "status", from: "in_review", to: "done" });
    });

    it.each([
      [{ to: "2026-12-28", time: { from: "09:00", to: "09:00" } }, "2026-12-28 15:00"],
      [{ to: "2026-12-27", time: { from: "09:00", to: "10:00" } }, "2026-12-29 10:00"],
      [{ to: null, time: { from: "09:00", to: null } }, "기한 없음"],
    ])("shows the 기한 that putting %o would save", async (change, mine) => {
      apply.mockResolvedValueOnce({ status: "kept", value: { date: "2026-12-29", time: "15:00" } });
      await leave({ kind: "dueDate", from: "2026-12-27", ...change });
      open();
      await openToCheck();
      const item = within(await screen.findByRole("listitem"));
      expect(item.getAllByRole("definition").map((value) => value.textContent)).toEqual([mine, "2026-12-29 15:00"]);
    });

    it.each([
      [{ text: "귀리 우유", done: false }, { text: "우유 두 통", done: true }, "귀리 우유 (체크함)"],
      [{ text: "귀리 우유", done: true }, { text: "우유 두 통", done: false }, "귀리 우유 (체크함)"],
      [null, { text: "우유 두 통", done: true }, "지움"],
      [{ text: "귀리 우유", done: false }, null, "귀리 우유 (체크 안 함)"],
    ])("shows the 완료 조건 that putting %o over %o would save", async (to, value, mine) => {
      apply.mockResolvedValueOnce({ status: "kept", value });
      await leave({ kind: "criterion", id: "c1", from: { text: "우유", done: false }, to });
      open();
      await openToCheck();
      const item = within(await screen.findByRole("listitem"));
      expect(item.getAllByRole("definition")[0].textContent).toBe(mine);
    });

    it("puts none of the 사용자's until the server has said what is there now", async () => {
      const answered = vi.mocked(useQuery).getMockImplementation()!;
      let page: object | undefined;
      vi.mocked(useQuery).mockImplementation(((ref: never, args: never) =>
        getFunctionName(ref) === "tasks:get" ? page : answered(ref, args)) as never);
      apply.mockResolvedValueOnce({ status: "kept", value: "2026-12-26" });
      await leave({ kind: "dueDate", from: "2026-12-24", to: "2026-12-25" });
      const { rerender } = open();
      await openToCheck();
      const item = within(await screen.findByRole("listitem"));
      const insist = item.getByRole<HTMLButtonElement>("button", { name: "내 값으로 바꾸기" });
      expect(insist.disabled).toBe(true);

      page = { task: { _id: "t1", title: "장보기", status: "todo", dueDate: "2026-12-26", dueTime: "15:00" } };
      rerender(wholeApp());
      await waitFor(() => expect(insist.disabled).toBe(false));
      const values = item.getAllByRole("definition").map((value) => value.textContent);
      expect(values).toEqual(["2026-12-25 15:00", "2026-12-26 15:00"]);
    });

    it("says a 태스크 is in the 휴지통, and goes once it is brought back", async () => {
      const answered = vi.mocked(useQuery).getMockImplementation()!;
      vi.mocked(useQuery).mockImplementation(((ref: never, args: never) =>
        getFunctionName(ref) === "tasks:trashed"
          ? [{ _id: "t1", title: "장보기", status: "todo", deletedAt: 1, purgeAt: 2 }]
          : answered(ref, args)) as never);
      apply.mockResolvedValue({ status: "applied", isInTrash: true });
      await leave({ kind: "dueDate", from: null, to: "2026-12-24" });
      open();
      await openToCheck();
      expect(await screen.findByText(/다른 곳에서 휴지통으로 옮겨졌습니다/u)).toBeTruthy();

      restore.mockResolvedValueOnce({ status: "moved" });
      fireEvent.click(await screen.findByRole("button", { name: "복원하기" }));
      await waitFor(() => expect(screen.queryByText(/휴지통으로/u)).toBeNull());
      await waitFor(() => expect(restore).toHaveBeenCalledWith(expect.objectContaining({ taskId: "t1", to: false })));
    });

    it("on a 태스크 gone for good is there to copy or throw away", async () => {
      apply.mockResolvedValue({ status: "gone" });
      await leave({ kind: "criterion", id: "c1", from: null, to: { text: "우유가 있다", done: false } });
      open();
      await openToCheck();
      expect(await screen.findByText(/완전히 지워져 저장하지 못했습니다/u)).toBeTruthy();
      expect(screen.getByText("우유가 있다 (체크 안 함)")).toBeTruthy();
      expect(screen.getByRole("button", { name: "복사" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "버리기" }));
      await waitFor(() => expect(screen.queryByText(/완전히 지워져/u)).toBeNull());
    });
  });
});

describe("<ReloadGuard />", () => {
  it("lets a new version in over an unanswered edit on this device, but not over one the device could not keep", async () => {
    applyDetail.mockReturnValue(new Promise(() => {}));
    await withEffects(open);
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(await isSafeToReload()).toBe(true);

    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked((await getPlatform()).drafts.put).mockRejectedValue(new Error("disk full"));
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    expect(await isSafeToReload()).toBe(false);
  });
});
