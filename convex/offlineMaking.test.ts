/// <reference types="vite/client" />
/**
 * What was made, moved or deleted on a device out of the server's reach
 * (ADR-0026, zk-note#20): each is carried out once, and still is when what it
 * pointed at has gone meanwhile.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { identityOf, twoOwners } from "./fixtures.test.ts";

async function setup() {
  const owners = await twoOwners();
  const { asMe, t } = owners;
  const folder = (name: string) => asMe.mutation(api.folders.create, { name });
  const note = (id: Id<"notes">) => t.run(async (ctx) => ctx.db.get(id));
  const task = (id: Id<"tasks">) => t.run(async (ctx) => ctx.db.get(id));
  return { ...owners, folder, note, task };
}

describe("making a 노트 or a 태스크 by key", () => {
  it("makes one however often the key arrives", async () => {
    const { asMe, folder, note, task } = await setup();
    const folderId = await folder("일");
    const makeNote = () => asMe.mutation(api.notes.applyCreate, { key: "n", title: "회의", folderId });
    const made = await makeNote();
    expect(await makeNote()).toEqual(made);
    expect(made).toMatchObject({ status: "made", without: [] });
    expect(await note(made.noteId)).toMatchObject({ title: "회의", folderId });
    expect(await asMe.query(api.notes.getBody, { noteId: made.noteId })).toMatchObject({ version: 1 });
    expect(await asMe.query(api.notes.list, {})).toHaveLength(1);

    const projectId = await asMe.mutation(api.projects.create, { name: "앱" });
    const parentId = await asMe.mutation(api.tasks.create, { title: "상위" });
    const args = { key: "t", title: "장보기", projectId, parentId, linkedNoteId: made.noteId };
    const makeTask = () => asMe.mutation(api.taskEdits.applyCreate, args);
    const madeTask = await makeTask();
    expect(await makeTask()).toEqual(madeTask);
    expect(madeTask).toMatchObject({ status: "made", without: [] });
    expect(await task(madeTask.taskId)).toMatchObject({ projectId, number: 1, parentId, linkedNoteId: made.noteId });
    expect(await asMe.query(api.tasks.list, {})).toHaveLength(2);
  });

  it("makes it without a 폴더, 프로젝트 or 상위 태스크 that is gone, and says so", async () => {
    const { asMe, folder, note, task } = await setup();
    const folderId = await folder("일");
    await asMe.mutation(api.folders.remove, { folderId });
    const made = await asMe.mutation(api.notes.applyCreate, { key: "n", title: "회의", folderId });
    expect(made.without).toEqual(["folder"]);
    expect((await note(made.noteId))?.folderId).toBeUndefined();

    const archived = await asMe.mutation(api.projects.create, { name: "보관" });
    await asMe.mutation(api.projects.setArchived, { projectId: archived, archived: true });
    const parentId = await asMe.mutation(api.tasks.create, { title: "상위" });
    await asMe.mutation(api.tasks.remove, { taskId: parentId });
    const withArchived = await asMe.mutation(api.taskEdits.applyCreate, {
      key: "a",
      title: "하나",
      projectId: archived,
      parentId,
    });
    expect(withArchived.without).toEqual(["project", "parent"]);
    expect(await task(withArchived.taskId)).not.toHaveProperty("projectId");

    const removed = await asMe.mutation(api.projects.create, { name: "지움" });
    await asMe.mutation(api.projects.remove, { projectId: removed });
    const withRemoved = await asMe.mutation(api.taskEdits.applyCreate, { key: "b", title: "둘", projectId: removed });
    expect(withRemoved.without).toEqual(["project"]);
  });

  it("does not put one in what is another 소유자's", async () => {
    const { asMe, t, them, note, task } = await setup();
    const asThem = t.withIdentity(identityOf(them));
    const folderId = await asThem.mutation(api.folders.create, { name: "남" });
    const projectId = await asThem.mutation(api.projects.create, { name: "남" });
    const made = await asMe.mutation(api.notes.applyCreate, { key: "n", title: "회의", folderId });
    expect((await note(made.noteId))?.folderId).toBeUndefined();
    const madeTask = await asMe.mutation(api.taskEdits.applyCreate, { key: "t", title: "하나", projectId });
    expect((await task(madeTask.taskId))?.projectId).toBeUndefined();
  });
});

describe("notes.applyMove", () => {
  it("moves from the 폴더 seen, once", async () => {
    const { asMe, folder, note } = await setup();
    const to = await folder("일");
    const noteId = await asMe.mutation(api.notes.create, { title: "회의" });
    const move = () => asMe.mutation(api.notes.applyMove, { key: "m", noteId, from: null, to });
    expect(await move()).toEqual({ status: "moved" });
    await asMe.mutation(api.notes.move, { noteId });
    expect(await move()).toEqual({ status: "moved" });
    expect((await note(noteId))?.folderId).toBeUndefined();
  });

  it("leaves a 노트 moved elsewhere, and answers with where", async () => {
    const { asMe, folder, note } = await setup();
    const [mine, theirs] = [await folder("내 것"), await folder("다른 기기")];
    const noteId = await asMe.mutation(api.notes.create, { title: "회의", folderId: theirs });
    expect(await asMe.mutation(api.notes.applyMove, { key: "m", noteId, from: null, to: mine })).toEqual({
      status: "kept",
      folder: { _id: theirs, name: "다른 기기" },
    });
    expect((await note(noteId))?.folderId).toBe(theirs);
  });

  it("answers for a 폴더 or a 노트 that is gone, and moves out of one that is", async () => {
    const { asMe, folder, note } = await setup();
    const [gone, to] = [await folder("지움"), await folder("일")];
    const noteId = await asMe.mutation(api.notes.create, { title: "회의", folderId: gone });
    await asMe.mutation(api.folders.remove, { folderId: gone });
    expect(await asMe.mutation(api.notes.applyMove, { key: "a", noteId, from: null, to: gone })).toEqual({
      status: "folderGone",
    });
    expect(await asMe.mutation(api.notes.applyMove, { key: "b", noteId, from: gone, to })).toEqual({ status: "moved" });
    expect((await note(noteId))?.folderId).toBe(to);
    await asMe.mutation(api.notes.remove, { noteId });
    expect(await asMe.mutation(api.notes.applyMove, { key: "c", noteId, from: to, to: null })).toEqual({ status: "gone" });
  });
});

describe("applyTrash", () => {
  it("moves a 노트 or a 태스크 to the 휴지통 and back, each key once", async () => {
    const { asMe, note, task } = await setup();
    const noteId = await asMe.mutation(api.notes.create, { title: "회의" });
    const taskId = await asMe.mutation(api.tasks.create, { title: "장보기" });
    const both = async (key: string, to: boolean) => {
      expect(await asMe.mutation(api.notes.applyTrash, { key: `n${key}`, noteId, to })).toEqual({ status: "moved" });
      expect(await asMe.mutation(api.taskEdits.applyTrash, { key: `t${key}`, taskId, to })).toEqual({ status: "moved" });
    };
    await both("1", true);
    expect((await note(noteId))?.deletedAt).toBeTypeOf("number");
    expect((await task(taskId))?.deletedAt).toBeTypeOf("number");
    await both("2", false);
    await both("1", true);
    expect(await note(noteId)).not.toHaveProperty("deletedAt");
    expect(await task(taskId)).not.toHaveProperty("deletedAt");
  });

  it("answers for one gone for good", async () => {
    const { asMe } = await setup();
    const noteId = await asMe.mutation(api.notes.create, { title: "회의" });
    const taskId = await asMe.mutation(api.tasks.create, { title: "장보기" });
    await asMe.mutation(api.notes.remove, { noteId });
    await asMe.mutation(api.tasks.remove, { taskId });
    expect(await asMe.mutation(api.notes.applyTrash, { key: "n", noteId, to: false })).toEqual({ status: "gone" });
    expect(await asMe.mutation(api.taskEdits.applyTrash, { key: "t", taskId, to: false })).toEqual({ status: "gone" });
  });
});
