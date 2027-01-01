import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { habitIcon } from "../habit-icons.ts";
import { ruleText } from "../habit-words.ts";
import { useToday } from "../use-habits.ts";

describe("an icon", () => {
  it("is the default one where a newer app stored one not known here", () => {
    expect(["book", "rocket", "toString"].map(habitIcon)).toEqual(["book", "heart", "heart"]);
  });
});

describe("a 횟수 in words", () => {
  it("names the days, and those of a working week as one", () => {
    const days = (...on: number[]) => ruleText({ kind: "days", days: on });
    expect(ruleText({ kind: "daily" })).toBe("매일");
    expect([days(1, 3, 5), days(1, 2, 3, 4, 5), days(0, 1, 2, 3, 4, 5, 6)]).toEqual(["월·수·금", "월–금", "매일"]);
    expect(ruleText({ kind: "weekly", times: 3 })).toBe("일주일에 3번");
  });
});

describe("today", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 31, 23, 59, 50) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is the next day once midnight has gone by with the screen open, and the one after that", () => {
    const { result } = renderHook(useToday);
    expect(result.current).toBe("2026-12-31");
    act(() => vi.advanceTimersByTime(9000));
    expect(result.current).toBe("2026-12-31");
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current).toBe("2027-01-01");
    act(() => vi.advanceTimersByTime(24 * 60 * 60 * 1000));
    expect(result.current).toBe("2027-01-02");
  });
});
