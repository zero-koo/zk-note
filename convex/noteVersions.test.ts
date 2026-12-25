/// <reference types="vite/client" />
/**
 * The 지난 기록 of a 노트 (ADR-0052): what a save replaced can be looked at and
 * put back for 30 days, nothing anyone wrote is lost by that, and no 태스크
 * changes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { ORPHAN_RETENTION_MS } from "./attachments.ts";
import { agent, paragraph as p, seedNote } from "./fixtures.test.ts";
import { KEEP_EVERY_MS } from "./keptVersions.ts";
import { NOTE_VERSION_RETENTION_MS } from "./limits.ts";
import { type DocNode, docText } from "./noteDoc.ts";

/** Long enough for the next save to keep what it replaces. */
const A_WHILE = KEEP_EVERY_MS + 1000;
const LONG = "길게 쓴 글 ".repeat(100);
const box = (taskId: string | null, title?: string, checked = false): DocNode => ({
  type: "taskItem",
  attrs: { taskId, checked },
  content: [title === undefined ? p() : p(title)],
});
const boxes = (...items: DocNode[]): DocNode => ({ type: "taskList", content: items });

async function setup() {
  const world = await agent({ scopes: ["notes"], transactionLimits: true });
  const { asMe, save, blocksOf, t } = world;
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const versionOf = async (noteId: Id<"notes">) => (await asMe.query(api.notes.getBody, { noteId })).version;
  /** Saves on what is there now, as the app that has the 노트 open does. */
  const write = async (noteId: Id<"notes">, ...blocks: DocNode[]) => {
    const saved = await save(noteId, await versionOf(noteId), blocks);
    expect(saved.status).toBe("saved");
  };
  const versions = (noteId: Id<"notes">) => asMe.query(api.noteVersions.list, { noteId });
  const said = async (versionId: Id<"noteVersions">) => {
    const kept = await asMe.query(api.noteVersions.get, { versionId });
    return kept && docText(JSON.parse(kept.doc));
  };
  /** What each says, newest first. */
  const history = async (noteId: Id<"notes">) => await Promise.all((await versions(noteId)).map(({ _id }) => said(_id)));
  const restore = (versionId: Id<"noteVersions">) => asMe.mutation(api.noteVersions.restore, { versionId });
  const restoreText = async (noteId: Id<"notes">, text: string) => {
    for (const { _id } of await versions(noteId)) {
      if ((await said(_id)) === text) {
        return await restore(_id);
      }
    }
    throw new Error(`No version says ${text}`);
  };
  const textOf = async (noteId: Id<"notes">) => docText({ type: "doc", content: await blocksOf(noteId) });
  const rows = () =>
    t.run(async (ctx) => [
      (await ctx.db.query("noteVersions").collect()).length,
      (await ctx.db.query("noteVersionBodies").collect()).length,
    ]);
  return { ...world, later, versionOf, write, versions, said, history, restore, restoreText, textOf, rows };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T09:00:00+09:00"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("what is kept", () => {
  it("is how the 노트 was before an edit begins, with when that was saved", async () => {
    const { noteOf, write, later, versions, history } = await setup();
    const savedAt = Date.now();
    const note = await noteOf([p("어제 쓴 글")]);
    later(24 * 60 * 60 * 1000);

    await write(note, p("어제 쓴 글, 오늘"));
    await write(note, p("어제 쓴 글, 오늘 고침"));

    expect(await history(note)).toEqual(["어제 쓴 글"]);
    expect(await versions(note)).toEqual([{ _id: expect.any(String), savedAt, length: 6, by: undefined }]);
  });

  it("is one every ten minutes while it goes on, not one per save", async () => {
    const { noteOf, write, later, history } = await setup();
    const note = await noteOf([p("0분")]);
    for (let minute = 1; minute <= 25; minute++) {
      later(61_000);
      await write(note, p(`${minute}분`));
    }

    expect(await history(note)).toEqual(["19분", "9분"]);
  });

  it("is what a big cut takes away, however soon after it was written", async () => {
    const { noteOf, write, later, history } = await setup();
    const note = await noteOf([p("하나")]);
    later(1000);
    await write(note, p("하나"), p(LONG));
    later(1000);
    await write(note, p());

    expect(await history(note)).toEqual([`하나\n${LONG.trim()}`]);
  });

  it("is what other text took the place of, as long as it was", async () => {
    const { noteOf, write, later, history } = await setup();
    const note = await noteOf([p("하나")]);
    later(1000);
    await write(note, p("가".repeat(500)));
    later(1000);
    await write(note, p("나".repeat(500)));

    expect(await history(note)).toEqual(["가".repeat(500)]);
  });

  it("is what was cut a little at a time, once that is much", async () => {
    const { noteOf, write, later, history } = await setup();
    const text = "가".repeat(200);
    const note = await noteOf([p(text)]);
    for (let left = 190; left >= 100; left -= 10) {
      later(1000);
      await write(note, p("가".repeat(left)));
    }

    // The first time 80 were gone, what was there just before.
    expect(await history(note)).toEqual(["가".repeat(130)]);
  });

  it("is no more for correcting what is being typed", async () => {
    const { noteOf, write, later, history } = await setup();
    const note = await noteOf([p("글")]);
    for (let i = 1; i <= 100; i++) {
      later(1000);
      await write(note, p(`글${"가나".repeat(i)}다`));
      await write(note, p(`글${"가나".repeat(i)}`));
    }

    expect(await history(note)).toEqual([]);
  });

  it("has nothing of a 노트 that was empty, or saved as it was", async () => {
    const { asMe, noteOf, write, later, history } = await setup();
    const empty = await asMe.mutation(api.notes.create, { title: "빈 노트" });
    const same = await noteOf([p("그대로")]);
    later(A_WHILE);
    await write(empty, p("처음"));
    await write(same, p("그대로"));

    expect(await history(empty)).toEqual([]);
    expect(await history(same)).toEqual([]);
  });

  it("goes by the 노트's time for a body from before there was a 지난 기록", async () => {
    const { t, me, write, later, versions } = await setup();
    const note = await seedNote(t, me, { text: "옛 글" });
    const updatedAt = Date.now();
    later(A_WHILE);
    await write(note, p("새 글"));

    expect(await versions(note)).toMatchObject([{ savedAt: updatedAt }]);
  });

  it("has what an agent changed and what it left, in the one list, by name", async () => {
    const { noteOf, tool, write, later, versions, history } = await setup();
    const note = await noteOf([p("내 글")]);
    later(1000);
    await tool("append_note", { note, version: 2, lines: [{ text: "봇 하나" }] });
    await tool("append_note", { note, version: 3, lines: [{ text: "봇 둘" }] });
    later(1000);
    await write(note, p("내가 다시"));

    expect(await history(note)).toEqual(["내 글\n봇 하나\n봇 둘", "내 글"]);
    expect((await versions(note)).map(({ by }) => by)).toEqual([{ kind: "agent", name: "제로" }, undefined]);
  });

  it("has what one agent left when another goes on", async () => {
    const { t, noteOf, tool, history, versions } = await setup();
    const note = await noteOf([p("내 글")]);
    await tool("append_note", { note, version: 2, lines: [{ text: "봇 하나" }] });
    await t.run(async (ctx) => {
      for await (const token of ctx.db.query("apiTokens")) {
        await ctx.db.patch(token._id, { name: "다른 봇" });
      }
    });
    await tool("append_note", { note, version: 3, lines: [{ text: "봇 둘" }] });

    expect(await history(note)).toEqual(["내 글\n봇 하나", "내 글"]);
    expect((await versions(note))[0].by).toEqual({ kind: "agent", name: "제로" });
  });

  it("has what an agent left, though the 소유자 saved it as it was in between", async () => {
    const { noteOf, tool, write, blocksOf, history } = await setup();
    const note = await noteOf([p("내 글")]);
    await tool("append_note", { note, version: 2, lines: [{ text: "봇 하나" }] });
    await write(note, ...(await blocksOf(note)));
    await write(note, p("내 글"), p("봇 하나 고침"));

    expect(await history(note)).toEqual(["내 글\n봇 하나", "내 글"]);
  });

  it("is only the 소유자's to see and to put back", async () => {
    const { t, them, me, write, later, versions } = await setup();
    const note = await seedNote(t, me, { text: "비밀" });
    later(A_WHILE);
    await write(note, p("새 글"));
    const [{ _id: versionId }] = await versions(note);
    const asThem = t.withIdentity({ subject: `${them}|session` });

    await expect(asThem.query(api.noteVersions.list, { noteId: note })).rejects.toThrow(/not owned/u);
    expect(await asThem.query(api.noteVersions.get, { versionId })).toBeNull();
    await expect(asThem.mutation(api.noteVersions.restore, { versionId })).rejects.toThrow(/not owned/u);
  });
});

describe("putting one back", () => {
  it("is a save that can itself be taken back, again and again", async () => {
    const { noteOf, write, later, restoreText, textOf, versions, versionOf } = await setup();
    const note = await noteOf([p("처음")]);
    later(A_WHILE);
    await write(note, p("나중"));
    const before = await versionOf(note);

    // Seconds apart, so that no ten minutes have a part in it.
    await restoreText(note, "처음");
    expect(await textOf(note)).toBe("처음");
    expect(await versionOf(note)).toBe(before + 1);
    later(1000);
    await restoreText(note, "나중");
    expect(await textOf(note)).toBe("나중");
    later(1000);
    await restoreText(note, "처음");
    expect(await textOf(note)).toBe("처음");
    expect((await versions(note))[0].by).toMatchObject({ kind: "restored" });
  });

  it("can be taken back where the 노트 had been emptied", async () => {
    const { noteOf, write, later, restoreText, textOf } = await setup();
    const note = await noteOf([p("처음")]);
    later(A_WHILE);
    await write(note, p());
    await restoreText(note, "처음");
    await restoreText(note, "");

    expect(await textOf(note)).toBe("");
  });

  it("keeps what was put back when it is written over right after, for 30 days from then", async () => {
    const { t, noteOf, write, later, restoreText, history } = await setup();
    const note = await noteOf([p("처음")]);
    later(A_WHILE);
    await write(note, p("나중"));
    later(NOTE_VERSION_RETENTION_MS - 1000);
    await restoreText(note, "처음");
    await write(note, p("처음, 이어서"));
    later(2000);
    await t.mutation(internal.crons.purgeNoteVersions, {});

    expect(await history(note)).toEqual(["처음", "나중"]);
  });

  it("changes nothing when the 노트 is as it was", async () => {
    const { noteOf, write, later, versions, versionOf, restore } = await setup();
    const note = await noteOf([p("처음")]);
    later(A_WHILE);
    await write(note, p("나중"));
    await write(note, p("처음"));
    const [{ _id }] = await versions(note);
    const before = await versionOf(note);

    expect(await restore(_id)).toEqual({ status: "same" });
    expect(await versionOf(note)).toBe(before);
    expect(await versions(note)).toHaveLength(1);
  });

  it("does nothing to a 노트 in the 휴지통", async () => {
    const { asMe, noteOf, write, later, versions, restore, textOf } = await setup();
    const note = await noteOf([p("처음")]);
    later(A_WHILE);
    await write(note, p("나중"));
    const [{ _id }] = await versions(note);
    await asMe.mutation(api.notes.trash, { noteId: note });

    await expect(restore(_id)).rejects.toThrow(/trash/u);
    expect(await textOf(note)).toBe("나중");
  });

  it("brings links, 태그 and search back with it, and a 태그 by the name it has now", async () => {
    const { asMe, noteOf, write, later, versions, restore, textOf } = await setup();
    const note = await noteOf([p("#여행 짐 싸기")]);
    later(A_WHILE);
    await write(note, p("#여행 다 지움"));
    await asMe.mutation(api.tags.rename, { from: "여행", to: "휴가" });
    const [{ _id }] = await versions(note);
    await restore(_id);

    expect(await textOf(note)).toBe("#휴가 짐 싸기");
    expect((await asMe.query(api.notes.get, { noteId: note })).tags).toEqual(["휴가"]);
    expect(await asMe.query(api.notes.search, { query: "싸기" })).toMatchObject([{ _id: note }]);
  });
});

describe("the 태스크 of a 노트 put back", () => {
  it("keep their status and title, in the 휴지통 or not, and none is made", async () => {
    const { asMe, noteOf, write, later, versions, restore, blocksOf, myTask, taskCount } = await setup();
    const task = await myTask("장보기");
    const trashed = await myTask("버린 일");
    const stored = [boxes(box(task), box(trashed))];
    const note = await noteOf(stored);
    later(A_WHILE);
    await write(note, p("다 지움"));
    await asMe.mutation(api.tasks.update, { taskId: task, title: "장보기와 청소" });
    await asMe.mutation(api.tasks.updateStatus, { taskId: task, status: "done" });
    await asMe.mutation(api.tasks.trash, { taskId: trashed });
    const read = () => asMe.query(api.tasks.lookup, { taskIds: [task, trashed] });
    const before = await read();

    const [{ _id }] = await versions(note);
    await restore(_id);

    expect(await blocksOf(note)).toEqual(stored);
    expect(await read()).toEqual(before);
    expect(await taskCount()).toBe(2);
  });

  it("are not made again from a checkbox saved just before it got its 태스크", async () => {
    const { noteOf, write, later, versions, restore, blocksOf, myTask } = await setup();
    const note = await noteOf([boxes(box(null, "장보기", true), box(null), box(null, "청소"))]);
    const task = await myTask("장보기");
    later(A_WHILE);
    await write(note, boxes(box(task)));
    const [{ _id }] = await versions(note);
    await restore(_id);

    const plain = (title: string, checked: boolean): DocNode => ({
      type: "bulletList",
      content: [{ type: "listItem", attrs: { checked }, content: [p(title)] }],
    });
    expect(await blocksOf(note)).toEqual([plain("장보기", true), boxes(box(null)), plain("청소", false)]);
  });
});

describe("a 첨부 only the 지난 기록 has", () => {
  it("is there as long as the 지난 기록 has it, and in the 노트 again once put back", async () => {
    const { t, asMe, noteOf, write, later, versions, restore } = await setup();
    const note = await noteOf([p("글")]);
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["그림"])));
    const attachmentId = await asMe.mutation(api.attachments.create, {
      ...{ noteId: note, storageId, fileName: "그림.png", mimeType: "image/png", size: 6 },
    });
    const isThere = async () => (await asMe.query(api.attachments.get, { attachmentId })) !== null;
    const purgeFiles = () => t.mutation(internal.crons.purgeOrphanedAttachments, {});
    await write(note, p("글"), { type: "attachment", attrs: { attachmentId } });
    later(A_WHILE);
    await write(note, p("글"));

    // The purge of files runs first that day, and the 지난 기록 still has it.
    later(NOTE_VERSION_RETENTION_MS + 60 * 60 * 1000);
    await purgeFiles();
    expect(await isThere()).toBe(true);
    const [{ _id }] = await versions(note);
    await restore(_id);
    later(ORPHAN_RETENTION_MS * 2);
    await purgeFiles();
    expect(await isThere()).toBe(true);
  });
});

describe("another device writing in it meanwhile", () => {
  it("has its text in the 지난 기록 when it saved first", async () => {
    const { noteOf, write, later, restoreText, textOf, history } = await setup();
    const note = await noteOf([p("처음")]);
    later(A_WHILE);
    await write(note, p("나중"));
    later(1000);
    await write(note, p("나중, 다른 기기에서"));
    await restoreText(note, "처음");

    expect(await textOf(note)).toBe("처음");
    expect(await history(note)).toContain("나중, 다른 기기에서");
  });

  it("has its text in a 충돌 사본 when it saves after", async () => {
    const { noteOf, save, write, versionOf, later, restoreText, textOf } = await setup();
    const note = await noteOf([p("처음")]);
    later(A_WHILE);
    await write(note, p("나중"));
    const base = await versionOf(note);
    await restoreText(note, "처음");
    const late = await save(note, base, [p("나중, 다른 기기에서")]);

    expect(late.status).toBe("conflict");
    expect(await textOf(note)).toBe("처음");
    expect(await textOf((late as { copyId: Id<"notes"> }).copyId)).toBe("나중, 다른 기기에서");
  });
});

describe("the end of the 지난 기록", () => {
  it("comes 30 days after each was replaced, in batches", async () => {
    const { t, noteOf, write, later, history, rows } = await setup();
    const note = await noteOf([p("0")]);
    for (let i = 1; i <= 25; i++) {
      later(A_WHILE);
      await write(note, p(String(i)));
    }
    expect(await rows()).toEqual([25, 25]);
    // The last was replaced just now, the one before it ten minutes ago.
    later(30 * 24 * 60 * 60 * 1000 - A_WHILE + 1000);
    await t.mutation(internal.crons.purgeNoteVersions, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await history(note)).toEqual(["24"]);
    expect(await rows()).toEqual([1, 1]);
  });

  it("comes with that of the 노트", async () => {
    const { t, asMe, noteOf, write, later, rows } = await setup();
    const note = await noteOf([p("0")]);
    const other = await noteOf([p("0")]);
    for (let i = 1; i <= 12; i++) {
      later(A_WHILE);
      await write(note, p(String(i)));
    }
    await write(other, p("1"));
    await asMe.mutation(api.notes.remove, { noteId: note });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await rows()).toEqual([1, 1]);
  });

  it("fits in a transaction with the largest bodies, and so does the list of them", async () => {
    const { t, noteOf, write, later, versions, rows } = await setup();
    const note = await noteOf([p("0")]);
    for (let i = 0; i < 25; i++) {
      later(A_WHILE);
      await write(note, p(`${i}${"x".repeat(990_000)}`));
    }
    expect(await versions(note)).toHaveLength(25);
    later(NOTE_VERSION_RETENTION_MS + 1);
    await t.mutation(internal.crons.purgeNoteVersions, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await rows()).toEqual([0, 0]);
  });
});
