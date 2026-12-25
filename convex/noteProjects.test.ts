/// <reference types="vite/client" />
/**
 * A 노트 in a 프로젝트 (zk-note#147): put in and taken out by the app and by
 * agents, and never lost with its 프로젝트.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { agent, identityOf, paragraph as p, twoOwners } from "./fixtures.test.ts";
import { PROJECT_NOTE_LIMIT } from "./limits.ts";

async function setup() {
  const owners = await twoOwners();
  const { asMe, t } = owners;
  const project = (name: string) => asMe.mutation(api.projects.create, { name });
  const archive = (projectId: Id<"projects">) => asMe.mutation(api.projects.setArchived, { projectId, archived: true });
  let keys = 0;
  const newKey = () => {
    keys += 1;
    return `k${keys}`;
  };
  const put = (noteId: Id<"notes">, from: Id<"projects"> | null, to: Id<"projects"> | null, key = newKey()) =>
    asMe.mutation(api.noteProjects.apply, { key, noteId, from, to });
  const noteIn = async (projectId: Id<"projects"> | null, title = "회의") => {
    const noteId = await asMe.mutation(api.notes.create, { title });
    if (projectId !== null) {
      await put(noteId, null, projectId);
    }
    return noteId;
  };
  const note = (id: Id<"notes">) => t.run(async (ctx) => ctx.db.get(id));
  const projectOf = async (id: Id<"notes">) => (await note(id))?.projectId ?? null;
  const titlesIn = async (projectId: Id<"projects">) =>
    (await asMe.query(api.noteProjects.list, { projectId }))?.notes.map(({ title }) => title);
  return { ...owners, project, archive, put, noteIn, note, projectOf, titlesIn };
}

describe("noteProjects.apply", () => {
  it("puts a 노트 in a 프로젝트, in another, and in none, each key once, as no edit of the 노트", async () => {
    const { put, noteIn, note, projectOf, project } = await setup();
    const [home, app] = [await project("이사"), await project("앱")];
    const noteId = await noteIn(null);
    const before = (await note(noteId))?.updatedAt;

    expect(await put(noteId, null, home, "first")).toEqual({ status: "put" });
    expect(await projectOf(noteId)).toBe(home);
    expect(await put(noteId, home, app)).toEqual({ status: "put" });
    expect(await put(noteId, null, home, "first")).toEqual({ status: "put" });
    expect(await projectOf(noteId)).toBe(app);
    expect(await put(noteId, app, null)).toEqual({ status: "put" });
    expect(await projectOf(noteId)).toBeNull();
    expect((await note(noteId))?.updatedAt).toBe(before);
  });

  it("leaves one put elsewhere meanwhile, and answers with where", async () => {
    const { put, noteIn, projectOf, project } = await setup();
    const [mine, theirs] = [await project("내 것"), await project("다른 기기")];
    const noteId = await noteIn(theirs);
    expect(await put(noteId, null, mine)).toEqual({ status: "kept", project: { _id: theirs, name: "다른 기기" } });
    expect(await projectOf(noteId)).toBe(theirs);
    expect(await put(noteId, null, theirs)).toEqual({ status: "put" });

    await put(noteId, theirs, null);
    expect(await put(noteId, theirs, mine)).toEqual({ status: "kept", project: null });
  });

  it("answers for a 프로젝트 deleted or in 보관 and for a 노트 that is gone, and goes on from a deleted one", async () => {
    const { asMe, put, noteIn, projectOf, project, archive } = await setup();
    const [gone, kept, app] = [await project("지움"), await project("보관"), await project("앱")];
    const noteId = await noteIn(gone);
    await archive(kept);
    await asMe.mutation(api.projects.remove, { projectId: gone });

    expect(await put(noteId, gone, kept)).toEqual({ status: "projectGone" });
    expect(await put(noteId, null, gone)).toEqual({ status: "projectGone" });
    expect(await put(noteId, gone, app)).toEqual({ status: "put" });
    expect(await projectOf(noteId)).toBe(app);
    expect(await put(noteId, gone, null)).toEqual({ status: "kept", project: { _id: app, name: "앱" } });
    await asMe.mutation(api.notes.remove, { noteId });
    expect(await put(noteId, app, null)).toEqual({ status: "gone" });
  });

  it("takes no 데일리 노트, and nothing of another 소유자's", async () => {
    const { t, asMe, them, put, noteIn, project, projectOf, titlesIn } = await setup();
    const app = await project("앱");
    const daily = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-25" });
    await expect(put(daily, null, app)).rejects.toThrow(/daily note/u);

    const asThem = t.withIdentity(identityOf(them));
    const theirProject = await asThem.mutation(api.projects.create, { name: "남" });
    const mine = await noteIn(app);
    expect(await put(mine, app, theirProject)).toEqual({ status: "projectGone" });
    const args = { key: "x", noteId: mine, from: app, to: null };
    expect(await asThem.mutation(api.noteProjects.apply, args)).toEqual({ status: "gone" });
    expect(await asThem.query(api.noteProjects.list, { projectId: app })).toBeNull();
    expect(await projectOf(mine)).toBe(app);
    expect(await titlesIn(app)).toEqual(["회의"]);
  });
});

describe("a 노트 in a 프로젝트", () => {
  it("is listed there and in the tree, latest edit first, but for one in the 휴지통", async () => {
    const { t, asMe, noteIn, project, titlesIn } = await setup();
    const app = await project("앱");
    const inside = await project("앱/안쪽");
    await noteIn(inside, "안");
    const [one, two, three] = [await noteIn(app, "하나"), await noteIn(app, "둘"), await noteIn(app, "셋")];
    await noteIn(null, "밖");
    await t.run(async (ctx) => {
      await ctx.db.patch(one, { updatedAt: 3 });
      await ctx.db.patch(two, { updatedAt: 1 });
      await ctx.db.patch(three, { updatedAt: 2 });
    });
    await asMe.mutation(api.notes.trash, { noteId: three });

    expect(await titlesIn(app)).toEqual(["하나", "둘"]);
    const { notes } = await asMe.query(api.tree.get, {});
    expect(notes.map(({ title, projectId }) => [title, projectId]).sort()).toEqual([
      ["둘", app],
      ["밖", undefined],
      ["안", inside],
      ["하나", app],
    ]);
    expect(await asMe.query(api.notes.trashed, {})).toMatchObject([{ title: "셋", projectId: app }]);
    await asMe.mutation(api.notes.restore, { noteId: three });
    expect(await titlesIn(app)).toEqual(["하나", "셋", "둘"]);
  });

  // What an app from before 프로젝트 of 노트 sends: it knows nothing of the link.
  it("stays in it through everything an older app does to the 노트", async () => {
    const { asMe, noteIn, project, projectOf } = await setup();
    const app = await project("앱");
    const noteId = await noteIn(app);
    const folderId = await asMe.mutation(api.folders.create, { name: "일" });
    const doc = JSON.stringify({ type: "doc", content: [p("옛 앱에서 고침")] });

    await asMe.mutation(api.notes.update, { noteId, title: "새 제목" });
    await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc, saveKey: "a" });
    await asMe.mutation(api.notes.applyBody, { key: "b", noteId, title: "새 제목", baseVersion: 2, doc, saveKey: "b" });
    await asMe.mutation(api.notes.applyMove, { key: "m", noteId, from: null, to: folderId });
    await asMe.mutation(api.notes.applyTrash, { key: "t", noteId, to: true });
    await asMe.mutation(api.notes.applyTrash, { key: "r", noteId, to: false });

    expect(await projectOf(noteId)).toBe(app);
  });

  it("has its 충돌 사본 there too", async () => {
    const { asMe, noteIn, project, titlesIn } = await setup();
    const app = await project("앱");
    const noteId = await noteIn(app);
    const save = (text: string) => {
      const doc = JSON.stringify({ type: "doc", content: [p(text)] });
      return asMe.mutation(api.notes.saveBody, { noteId, baseVersion: 1, doc, saveKey: text });
    };
    await save("하나");
    await save("둘");
    expect(await titlesIn(app)).toHaveLength(2);
  });
});

describe("a 프로젝트 going away", () => {
  const bodyText = "남아야 하는 글";
  async function withNotes() {
    const all = await setup();
    const app = await all.project("앱");
    const [live, trashed] = [await all.noteIn(app, "산 것"), await all.noteIn(app, "버린 것")];
    const doc = JSON.stringify({ type: "doc", content: [p(bodyText)] });
    await all.asMe.mutation(api.notes.saveBody, { noteId: live, baseVersion: 1, doc, saveKey: "s" });
    await all.asMe.mutation(api.notes.trash, { noteId: trashed });
    const text = async () => (await all.asMe.query(api.notes.getBody, { noteId: live })).doc;
    return { ...all, app, live, trashed, text };
  }

  it("to 보관 keeps its 노트", async () => {
    const { app, live, archive, projectOf, titlesIn, text } = await withNotes();
    await archive(app);
    expect(await projectOf(live)).toBe(app);
    expect(await titlesIn(app)).toEqual(["산 것"]);
    expect(await text()).toContain(bodyText);
  });

  it.each([[undefined], [{ to: "none" as const }], [{ to: "trash" as const }]])(
    "for good with %j leaves every 노트 where it was, in no 프로젝트",
    async (placement) => {
      const { asMe, app, live, trashed, note, projectOf, text } = await withNotes();
      const task = placement && (await asMe.mutation(api.tasks.create, { title: "할 일", projectId: app }));
      expect(await asMe.query(api.projects.contents, { projectId: app })).toMatchObject({ notes: 1, tasks: task ? 1 : 0 });

      await asMe.mutation(api.projects.remove, { projectId: app, placement });
      expect([await projectOf(live), await projectOf(trashed)]).toEqual([null, null]);
      expect((await note(live))?.deletedAt).toBeUndefined();
      expect((await note(trashed))?.deletedAt).toBeTypeOf("number");
      expect(await text()).toContain(bodyText);
    },
  );

  it.each([[true], [false]])("for good for another takes its 노트 there, with 태스크 left: %s", async (hasTask) => {
    const { asMe, app, live, trashed, project, projectOf } = await withNotes();
    const other = await project("다른 것");
    const taskId = hasTask && (await asMe.mutation(api.tasks.create, { title: "할 일", projectId: app }));
    await asMe.mutation(api.projects.remove, { projectId: app, placement: { to: "project", projectId: other } });
    expect([await projectOf(live), await projectOf(trashed)]).toEqual([other, other]);
    const left = taskId ? await asMe.query(api.tasks.get, { taskId }) : null;
    expect(left?.task.projectId).toBe(hasTask ? other : undefined);
  });

  it("is refused with more 노트 than one transaction takes", async () => {
    const { t, asMe, me, project } = await setup();
    const app = await project("앱");
    await t.run(async (ctx) => {
      const note = { userId: me, tags: [], linkedNoteIds: [], isDailyNote: false, updatedAt: 0, projectId: app };
      for (let i = 0; i <= PROJECT_NOTE_LIMIT; i++) {
        await ctx.db.insert("notes", { ...note, title: `${i}` });
      }
    });
    expect(await asMe.query(api.projects.contents, { projectId: app })).toMatchObject({ tooMany: true });
    await expect(asMe.mutation(api.projects.remove, { projectId: app })).rejects.toThrow(/At most/u);
  });
});

describe("an agent", () => {
  async function withProjects() {
    const all = await agent();
    const { asMe, noteOf } = all;
    const app = await asMe.mutation(api.projects.create, { name: "앱" });
    const old = await asMe.mutation(api.projects.create, { name: "지난 일" });
    const kept = await noteOf([p("전")], "전");
    await asMe.mutation(api.noteProjects.apply, { key: "kept", noteId: kept, from: null, to: old });
    await asMe.mutation(api.projects.setArchived, { projectId: old, archived: true });
    const [one, two] = [await noteOf([p("#여행 하나")], "하나"), await noteOf([p("둘")], "둘")];
    return { ...all, app, one, two, kept };
  }

  it("puts 노트 in a 프로젝트 and out of it, told what each was in", async () => {
    const { tool, one, two } = await withProjects();
    const put = async (notes: string[], project: string | null) =>
      (await tool("put_notes_in_project", { notes, project })).notes;

    expect(await put([one], "앱")).toEqual([{ note: one, title: "하나", was: null, project: "앱", alreadyApplied: false }]);
    expect(await put([one, two], "앱")).toMatchObject([
      { was: "앱", alreadyApplied: true },
      { was: null, alreadyApplied: false },
    ]);
    expect(await tool("read_note", { note: one })).toMatchObject({
      project: "앱",
      agentChanges: [{ kind: "project", from: null, to: "앱" }],
    });
    expect(await put([one], null)).toMatchObject([{ was: "앱", project: null, alreadyApplied: false }]);
    expect((await tool("read_note", { note: one })).project).toBeNull();
  });

  it("changes none when one may not be: a 데일리 노트, one not there, a 프로젝트 in 보관 or unknown", async () => {
    const { tool, asMe, one, two, kept } = await withProjects();
    const daily = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-25" });
    const refused: [string[], string, RegExp][] = [
      [[one, daily], "앱", /daily note/u],
      [[one, "없는 id"], "앱", /notes\[1\] is not found/u],
      [[one], "지난 일", /archived/u],
      [[two, kept], "앱", /지난 일, which is archived/u],
      [[one], "없는 것", /Unknown project/u],
    ];
    for (const [notes, project, why] of refused) {
      await expect(tool("put_notes_in_project", { notes, project })).rejects.toThrow(why);
    }
    expect((await tool("read_note", { note: one })).project).toBeNull();
  });

  it("finds 노트 by 프로젝트, alone or with words, a 태그 or the 휴지통", async () => {
    const { tool, one, two } = await withProjects();
    await tool("put_notes_in_project", { notes: [one, two], project: "앱" });
    await tool("create_note", { title: "밖의 하나" });
    const titles = async (args: object) =>
      (await tool("find_notes", { project: "앱", ...args })).notes.map(({ title }: { title: string }) => title).sort();

    expect(await titles({})).toEqual(["둘", "하나"]);
    expect(await titles({ query: "하나" })).toEqual(["하나"]);
    expect(await titles({ tag: "여행" })).toEqual(["하나"]);
    expect(await titles({ updatedAfter: "2100-01-01T00:00:00Z" })).toEqual([]);
    await tool("trash_notes", { notes: [two] });
    expect(await titles({})).toEqual(["하나"]);
    expect(await titles({ inTrash: true })).toEqual(["둘"]);
  });

  it("makes a 노트 in a 프로젝트, once", async () => {
    const { tool } = await withProjects();
    const make = () => tool("create_note", { title: "새 노트", project: "앱", lines: [{ text: "글" }] });
    const { note } = await make();
    expect(await make()).toMatchObject({ note, alreadyApplied: true });
    expect(await tool("read_note", { note })).toMatchObject({ project: "앱" });
    await expect(tool("create_note", { title: "또", project: "지난 일" })).rejects.toThrow(/archived.*Nothing was made/u);
    expect((await tool("find_notes", { query: "또" })).notes).toEqual([]);
  });
});
