/**
 * The app shell (issue #43): sidebar | editor | right panel, each side
 * collapsible and remembered per device, the breadcrumb line, and the ⌘K
 * palette shell.
 *
 * `convex/react`, the auth actions and the router are external boundaries and
 * are mocked; the sidebar's own tree behaviour is tested in sidebar.test.tsx.
 */

import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import type { Drafts as UnsentEdits } from "~/lib/drafts/drafts.ts";
import { memoryDraftStorage } from "~/lib/drafts/storage.ts";
import { keepCapture, keptCaptures } from "~/lib/kept-captures.ts";
import { getPlatform, PlatformProvider } from "~/lib/platform/index.tsx";
import type { Capture } from "~/lib/platform/types.ts";
import { mutationOf } from "~/test-mutation.ts";
import { setViewportWidth } from "~/test-viewport.ts";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing.tsx";
import { AppShell, PANEL_KEY, SIDEBAR_KEY } from "../AppShell.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: () => ({
    url: "http://127.0.0.1:1",
    connectionState: () => ({ isWebSocketConnected: online, inflightMutations: queued }),
  }),
}));

let online = true;
let queued = 0;

const signOut = vi.fn();
vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signOut }),
}));

let pathname = "/notes/n-plan";
const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
    activeProps: _activeProps,
    activeOptions: _activeOptions,
    ...rest
  }: {
    to: string;
    params?: { noteId: string };
    children: React.ReactNode;
    activeProps?: unknown;
    activeOptions?: unknown;
  }) => (
    <a href={params ? `/notes/${params.noteId}` : to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useSearch: () => ({}),
  useParams: () => {
    const [, first, second] = pathname.split("/");
    return first === "notes" ? { noteId: second } : {};
  },
  useRouterState: ({ select }: { select: (s: { location: { pathname: string; hash: string } }) => string }) =>
    select({ location: { pathname, hash: "" } }),
}));

const DATA: Record<string, unknown> = {
  "tree:get": {
    folders: [{ _id: "f-proj", name: "프로젝트", sortOrder: 1 }],
    notes: [{ _id: "n-plan", title: "계획", folderId: "f-proj" }],
  },
  "tags:list": { notes: [], cut: false },
  "dailyNotes:list": [
    { _id: "n-1214", date: "2026-12-14" },
    { _id: "n-2025", date: "2025-12-14" },
  ],
  "notes:trashed": [
    { _id: "n-gone", title: "지운 노트", isDailyNote: false },
    { _id: "n-1213", title: "2026-12-13", isDailyNote: true },
  ],
  "auth:currentUser": { name: "zero-koo" },
  "tasks:list": [],
  "search:palette": { notes: [{ _id: "n-plan", title: "계획", place: "프로젝트", excerpt: null }], tasks: [] },
};

// Resolved up front, so the provider shows its children on the first render.
beforeAll(async () => void (await getPlatform()));

beforeEach(() => {
  pathname = "/notes/n-plan";
  online = true;
  queued = 0;
  globalThis.localStorage.clear();
  setViewportWidth(1440);
  vi.mocked(useQuery).mockImplementation(((ref: never, args?: unknown) =>
    args === "skip" ? undefined : DATA[getFunctionName(ref)]) as never);
  vi.mocked(useMutation).mockReturnValue(mutationOf(vi.fn()) as never);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const Drafts = draftsWrapper();
const Providers = ({ children }: { children: React.ReactNode }) => (
  <PlatformProvider>
    <Drafts>{children}</Drafts>
  </PlatformProvider>
);

const shell = () =>
  render(
    <AppShell>
      <p>에디터</p>
    </AppShell>,
    { wrapper: Providers },
  );

const allowChat = () =>
  vi.mocked(useQuery).mockImplementation(((ref: never, args?: unknown) => {
    if (args === "skip") {
      return;
    }
    return { ...DATA, "chats:isAllowed": true, "chats:list": [] }[getFunctionName(ref)];
  }) as never);

const sidebar = () => screen.queryByRole("complementary", { name: "사이드바" });
const panel = () => screen.queryByRole("complementary", { name: "우측 패널" });
const palette = () => screen.queryByRole("dialog", { name: "검색" });

describe("AppShell", () => {
  it("frames the page with the sidebar, the breadcrumb line and the right panel", () => {
    shell();

    const side = sidebar();
    expect(side).not.toBeNull();
    for (const name of ["주요 화면", "데일리 노트", "태그", "노트"]) {
      expect(within(side!).getByRole("navigation", { name })).toBeTruthy();
    }
    expect(within(side!).getByText("zero-koo")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "위치" }).textContent).toBe("노트/계획");
    expect(screen.getByText("에디터")).toBeTruthy();
    expect(panel()).not.toBeNull();
  });

  it("counts the 태스크 not yet closed beside 태스크", () => {
    vi.mocked(useQuery).mockImplementation(((ref: never) => {
      if (getFunctionName(ref) !== "tasks:list") {
        return DATA[getFunctionName(ref)];
      }
      return ["draft", "todo", "in_review", "done", "canceled"].map((status) => ({ status }));
    }) as never);
    shell();

    const nav = screen.getByRole("navigation", { name: "주요 화면" });
    expect(within(nav).getByRole("link", { name: /남은 태스크 3개$/u })).toBeTruthy();
  });

  it.each([
    ["n-1214", "데일리 노트/12월 14일 월요일"],
    ["n-2025", "데일리 노트/2025년 12월 14일 일요일"],
    ["n-1213", "휴지통/12월 13일 일요일"],
  ])("names a 데일리 노트 by its day in the breadcrumb: %s", (id, crumbs) => {
    vi.setSystemTime(new Date(2026, 11, 26));
    try {
      pathname = `/notes/${id}`;
      shell();
      expect(screen.getByRole("navigation", { name: "위치" }).textContent).toBe(crumbs);
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the 휴지통 under 태스크 in the breadcrumb, with no right panel", () => {
    pathname = "/tasks/trash";
    shell();

    expect(screen.getByRole("navigation", { name: "위치" }).textContent).toBe("태스크/휴지통");
    expect(panel()).toBeNull();
  });

  it.each([
    ["/notes/trash", "노트/휴지통", false],
    ["/notes/n-gone", "휴지통/지운 노트", true],
  ])("names %s as %s in the breadcrumb", (path, crumbs, hasPanel) => {
    pathname = path;
    shell();

    expect(screen.getByRole("navigation", { name: "위치" }).textContent).toBe(crumbs);
    expect(panel() !== null).toBe(hasPanel);
  });

  it.each([
    ["/settings", "설정"],
    ["/notes/n-lost", "노트"],
    ["/tasks/t-lost", "태스크/찾을 수 없음"],
    ["/projects/p-lost", "프로젝트/찾을 수 없음"],
    ["/templates", "설정/템플릿"],
    ["/templates/t-1", "템플릿/회의록"],
    ["/templates/t-lost", "템플릿/찾을 수 없음"],
  ])("leaves no screen without a name: %s", (path, crumbs) => {
    pathname = path;
    vi.mocked(useQuery).mockImplementation(((ref: never, args?: unknown) => {
      if (args === "skip") {
        return;
      }
      return { ...DATA, "tasks:get": null, "projects:list": [], "noteTemplates:list": [{ _id: "t-1", name: "회의록" }] }[
        getFunctionName(ref)
      ];
    }) as never);
    shell();
    expect(screen.getByRole("navigation", { name: "위치" }).textContent).toBe(crumbs);
  });

  it("puts the 대화 in the right panel's place, by its button or ⌘J, and swaps them", () => {
    allowChat();
    shell();
    const chat = () => screen.queryByRole("complementary", { name: "대화" });
    expect(panel()).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "대화" }));
    expect(chat()).not.toBeNull();
    expect(panel()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "우측 패널" }));
    expect(chat()).toBeNull();
    expect(panel()).not.toBeNull();

    fireEvent.keyDown(globalThis.window, { key: "j", ctrlKey: true });
    expect(chat()).not.toBeNull();
    fireEvent.keyDown(globalThis.window, { key: "j", ctrlKey: true });
    expect(chat()).toBeNull();
    expect(panel()).not.toBeNull();
  });

  it("names a 태스크 page by its 번호 and title under 태스크, with no right panel", () => {
    pathname = "/tasks/t-12";
    vi.mocked(useQuery).mockImplementation(((ref: never, args?: unknown) => {
      if (args === "skip") {
        return;
      }
      if (getFunctionName(ref) === "tasks:get") {
        return { task: { _id: "t-12", number: 12, title: "로그인 고치기" } };
      }
      return DATA[getFunctionName(ref)];
    }) as never);
    shell();

    expect(screen.getByRole("navigation", { name: "위치" }).textContent).toBe("태스크/#12 로그인 고치기");
    expect(panel()).toBeNull();
  });

  it.each([
    ["/tasks/t-12", "태스크", "/tasks"],
    ["/tasks/trash", "태스크", "/tasks"],
    ["/projects/p-1", "프로젝트", "/projects"],
    ["/notes/n-gone", "휴지통", "/notes/trash"],
  ])("links the list above %s from the breadcrumb", (path, name, list) => {
    pathname = path;
    shell();
    const location = screen.getByRole("navigation", { name: "위치" });
    expect(within(location).getByRole("link", { name }).getAttribute("href")).toBe(list);
  });

  it.each(["/tasks", "/projects", "/notes/n-plan", "/notes/n-1214"])(
    "has no link in the breadcrumb of %s, which has no list to go up to",
    (path) => {
      pathname = path;
      shell();
      const location = screen.getByRole("navigation", { name: "위치" });
      expect(within(location).queryByRole("link")).toBeNull();
    },
  );

  it("has no right panel, and no toggle for one, on the 태스크 목록", () => {
    pathname = "/tasks";
    shell();

    expect(panel()).toBeNull();
    expect(screen.queryByRole("button", { name: "우측 패널" })).toBeNull();
  });

  it("collapses and reopens the sidebar, and remembers it", () => {
    shell();
    fireEvent.click(screen.getByRole("button", { name: "사이드바 접기" }));
    expect(sidebar()).toBeNull();

    cleanup();
    shell();
    expect(sidebar()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "사이드바 펼치기" }));
    expect(sidebar()).not.toBeNull();
    expect(globalThis.localStorage.getItem(SIDEBAR_KEY)).toBe("open");
  });

  it("collapses the right panel from the breadcrumb line, and remembers it", () => {
    shell();
    const toggle = screen.getByRole("button", { name: "우측 패널" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(panel()).toBeNull();

    cleanup();
    shell();
    expect(panel()).toBeNull();
    expect(screen.getByRole("button", { name: "우측 패널" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("stops reading the 노트's panel data while the right panel is collapsed", () => {
    const readsPanel = () => vi.mocked(useQuery).mock.calls.some(([ref]) => getFunctionName(ref) === "tasks:forNote");
    shell();
    expect(readsPanel()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "우측 패널" }));
    vi.mocked(useQuery).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "사이드바 접기" }));

    expect(readsPanel()).toBe(false);
  });

  it("starts with the right panel collapsed below 1280px until the 사용자 opens it", () => {
    setViewportWidth(1100);
    shell();
    expect(panel()).toBeNull();
    setViewportWidth(1280);
    expect(panel()).not.toBeNull();
    setViewportWidth(1279);
    expect(panel()).toBeNull();

    globalThis.localStorage.setItem(PANEL_KEY, "open");
    cleanup();
    shell();
    expect(panel()).not.toBeNull();
  });

  it("opens the search palette with Ctrl+K and closes it with Esc", async () => {
    shell();
    expect(palette()).toBeNull();

    fireEvent.keyDown(globalThis.window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox", { name: "검색어" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(within(palette()!).getByText("최근 노트")).toBeTruthy();

    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(palette()).toBeNull());
  });

  it("opens the search palette from the trigger in the breadcrumb line", async () => {
    shell();
    fireEvent.click(screen.getByRole("button", { name: "검색 열기" }));
    expect(await screen.findByRole("dialog", { name: "검색" })).toBeTruthy();
  });

  it("signs out from the account menu", async () => {
    shell();
    fireEvent.click(screen.getByRole("button", { name: "계정 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "로그아웃" }));

    await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  describe("logging out with an edit not saved to the backend", () => {
    let storage: ReturnType<typeof memoryDraftStorage>;
    let drafts: UnsentEdits;
    let reload: MockInstance;

    beforeEach(async () => {
      reload = vi.spyOn(globalThis.location, "reload").mockImplementation(() => {});
      storage = memoryDraftStorage();
      drafts = await testDrafts(storage);
    });
    afterEach(() => reload.mockRestore());

    const logOut = async () => {
      const Held = draftsWrapper(drafts);
      render(<AppShell>글</AppShell>, {
        wrapper: ({ children }) => (
          <PlatformProvider>
            <Held>{children}</Held>
          </PlatformProvider>
        ),
      });
      fireEvent.click(screen.getByRole("button", { name: "계정 메뉴" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "로그아웃" }));
    };
    const dialog = () => screen.findByRole("alertdialog", { name: "아직 서버에 저장하지 못한 편집이 있습니다" });
    const edit = () => drafts.outbox.changeBody("n1" as Id<"notes">, "회의", "쓰던 글", { version: 1, saveKey: "k1" });
    /** As the app has it on opening again. */
    const kept = async () => {
      drafts.outbox.close();
      return (await testDrafts(storage)).outbox.body("n1" as Id<"notes">)?.doc;
    };

    it("asks offline, and stays signed in with the edit when cancelled, the choice Enter takes", async () => {
      online = false;
      edit();
      await logOut();

      const cancel = within(await dialog()).getByRole("button", { name: "취소" });
      await waitFor(() => expect(document.activeElement).toBe(cancel));
      fireEvent.click(cancel);

      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(signOut).not.toHaveBeenCalled();
      expect(await kept()).toBe("쓰던 글");
    });

    it("keeps the edit on the device when told to, and the page until it is on disk", async () => {
      online = false;
      const { put } = storage;
      let write!: () => void;
      storage.put = (...args) =>
        new Promise((resolve) => {
          write = () => resolve(put(...args));
        });
      edit();
      await logOut();
      fireEvent.click(within(await dialog()).getByRole("button", { name: "남겨 두고 로그아웃" }));

      await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(reload).not.toHaveBeenCalled();
      write();
      await waitFor(() => expect(reload).toHaveBeenCalledOnce());
      expect(await kept()).toBe("쓰던 글");
    });

    it("deletes the edit from the device when told to", async () => {
      online = false;
      edit();
      await logOut();
      fireEvent.click(within(await dialog()).getByRole("button", { name: "버리고 로그아웃" }));

      await waitFor(() => expect(reload).toHaveBeenCalledOnce());
      // Telling the server would give the connection time to come back and send the edit.
      expect(signOut).not.toHaveBeenCalled();
      expect(await storage.list("user")).toEqual([]);
    });

    it("stays signed in and says so when the edit could not be deleted", async () => {
      online = false;
      edit();
      await logOut();
      storage.remove = () => Promise.reject(new Error("disk"));
      fireEvent.click(within(await dialog()).getByRole("button", { name: "버리고 로그아웃" }));

      expect((await screen.findByRole("alert")).textContent).toContain("로그아웃하지 않았습니다");
      expect(reload).not.toHaveBeenCalled();
      expect(await kept()).toBe("쓰던 글");
    });

    describe("and text that could not be put into its 노트", () => {
      const capture = (id: string): Capture => ({ id, text: id, to: "daily", date: "2026-12-14", at: 1 });
      const askedAlone = () => screen.findByRole("alertdialog", { name: "아직 노트에 넣지 못한 글이 있습니다" });
      const keptIds = async () => (await keptCaptures.all("user")).map(({ id }) => id);
      afterEach(async () => {
        for (const user of ["user", "other"]) {
          for (const { id } of await keptCaptures.all(user)) {
            await keptCaptures.remove(user, id);
          }
        }
      });

      it("shows it at once, and deletes only what it showed", async () => {
        await keepCapture("user", capture("우유"));
        await logOut();
        const asked = within(await askedAlone());
        expect(asked.getByRole("listitem").textContent).toMatch(/12월 14일.*우유$/u);
        expect(signOut).not.toHaveBeenCalled();

        await keepCapture("user", capture("나중에 적은 글"));
        fireEvent.click(asked.getByRole("button", { name: "버리고 로그아웃" }));
        await waitFor(() => expect(reload).toHaveBeenCalledOnce());
        expect(await keptIds()).toEqual(["나중에 적은 글"]);
      });

      it("keeps it when told to", async () => {
        await keepCapture("user", capture("우유"));
        await logOut();
        fireEvent.click(within(await askedAlone()).getByRole("button", { name: "남겨 두고 로그아웃" }));
        await waitFor(() => expect(reload).toHaveBeenCalledOnce());
        expect(await keptIds()).toEqual(["우유"]);
      });

      it("shows it with the edits", async () => {
        online = false;
        edit();
        await keepCapture("user", capture("우유"));
        await logOut();
        const asked = within(await dialog());
        expect(asked.getByText("아직 노트에 넣지 못한 글 1개도 함께 남기거나 버립니다.")).toBeTruthy();
        expect(asked.getByRole("listitem").textContent).toContain("우유");
      });

      it("leaves what another tab has not sent when it was not told of that", async () => {
        const other = await testDrafts(storage);
        other.outbox.changeBody("n1" as Id<"notes">, "회의", "다른 탭의 글", { version: 1, saveKey: "k1" });
        await other.outbox.untilKept();
        await keepCapture("user", capture("우유"));
        await logOut();
        fireEvent.click(within(await askedAlone()).getByRole("button", { name: "버리고 로그아웃" }));
        await waitFor(() => expect(reload).toHaveBeenCalledOnce());
        expect(await keptIds()).toEqual([]);
        expect(JSON.stringify(await storage.list("user"))).toContain("다른 탭의 글");
      });

      it("stays signed in, with the edits, when it could not be deleted", async () => {
        online = false;
        edit();
        await keepCapture("user", capture("우유"));
        await logOut();
        const remove = vi.spyOn(keptCaptures, "remove").mockRejectedValueOnce(new Error("disk"));
        fireEvent.click(within(await dialog()).getByRole("button", { name: "버리고 로그아웃" }));
        expect((await screen.findByRole("alert")).textContent).toContain("로그아웃하지 않았습니다");
        remove.mockRestore();
        expect(reload).not.toHaveBeenCalled();
        expect(await kept()).toBe("쓰던 글");
      });

      it("does not ask about another 사용자's", async () => {
        await keepCapture("other", capture("남의 것"));
        await logOut();
        await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
        expect(screen.queryByRole("alertdialog")).toBeNull();
      });
    });

    it("asks about a change that is no draft, such as a new 태스크", async () => {
      online = false;
      queued = 1;
      await logOut();
      expect(await dialog()).toBeTruthy();
      expect(signOut).not.toHaveBeenCalled();
    });

    it("does not ask when connected and the edit lands while it waits", async () => {
      edit();
      await logOut();
      expect(signOut).not.toHaveBeenCalled();

      drafts.outbox.connect(takingAll());
      await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("asks when connected but the edit does not land", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        edit();
        await logOut();
        await act(() => vi.advanceTimersByTimeAsync(3000));
        expect(await dialog()).toBeTruthy();
        expect(signOut).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("closes the account menu with Esc", async () => {
    shell();
    fireEvent.click(screen.getByRole("button", { name: "계정 메뉴" }));
    const menu = await screen.findByRole("menu");
    fireEvent.keyDown(menu, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe("AppShell at 760px and below", () => {
  beforeEach(() => setViewportWidth(760));

  const tabs = () => screen.queryByRole("navigation", { name: "하단 탭" });
  const openAccount = async () => {
    fireEvent.click(screen.getByRole("button", { name: "계정 메뉴" }));
    return screen.findByRole("dialog", { name: "계정" });
  };

  it("hides the sidebar and right panel and shows the bottom tabs", () => {
    shell();

    expect(sidebar()).toBeNull();
    expect(panel()).toBeNull();
    expect(screen.queryByRole("button", { name: "우측 패널" })).toBeNull();
    expect(screen.queryByRole("button", { name: "메뉴" })).toBeNull();
    const links = within(tabs()!).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["오늘", "/daily"],
      ["노트", "/notes"],
      ["태스크", "/tasks"],
      ["캘린더", "/calendar"],
      ["프로젝트", "/projects"],
    ]);
    expect(within(tabs()!).getByRole("link", { name: "노트" }).getAttribute("aria-current")).toBe("page");
  });

  it("marks 오늘 on today's 데일리 노트 and 태스크 on the 태스크 목록", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 14, 9), toFake: ["Date"] });
    pathname = "/notes/n-1214";
    shell();
    expect(within(tabs()!).getByRole("link", { name: "오늘" }).getAttribute("aria-current")).toBe("page");
    vi.useRealTimers();

    cleanup();
    pathname = "/tasks";
    shell();
    expect(within(tabs()!).getByRole("link", { name: "태스크" }).getAttribute("aria-current")).toBe("page");
  });

  it("opens the search palette from the line above the page, the tabs having no search", async () => {
    shell();
    expect(within(tabs()!).queryByRole("button", { name: /검색/u })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "검색 열기" }));
    expect(await screen.findByRole("dialog", { name: "검색" })).toBeTruthy();
  });

  it("leads to every screen without a tab of its own from the account menu, which Esc closes", async () => {
    allowChat();
    shell();
    const menu = await openAccount();
    const links = within(menu).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["노트 휴지통", "/notes/trash"],
      ["태스크 휴지통", "/tasks/trash"],
      ["설정", "/settings"],
    ]);
    expect(within(menu).getByText("zero-koo")).toBeTruthy();

    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each([
    ["/projects/p-1", ["프로젝트"]],
    ["/calendar", ["캘린더"]],
    ["/settings", []],
  ])("marks the tab %s belongs to, if any", (path, marked) => {
    pathname = path;
    shell();
    const links = within(tabs()!).getAllByRole("link");
    expect(links.filter((l) => l.hasAttribute("aria-current")).map((l) => l.textContent)).toEqual(marked);
  });

  it("signs out from the account menu", async () => {
    shell();
    fireEvent.click(within(await openAccount()).getByRole("button", { name: "로그아웃" }));
    await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  });

  it("returns to the desktop shell above 760px without remounting the page", () => {
    const mounts = vi.fn();
    const Page = () => {
      React.useEffect(() => mounts(), []);
      return <p>에디터</p>;
    };
    render(
      <AppShell>
        <Page />
      </AppShell>,
      { wrapper: Providers },
    );
    expect(tabs()).not.toBeNull();

    setViewportWidth(1440);
    expect(tabs()).toBeNull();
    expect(sidebar()).not.toBeNull();
    expect(panel()).not.toBeNull();
    expect(mounts).toHaveBeenCalledOnce();
  });
});
