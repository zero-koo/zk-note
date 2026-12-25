/// <reference types="vite/client" />
/** 태그 (ADR-0038): text in a body, indexed on every save, renamed in every body that has it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedNote, twoOwners } from "./fixtures.test.ts";
import { BODY_MAX_BYTES } from "./noteDoc.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const body = (...lines: string[]) =>
  JSON.stringify({
    type: "doc",
    content: lines.map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })),
  });

async function setup() {
  const owners = await twoOwners();
  const { t, asMe } = owners;
  const save = async (noteId: Id<"notes">, baseVersion: number, doc: string, saveKey = `k${baseVersion}`) =>
    await asMe.mutation(api.notes.saveBody, { noteId, baseVersion, doc, saveKey });
  const note = async (title: string, ...lines: string[]) => {
    const noteId = await asMe.mutation(api.notes.create, { title });
    await save(noteId, 1, body(...lines));
    return noteId;
  };
  const bodyOf = async (noteId: Id<"notes">) => await asMe.query(api.notes.getBody, { noteId });
  const tagged = async () =>
    Object.fromEntries((await asMe.query(api.tags.list, {})).notes.map(({ title, tags }) => [title, tags]));
  const rename = async (from: string, to: string | null) => {
    const result = await asMe.mutation(api.tags.rename, { from, to });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return result;
  };
  const titles = async () => (await asMe.query(api.notes.list, {})).map(({ title }) => title).sort();
  return { ...owners, save, note, bodyOf, tagged, rename, titles };
}

/** `count` 노트 saying `text`, saved before 태그 were indexed and indexed since. */
async function oldNotes(t: Awaited<ReturnType<typeof twoOwners>>["t"], userId: Id<"users">, count: number, text: string) {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      const about = { userId, title: `예전 ${i}`, tags: [], linkedNoteIds: [], isDailyNote: false, updatedAt: 7 };
      const noteId = await ctx.db.insert("notes", about);
      await ctx.db.insert("noteBodies", { userId, noteId, doc: body(text), version: 5, text: "" });
    }
  });
  await t.mutation(internal.backfillNoteTags.run, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

describe("tags.list", () => {
  it("follows the body from save to save", async () => {
    const { save, note, tagged } = await setup();
    const trip = await note("제주", "#여행/제주 #목록");
    await note("태그 없음", "여행");
    expect(await tagged()).toEqual({ 제주: ["여행/제주", "목록"] });

    await save(trip, 2, body("#목록 #숙소"));
    expect(await tagged()).toEqual({ 제주: ["목록", "숙소"] });

    await save(trip, 3, body("목록"));
    expect(await tagged()).toEqual({});
  });

  it("puts the latest edited first and leaves out what is another's or in the 휴지통", async () => {
    const { t, asMe, them, note } = await setup();
    await note("먼저", "#여행");
    vi.advanceTimersByTime(1000);
    await note("나중", "#여행");
    const thrown = await note("버린 것", "#여행");
    await asMe.mutation(api.notes.trash, { noteId: thrown });
    const theirs = await seedNote(t, them);
    await t.run(async (ctx) => await ctx.db.insert("noteTags", { userId: them, noteId: theirs, tag: "여행" }));
    const listed = async () => (await asMe.query(api.tags.list, {})).notes.map(({ title }) => title);

    expect(await listed()).toEqual(["나중", "먼저"]);
    await asMe.mutation(api.notes.restore, { noteId: thrown });
    expect(await listed()).toContain("버린 것");
  });

  it("forgets a 노트 deleted for good", async () => {
    const { t, asMe, note } = await setup();
    const thrown = await note("버린 것", "#여행");
    await asMe.mutation(api.notes.trash, { noteId: thrown });
    await asMe.mutation(api.notes.remove, { noteId: thrown });

    expect(await t.run(async (ctx) => await ctx.db.query("noteTags").collect())).toEqual([]);
  });

  it("takes no 태그 but the body's: what an older app sends beside it is left unread", async () => {
    const { asMe, tagged } = await setup();
    const noteId = await asMe.mutation(api.notes.create, { title: "예전 앱", tags: ["여행"] });
    await asMe.mutation(api.notes.update, { noteId, tags: ["여행"] });

    expect(await tagged()).toEqual({});
    expect(await asMe.query(api.notes.get, { noteId })).toMatchObject({ tags: [] });
  });
});

describe("tags.rename", () => {
  it("changes the text of every 노트 with it, and says how many beforehand", async () => {
    const { asMe, note, bodyOf, tagged, rename } = await setup();
    const trip = await note("제주", "#여행/제주 가자", "#여행기");
    await note("짐", "#여행 #목록");
    const thrown = await note("버린 것", "#여행");
    await asMe.mutation(api.notes.trash, { noteId: thrown });

    expect(await asMe.query(api.tags.usage, { tag: "여행" })).toEqual({ notes: 3, inTrash: 1 });
    expect(await rename("여행", "휴가")).toEqual({ notes: 3 });

    expect((await bodyOf(trip)).doc).toBe(body("#휴가/제주 가자", "#여행기"));
    expect(await tagged()).toEqual({ 제주: ["휴가/제주", "여행기"], 짐: ["휴가", "목록"] });
    await asMe.mutation(api.notes.restore, { noteId: thrown });
    expect(await tagged()).toMatchObject({ "버린 것": ["휴가"] });
  });

  it("joins two when the new name is there already", async () => {
    const { note, tagged, rename } = await setup();
    await note("둘 다", "#여행 #휴가");
    await rename("여행", "휴가");
    expect(await tagged()).toEqual({ "둘 다": ["휴가"] });
  });

  it("puts one under itself, once", async () => {
    const { note, tagged, rename } = await setup();
    await note("제주", "#여행 #여행/제주");
    await rename("여행", "여행/국내");
    expect(await tagged()).toEqual({ 제주: ["여행/국내", "여행/국내/제주"] });
  });

  it("deletes one, leaving the words", async () => {
    const { note, bodyOf, tagged, rename } = await setup();
    const trip = await note("제주", "#여행/제주 가자 #목록");
    await rename("여행", null);
    expect((await bodyOf(trip)).doc).toBe(body("여행/제주 가자 #목록"));
    expect(await tagged()).toEqual({ 제주: ["목록"] });
  });

  it("refuses a name that is no 태그, and changes nothing", async () => {
    const { note, tagged, rename } = await setup();
    await note("제주", `#여행/${"가".repeat(90)}`);
    for (const name of ["", "두 낱말", "12", "fff", "여행/"]) {
      await expect(rename("여행", name)).rejects.toThrow(/tag name/u);
    }
    await expect(rename("여행", "나".repeat(20))).rejects.toThrow(/too long/u);
    expect(await tagged()).toEqual({ 제주: [`여행/${"가".repeat(90)}`] });
  });

  it("goes on past one transaction until every 노트 is changed", async () => {
    const { t, asMe, me, tagged } = await setup();
    await oldNotes(t, me, 250, "#여행");
    const changed = async () => Object.values(await tagged()).filter(([tag]) => tag === "휴가").length;

    expect(await asMe.mutation(api.tags.rename, { from: "여행", to: "휴가" })).toEqual({ notes: 250 });
    expect(await changed()).toBeLessThan(250);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await changed()).toBe(250);
  });

  it("reaches the 노트 an earlier rename is still on its way to", async () => {
    const { t, asMe, me, tagged } = await setup();
    await oldNotes(t, me, 150, "#여행");
    await asMe.mutation(api.tags.rename, { from: "여행", to: "휴가" });
    await asMe.mutation(api.tags.rename, { from: "휴가", to: "방학" });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(new Set(Object.values(await tagged()).flat())).toEqual(new Set(["방학"]));
    expect(await t.run(async (ctx) => await ctx.db.query("tagRenames").collect())).toEqual([]);
  });

  it("is no edit of the 노트, and its new text is found by the search", async () => {
    const { asMe, note, rename } = await setup();
    const trip = await note("제주", "#여행");
    const before = await asMe.query(api.notes.get, { noteId: trip });
    vi.advanceTimersByTime(1000);
    await rename("여행", "휴가");

    expect((await asMe.query(api.notes.get, { noteId: trip }))?.updatedAt).toBe(before?.updatedAt);
    expect(await asMe.query(api.notes.search, { query: "#휴가" })).toHaveLength(1);
  });
});

describe("a save made before a rename, from another device or offline", () => {
  it("is put under the rename, with no 충돌 사본", async () => {
    const { save, note, bodyOf, tagged, rename, titles } = await setup();
    const trip = await note("제주", "#여행");
    await rename("여행", "휴가");

    const late = await save(trip, 2, body("#여행 준비물"));

    // The version before the renamed one, so that the editor takes that in next.
    expect(late).toEqual({ status: "saved", version: 4 });
    expect(await bodyOf(trip)).toEqual({ doc: body("#휴가 준비물"), version: 5 });
    expect(await tagged()).toEqual({ 제주: ["휴가"] });
    expect(await titles()).toEqual(["제주"]);
  });

  it("may go on from the version it was answered with", async () => {
    const { save, note, bodyOf, rename, titles } = await setup();
    const trip = await note("제주", "#여행");
    await rename("여행", "휴가");
    const late = await save(trip, 2, body("#여행 하나"));

    await save(trip, late.version, body("#여행 하나 둘"));
    expect((await bodyOf(trip)).doc).toBe(body("#휴가 하나 둘"));

    const { version } = await bodyOf(trip);
    expect(await save(trip, version, body("#휴가 셋"))).toEqual({ status: "saved", version: version + 1 });
    expect(await titles()).toEqual(["제주"]);
  });

  it("is put under several renames, and is the same save when sent twice", async () => {
    const { save, note, bodyOf, rename, titles } = await setup();
    const trip = await note("제주", "#여행 #목록");
    await rename("여행", "휴가");
    await rename("목록", null);
    await rename("휴가", "쉼");

    const first = await save(trip, 2, body("#여행 #목록 준비물"), "late");
    const again = await save(trip, 2, body("#여행 #목록 준비물"), "late");

    expect(again).toEqual(first);
    expect((await bodyOf(trip)).doc).toBe(body("#쉼 목록 준비물"));
    expect(await titles()).toEqual(["제주"]);
  });

  it("still goes into a 충돌 사본 when the 노트 was edited too, under the new name", async () => {
    const { save, note, bodyOf, rename } = await setup();
    const trip = await note("제주", "#여행");
    await save(trip, 2, body("#여행 다른 기기"), "other");
    await rename("여행", "휴가");

    const late = await save(trip, 2, body("#여행 이 기기"), "late");

    if (late.status !== "conflict") {
      throw new Error("expected a conflict");
    }
    expect((await bodyOf(trip)).doc).toBe(body("#휴가 다른 기기"));
    expect((await bodyOf(late.copyId)).doc).toBe(body("#휴가 이 기기"));
  });

  it("goes into one under the new name when the edit came after the rename as well", async () => {
    const { save, note, bodyOf, rename } = await setup();
    const trip = await note("제주", "#여행");
    await rename("여행", "휴가");
    await save(trip, 3, body("#휴가 다른 기기"), "other");

    const late = await save(trip, 2, body("#여행 이 기기"), "late");

    if (late.status !== "conflict") {
      throw new Error("expected a conflict");
    }
    expect((await bodyOf(late.copyId)).doc).toBe(body("#휴가 이 기기"));
  });

  it("is not put under a rename it was made after", async () => {
    const { save, note, bodyOf, rename } = await setup();
    const trip = await note("제주", "#여행");
    await rename("여행", "여행/국내");
    await save(trip, 2, body("#여행 끊긴 기기"), "offline");

    const other = await save(trip, 3, body("#여행/국내 다른 기기"), "other");

    if (other.status !== "conflict") {
      throw new Error("expected a conflict");
    }
    expect((await bodyOf(other.copyId)).doc).toBe(body("#여행/국내 다른 기기"));
  });

  it("keeps the old name rather than be refused for its size", async () => {
    const { save, note, bodyOf, rename } = await setup();
    const trip = await note("긴 글", "#a");
    await rename("a", "가".repeat(100));
    const full = body(`#a ${"b".repeat(BODY_MAX_BYTES - 150)}`);

    expect((await save(trip, 2, full)).status).toBe("saved");
    expect((await bodyOf(trip)).doc).toBe(full);
  });
});

describe("backfillNoteTags", () => {
  it("counts first, writing nothing, then indexes what was saved before", async () => {
    const { t, me, note, tagged } = await setup();
    await note("이미", "#목록");
    const noteIds = await t.run(async (ctx) => {
      const ids: Id<"notes">[] = [];
      for (let i = 0; i < 20; i++) {
        const noteId = await ctx.db.insert("notes", {
          userId: me,
          title: `예전 ${i}`,
          tags: [],
          linkedNoteIds: [],
          isDailyNote: false,
          updatedAt: 7,
        });
        const doc = body(i % 2 === 0 ? "#여행" : "#12 # 제목");
        await ctx.db.insert("noteBodies", { userId: me, noteId, doc, version: 5, text: "" });
        ids.push(noteId);
      }
      return ids;
    });

    expect(await t.action(internal.backfillNoteTags.count, {})).toEqual({ notes: 21, notesWithTags: 11, tags: 2 });
    expect(Object.keys(await tagged())).toEqual(["이미"]);

    for (let run = 0; run < 2; run++) {
      await t.mutation(internal.backfillNoteTags.run, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
    }
    expect(Object.keys(await tagged())).toHaveLength(11);
    expect(await t.run(async (ctx) => await ctx.db.get(noteIds[0]))).toMatchObject({ tags: ["여행"], updatedAt: 7 });
    expect(await t.run(async (ctx) => (await ctx.db.query("noteTags").collect()).length)).toBe(11);
  });
});
