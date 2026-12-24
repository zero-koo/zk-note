/** The 대화 screens (ADR-0027): what each state of the backend looks like, and what each control asks of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { mutationOf } from "~/test-mutation";
import { ChatList } from "../ChatList";
import { ChatPage } from "../ChatPage";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params = {}, children }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a href={to.replace(/\$(\w+)/g, (_, key: string) => params[key])}>{children}</a>
  ),
  useNavigate: () => navigate,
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
  navigate.mockClear();
  results = {};
  mutations = {};
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(useQuery).mockImplementation(((ref: never) => results[getFunctionName(ref)]) as never);
  vi.mocked(useMutation).mockImplementation(((ref: never) => {
    const name = getFunctionName(ref);
    mutations[name] ??= vi.fn().mockResolvedValue("c1");
    return mutationOf(mutations[name]);
  }) as never);
});
afterEach(cleanup);

const showPage = (...messages: unknown[]) => {
  results["chats:get"] = { chat, messages, hasEarlier: false };
  render(<ChatPage chatId="c1" />);
};
const input = () => screen.getByLabelText<HTMLTextAreaElement>("봇에게 할 말");

describe("the 대화 list", () => {
  it("opens a new 대화 with what was typed", async () => {
    results["chats:list"] = [];
    render(<ChatList />);

    fireEvent.change(input(), { target: { value: "배포해 줘" } });
    fireEvent.keyDown(input(), { key: "Enter" });

    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/chat/$chatId", params: { chatId: "c1" } }));
    expect(mutations["chats:send"]).toHaveBeenCalledWith({ chatId: undefined, text: "배포해 줘" });
  });

  it("links each past 대화 and deletes one only once confirmed", async () => {
    results["chats:list"] = [chat];
    render(<ChatList />);
    expect(screen.getByRole("link", { name: "배포해 줘" }).getAttribute("href")).toBe("/chat/c1");

    fireEvent.click(screen.getByLabelText("배포해 줘 대화 지우기"));
    expect(mutations["chats:remove"]).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "지우기" }));

    await waitFor(() => expect(mutations["chats:remove"]).toHaveBeenCalledWith({ chatId: "c1" }));
  });

  it("offers nothing to a 사용자 who may not chat", () => {
    results["chats:list"] = null;
    render(<ChatList />);
    expect(screen.getByText("이 계정은 대화를 쓸 수 없습니다.")).toBeDefined();
    expect(screen.queryByLabelText("봇에게 할 말")).toBeNull();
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

  it("goes to a 말 just sent, and otherwise leaves a reader who scrolled back alone", () => {
    const show = (...messages: unknown[]) => {
      results["chats:get"] = { chat, messages, hasEarlier: false };
      return (
        <div data-testid="scroller" style={{ overflowY: "auto" }}>
          <ChatPage chatId="c1" />
        </div>
      );
    };
    const { rerender } = render(show(mine("하나", "waiting")));
    const scroller = screen.getByTestId("scroller");
    Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
    fireEvent.scroll(scroller);
    const scrolled = vi.mocked(Element.prototype.scrollIntoView);
    scrolled.mockClear();

    rerender(show(mine("하나", "failed", { failure: "not_connected" })));
    expect(scrolled).not.toHaveBeenCalled();
    rerender(show(mine("하나", "done"), mine("둘", "waiting")));
    expect(scrolled).toHaveBeenCalledOnce();
  });

  it("says so when the 대화 is gone", () => {
    results["chats:get"] = null;
    render(<ChatPage chatId="c1" />);
    expect(screen.getByText("이 대화를 찾을 수 없습니다.")).toBeDefined();
  });
});
