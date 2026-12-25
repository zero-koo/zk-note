/// <reference types="vite/client" />
/**
 * The 휴지통 for 노트 (ADR-0029): a deleted 노트 leaves every reader, comes back
 * whole on restore, loses nothing written to it late, and is purged for good
 * once it has sat there past the retention.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedNote, twoOwners } from "./fixtures.test.ts";
import { LIST_LIMIT, NOTE_TASK_LIMIT, PALETTE_LIMIT, SEARCH_LIMIT, TRASH_RETENTION_MS } from "./limits.ts";

const text = (value: string) => ({ type: "paragraph", content: [{ type: "text", text: value }] });
const linkTo = (noteId: string) => ({
  type: "paragraph",
  content: [{ type: "wikiLink", attrs: { noteId, target: "이름" } }],
});
const checkbox = (taskId: string) => ({
  type: "taskList",
  content: [{ type: "taskItem", attrs: { checked: false, taskId }, content: [{ type: "paragraph" }] }],
});
const shown = (attachmentId: string) => ({ type: "attachment", attrs: { attachmentId } });
const doc = (...content: object[]) => JSON.stringify({ type: "doc", content });

async function setup() {
  const owners = await twoOwners();
  const { t, asMe } = owners;
  const note = (title: string, folderId?: Id<"folders">) => asMe.mutation(api.notes.create, { title, folderId });
  const save = async (noteId: Id<"notes">, body: string) => {
    const { version } = await asMe.query(api.notes.getBody, { noteId });
    const result = await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: version, doc: body, saveKey: "k" });
    expect(result.status).toBe("saved");
  };
  const trash = (noteId: Id<"notes">) => asMe.mutation(api.notes.trash, { noteId });
  const restore = (noteId: Id<"notes">) => asMe.mutation(api.notes.restore, { noteId });
  const get = (noteId: Id<"notes">) => asMe.query(api.notes.get, { noteId, withTrashed: true });
  const upload = async (noteId: Id<"notes">) => {
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["그림"])));
    const file = { storageId, fileName: "그림.png", mimeType: "image/png", size: 6 };
    return await asMe.mutation(api.attachments.create, { noteId, ...file });
  };
  const purge = async () => {
    await t.mutation(internal.crons.purgeTrashedNotes, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  return { ...owners, note, save, trash, restore, get, upload, purge };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  vi.useRealTimers();
});

const ids = (rows: { _id: string }[]) => rows.map(({ _id }) => _id);

describe("notes.trash", () => {
  it("leaves the 노트 out of every reader, and puts it back on restore", async () => {
    const { asMe, note, save, trash, restore } = await setup();
    const folderId = await asMe.mutation(api.folders.create, { name: "업무" });
    const gone = await note("보고서 초안", folderId);
    const kept = await note("모음");
    await save(gone, doc(text("분기 보고서"), linkTo(kept)));
    await save(kept, doc(linkTo(gone)));
    const daily = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-24" });

    const everywhere = async () => {
      const recent = await asMe.query(api.search.palette, { query: "" });
      const range = await asMe.query(api.calendar.range, { from: "2026-12-01", to: "2026-12-31" });
      return {
        tree: ids((await asMe.query(api.tree.get, {})).notes),
        list: ids(await asMe.query(api.notes.list, {})),
        folder: ids(await asMe.query(api.notes.list, { folderId })),
        recent: ids(recent.notes),
        byTitle: ids((await asMe.query(api.search.palette, { query: "초안" })).notes),
        byBody: ids((await asMe.query(api.search.palette, { query: "분기" })).notes),
        search: ids(await asMe.query(api.notes.search, { query: "분기" })),
        links: ids(await asMe.query(api.notes.searchTitles, { query: "" })),
        linksByTitle: ids(await asMe.query(api.notes.searchTitles, { query: "초안" })),
        exact: await asMe.query(api.notes.resolveTitles, { titles: ["보고서 초안"] }),
        target: await asMe.query(api.notes.linkTargets, { noteIds: [gone] }),
        backlinks: (await asMe.query(api.notes.backlinks, { noteId: kept }))?.links.map((l) => l.noteId),
        days: ids(await asMe.query(api.dailyNotes.list, {})),
        calendar: ids(range.dailyNotes),
      };
    };
    const before = await everywhere();
    expect(before.byBody).toEqual([gone]);

    await trash(gone);
    await trash(daily);

    expect(await everywhere()).toEqual({
      tree: [kept],
      list: [kept],
      folder: [],
      recent: [kept],
      byTitle: [],
      byBody: [],
      search: [],
      links: [kept],
      linksByTitle: [],
      exact: [{ title: "보고서 초안", noteId: null }],
      target: [{ noteId: gone, title: null }],
      backlinks: [],
      days: [],
      calendar: [],
    });
    expect(await asMe.query(api.notes.backlinks, { noteId: gone })).toBeNull();
    expect(await asMe.query(api.tasks.forNote, { noteId: gone })).toBeNull();

    await restore(gone);
    await restore(daily);
    expect(await everywhere()).toEqual(before);
  });

  it("fills every list and search with live 노트 when the 휴지통 holds more", async () => {
    const { t, me, asMe } = await setup();
    const live: Id<"notes">[] = [];
    await t.run(async (ctx) => {
      for (let i = 0; i < LIST_LIMIT + SEARCH_LIMIT; i++) {
        const deletedAt = i < LIST_LIMIT ? 1 : undefined;
        const noteId = await ctx.db.insert("notes", {
          userId: me,
          title: "보고서",
          tags: [],
          linkedNoteIds: [],
          isDailyNote: false,
          updatedAt: LIST_LIMIT - i,
          deletedAt,
        });
        await ctx.db.insert("noteBodies", { userId: me, noteId, doc: doc(), version: 1, text: "분기", deletedAt });
        if (deletedAt === undefined) {
          live.push(noteId);
        }
      }
    });
    expect(ids((await asMe.query(api.tree.get, {})).notes)).toEqual([...live].reverse());
    expect(ids(await asMe.query(api.notes.list, {}))).toEqual(live);
    expect(await asMe.query(api.notes.search, { query: "분기" })).toHaveLength(SEARCH_LIMIT);
    for (const query of ["", "보고서", "분기"]) {
      const { notes } = await asMe.query(api.search.palette, { query });
      expect(notes).toHaveLength(PALETTE_LIMIT);
    }
  });

  it("leaves its 태스크 where they are, saying they come from no 노트", async () => {
    const { asMe, note, save, trash, restore } = await setup();
    const noteId = await note("회의");
    const taskId = await asMe.mutation(api.tasks.create, { title: "보고서 쓰기", linkedNoteId: noteId });
    await save(noteId, doc(checkbox(taskId)));
    const found = async () => (await asMe.query(api.search.palette, { query: "보고서" })).tasks[0].noteId;

    await trash(noteId);
    expect(ids(await asMe.query(api.tasks.list, {}))).toEqual([taskId]);
    expect(await found()).toBeNull();
    expect(await asMe.query(api.tasks.references, { taskId })).toBe(0);

    await restore(noteId);
    expect(await found()).toBe(noteId);
    expect(await asMe.query(api.tasks.references, { taskId })).toBe(1);
    expect(ids((await asMe.query(api.tasks.forNote, { noteId }))!)).toEqual([taskId]);
  });

  it("is refused to an app that does not know of it, like a 노트 that is gone", async () => {
    const { asMe, note, trash, get } = await setup();
    const noteId = await note("회의");
    await trash(noteId);
    await expect(asMe.query(api.notes.get, { noteId })).rejects.toThrow();
    expect(await get(noteId)).toMatchObject({ title: "회의", deletedAt: 1_000_000 });
  });

  it("refuses another 소유자's 노트", async () => {
    const { t, them, asMe } = await setup();
    const theirs = await seedNote(t, them);
    await expect(asMe.mutation(api.notes.trash, { noteId: theirs })).rejects.toThrow(/not owned/u);
    await expect(asMe.mutation(api.notes.restore, { noteId: theirs })).rejects.toThrow(/not owned/u);
  });
});

describe("notes.trashed", () => {
  it("lists what was deleted, latest first, with when it goes for good", async () => {
    const { asMe, note, trash } = await setup();
    const [a, b] = [await note("먼저"), await note("나중")];
    await note("그대로");
    await trash(a);
    vi.setSystemTime(2_000_000);
    await trash(b);
    vi.setSystemTime(3_000_000);
    await trash(a);

    expect(await asMe.query(api.notes.trashed, {})).toEqual([
      { _id: b, title: "나중", isDailyNote: false, deletedAt: 2_000_000, purgeAt: 2_000_000 + TRASH_RETENTION_MS },
      { _id: a, title: "먼저", isDailyNote: false, deletedAt: 1_000_000, purgeAt: 1_000_000 + TRASH_RETENTION_MS },
    ]);
  });
});

describe("notes.restore", () => {
  it("brings back the body, its version, 태스크, 첨부 and links as they were", async () => {
    const { asMe, note, save, trash, restore, upload, get } = await setup();
    const folderId = await asMe.mutation(api.folders.create, { name: "업무" });
    const noteId = await note("회의", folderId);
    const other = await note("모음");
    const taskId = await asMe.mutation(api.tasks.create, { title: "할 일", linkedNoteId: noteId });
    const attachmentId = await upload(noteId);
    await save(noteId, doc(text("안건"), checkbox(taskId), shown(attachmentId), linkTo(other)));
    await save(other, doc(linkTo(noteId)));
    const before = { note: await get(noteId), body: await asMe.query(api.notes.getBody, { noteId }) };

    await trash(noteId);
    // A 노트 that links to it is saved meanwhile.
    await save(other, doc(text("더 씀"), linkTo(noteId)));
    await restore(noteId);

    expect({ note: await get(noteId), body: await asMe.query(api.notes.getBody, { noteId }) }).toEqual(before);
    expect((await asMe.query(api.tasks.list, {}))[0].linkedNoteId).toBe(noteId);
    expect((await asMe.query(api.notes.backlinks, { noteId }))?.links.map((l) => l.noteId)).toEqual([other]);
    expect((await asMe.query(api.notes.backlinks, { noteId: other }))?.links.map((l) => l.noteId)).toEqual([noteId]);
    expect(await asMe.query(api.attachments.get, { attachmentId })).not.toBeNull();
  });

  it("puts a 노트 whose 폴더 was deleted meanwhile at root", async () => {
    const { asMe, note, trash, restore, get } = await setup();
    const parentId = await asMe.mutation(api.folders.create, { name: "업무" });
    const folderId = await asMe.mutation(api.folders.create, { name: "회의", parentId });
    const [gone, kept] = [await note("지운", folderId), await note("남은", folderId)];
    await trash(gone);
    await asMe.mutation(api.folders.remove, { folderId });
    await restore(gone);
    expect((await get(gone)).folderId).toBeUndefined();
    expect((await get(kept)).folderId).toBe(parentId);
  });
});

describe("a 데일리 노트 in the 휴지통", () => {
  const date = "2026-12-24";

  it("stays the only one of its date, and stays there for an app that can say so", async () => {
    const { asMe, trash, get } = await setup();
    const noteId = await asMe.mutation(api.dailyNotes.open, { date });
    await trash(noteId);
    expect(await asMe.mutation(api.dailyNotes.open, { date, leaveInTrash: true })).toBe(noteId);
    expect((await get(noteId)).deletedAt).toBe(1_000_000);
  });

  it("comes back for an app that cannot", async () => {
    const { asMe, trash } = await setup();
    const noteId = await asMe.mutation(api.dailyNotes.open, { date });
    await trash(noteId);
    expect(await asMe.mutation(api.dailyNotes.open, { date })).toBe(noteId);
    expect(ids(await asMe.query(api.dailyNotes.list, {}))).toEqual([noteId]);
    expect(await asMe.query(api.notes.get, { noteId })).toMatchObject({ dailyNoteDate: date });
  });
});

describe("an edit that comes late to a 노트 in the 휴지통", () => {
  async function trashedNote() {
    const all = await setup();
    const folderId = await all.asMe.mutation(api.folders.create, { name: "업무" });
    const noteId = await all.note("회의", folderId);
    await all.trash(noteId);
    const body = async (id: Id<"notes">) => (await all.asMe.query(api.notes.getBody, { noteId: id })).doc;
    const live = () => all.asMe.query(api.notes.list, {});
    const edit = { noteId, baseVersion: 1, doc: doc(text("늦은 글")), saveKey: "s1" };
    return { ...all, folderId, noteId, body, live, edit };
  }

  it("goes into a 충돌 사본 beside it, once per key, leaving the 노트 as it was deleted", async () => {
    const { asMe, noteId, folderId, body, live, edit } = await trashedNote();
    const before = await body(noteId);
    const answer = await asMe.mutation(api.notes.applyBody, { ...edit, key: "k1", title: "회의" });
    expect(await asMe.mutation(api.notes.applyBody, { ...edit, key: "k1", title: "회의" })).toEqual(answer);

    expect(answer).toMatchObject({ status: "copied", isNoteGone: true });
    expect(await body(noteId)).toBe(before);
    const copies = await live();
    expect(copies).toMatchObject([{ title: "회의 (충돌 사본)", folderId }]);
    expect(await body(copies[0]._id)).toBe(edit.doc);
  });

  it("goes into a copy for an app from before `applyBody` too", async () => {
    const { asMe, live, edit } = await trashedNote();
    const answer = await asMe.mutation(api.notes.saveBody, edit);
    expect(answer).toMatchObject({ status: "conflict", copyId: (await live())[0]._id });
  });

  it("puts the copy at root when the 폴더 is gone", async () => {
    const { asMe, folderId, live, edit } = await trashedNote();
    await asMe.mutation(api.folders.remove, { folderId });
    await asMe.mutation(api.notes.saveBody, edit);
    expect((await live())[0].folderId).toBeUndefined();
  });

  it("makes no copy of what the 노트 already holds", async () => {
    const { asMe, noteId, body, live, edit } = await trashedNote();
    const answer = await asMe.mutation(api.notes.applyBody, { ...edit, doc: await body(noteId), key: "k1", title: "회의" });
    expect(answer).toEqual({ status: "saved", version: 1 });
    expect(await live()).toEqual([]);
  });

  it("goes into a new copy when the one of its run is in the 휴지통 as well", async () => {
    const { asMe, trash, body, live, edit } = await trashedNote();
    await asMe.mutation(api.notes.saveBody, edit);
    await trash((await live())[0]._id);
    const more = doc(text("늦은 글 더"));
    await asMe.mutation(api.notes.saveBody, { ...edit, doc: more });
    const copies = await live();
    expect(copies).toHaveLength(1);
    expect(await body(copies[0]._id)).toBe(more);
  });

  it("renames it there when the title is the one the device saw, and says what it is called otherwise", async () => {
    const { asMe, noteId, get } = await trashedNote();
    const rename = (key: string, from: string, to: string) => asMe.mutation(api.notes.applyTitle, { key, noteId, from, to });
    expect(await rename("k1", "회의", "주간 회의")).toEqual({ status: "renamed" });
    expect(await rename("k2", "회의", "월간 회의")).toEqual({ status: "kept", title: "주간 회의" });
    expect(await get(noteId)).toMatchObject({ title: "주간 회의", deletedAt: 1_000_000 });
  });
});

describe("crons.purgeTrashedNotes", () => {
  it("deletes only what has been there past the retention, however many", async () => {
    const { t, asMe, note, trash, purge } = await setup();
    const live = await note("그대로");
    for (const title of ["하나", "둘", "셋"]) {
      await trash(await note(title));
    }
    vi.setSystemTime(1_000_000 + TRASH_RETENTION_MS / 2);
    const recent = await note("최근");
    await trash(recent);
    await purge();
    expect(await asMe.query(api.notes.trashed, {})).toHaveLength(4);

    vi.setSystemTime(1_000_000 + TRASH_RETENTION_MS + 1);
    await purge();
    expect(ids(await asMe.query(api.notes.trashed, {}))).toEqual([recent]);
    const left = await t.run(async (ctx) => (await ctx.db.query("noteBodies").collect()).map((b) => b.noteId));
    expect(left).toEqual([live, recent]);
  });

  it("keeps the 태스크, and drops the links, references and body", async () => {
    const { t, asMe, note, save, trash, purge } = await setup();
    const [noteId, other] = [await note("회의"), await note("모음")];
    const taskId = await asMe.mutation(api.tasks.create, { title: "할 일", linkedNoteId: noteId });
    await save(noteId, doc(checkbox(taskId), linkTo(other)));
    await trash(noteId);
    vi.setSystemTime(1_000_000 + TRASH_RETENTION_MS + 1);
    await purge();

    expect(await asMe.query(api.tasks.list, {})).toMatchObject([{ _id: taskId, title: "할 일" }]);
    expect((await asMe.query(api.tasks.list, {}))[0].linkedNoteId).toBeUndefined();
    const rows = await t.run(async (ctx) => [
      ...(await ctx.db.query("noteLinks").collect()),
      ...(await ctx.db.query("noteTaskRefs").collect()),
    ]);
    expect(rows).toEqual([]);
  });

  it("gets through a 노트 with more 태스크 than one run unlinks", async () => {
    const { t, me, asMe, note, trash, purge } = await setup();
    const noteId = await note("많은");
    await t.run(async (ctx) => {
      for (let i = 0; i <= NOTE_TASK_LIMIT; i++) {
        const task = { userId: me, title: `${i}`, status: "todo" as const, tags: [], sortOrder: i, updatedAt: 0 };
        await ctx.db.insert("tasks", { ...task, linkedNoteId: noteId });
      }
    });
    await expect(asMe.mutation(api.notes.remove, { noteId })).rejects.toThrow(/too many/u);
    await trash(noteId);
    vi.setSystemTime(1_000_000 + TRASH_RETENTION_MS + 1);
    await purge();
    const left = await t.run(async (ctx) => ({
      note: await ctx.db.get(noteId),
      linked: (await ctx.db.query("tasks").collect()).filter((task) => task.linkedNoteId !== undefined).length,
    }));
    expect(left).toEqual({ note: null, linked: 0 });
  });

  it("keeps a 첨부 while its 노트 is in the 휴지통, and orphans it when the 노트 goes", async () => {
    const { t, asMe, note, save, trash, upload, purge } = await setup();
    const noteId = await note("회의");
    const attachmentId = await upload(noteId);
    await save(noteId, doc(shown(attachmentId)));
    await trash(noteId);
    vi.setSystemTime(1_000_000 + TRASH_RETENTION_MS + 1);
    const purgeFiles = () => t.mutation(internal.crons.purgeOrphanedAttachments, {});
    const orphanedAt = () => t.run(async (ctx) => (await ctx.db.get(attachmentId))?.orphanedAt ?? null);

    await purgeFiles();
    expect(await orphanedAt()).toBeNull();
    expect(await asMe.query(api.attachments.get, { attachmentId })).not.toBeNull();
    await purge();
    expect(await orphanedAt()).toBeGreaterThan(TRASH_RETENTION_MS);
    await purgeFiles();
    expect(await asMe.query(api.attachments.get, { attachmentId })).not.toBeNull();
  });
});
