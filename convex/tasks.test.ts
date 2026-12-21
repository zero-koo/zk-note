/// <reference types="vite/client" />
/**
 * 태스크 ownership. Reads are scoped to the 소유자, and the 노트 a
 * 태스크 points at must belong to the 소유자 too (ADR-0002).
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedNote, seedTask, twoOwners } from "./fixtures.test";

async function setup() {
  const { t, asMe, them } = await twoOwners();
  return {
    t,
    asMe,
    theirs: { note: await seedNote(t, them), task: await seedTask(t, them) },
  };
}

describe("tasks", () => {
  it("creates a 태스크 owned by the 소유자, with no userId argument", async () => {
    const { asMe } = await setup();

    await asMe.mutation(api.tasks.create, { title: "내 태스크" });

    const mine = await asMe.query(api.tasks.list, {});
    expect(mine.map((task) => task.title)).toEqual(["내 태스크"]);
  });

  it("lists only the 소유자's 태스크", async () => {
    const { asMe } = await setup();

    expect(await asMe.query(api.tasks.list, {})).toEqual([]);
  });

  it("refuses to change the status of another 소유자's 태스크", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.tasks.updateStatus, {
        taskId: theirs.task,
        status: "done",
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to update another 소유자's 태스크", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.tasks.update, {
        taskId: theirs.task,
        title: "가로챈 제목",
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to remove another 소유자's 태스크", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.tasks.remove, { taskId: theirs.task }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("refuses to point a new 태스크 at another 소유자's 노트", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.tasks.create, {
        title: "내 태스크",
        linkedNoteId: theirs.note,
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("leaves another 소유자's 태스크 untouched after a refused update", async () => {
    const { t, asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.tasks.updateStatus, {
        taskId: theirs.task,
        status: "done",
      }),
    ).rejects.toThrow();

    const still = await t.run(async (ctx) => ctx.db.get(theirs.task));
    expect(still!.status).toBe("todo");
  });

  it("lets the 소유자 point a 태스크 at their own 노트", async () => {
    const { asMe } = await setup();
    const myNote = (await asMe.mutation(api.notes.create, {
      title: "내 노트",
    })) as Id<"notes">;

    await asMe.mutation(api.tasks.create, {
      title: "내 태스크",
      linkedNoteId: myNote,
    });

    const mine = await asMe.query(api.tasks.list, {});
    expect(mine[0].linkedNoteId).toBe(myNote);
  });

  it("looks up the 소유자's 태스크 by id, and answers null for anything else", async () => {
    const { asMe, theirs } = await setup();
    const mine = await asMe.mutation(api.tasks.create, { title: "내 태스크" });

    const found = await asMe.query(api.tasks.lookup, {
      taskIds: [mine, theirs.task, "not-an-id", mine],
    });

    expect(found).toEqual([
      { taskId: mine, task: { _id: mine, title: "내 태스크", status: "todo", detailFolded: false, deleted: false } },
      { taskId: theirs.task, task: null },
      { taskId: "not-an-id", task: null },
    ]);
  });

  it("keeps a 태스크's detail folded until it is unfolded", async () => {
    const { asMe } = await setup();
    const mine = await asMe.mutation(api.tasks.create, {
      title: "긴 태스크",
      detail: JSON.stringify([{ type: "paragraph", content: [{ type: "text", text: "상세" }] }]),
    });
    const folded = async () =>
      (await asMe.query(api.tasks.lookup, { taskIds: [mine] }))[0].task?.detailFolded;

    await asMe.mutation(api.tasks.update, { taskId: mine, detailFolded: true });
    expect(await folded()).toBe(true);

    await asMe.mutation(api.tasks.update, { taskId: mine, detailFolded: false });
    expect(await folded()).toBe(false);
  });

  it("dates a 태스크 made from a 데일리 노트's checkbox with that day", async () => {
    const { asMe } = await setup();
    const daily = await asMe.mutation(api.dailyNotes.open, { date: "2026-12-13" });

    await asMe.mutation(api.tasks.create, { title: "오늘 할 일", linkedNoteId: daily });

    const [task] = await asMe.query(api.tasks.list, { linkedDate: "2026-12-13" });
    expect(task.title).toBe("오늘 할 일");
  });

  it("keeps a 노트's 태스크 when the 노트 is deleted, no longer pointing at it", async () => {
    const { asMe } = await setup();
    const noteId = (await asMe.mutation(api.notes.create, {
      title: "지울 노트",
    })) as Id<"notes">;
    for (const title of ["하나", "둘"]) {
      await asMe.mutation(api.tasks.create, { title, linkedNoteId: noteId });
    }

    await asMe.mutation(api.notes.remove, { noteId });

    const left = await asMe.query(api.tasks.list, {});
    expect(left.map((t) => [t.title, t.linkedNoteId])).toEqual([
      ["둘", undefined],
      ["하나", undefined],
    ]);
  });

  it("lists the 태스크 behind the body's checkboxes in body order, whichever 노트 made them", async () => {
    const { asMe, theirs } = await setup();
    const noteId = (await asMe.mutation(api.notes.create, { title: "계획" })) as Id<"notes">;
    const otherNote = (await asMe.mutation(api.notes.create, { title: "다른 노트" })) as Id<"notes">;
    const first = await asMe.mutation(api.tasks.create, { title: "먼저 만든", linkedNoteId: noteId });
    const second = await asMe.mutation(api.tasks.create, { title: "나중에 만든", linkedNoteId: noteId });
    await asMe.mutation(api.tasks.create, { title: "본문에서 지운", linkedNoteId: noteId });
    const referenced = await asMe.mutation(api.tasks.create, { title: "참조한", linkedNoteId: otherNote });
    await asMe.mutation(api.tasks.updateStatus, { taskId: first, status: "done" });
    const checkbox = (taskId: string) => ({
      type: "taskList",
      content: [{ type: "taskItem", attrs: { checked: false, taskId }, content: [{ type: "paragraph" }] }],
    });
    await asMe.mutation(api.notes.saveBody, {
      noteId,
      baseVersion: 1,
      saveKey: "k",
      doc: JSON.stringify({
        type: "doc",
        content: [second, referenced, first, second, theirs.task, "not-an-id"].map(checkbox),
      }),
    });

    expect(await asMe.query(api.tasks.forNote, { noteId })).toEqual([
      { _id: second, title: "나중에 만든", status: "todo" },
      { _id: referenced, title: "참조한", status: "todo" },
      { _id: first, title: "먼저 만든", status: "done" },
    ]);
  });

  it("answers null for another 소유자's 노트, or an id that is not one, instead of throwing", async () => {
    const { asMe, theirs } = await setup();

    expect(await asMe.query(api.tasks.forNote, { noteId: theirs.note })).toBeNull();
    expect(await asMe.query(api.tasks.forNote, { noteId: "not-an-id" })).toBeNull();
  });
});
