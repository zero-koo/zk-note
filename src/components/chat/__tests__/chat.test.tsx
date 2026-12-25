/** The 대화 panel (ADR-0027, zk-note#63): what each state of the backend looks like, and what each control asks of it. */

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { useLayoutEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_AT_KEY, CHAT_OPEN_KEY, keepUnsent } from "~/lib/chat-place.ts";
import { isSafeToReload } from "~/lib/reload.ts";
import { mutationOf } from "~/test-mutation.ts";
import { draftsWrapper } from "../../drafts/testing.tsx";
import { ChatPanelProvider, useChatPanel, useUnsentTexts } from "../chat-panel.tsx";
import { ChatAside, ChatButton } from "../chat-places.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

const chat = { _id: "c1", _creationTime: 0, title: "배포해 줘", updatedAt: 0 };
const mine = (text: string, status: string, more = {}) => ({
  _id: text,
  _creationTime: 0,
  from: "owner",
  text,
  status,
  calledAt: Date.now(),
  ...more,
});
const bots = (text: string, status: string, more = {}) => ({
  _id: text,
  _creationTime: 0,
  from: "bot",
  author: "제로",
  text,
  status,
  updatedAt: Date.now(),
  ...more,
});

let results: Record<string, unknown>;
let mutations: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.localStorage.setItem(CHAT_OPEN_KEY, "open");
  results = { "chats:isAllowed": true };
  mutations = {};
  Element.prototype.scrollTo = vi.fn() as never;
  vi.mocked(useQuery).mockImplementation(((ref: never, args?: unknown) =>
    args === "skip" ? undefined : results[getFunctionName(ref)]) as never);
  vi.mocked(useMutation).mockImplementation(((ref: never) => {
    const name = getFunctionName(ref);
    mutations[name] ??= vi.fn().mockResolvedValue("c1");
    return mutationOf(mutations[name]);
  }) as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const WithDrafts = draftsWrapper();
const Panel = () => (
  <WithDrafts>
    <ChatPanelProvider>
      <ChatButton />
      <WhileOpen />
    </ChatPanelProvider>
  </WithDrafts>
);
const WhileOpen = () => (useChatPanel().isOpen ? <ChatAside /> : null);
const showList = (...chats: unknown[]) => {
  results["chats:list"] = chats;
  return render(<Panel />);
};
const setPage = (...messages: unknown[]) => {
  globalThis.localStorage.setItem(CHAT_AT_KEY, "c1");
  results["chats:get"] = { chat, messages, hasEarlier: false };
};
const showPage = (...messages: unknown[]) => {
  setPage(...messages);
  return render(<Panel />);
};
const button = () => screen.getByRole("button", { name: /^대화(?:, 새 답 있음)?$/u });
const input = () => screen.getByLabelText<HTMLTextAreaElement>("봇에게 할 말");

describe("the 대화 list", () => {
  it("opens a new 대화 with what was typed", async () => {
    showList();
    results["chats:get"] = { chat, messages: [mine("배포해 줘", "waiting")], hasEarlier: false };
    fireEvent.change(input(), { target: { value: "배포해 줘" } });
    fireEvent.keyDown(input(), { key: "Enter" });

    expect(await screen.findByRole("heading", { name: "배포해 줘" })).toBeDefined();
    expect(mutations["chats:send"]).toHaveBeenCalledWith({ chatId: undefined, text: "배포해 줘" });
    expect(input().value).toBe("");
  });

  it("does not keep where a new 대화 is when the session ended before the answer", async () => {
    let answer = (_chatId: string) => {};
    mutations["chats:send"] = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const { unmount } = showList();
    fireEvent.change(input(), { target: { value: "배포해 줘" } });
    fireEvent.keyDown(input(), { key: "Enter" });
    await waitFor(() => expect(mutations["chats:send"]).toHaveBeenCalled());

    unmount();
    await act(async () => answer("c1"));
    expect(globalThis.localStorage.getItem(CHAT_AT_KEY)).toBeNull();
  });

  it("deletes a past 대화 only once confirmed", async () => {
    showList(chat);
    fireEvent.click(screen.getByLabelText("배포해 줘 대화 지우기"));
    expect(mutations["chats:remove"]).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "지우기" }));

    await waitFor(() => expect(mutations["chats:remove"]).toHaveBeenCalledWith({ chatId: "c1" }));
  });
});

describe("the 대화 button", () => {
  it("is not there for a 사용자 who may not chat, nor is the panel left open", () => {
    results["chats:isAllowed"] = false;
    render(<Panel />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText("봇에게 할 말")).toBeNull();
  });

  it("keeps what is written to each 대화 through closing and changing 대화", () => {
    setPage(mine("하나", "done"));
    showList(chat);
    fireEvent.change(input(), { target: { value: "쓰던 말" } });
    fireEvent.click(button());
    expect(screen.queryByLabelText("봇에게 할 말")).toBeNull();
    fireEvent.click(button());
    expect(input().value).toBe("쓰던 말");

    fireEvent.click(screen.getByRole("button", { name: "지난 대화" }));
    expect(input().value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "배포해 줘" }));
    expect(input().value).toBe("쓰던 말");
  });

  it("holds a reload, and has the browser ask, for what this device could not keep though the panel is closed", async () => {
    showList();
    const asksToLeave = () => !globalThis.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis.localStorage, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(asksToLeave()).toBe(false);
    fireEvent.change(input(), { target: { value: "쓰던 말" } });
    fireEvent.click(button());
    expect(await isSafeToReload()).toBe(false);
    expect(asksToLeave()).toBe(true);
  });

  it("forgets what was written to a 대화 that is deleted", async () => {
    setPage(mine("하나", "done"));
    showList(chat);
    fireEvent.change(input(), { target: { value: "쓰던 말" } });
    fireEvent.click(screen.getByLabelText("배포해 줘 대화 지우기"));
    fireEvent.click(await screen.findByRole("button", { name: "지우기" }));
    await screen.findByRole("list", { name: "지난 대화" });
    cleanup();
    showPage(mine("하나", "done"));
    expect(input().value).toBe("");
  });

  it("holds a reload while what is written is being sent, and not while it is only kept", async () => {
    setPage(mine("하나", "done"));
    showList(chat);
    fireEvent.change(input(), { target: { value: "쓰던 말" } });
    expect(await isSafeToReload()).toBe(true);
    mutations["chats:send"].mockReturnValue(new Promise(() => {}));
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(await isSafeToReload()).toBe(false);
  });

  it("shows no 사용자 what another wrote here", () => {
    keepUnsent("someone else", "new", "남의 말");
    showList();
    expect(input().value).toBe("");
  });

  it("marks an answer that came while closed, and opens at it", () => {
    globalThis.localStorage.setItem(CHAT_OPEN_KEY, "closed");
    const answered = { ...chat, answeredAt: 2, readAt: 1 };
    results["chats:get"] = { chat: answered, messages: [], hasEarlier: false };
    showList(answered);
    expect(button().getAttribute("aria-label")).toBe("대화, 새 답 있음");
    expect(mutations["chats:markRead"]).toBeUndefined();

    fireEvent.click(button());
    expect(screen.getByRole("heading", { name: "배포해 줘" })).toBeDefined();
    expect(mutations["chats:markRead"]).toHaveBeenCalledWith({ chatId: "c1", answeredAt: 2 });
    expect(button().getAttribute("aria-label")).toBe("대화");
  });

  it("marks nothing for a 대화 that has been read, or from before answers were marked", () => {
    globalThis.localStorage.setItem(CHAT_OPEN_KEY, "closed");
    showList({ ...chat, answeredAt: 2, readAt: 2 }, { ...chat, _id: "c2" });
    expect(button().getAttribute("aria-label")).toBe("대화");
  });
});

describe("a 대화", () => {
  it("names who said what, and says nothing more once it is answered", () => {
    showPage(mine("배포해 줘", "done"), bots("했습니다", "done"));

    expect(screen.getAllByRole("listitem").map((item) => item.getAttribute("aria-label"))).toEqual(["나", "제로"]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says it is waiting, then that the 봇 is writing", () => {
    showPage(mine("배포해 줘", "waiting"));
    expect(screen.getByRole("status").textContent).toContain("답을 기다리는 중…");
    cleanup();
    showPage(mine("배포해 줘", "waiting"), bots("빌드하는 중", "waiting"));
    expect(screen.getByRole("status").textContent).toContain("쓰는 중…");
  });

  it("says what the 봇 is doing, until it is answered or called again", () => {
    const now = Date.now();
    const doing = (at: number, calledAt: number) => {
      results["chats:get"] = {
        chat: { ...chat, activity: { kind: "reading_note", author: "제로", at } },
        messages: [mine("배포해 줘", "waiting", { calledAt })],
        hasEarlier: false,
      };
      globalThis.localStorage.setItem(CHAT_AT_KEY, "c1");
      render(<Panel />);
      return screen.getByRole("status").textContent;
    };
    expect(doing(now, now - 5000)).toContain("노트를 읽는 중…");
    cleanup();
    expect(doing(now - 5000, now)).toContain("답을 기다리는 중…");
  });

  it("says no 봇 is connected", () => {
    showPage(mine("배포해 줘", "failed", { failure: "not_connected" }));
    expect(screen.getByRole("status").textContent).toContain("봇이 연결되지 않았습니다");
  });

  it("says why a call failed and calls again when asked", () => {
    showPage(mine("배포해 줘", "failed", { failure: "unreachable" }));
    expect(screen.getByRole("status").textContent).toContain("봇을 부르지 못했습니다");
    fireEvent.click(screen.getByRole("button", { name: "다시 부르기" }));
    expect(mutations["chats:callAgain"]).toHaveBeenCalledWith({ chatId: "c1" });
  });

  describe("when the 봇 stays silent", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());
    const again = () => screen.queryByRole("button", { name: "다시 부르기" });

    it("says the Mac may be off after three minutes, and not before", () => {
      showPage(mine("배포해 줘", "waiting"));
      act(() => void vi.advanceTimersByTime(3 * 60_000 - 1));
      expect(again()).toBeNull();
      act(() => void vi.advanceTimersByTime(1));
      expect(screen.getByRole("status").textContent).toContain("맥이 꺼져 있을 수 있습니다");
      expect(again()).not.toBeNull();
    });

    it("does not take progress from before the latest call for writing", () => {
      const longAgo = Date.now() - 10 * 60_000;
      showPage(mine("배포해 줘", "waiting"), bots("빌드하는 중", "waiting", { updatedAt: longAgo }));
      expect(screen.getByRole("status").textContent).toContain("답을 기다리는 중…");
    });

    it("counts from the last progress, not from the call", () => {
      const longAgo = Date.now() - 10 * 60_000;
      showPage(mine("배포해 줘", "waiting", { calledAt: longAgo }), bots("빌드하는 중", "waiting"));
      expect(screen.getByRole("status").textContent).toContain("쓰는 중…");
      expect(again()).toBeNull();
      act(() => void vi.advanceTimersByTime(3 * 60_000));
      expect(again()).not.toBeNull();
    });
  });

  it("breaks the line on Shift+Enter and never sends a half-composed 말", () => {
    showPage();
    fireEvent.change(input(), { target: { value: "안녕" } });
    fireEvent.keyDown(input(), { key: "Enter", shiftKey: true });
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(input(), { key: "Enter", keyCode: 229 });
    expect(mutations["chats:send"]).not.toHaveBeenCalled();
  });

  it("keeps what was typed when it could not be sent", async () => {
    showPage();
    mutations["chats:send"].mockRejectedValueOnce(new Error("no"));
    fireEvent.change(input(), { target: { value: "안녕" } });
    fireEvent.keyDown(input(), { key: "Enter" });

    expect((await screen.findByRole("alert")).textContent).toContain("보내지 못했습니다");
    expect(input().value).toBe("안녕");

    fireEvent.keyDown(input(), { key: "Enter" });
    await waitFor(() => expect(input().value).toBe(""));
  });

  it("sends again for an Enter pressed the moment it says it could not be sent", async () => {
    // Effects of a render can come long after it on a busy device. A layout effect is before them all.
    const PressOnFailure = () => {
      const isPressed = useRef(false);
      const { state } = useUnsentTexts().unsentTo("c1");
      useLayoutEffect(() => {
        if (state === "failed" && !isPressed.current) {
          isPressed.current = true;
          input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        }
      });
      return null;
    };
    setPage();
    render(
      <WithDrafts>
        <ChatPanelProvider>
          <WhileOpen />
          <PressOnFailure />
        </ChatPanelProvider>
      </WithDrafts>,
    );
    mutations["chats:send"].mockRejectedValueOnce(new Error("no"));
    fireEvent.change(input(), { target: { value: "안녕" } });
    fireEvent.keyDown(input(), { key: "Enter" });

    await waitFor(() => expect(input().value).toBe(""));
    expect(mutations["chats:send"]).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes to a 말 just sent, and otherwise leaves a reader who scrolled back alone", () => {
    const { rerender } = showPage(mine("하나", "waiting"));
    const scroller = screen.getByRole("list", { name: "주고받은 말" }).closest(".overflow-y-auto")!;
    const scrolled = vi.mocked(Element.prototype.scrollTo);
    expect(scrolled).toHaveBeenCalled();
    const scrollTo = (scrollTop: number, scrollHeight: number) => {
      Object.defineProperties(scroller, {
        scrollTop: { value: scrollTop, configurable: true },
        scrollHeight: { value: scrollHeight, configurable: true },
      });
      fireEvent.scroll(scroller);
      scrolled.mockClear();
    };
    // At the end, and the page grows before the scroll that led there is told of.
    scrollTo(500, 500);
    scrollTo(500, 1000);
    setPage(mine("하나", "done"));
    rerender(<Panel />);
    expect(scrolled).toHaveBeenCalledOnce();

    scrollTo(200, 1000);

    setPage(mine("하나", "failed", { failure: "not_connected" }));
    rerender(<Panel />);
    expect(scrolled).not.toHaveBeenCalled();
    setPage(mine("하나", "done"), mine("둘", "waiting"));
    rerender(<Panel />);
    expect(scrolled).toHaveBeenCalledOnce();
  });

  it("says so when the 대화 is gone", () => {
    setPage();
    results["chats:get"] = null;
    render(<Panel />);
    expect(screen.getByText("이 대화를 찾을 수 없습니다.")).toBeDefined();
  });
});
