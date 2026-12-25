import { cleanup, render } from "@testing-library/react";
import { useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftsWrapper, testDrafts } from "../../drafts/testing.tsx";
import { useEnsureDaily } from "../use-open-daily.ts";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
}));

const TODAY = "2026-12-25";
let results: Record<string, unknown>;

beforeEach(() => {
  results = { "dailyNotes:list": [], "notes:trashed": [] };
  vi.mocked(useQuery).mockImplementation(((ref: never) => results[getFunctionName(ref)]) as never);
});
afterEach(cleanup);

describe("the 데일리 노트 for a date", () => {
  it("is by the answer on the screen, though it was drawn only now", async () => {
    // Effects of a render can come long after it on a busy device. A layout effect is before them all.
    const found: string[] = [];
    const Finder = () => {
      const ensureDaily = useEnsureDaily();
      useLayoutEffect(() => void found.push(ensureDaily(TODAY)));
      return null;
    };
    const Drafts = draftsWrapper(await testDrafts());
    const shown = () => (
      <Drafts>
        <Finder />
      </Drafts>
    );

    results["dailyNotes:list"] = [{ _id: "n1", date: TODAY }];
    const { rerender } = render(shown());
    expect(found.splice(0)).toEqual(["n1"]);

    results = { "dailyNotes:list": [], "notes:trashed": [{ _id: "n1", dailyNoteDate: TODAY }] };
    rerender(shown());
    expect(found.splice(0)).toEqual(["n1"]);

    // Deleted for good, so another is made. That renders again, and finds the one made.
    results["notes:trashed"] = [];
    rerender(shown());
    expect(found[0]).toMatch(/^local-/u);
    expect(new Set(found).size).toBe(1);
  });
});
