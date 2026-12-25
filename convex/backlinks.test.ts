/// <reference types="vite/client" />
/**
 * Backlinks (#49): the 노트 whose bodies link to a 노트, kept in step with
 * every body save and filled once for bodies saved before they existed.
 */
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedNote, twoOwners } from "./fixtures.test.ts";
import type { DocNode } from "./noteDoc.ts";

const text = (t: string): DocNode => ({ type: "text", text: t });
const paragraph = (...content: DocNode[]): DocNode => ({ type: "paragraph", content });
const link = (target: string, noteId: string): DocNode => ({
  type: "wikiLink",
  attrs: { target, noteId },
});
const doc = (...content: DocNode[]) => JSON.stringify({ type: "doc", content });

type Me = Awaited<ReturnType<typeof twoOwners>>["asMe"];

async function save(asMe: Me, noteId: Id<"notes">, body: string) {
  const { version } = await asMe.query(api.notes.getBody, { noteId });
  await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: version, doc: body, saveKey: "k" });
}

const titles = async (asMe: Me, noteId: Id<"notes">) =>
  (await asMe.query(api.notes.backlinks, { noteId }))!.links.map((b) => b.title);

describe("notes.backlinks", () => {
  it("lists a 노트 once its body links here, with the text around the link", async () => {
    const { asMe } = await twoOwners();
    const a = await asMe.mutation(api.notes.create, { title: "A" });
    const b = await asMe.mutation(api.notes.create, { title: "B" });

    await save(asMe, a, doc(paragraph(text("다음 주까지 "), link("B", b), text(" 에 정리"))));

    expect(await asMe.query(api.notes.backlinks, { noteId: b })).toMatchObject({
      title: "B",
      links: [{ noteId: a, title: "A", before: "다음 주까지 ", after: " 에 정리" }],
    });
  });

  it("drops the 노트 once its body no longer links here", async () => {
    const { asMe } = await twoOwners();
    const a = await asMe.mutation(api.notes.create, { title: "A" });
    const b = await asMe.mutation(api.notes.create, { title: "B" });
    await save(asMe, a, doc(paragraph(link("B", b))));

    await save(asMe, a, doc(paragraph(text("링크 없음"))));

    expect(await titles(asMe, b)).toEqual([]);
  });

  it("follows renames on both ends, since links are by id", async () => {
    const { asMe } = await twoOwners();
    const a = await asMe.mutation(api.notes.create, { title: "A" });
    const b = await asMe.mutation(api.notes.create, { title: "B" });
    await save(asMe, a, doc(paragraph(link("B", b))));

    await asMe.mutation(api.notes.update, { noteId: b, title: "새 B" });
    await asMe.mutation(api.notes.update, { noteId: a, title: "새 A" });

    expect(await titles(asMe, b)).toEqual(["새 A"]);
  });

  it("lists each linking 노트 once, newest first, and never the 노트 itself", async () => {
    const { t, asMe } = await twoOwners();
    const b = await asMe.mutation(api.notes.create, { title: "B" });
    const older = await asMe.mutation(api.notes.create, { title: "옛것" });
    const newer = await asMe.mutation(api.notes.create, { title: "새것" });
    await save(asMe, older, doc(paragraph(link("B", b)), paragraph(link("B", b))));
    await save(asMe, newer, doc(paragraph(link("B", b))));
    await save(asMe, b, doc(paragraph(link("B", b))));
    await t.run(async (ctx) => {
      await ctx.db.patch(older, { updatedAt: 1 });
      await ctx.db.patch(newer, { updatedAt: 2 });
    });

    expect(await titles(asMe, b)).toEqual(["새것", "옛것"]);
  });

  it("drops a deleted 노트's links", async () => {
    const { asMe } = await twoOwners();
    const a = await asMe.mutation(api.notes.create, { title: "A" });
    const b = await asMe.mutation(api.notes.create, { title: "B" });
    await save(asMe, a, doc(paragraph(link("B", b))));

    await asMe.mutation(api.notes.remove, { noteId: a });

    expect(await titles(asMe, b)).toEqual([]);
  });

  it("answers null for another 소유자's 노트 and a malformed id", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedNote(t, them);

    expect(await asMe.query(api.notes.backlinks, { noteId: theirs })).toBeNull();
    expect(await asMe.query(api.notes.backlinks, { noteId: "not-an-id" })).toBeNull();
  });
});

describe("backfillNoteLinks.run", () => {
  it("indexes bodies saved before backlinks existed", async () => {
    const { t, asMe } = await twoOwners();
    const b = await asMe.mutation(api.notes.create, { title: "B" });
    const a = await asMe.mutation(api.notes.create, { title: "A" });
    await t.run(async (ctx) => {
      const body = await ctx.db
        .query("noteBodies")
        .withIndex("by_note", (q) => q.eq("noteId", a))
        .unique();
      await ctx.db.patch(body!._id, { doc: doc(paragraph(text("옛 링크 "), link("B", b))) });
    });
    expect(await titles(asMe, b)).toEqual([]);

    await t.mutation(internal.backfillNoteLinks.run, {});

    expect(await asMe.query(api.notes.backlinks, { noteId: b })).toMatchObject({
      links: [{ noteId: a, before: "옛 링크 " }],
    });
  });
});
