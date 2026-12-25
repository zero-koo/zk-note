/// <reference types="vite/client" />
/** The 노트 그래프 (zk-note#144): which 노트 there are and what each links to, as the bodies say now. */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { agent, paragraph, seedNote } from "./fixtures.test.ts";
import { GRAPH_NOTE_LIMIT } from "./limits.ts";

const link = (noteId: Id<"notes">) => ({ type: "wikiLink", attrs: { noteId, title: "" } });

async function setup() {
  const mine = await agent();
  const { asMe } = mine;
  const graph = async () => {
    const { notes } = await asMe.query(api.noteGraph.get, {});
    const titleOf = new Map(notes.map(({ _id, title }) => [_id, title]));
    return Object.fromEntries(notes.map(({ title, links }) => [title, links.map((id) => titleOf.get(id))]));
  };
  return { ...mine, graph };
}

describe("noteGraph.get", () => {
  it("has each 노트 with the others it links to once, and follows the body", async () => {
    const { noteOf, save, graph } = await setup();
    const packing = await noteOf([], "짐 싸기");
    const moving = await noteOf([], "이사");
    await save(moving, 2, [paragraph(link(packing), link(packing), link(moving))]);
    expect(await graph()).toEqual({ "짐 싸기": [], 이사: ["짐 싸기"] });

    await save(moving, 3, [paragraph("링크를 지웠다")]);
    expect(await graph()).toEqual({ "짐 싸기": [], 이사: [] });
  });

  it("leaves out a 노트 in the 휴지통 and the links to it, until it is back", async () => {
    const { asMe, noteOf, graph } = await setup();
    const packing = await noteOf([], "짐 싸기");
    await noteOf([paragraph(link(packing))], "이사");

    await asMe.mutation(api.notes.trash, { noteId: packing });
    expect(await graph()).toEqual({ 이사: [] });
    await asMe.mutation(api.notes.restore, { noteId: packing });
    expect(await graph()).toEqual({ "짐 싸기": [], 이사: ["짐 싸기"] });
  });

  it("says of each its 태그, its 프로젝트 and whether it is a day's, and nothing of another's", async () => {
    const { t, asMe, them, noteOf } = await setup();
    await seedNote(t, them);
    const projectId = await asMe.mutation(api.projects.create, { name: "이사" });
    const noteId = await noteOf([paragraph("#집/계약")], "계약");
    await asMe.mutation(api.noteProjects.apply, { key: "k", noteId, from: null, to: projectId });
    await asMe.mutation(api.dailyNotes.open, { date: "2026-12-25" });

    const { notes, cut } = await asMe.query(api.noteGraph.get, {});
    expect(notes).toEqual([
      { _id: noteId, title: "계약", isDailyNote: false, projectId, tags: ["집/계약"], links: [] },
      expect.objectContaining({ title: "2026-12-25", isDailyNote: true, tags: [] }),
    ]);
    expect(cut).toBe(false);
  });

  it("keeps the latest edited past the limit, and says it is cut only then", async () => {
    const { t, asMe, me } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i <= GRAPH_NOTE_LIMIT; i++) {
        const about = { tags: [], linkedNoteIds: [], isDailyNote: false };
        await ctx.db.insert("notes", { userId: me, title: `노트 ${i}`, ...about, updatedAt: i });
      }
    });
    const { notes, cut } = await asMe.query(api.noteGraph.get, {});
    expect(cut).toBe(true);
    await asMe.mutation(api.notes.trash, { noteId: notes[0]._id });
    expect((await asMe.query(api.noteGraph.get, {})).cut).toBe(false);
    expect(notes).toHaveLength(GRAPH_NOTE_LIMIT);
    expect(notes.some(({ title }) => title === "노트 0")).toBe(false);
  });
});
