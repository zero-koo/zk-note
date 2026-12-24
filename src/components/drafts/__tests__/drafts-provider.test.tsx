/** Where a 충돌 사본 made with no 노트 screen open is announced (ADR-0015, zk-note#15). */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { Id } from "../../../../convex/_generated/dataModel";
import { memoryDraftStorage } from "~/lib/drafts/book";
import { getPlatform, PlatformProvider } from "~/lib/platform";
import { memoryCacheStorage } from "~/test-cache-storage";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection";
import { createDeviceCache } from "~/lib/device-cache";
import { cacheKey, QueryCacheProvider } from "~/lib/query-cache";
import { api } from "../../../../convex/_generated/api";
import { DraftsProvider, useSendTask } from "../DraftsProvider";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: () => ({
    connectionState: () => ({ isWebSocketConnected: false }),
    subscribeToConnectionState: () => () => {},
    watchQuery: () => ({ onUpdate: () => () => {}, localQueryResult: () => undefined }),
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children }: { params: { noteId: string }; children: ReactNode }) => (
    <a href={`/notes/${params.noteId}`}>{children}</a>
  ),
}));

const DETAIL = { detail: "[]", baseVersion: 2, saveKey: "d1" };
const saveDetail = vi.fn();

let storage: ReturnType<typeof memoryDraftStorage>;

beforeEach(async () => {
  // happy-dom has no IndexedDB.
  storage = memoryDraftStorage();
  const { drafts } = await getPlatform();
  for (const method of ["list", "put", "remove"] as const) {
    vi.spyOn(drafts, method).mockImplementation(storage[method] as never);
  }
  saveDetail.mockResolvedValue({ status: "conflict", copyId: "copy1" });
  vi.mocked(useMutation).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "tasks:saveDetail" ? saveDetail : vi.fn()) as never);
  vi.mocked(useQuery).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "auth:currentUser"
      ? { _id: "u1" }
      : [{ noteId: "copy1", title: "장보기 상세 (충돌 사본)" }]) as never);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  saveDetail.mockReset();
});

function Editing(): ReactElement {
  const send = useSendTask();
  return <button onClick={() => void send("t1" as Id<"tasks">, { detail: DETAIL })}>저장</button>;
}

const open = () =>
  render(
    <PlatformProvider>
      <DraftsProvider>
        <Editing />
      </DraftsProvider>
    </PlatformProvider>,
  );

const link = () => screen.findByRole("link", { name: "장보기 상세 (충돌 사본) 열기" });

describe("<DraftsProvider />", () => {
  it("announces the 충돌 사본 a 태스크's detail went into, with a way to it", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "저장" }));

    expect((await link()).getAttribute("href")).toBe("/notes/copy1");
  });

  it("sends a detail left from an earlier run with its version, and announces its 충돌 사본", async () => {
    await storage.put("u1", "task-t1", JSON.stringify({ kind: "task", taskId: "t1", detail: DETAIL }));
    open();

    expect(await link()).toBeTruthy();
    expect(saveDetail).toHaveBeenCalledWith({ taskId: "t1", ...DETAIL });
    await waitFor(async () => expect(await storage.list("u1")).toEqual([]));
  });

  it("opens before the session is confirmed, says what is unsent, and sends it only after", async () => {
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
    await screen.findByText(/보내지 못한 편집 1개가 이 기기에 있습니다/);
    expect(saveDetail).not.toHaveBeenCalled();

    view.rerender(app(true));
    await waitFor(() => expect(saveDetail).toHaveBeenCalledOnce());
    expect(screen.queryByText(/보내지 못한 편집 1개가 이 기기에 있습니다/)).toBeNull();
  });

  describe("an edit of a 노트 left from an earlier run", () => {
    const applyBody = vi.fn();
    const applyTitle = vi.fn();
    const leave = (key: string, edit: object) =>
      storage.put("u1", `edit-${key}`, JSON.stringify({ kind: "edit", key, seq: 1, list: "gone", trouble: null, edit }));
    const DOC = JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "쓴 글" }] }] });
    const BODY = { kind: "body", noteId: "n1", title: "회의", base: { version: 3, saveKey: "s1" }, doc: DOC };

    beforeEach(() => {
      vi.mocked(useMutation).mockImplementation(((ref: never) =>
        ({ "notes:applyBody": applyBody, "notes:applyTitle": applyTitle })[getFunctionName(ref) as string] ??
        vi.fn()) as never);
    });
    afterEach(() => {
      applyBody.mockReset();
      applyTitle.mockReset();
    });

    it("is sent by its key, and its copy announced when the 노트 is gone", async () => {
      applyBody.mockResolvedValue({ status: "copied", copyId: "copy1", isNoteGone: true });
      await leave("k1", BODY);
      open();
      expect(await screen.findByText(/다른 곳에서 지운 노트에 쓴 글이 있습니다/)).toBeTruthy();
      expect(await link()).toBeTruthy();
      expect(applyBody).toHaveBeenCalledWith({
        key: "k1", noteId: "n1", title: "회의", baseVersion: 3, saveKey: "s1", doc: DOC,
      });
    });

    it("that lost its title to another says so, with a way to the 노트", async () => {
      applyTitle.mockResolvedValue({ status: "kept", title: "먼저 저장된 제목" });
      await leave("k1", { kind: "title", noteId: "n1", from: "회의", to: "내 제목" });
      open();
      expect((await screen.findByText(/내가 쓴 제목은 「내 제목」입니다/)).textContent).toContain("먼저 저장된 제목");
      expect(screen.getByRole("link", { name: "노트 열기" }).getAttribute("href")).toBe("/notes/n1");
    });

    it("that is too large can be thrown away", async () => {
      await leave("k1", { ...BODY, doc: "가".repeat(400_000) });
      open();
      expect(await screen.findByText(/노트가 너무 커서 저장하지 못했습니다/)).toBeTruthy();
      expect(applyBody).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "버리기" }));
      await waitFor(() => expect(screen.queryByText(/너무 커서/)).toBeNull());
      await waitFor(async () => expect(await storage.list("u1")).toEqual([]), { timeout: 2_000 });
    });
  });
});
