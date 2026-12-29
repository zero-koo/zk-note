/** What the 휴지통 screens say and send as something is deleted for good (ADR-0060). */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { LIST_LIMIT } from "../../../../convex/limits.ts";
import { draftsWrapper, testDrafts } from "../../drafts/testing.tsx";
import { TrashList } from "../../tasks/TrashList.tsx";

const purge = vi.hoisted(() => vi.fn());
const count = vi.hoisted(() => vi.fn());
vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: () => purge,
  useConvex: () => ({ query: count }),
}));

interface Row {
  _id: string;
  title: string;
  status: string;
  deletedAt: number;
  purgeAt: number;
}
const task = (n: number): Row => ({ _id: `t${n}`, title: `일 ${n}`, status: "todo", deletedAt: n, purgeAt: Date.now() });
const seen = (...ns: number[]) => ns.map((n) => ({ id: `t${n}`, deletedAt: n }));

let drafts: Drafts;
let trashed: Row[];
const show = () => {
  const view = render(<TrashList />, { wrapper: draftsWrapper(drafts) });
  return (rows: Row[]) => {
    trashed = rows;
    view.rerender(<TrashList />);
  };
};
const empty = () => fireEvent.click(screen.getByRole("button", { name: "휴지통 비우기" }));
const dialog = () => screen.getByRole("alertdialog");
const yes = async () =>
  await act(async () => void fireEvent.click(within(dialog()).getByRole("button", { name: "완전히 지우기" })));

beforeEach(async () => {
  drafts = await testDrafts();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  trashed = [task(2), task(1)];
  vi.mocked(useQuery).mockImplementation(((ref: never) =>
    getFunctionName(ref) === "tasks:trashed" ? trashed : undefined) as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("emptying the 휴지통", () => {
  it("sends what was there when it asked, not what came since", async () => {
    purge.mockResolvedValue({ purged: 2, left: 0 });
    const list = show();
    empty();
    list([task(3), task(2), task(1)]);
    expect(dialog().textContent).toContain("태스크 2개를 완전히 지웁니다. 되돌릴 수 없습니다.");
    await yes();
    expect(purge).toHaveBeenCalledExactlyOnceWith({ seen: seen(2, 1) });
  });

  it("counts what is past the end of the list before it asks", async () => {
    trashed = Array.from({ length: LIST_LIMIT }, (_, i) => task(LIST_LIMIT + 1 - i));
    const all = [...trashed.map(({ deletedAt }) => deletedAt), 1];
    count.mockResolvedValue({ seen: seen(...all), isCut: false });
    show();
    await act(async () => empty());
    expect(dialog().textContent).toContain(`태스크 ${LIST_LIMIT + 1}개를 완전히 지웁니다.`);
  });

  it("says nothing of a count that fails after it was cancelled", async () => {
    trashed = Array.from({ length: LIST_LIMIT }, (_, i) => task(LIST_LIMIT - i));
    let fail: (error: Error) => void = () => undefined;
    const answer = new Promise((_, reject) => {
      fail = reject;
    });
    count.mockReturnValue(answer);
    show();
    empty();
    fireEvent.click(within(dialog()).getByRole("button", { name: "취소" }));
    await act(async () => fail(new Error("no")));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("leaves out what the server does not have in the 휴지통 yet", async () => {
    purge.mockResolvedValue({ purged: 1, left: 0 });
    drafts.outbox.trashTask({ ...task(9), deletedAt: undefined } as never, true);
    show();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    empty();
    await yes();
    expect(purge).toHaveBeenCalledWith({ seen: seen(2, 1) });
  });

  it("says it is still going until the last of them is off the list, and then that it is done", async () => {
    purge.mockResolvedValue({ purged: 1, left: 1 });
    const list = show();
    empty();
    await yes();
    expect(screen.getByRole("status").textContent).toContain("이 화면을 떠나도 끝까지 지웁니다");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "휴지통 비우기" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "일 1 메뉴" }));
    expect(screen.getByRole("menuitem", { name: "완전히 지우기" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    list([task(7)]);
    expect(screen.getByRole("status").textContent).toBe("다 지웠습니다. 그사이 복원한 것은 남아 있습니다.");
  });

  it("offers it again when the server does not go on", async () => {
    purge.mockResolvedValue({ purged: 1, left: 1 });
    const list = show();
    empty();
    await yes();
    act(() => void vi.advanceTimersByTime(100_000));
    list([task(1)]);
    act(() => void vi.advanceTimersByTime(100_000));
    expect(screen.getByRole("status").textContent).toContain("지우는 중입니다");
    act(() => void vi.advanceTimersByTime(20_000));
    expect(screen.getByRole("status").textContent).toContain("아직 다 지우지 못했습니다");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "휴지통 비우기" }).disabled).toBe(false);
  });

  it("stays open and says so when it fails", async () => {
    purge.mockRejectedValue(new Error("no"));
    show();
    empty();
    await yes();
    expect(within(dialog()).getByRole("alert").textContent).toBe("지우지 못했습니다. 다시 해 보세요.");
    expect(screen.getByText("일 1")).toBeTruthy();
  });
});
