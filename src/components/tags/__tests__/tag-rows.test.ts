import { describe, expect, it } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { isBeginningOf, tagRows, tagSuggestions } from "../tag-rows.ts";
import { type TaggedNote, withUnsent } from "../use-tags.ts";

describe("tagRows", () => {
  const rows = (...notesTags: string[][]) =>
    tagRows(notesTags.map((tags) => ({ tags }))).map(({ tag, depth, notes }) => `${"  ".repeat(depth)}${tag} ${notes}`);

  it("puts what a 태그 is under in the list, and counts a 노트 once for it", () => {
    expect(rows(["여행/제주", "여행/부산"], ["여행/제주"])).toEqual(["여행 2", "  여행/부산 1", "  여행/제주 2"]);
  });

  it("keeps what is under a 태그 right after it, whatever else starts like it", () => {
    expect(rows(["여행-계획", "여행/제주", "여행", "a", "여행2", "여행10"])).toEqual([
      "여행 1",
      "  여행/제주 1",
      "여행-계획 1",
      "여행2 1",
      "여행10 1",
      "a 1",
    ]);
  });
});

describe("tagSuggestions", () => {
  const TAGS = ["여행/제주", "일", "해외여행", "할일"];

  it("offers those that start with what is typed first, and never the one typed whole", () => {
    expect(tagSuggestions(TAGS, "여행")).toEqual(["여행/제주", "해외여행"]);
    expect(tagSuggestions(TAGS, "일")).toEqual(["할일"]);
  });

  it("finds a 태그 from a syllable on the way to it", () => {
    expect(tagSuggestions(TAGS, "옇")).toEqual(["여행", "여행/제주", "해외여행"]);
    expect(tagSuggestions(TAGS, "ㅎ")).toEqual(expect.arrayContaining(["할일", "해외여행"]));
  });

  it("offers nothing when no 태그 has it", () => {
    expect(tagSuggestions(TAGS, "요리")).toEqual([]);
  });
});

describe("isBeginningOf", () => {
  it("takes a syllable still being composed, and no 태그 that only holds what is typed", () => {
    expect(isBeginningOf("옇", "여행")).toBe(true);
    expect(isBeginningOf("일", "할일")).toBe(false);
  });
});

describe("withUnsent", () => {
  const note = (id: string, ...tags: string[]): TaggedNote => ({
    _id: id as Id<"notes">,
    title: id,
    isDailyNote: false,
    tags,
  });
  const served = [note("a", "여행"), note("b", "일")];

  it("puts what was written here first, and drops a 노트 whose last 태그 went", () => {
    const unsent = new Map([
      ["a", { title: "a", tags: [] }],
      ["b", { title: "b", tags: ["일", "회의"] }],
      ["local-1", { title: "새 노트", tags: ["여행"] }],
    ]);
    expect(withUnsent(served, unsent).map(({ title, tags }) => [title, ...tags])).toEqual([
      ["새 노트", "여행"],
      ["b", "일", "회의"],
    ]);
  });

  it("knows a day's 노트 by its title", () => {
    expect(withUnsent([], new Map([["d", { title: "2026-12-25", tags: ["일"] }]]))[0].isDailyNote).toBe(true);
  });
});
