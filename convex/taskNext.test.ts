/// <reference types="vite/client" />
/** What closing and opening a 태스크 that repeats does to the next one, whoever does it (ADR-0042, zk-note#141). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import { agent, seedAttachment, seedTask } from "./fixtures.test.ts";
import type { Repeat, RepeatRule } from "./taskRepeat.ts";
import type { Status } from "./taskStatus.ts";

const at = (local: string) => new Date(`${local}+09:00`).getTime();
const daily: RepeatRule = { every: "day" };
const seoul = (rule: RepeatRule): Repeat => ({ rule, timeZone: "Asia/Seoul" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at("2026-12-25T08:00"));
});
afterEach(() => void vi.useRealTimers());

async function setup(rule: RepeatRule = daily, dueDate = "2026-12-25") {
  const owners = await agent();
  const { asMe, t } = owners;
  const taskId = await asMe.mutation(api.tasks.create, { title: "물 주기", dueDate });
  await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: seoul(rule) });
  const all = () => t.run(async (ctx) => await ctx.db.query("tasks").collect());
  const get = async (id: Id<"tasks">) => (await t.run(async (ctx) => await ctx.db.get(id)))!;
  let keys = 0;
  const newKey = () => {
    keys += 1;
    return `k${keys}`;
  };
  /** As a device does, `at` a time before now if it was offline. */
  const press = (from: Status, to: Status, { id = taskId, at: pressedAt }: { id?: Id<"tasks">; at?: number } = {}) =>
    asMe.mutation(api.taskEdits.apply, { key: newKey(), taskId: id, change: { kind: "status", from, to }, at: pressedAt });
  const others = async () => (await all()).filter(({ _id }) => _id !== taskId);
  const next = async (): Promise<Doc<"tasks">> => {
    const made = await others();
    expect(made).toHaveLength(1);
    return made[0];
  };
  /** Time passes, as it does between two presses. */
  const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
  return { ...owners, taskId, all, get, press, others, next, later };
}

describe("setting a 반복", () => {
  it("sets, changes and ends it", async () => {
    const { asMe, taskId, get, press, others } = await setup();
    expect((await get(taskId)).repeat).toEqual(seoul(daily));
    await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: seoul({ every: "week", on: [5, 1, 5] }) });
    expect((await get(taskId)).repeat).toEqual(seoul({ every: "week", on: [1, 5] }));
    await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: null });
    expect((await get(taskId)).repeat).toBeUndefined();
    await press("todo", "done");
    expect(await others()).toEqual([]);
  });

  it("needs a 기한, and ends with it", async () => {
    const { asMe, taskId, get } = await setup();
    await asMe.mutation(api.tasks.update, { taskId, dueDate: null });
    expect((await get(taskId)).repeat).toBeUndefined();
    await expect(asMe.mutation(api.tasks.setRepeat, { taskId, repeat: seoul(daily) })).rejects.toThrow("due date");
  });

  it("refuses one without days, and the 태스크 of another", async () => {
    const { asMe, t, them, taskId } = await setup();
    const set = (repeat: Repeat, id = taskId) => asMe.mutation(api.tasks.setRepeat, { taskId: id, repeat });
    await expect(set(seoul({ every: "week", on: [] }))).rejects.toThrow();
    await expect(set(seoul({ every: "week", on: [7] }))).rejects.toThrow();
    await expect(set(seoul({ every: "month", day: 32 }))).rejects.toThrow();
    await expect(set(seoul({ every: "year", month: 13, day: 1 }))).rejects.toThrow();
    await expect(set({ rule: daily, timeZone: "집" })).rejects.toThrow();
    await expect(set(seoul(daily), await seedTask(t, them))).rejects.toThrow("not owned");
  });
});

describe("closing a 태스크 that repeats", () => {
  it("makes the next, with what is to be done again and nothing of what was done", async () => {
    const { asMe, taskId, get, press } = await setup();
    const projectId = await asMe.mutation(api.projects.create, { name: "집" });
    await asMe.mutation(api.tasks.setProject, { taskId, projectId });
    const parentId = await asMe.mutation(api.tasks.create, { title: "집안일" });
    const detail = JSON.stringify([
      {
        type: "bulletList",
        content: [{ type: "listItem", attrs: { checked: true }, content: [{ type: "paragraph" }] }],
      },
    ]);
    await asMe.mutation(api.tasks.update, {
      ...{ taskId, detail, tags: ["베란다"], kind: "docs", parentId, links: [{ url: "https://example.com" }] },
    });
    await asMe.mutation(api.criteria.add, { taskId, text: "화분 셋" });
    const [{ id }] = (await get(taskId)).criteria!;
    await asMe.mutation(api.criteria.update, { taskId, id, done: true });
    const blockerId = await asMe.mutation(api.tasks.create, { title: "물뿌리개 사기" });
    await asMe.mutation(api.tasks.addBlocker, { taskId, blockerId });

    await press("todo", "done");
    const made = (await asMe.query(api.tasks.get, { taskId: (await get(taskId)).next!.taskId }))!.task;
    expect(made).toMatchObject({
      ...{ title: "물 주기", status: "todo", dueDate: "2026-12-26", repeat: seoul(daily), tags: ["베란다"], kind: "docs" },
      ...{ projectId, number: 2, parentId, criteria: [{ text: "화분 셋", done: false }] },
    });
    expect(JSON.parse(made.detail!)[0].content[0].attrs).toEqual({ checked: false });
    for (const own of ["blockedBy", "links", "closedAt", "next"] as const) {
      expect(made[own]).toBeUndefined();
    }
    expect(await get(taskId)).toMatchObject({ status: "done", dueDate: "2026-12-25" });
  });

  it("copies its 하위 태스크 to be done again, and points the checkboxes at the copies", async () => {
    const { asMe, taskId, get, press } = await setup({ every: "week", on: [5] });
    const make = (title: string, parentId: Id<"tasks">, dueDate?: string) =>
      asMe.mutation(api.tasks.create, { title, parentId, dueDate });
    const childId = await make("흙 고르기", taskId, "2026-12-24");
    await make("삽 찾기", childId);
    await asMe.mutation(api.tasks.updateStatus, { taskId: childId, status: "done" });
    const own = await make("날마다 보기", taskId, "2026-12-25");
    await asMe.mutation(api.tasks.setRepeat, { taskId: own, repeat: seoul(daily) });
    const box = (id: string) => ({ type: "taskItem", attrs: { taskId: id }, content: [{ type: "paragraph" }] });
    await asMe.mutation(api.tasks.update, {
      taskId,
      detail: JSON.stringify([{ type: "taskList", content: [box(childId), box(own)] }]),
    });

    await press("todo", "done");
    const page = (await asMe.query(api.tasks.get, { taskId: (await get(taskId)).next!.taskId }))!;
    expect(page.children).toMatchObject([{ title: "흙 고르기", status: "todo" }]);
    const [copy] = page.children;
    expect(await get(copy._id)).toMatchObject({ dueDate: "2026-12-31" });
    expect((await asMe.query(api.tasks.get, { taskId: copy._id }))!.children).toMatchObject([
      { title: "삽 찾기", status: "todo" },
    ]);
    expect(JSON.parse(page.task.detail!)[0].content).toEqual([box(copy._id), box(own)]);
    expect((await asMe.query(api.tasks.get, { taskId }))!.children.map(({ _id }) => _id)).toEqual([childId, own]);
  });

  it("holds on to the 첨부 of its 상세, which the next shows too", async () => {
    const { asMe, t, me, taskId, press, get } = await setup();
    const { attachment } = await seedAttachment(t, me, await asMe.mutation(api.notes.create, { title: "메모" }));
    const detail = JSON.stringify([{ type: "attachment", attrs: { attachmentId: attachment } }]);
    await asMe.mutation(api.tasks.update, { taskId, detail });
    await press("todo", "done");
    const { taskId: madeId } = (await get(taskId)).next!;
    await asMe.mutation(api.tasks.remove, { taskId });
    expect((await get(madeId)).detail).toBe(detail);
    expect((await t.run(async (ctx) => await ctx.db.get(attachment)))!.orphanedAt).toBeUndefined();
  });

  it("goes on when it is not to be done this time, and not when it is a 중복", async () => {
    const { asMe, taskId, press, next, others, later } = await setup();
    await press("todo", "canceled");
    expect(await next()).toMatchObject({ dueDate: "2026-12-26", repeat: seoul(daily) });
    later();
    const duplicateOf = await asMe.mutation(api.tasks.create, { title: "원본" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "canceled", closedReason: "duplicate", duplicateOf });
    expect((await others()).map(({ title }) => title)).toEqual(["원본"]);
  });

  it("makes one however it is closed twice", async () => {
    const { asMe, taskId, press, next, later } = await setup();
    const offline = Date.now();
    await press("todo", "done");
    later();
    expect(await press("todo", "done", { at: offline })).toMatchObject({ status: "applied" });
    expect(await press("todo", "canceled", { at: offline })).toMatchObject({ status: "kept" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "canceled" });
    await next();
  });

  it("makes one for an edit sent again", async () => {
    const { asMe, taskId, next } = await setup();
    const edit = { key: "같은 키", taskId, change: { kind: "status", from: "todo", to: "done" } as const };
    await asMe.mutation(api.taskEdits.apply, edit);
    await asMe.mutation(api.taskEdits.apply, edit);
    expect(await next()).toMatchObject({ status: "todo", dueDate: "2026-12-26" });
  });

  it("goes by the day it was pressed when that comes late, and by the 사용자's day", async () => {
    const { press, next } = await setup();
    vi.setSystemTime(at("2026-12-26T00:10"));
    await press("todo", "done", { at: at("2026-12-25T23:50") });
    expect(await next()).toMatchObject({ dueDate: "2026-12-26" });
  });

  it("goes by the 사용자's day where that is not the server's", async () => {
    const { press, next } = await setup(daily, "2026-12-24");
    // Still the 24th in UTC.
    await press("todo", "done");
    expect(await next()).toMatchObject({ dueDate: "2026-12-26" });
  });

  it("keeps the last day of the month through February", async () => {
    const { asMe, press, next, all } = await setup({ every: "month", day: 31 }, "2027-01-31");
    await press("todo", "done");
    const february = await next();
    expect(february.dueDate).toBe("2027-02-28");
    await asMe.mutation(api.tasks.updateStatus, { taskId: february._id, status: "done" });
    expect((await all()).map(({ dueDate }) => dueDate)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
  });

  it("makes the next without a 프로젝트 that is 보관, and none in the 휴지통", async () => {
    const { asMe, taskId, press, next, others, later } = await setup();
    const projectId = await asMe.mutation(api.projects.create, { name: "집" });
    await asMe.mutation(api.tasks.setProject, { taskId, projectId });
    await asMe.mutation(api.projects.setArchived, { projectId, archived: true });
    await press("todo", "done");
    expect((await next()).projectId).toBeUndefined();
    later();
    await press("done", "todo");
    await asMe.mutation(api.tasks.trash, { taskId });
    await press("todo", "done");
    expect(await others()).toEqual([]);
  });
});

describe("the 기한 of the 하위 태스크 of the next", () => {
  /** A 태스크 for Monday the 4th that repeats on Mondays, with one 하위 태스크. */
  async function withChild(childDue: string) {
    vi.setSystemTime(at("2027-01-03T08:00"));
    const made = await setup({ every: "week", on: [1] }, "2027-01-04");
    const { asMe, taskId, get, later } = made;
    const childId = await asMe.mutation(api.tasks.create, { title: "흙 고르기", parentId: taskId, dueDate: childDue });
    const move = async (id: Id<"tasks">, dueDate: string) => {
      later();
      await asMe.mutation(api.tasks.update, { taskId: id, dueDate });
    };
    /** Close the one of `id` on `day`, for the 기한 of the next and of what is under it. */
    const closeOn = async (day: string, id = taskId) => {
      vi.setSystemTime(at(`${day}T21:00`));
      await made.press("todo", "done", { id });
      const next = await get((await get(id)).next!.taskId);
      const [child] = (await asMe.query(api.tasks.get, { taskId: next._id }))!.children;
      return { id: next._id, dues: [next.dueDate, (await get(child._id)).dueDate] };
    };
    return { ...made, childId, move, closeOn };
  }

  it("keeps the days between them from before the 태스크 was moved, however often", async () => {
    const { taskId, move, closeOn } = await withChild("2027-01-03");
    await move(taskId, "2027-01-07");
    await move(taskId, "2027-01-09");
    const next = await closeOn("2027-01-09");
    expect(next.dues).toEqual(["2027-01-11", "2027-01-10"]);
    expect((await closeOn("2027-01-11", next.id)).dues).toEqual(["2027-01-18", "2027-01-17"]);
  });

  it("does so when the 태스크 was moved to an earlier day, by an edit from the outbox", async () => {
    const { asMe, taskId, later, closeOn } = await withChild("2027-01-03");
    later();
    const change = { kind: "dueDate", from: "2027-01-04", to: "2027-01-02" } as const;
    await asMe.mutation(api.taskEdits.apply, { key: "옮기기", taskId, change });
    expect((await closeOn("2027-01-02")).dues).toEqual(["2027-01-04", "2027-01-03"]);
  });

  it.each([
    ["2027-01-06", "2027-01-13"],
    ["2027-01-12", "2027-01-19"],
  ])("does so for one after the 태스크: %s to %s", async (due, nextDue) => {
    const { taskId, move, closeOn } = await withChild(due);
    await move(taskId, "2027-01-09");
    expect((await closeOn("2027-01-09")).dues).toEqual(["2027-01-11", nextDue]);
  });

  it("does so for one given its 기한 after it was made", async () => {
    const { asMe, taskId, childId, later, move, closeOn } = await withChild("2027-01-03");
    await asMe.mutation(api.tasks.update, { taskId: childId, dueDate: null });
    later();
    await move(childId, "2027-01-06");
    await move(taskId, "2027-01-09");
    expect((await closeOn("2027-01-09")).dues).toEqual(["2027-01-11", "2027-01-13"]);
  });

  it.each([
    ["2027-01-09", "2027-01-08", "2027-01-10"],
    ["2027-01-09", "2027-01-09", "2027-01-11"],
    ["2027-01-09", "2027-01-11", "2027-01-13"],
    ["2027-01-06", "2027-01-05", "2027-01-10"],
  ])(
    "keeps the days between them as they are when both were moved, whichever first: to %s and %s",
    async (due, childDue, nextDue) => {
      for (const isChildFirst of [true, false]) {
        const { taskId, childId, move, closeOn } = await withChild("2027-01-03");
        const moves = [[taskId, due] as const, [childId, childDue] as const];
        for (const [id, to] of isChildFirst ? moves.reverse() : moves) {
          await move(id, to);
        }
        expect((await closeOn(due)).dues).toEqual(["2027-01-11", nextDue]);
      }
    },
  );

  it("goes by where the 태스크 was moved to for one put under it after", async () => {
    const { asMe, taskId, childId, later, move, closeOn } = await withChild("2027-01-03");
    await asMe.mutation(api.tasks.trash, { taskId: childId });
    const other = await asMe.mutation(api.tasks.create, { title: "삽 찾기", dueDate: "2027-01-08" });
    await move(taskId, "2027-01-09");
    later();
    await asMe.mutation(api.tasks.update, { taskId: other, parentId: taskId });
    expect((await closeOn("2027-01-09")).dues).toEqual(["2027-01-11", "2027-01-10"]);
  });

  it("does so for one put in its 상세 after", async () => {
    const { asMe, taskId, childId, later, move, closeOn } = await withChild("2027-01-03");
    await asMe.mutation(api.tasks.trash, { taskId: childId });
    const shown = await asMe.mutation(api.tasks.create, { title: "삽 찾기", dueDate: "2027-01-08" });
    await move(taskId, "2027-01-09");
    later();
    const box = { type: "taskItem", attrs: { taskId: shown }, content: [{ type: "paragraph" }] };
    await asMe.mutation(api.tasks.update, { taskId, detail: JSON.stringify([{ type: "taskList", content: [box] }]) });
    expect((await closeOn("2027-01-09")).dues).toEqual(["2027-01-11", "2027-01-10"]);
  });

  it("takes one put back for one that was not moved", async () => {
    const { taskId, childId, move, closeOn } = await withChild("2027-01-03");
    await move(childId, "2027-01-05");
    await move(taskId, "2027-01-06");
    await move(childId, "2027-01-03");
    await move(taskId, "2027-01-04");
    await move(taskId, "2027-01-09");
    expect((await closeOn("2027-01-09")).dues).toEqual(["2027-01-11", "2027-01-10"]);
  });

  it("is not gone by from the start when the 태스크 was moved, though the days between them are many", async () => {
    const { taskId, move, closeOn } = await withChild("2026-12-25");
    await move(taskId, "2027-01-09");
    expect((await closeOn("2027-01-09")).dues).toEqual(["2027-01-11", "2027-01-09"]);
  });

  it.each([
    ["2026-12-25", "2027-01-01"],
    ["2027-01-03", "2027-01-10"],
    ["2027-01-06", "2027-01-13"],
  ])("moves on as far as the 태스크 does when that was not moved, or was put back: %s to %s", async (due, nextDue) => {
    const { closeOn } = await withChild(due);
    expect((await closeOn("2027-01-04")).dues).toEqual(["2027-01-11", nextDue]);
    const back = await withChild(due);
    await back.move(back.taskId, "2027-01-09");
    await back.move(back.taskId, "2027-01-04");
    expect((await back.closeOn("2027-01-04")).dues).toEqual(["2027-01-11", nextDue]);
  });

  it("goes by where the 태스크 was before the move when its rule was changed after", async () => {
    const { asMe, taskId, move, closeOn } = await withChild("2027-01-03");
    await move(taskId, "2027-01-06");
    await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: seoul({ every: "week", on: [3] }) });
    expect((await closeOn("2027-01-06")).dues).toEqual(["2027-01-13", "2027-01-12"]);
  });

  it("goes by the 기한 the 태스크 has when it is made to repeat anew", async () => {
    const { asMe, taskId, move, closeOn } = await withChild("2027-01-03");
    await move(taskId, "2027-01-06");
    await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: null });
    await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: seoul({ every: "week", on: [1] }) });
    expect((await closeOn("2027-01-06")).dues).toEqual(["2027-01-11", "2027-01-08"]);
  });
});

describe("opening it again", () => {
  it("takes the next back, 하위 태스크 and all, and closing makes one again", async () => {
    const { asMe, taskId, press, all, get, later } = await setup();
    const childId = await asMe.mutation(api.tasks.create, { title: "흙 고르기", parentId: taskId });
    later();
    await press("todo", "done");
    expect(await all()).toHaveLength(4);
    later();
    await press("done", "todo");
    expect((await all()).map(({ _id }) => _id)).toEqual([taskId, childId]);
    expect(await get(taskId)).toMatchObject({ status: "todo", repeat: seoul(daily) });
    later();
    await press("todo", "done");
    expect(await all()).toHaveLength(4);
  });

  it.each([
    ["in the very millisecond it was made", 0],
    ["later", 1000],
  ])("keeps a next one that was written in, %s, and makes no other", async (_, ms) => {
    const { asMe, press, next, later } = await setup();
    await press("todo", "done");
    later(ms);
    const { _id } = await next();
    await asMe.mutation(api.tasks.update, { taskId: _id, title: "물 듬뿍 주기" });
    await press("done", "todo");
    expect(await next()).toMatchObject({ title: "물 듬뿍 주기" });
    await press("todo", "done");
    expect(await next()).toMatchObject({ _id });
  });

  it("keeps a next one a 노트 shows", async () => {
    const { press, next, later, noteOf } = await setup();
    await press("todo", "done");
    later();
    const { _id } = await next();
    await noteOf([
      { type: "taskList", content: [{ type: "taskItem", attrs: { taskId: _id }, content: [{ type: "paragraph" }] }] },
    ]);
    await press("done", "todo");
    expect(await next()).toMatchObject({ _id });
  });

  it("keeps a next one put in the 상세 of another 태스크", async () => {
    const { asMe, press, next, later, all } = await setup();
    await press("todo", "done");
    later();
    const { _id } = await next();
    const holder = await asMe.mutation(api.tasks.create, { title: "이번 주" });
    const detail = JSON.stringify([
      { type: "taskList", content: [{ type: "taskItem", attrs: { taskId: _id }, content: [{ type: "paragraph" }] }] },
    ]);
    await asMe.mutation(api.tasks.update, { taskId: holder, detail });
    await press("done", "todo");
    expect((await all()).map((task) => task._id)).toContain(_id);
  });

  it("makes no second series when the last was closed before it went to the 휴지통", async () => {
    const { asMe, press, next, later, all } = await setup();
    await press("todo", "done");
    later();
    const { _id } = await next();
    await press("todo", "done", { id: _id });
    await asMe.mutation(api.tasks.trash, { taskId: _id });
    await press("done", "todo");
    await press("todo", "done");
    expect((await all()).filter(({ status }) => status === "todo")).toMatchObject([{ dueDate: "2026-12-27" }]);
  });

  it("takes the next back when its 상세 shows a 태스크 of no 상위, which stays so", async () => {
    const { asMe, taskId, press, others, get, later } = await setup();
    const shown = await asMe.mutation(api.tasks.create, { title: "따로 하는 일" });
    const detail = JSON.stringify([
      { type: "taskList", content: [{ type: "taskItem", attrs: { taskId: shown }, content: [{ type: "paragraph" }] }] },
    ]);
    await asMe.mutation(api.tasks.update, { taskId, detail });
    await asMe.mutation(api.tasks.update, { taskId: shown, parentId: null });
    later();
    await press("todo", "done");
    expect((await get(shown)).parentId).toBeUndefined();
    later();
    await press("done", "todo");
    expect((await others()).map(({ _id }) => _id)).toEqual([shown]);
  });

  it("makes a new one when the last went to the 휴지통", async () => {
    const { asMe, taskId, press, next, later, get } = await setup();
    await press("todo", "done");
    later();
    const trashed = await next();
    await asMe.mutation(api.tasks.trash, { taskId: trashed._id });
    await press("done", "todo");
    await press("todo", "done");
    const { taskId: madeId } = (await get(taskId)).next!;
    expect(madeId).not.toBe(trashed._id);
    expect((await get(madeId)).deletedAt).toBeUndefined();
  });
});

it("does the same for an agent", async () => {
  const { taskId, tool, next, others, later } = await setup();
  expect(await tool("get_task", { task: taskId })).toMatchObject({ repeat: daily });
  await tool("update_task", { task: taskId, status: "done" });
  await tool("update_task", { task: taskId, status: "done" });
  expect(await next()).toMatchObject({ dueDate: "2026-12-26", createdBy: "제로" });
  later();
  await tool("update_task", { task: taskId, status: "in_progress" });
  expect(await others()).toEqual([]);
  await tool("update_task", { task: taskId, status: "canceled" });
  expect(await next()).toMatchObject({ status: "todo", dueDate: "2026-12-26" });
});
