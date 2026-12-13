/// <reference types="vite/client" />
/**
 * 데일리 노트 (issue #8): one per date per 소유자, opened by date, and listed
 * so a past day can be found again.
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import { identityOf, twoOwners } from "./fixtures.test";
import { EMPTY_DOC } from "./noteDoc";

describe("dailyNotes.open", () => {
  it("creates the 데일리 노트 for a date that has none, titled by the date", async () => {
    const { asMe } = await twoOwners();

    const noteId = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" });

    const note = await asMe.query(api.notes.get, { noteId });
    expect(note).toMatchObject({
      title: "2026-12-13",
      isDailyNote: true,
      dailyNoteDate: "2026-12-13",
    });
    expect(await asMe.query(api.notes.getBody, { noteId })).toEqual({
      kind: "doc",
      doc: EMPTY_DOC,
      version: 1,
    });
  });

  it("returns the existing 데일리 노트 instead of making another", async () => {
    const { asMe } = await twoOwners();
    const first = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" });
    await asMe.mutation(api.notes.update, { noteId: first, title: "바꾼 제목" });

    const again = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" });

    expect(again).toBe(first);
    expect(await asMe.query(api.dailyNotes.list, {})).toHaveLength(1);
  });

  // convex-test runs mutations one at a time, so this pins the outcome, not
  // the race; across devices the guarantee is Convex's serializable mutations.
  it("ends with one 노트 when the same date is opened twice together", async () => {
    const { asMe } = await twoOwners();

    const [a, b] = await Promise.all([
      asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" }),
      asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" }),
    ]);

    expect(a).toBe(b);
    expect(await asMe.query(api.dailyNotes.list, {})).toHaveLength(1);
  });

  it("keeps each 소유자's 데일리 노트 apart", async () => {
    const { t, asMe, them } = await twoOwners();
    const asThem = t.withIdentity(identityOf(them));

    const mine = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" });
    const theirs = await asThem.mutation(api.dailyNotes.open, { date: "2026-12-13" });

    expect(mine).not.toBe(theirs);
    expect(await asMe.query(api.dailyNotes.list, {})).toEqual([
      { _id: mine, date: "2026-12-13" },
    ]);
  });

  it.each(["2026-1-3", "2026-02-30", "2026-13-01", "today", ""])(
    "refuses %j, which is not a calendar date",
    async (date) => {
      const { asMe } = await twoOwners();

      await expect(asMe.mutation(api.dailyNotes.open, { date })).rejects.toThrow(
        /date/i,
      );
    },
  );

  it("refuses a caller with no identity", async () => {
    const { t } = await twoOwners();

    await expect(
      t.mutation(api.dailyNotes.open, { date: "2026-12-13" }),
    ).rejects.toThrow(/not authenticated/i);
  });
});

describe("dailyNotes.list", () => {
  it("lists only 데일리 노트, newest date first", async () => {
    const { asMe } = await twoOwners();
    const older = await asMe.mutation(api.dailyNotes.open, { date: "2026-11-30" });
    const newer = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" });
    await asMe.mutation(api.notes.create, { title: "일반 노트" });

    expect(await asMe.query(api.dailyNotes.list, {})).toEqual([
      { _id: newer, date: "2026-12-13" },
      { _id: older, date: "2026-11-30" },
    ]);
  });
});
