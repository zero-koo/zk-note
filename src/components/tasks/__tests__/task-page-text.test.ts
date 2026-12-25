import { describe, expect, it } from "vitest";
import { readLink } from "../task-links.ts";
import { absoluteTime, relativeTime, statusChangeText } from "../timeline.ts";

describe("readLink", () => {
  it("names GitHub pull requests, issues, branches and commits", () => {
    expect(readLink("https://github.com/zero-koo/zk-note/pull/75")).toEqual({ kind: "pr", label: "PR #75" });
    expect(readLink("https://github.com/zero-koo/zk-note/pull/75/files")).toEqual({ kind: "pr", label: "PR #75" });
    expect(readLink("https://github.com/zero-koo/zk-note/issues/71")).toEqual({ kind: "issue", label: "이슈 #71" });
    expect(readLink("https://github.com/zero-koo/zk-note/tree/zero-koo/task-issue-ui")).toEqual({
      kind: "branch",
      label: "브랜치 zero-koo/task-issue-ui",
    });
    expect(readLink("https://github.com/zero-koo/zk-note/commit/6491db0c2f1e")).toEqual({
      kind: "commit",
      label: "커밋 6491db0",
    });
    expect(readLink("https://github.com/zero-koo/zk-note/pull/75/commits/118bfab99")).toEqual({
      kind: "commit",
      label: "커밋 118bfab",
    });
  });

  it("names any other page by its host, and a non-address by itself", () => {
    expect(readLink("https://github.com/zero-koo/zk-note")).toEqual({ kind: "page", label: "github.com" });
    expect(readLink("https://docs.convex.dev/home")).toEqual({ kind: "page", label: "docs.convex.dev" });
    expect(readLink("메모")).toEqual({ kind: "page", label: "메모" });
  });
});

describe("relativeTime", () => {
  const now = new Date(2026, 11, 21, 19, 0).getTime();

  it("counts minutes, hours and days, then gives the date", () => {
    expect(relativeTime(now - 30_000, now)).toBe("방금");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5분 전");
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("3시간 전");
    expect(relativeTime(now - 2 * 86_400_000, now)).toBe("2일 전");
    expect(relativeTime(new Date(2026, 11, 3).getTime(), now)).toBe("12월 3일");
    expect(relativeTime(new Date(2025, 11, 3).getTime(), now)).toBe("2025년 12월 3일");
  });

  it("writes the exact time out in full", () => {
    expect(absoluteTime(new Date(2026, 11, 21, 9, 5).getTime())).toBe("2026년 12월 21일 09:05");
  });
});

describe("statusChangeText", () => {
  it("says from what to what, with the particle each status takes", () => {
    expect(statusChangeText("in_progress", "done")).toBe("상태를 진행 중 → 완료로 바꿈");
    expect(statusChangeText("done", "todo")).toBe("상태를 완료 → 할 일로 바꿈");
    expect(statusChangeText("todo", "in_review")).toBe("상태를 할 일 → 리뷰 중으로 바꿈");
    expect(statusChangeText("todo", "canceled", "not_planned")).toBe("상태를 할 일 → 안 하기로 함으로 바꿈");
    expect(statusChangeText("todo", "canceled", "duplicate")).toBe("상태를 할 일 → 중복으로 바꿈");
  });
});
