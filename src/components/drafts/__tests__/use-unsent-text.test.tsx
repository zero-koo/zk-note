/** What was typed in a field and not sent is there again, and goes once it is (zk-note#116). */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { keysUnder } from "~/lib/kept-at-once.ts";
import { forgetTexts, nextStamp } from "~/lib/text-backup.ts";
import { hasUnkeptText } from "~/lib/unsent-text.ts";
import { draftsWrapper, madeId, takingAll, testDrafts } from "../testing.tsx";
import { useUnsentText } from "../use-unsent-text.ts";

let drafts: Drafts;
const open = (of?: string) => renderHook(() => useUnsentText("comment", of), { wrapper: draftsWrapper(drafts) });

beforeEach(async () => {
  drafts = await testDrafts();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

it("goes once however often it is sent before the answer, by the field opened again too", async () => {
  let answer = () => {};
  const post = vi.fn(
    (_: string) =>
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
  );
  const first = open("t1");
  act(() => first.result.current.write(" 보낼 글 "));
  act(() => first.result.current.send(post));
  act(() => first.result.current.send(post));
  first.unmount();
  const back = open("t1");
  expect(back.result.current.isSending).toBe(true);
  act(() => back.result.current.write("보낼 글\n"));
  act(() => back.result.current.send(post));
  expect(post.mock.calls).toEqual([["보낼 글"]]);
  expect(open("t2").result.current.isSending).toBe(false);
  await act(async () => answer());
  expect(back.result.current).toMatchObject({ text: "", isSending: false });
  // The same words again are another one.
  act(() => back.result.current.write("보낼 글"));
  act(() => back.result.current.send(post));
  expect(post).toHaveBeenCalledTimes(2);
  await act(async () => answer());
});

it("is there again for the same thing alone, and does not hold up leaving", () => {
  const first = open("t1");
  act(() => first.result.current.write("쓰다 만 글"));
  expect(hasUnkeptText()).toBe(false);
  first.unmount();
  expect(open("t2").result.current.text).toBe("");
  expect(open("t1").result.current.text).toBe("쓰다 만 글");
  cleanup();
  void forgetTexts(nextStamp());
  expect(open("t1").result.current.text).toBe("");
});

it("goes when it was sent after the field was left, and what was typed since stays", () => {
  const first = open("t1");
  act(() => first.result.current.write("보낸 글"));
  const { sent } = first.result.current;
  first.unmount();
  const back = open("t1");
  act(() => sent("보낸 글"));
  expect(back.result.current.text).toBe("");

  act(() => back.result.current.write("보낸 글"));
  act(() => back.result.current.write("보낸 글 뒤에 쓴 글"));
  act(() => sent("보낸 글"));
  expect(back.result.current.text).toBe("보낸 글 뒤에 쓴 글");
});

it("is still there, once, when what it is about gets its real id", async () => {
  const taskId = drafts.outbox.makeTask({ title: "장보기" });
  const first = open(taskId);
  act(() => first.result.current.write("쓰다 만 글"));
  first.unmount();
  drafts.outbox.connect(takingAll());
  await vi.waitFor(() => expect(drafts.outbox.idOf(taskId)).toBe(madeId(taskId)));
  const back = open(madeId(taskId));
  expect(back.result.current.text).toBe("쓰다 만 글");
  act(() => back.result.current.write("고친 글"));
  expect(open(taskId).result.current.text).toBe("고친 글");
  act(() => back.result.current.write(""));
  cleanup();
  expect(open(madeId(taskId)).result.current.text).toBe("");
});

it("stays in this tab, and holds up leaving, when the device has no room for it", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const first = open("t1");
  vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  act(() => first.result.current.write("쓰다 만 글"));
  first.unmount();
  expect(hasUnkeptText()).toBe(true);
  const back = open("t1");
  expect(back.result.current.text).toBe("쓰다 만 글");
  act(() => back.result.current.write(""));
  expect(hasUnkeptText()).toBe(false);
});

it("is what another tab wrote last once the field is opened again", () => {
  const here = open("t1");
  act(() => here.result.current.write("이 탭의 글"));
  const [key] = keysUnder("zk-note.unsent.");
  localStorage.setItem(key, "다른 탭의 글");
  here.unmount();
  const back = open("t1");
  expect(back.result.current.text).toBe("다른 탭의 글");
  // Sent there.
  localStorage.removeItem(key);
  back.unmount();
  expect(hasUnkeptText()).toBe(false);
  expect(open("t1").result.current.text).toBe("");
});

it("is not taken off the page by what another tab writes there", () => {
  const here = open("t1");
  act(() => here.result.current.write("이 탭의 글"));
  const [key] = keysUnder("zk-note.unsent.");
  localStorage.setItem(key, "다른 탭의 글");
  here.rerender();
  expect(here.result.current.text).toBe("이 탭의 글");
  act(() => here.result.current.sent("이 탭의 글"));
  expect(here.result.current.text).toBe("");
  expect(localStorage.getItem(key)).toBe("다른 탭의 글");
});
