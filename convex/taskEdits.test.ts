/// <reference types="vite/client" />
/**
 * Edits of a 태스크 sent by key (ADR-0026, zk-note#19): each is applied once
 * however often it arrives, and none is put over a value given elsewhere.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { identityOf, twoOwners } from "./fixtures.test.ts";
import type { CriterionValue, TaskChange } from "./taskChange.ts";

const detail = (text: string) => JSON.stringify([{ type: "paragraph", content: [{ type: "text", text }] }]);

async function setup() {
  const owners = await twoOwners();
  const { asMe, t } = owners;
  const taskId = (await asMe.mutation(api.tasks.create, { title: "장보기", dueDate: "2026-12-24" })) as Id<"tasks">;
  let keys = 0;
  const newKey = () => {
    keys += 1;
    return `k${keys}`;
  };
  const apply = (change: TaskChange, as = newKey()) => asMe.mutation(api.taskEdits.apply, { key: as, taskId, change });
  const task = async () => (await t.run(async (ctx) => ctx.db.get(taskId)))!;
  const applyDetail = (text: string, over: { key?: string; baseVersion?: number; saveKey?: string } = {}) =>
    asMe.mutation(api.taskEdits.applyDetail, {
      ...{ key: newKey(), taskId, title: "장보기", baseVersion: 0, detail: detail(text), saveKey: "a" },
      ...over,
    });
  const notes = () => asMe.query(api.notes.list, {});
  return { ...owners, taskId, apply, applyDetail, task, notes };
}
const applied = { status: "applied", isInTrash: false };

describe("a change of a title, status or 기한", () => {
  it("is applied from the value seen, once", async () => {
    const { asMe, taskId, apply, task } = await setup();
    const changes: TaskChange[] = [
      { kind: "title", from: "장보기", to: "장 보기" },
      { kind: "status", from: "todo", to: "done" },
      { kind: "dueDate", from: "2026-12-24", to: null },
    ];
    for (const change of changes) {
      expect(await apply(change, change.kind)).toEqual(applied);
    }
    expect(await task()).toMatchObject({ title: "장 보기", status: "done", closedAt: expect.any(Number) });
    expect((await task()).dueDate).toBeUndefined();

    await asMe.mutation(api.tasks.update, { taskId, title: "장보기", dueDate: "2026-12-24" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "todo" });
    for (const change of changes) {
      expect(await apply(change, change.kind)).toEqual(applied);
    }
    expect(await task()).toMatchObject({ title: "장보기", status: "todo", dueDate: "2026-12-24" });
  });

  it("gives a 반복 back with the 기한 it went with, unless it has another by then", async () => {
    const { asMe, taskId, apply, task } = await setup();
    const weekly = { rule: { every: "week" as const, on: [4] }, timeZone: "Asia/Seoul" };
    const monthly = { rule: { every: "month" as const, day: 24 }, timeZone: "Asia/Seoul" };
    await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: weekly });
    const back = { kind: "dueDate" as const, from: null, to: "2026-12-24", repeat: weekly };

    await apply({ kind: "dueDate", from: "2026-12-24", to: null });
    expect((await task()).repeat).toBeUndefined();
    expect(await apply(back)).toEqual(applied);
    expect(await task()).toMatchObject({ dueDate: "2026-12-24", repeat: weekly });

    await asMe.mutation(api.tasks.setRepeat, { taskId, repeat: monthly });
    await apply({ ...back, from: "2026-12-24", to: "2026-12-25" });
    expect(await task()).toMatchObject({ dueDate: "2026-12-25", repeat: monthly });
  });

  describe("with a 시각", () => {
    const DAY = "2026-12-24";
    const timed = async () => {
      const made = await setup();
      await made.apply({ kind: "dueDate", from: DAY, to: DAY, time: { from: null, to: "15:00" } });
      expect(await made.task()).toMatchObject({ dueDate: DAY, dueTime: "15:00" });
      const due = async () => {
        const { dueDate, dueTime } = await made.task();
        return [dueDate, dueTime];
      };
      return { ...made, due };
    };

    it("is changed and taken away, and leaves with its 기한", async () => {
      const { apply, due } = await timed();
      await apply({ kind: "dueDate", from: DAY, to: DAY, time: { from: "15:00", to: "16:30" } });
      expect(await due()).toEqual([DAY, "16:30"]);
      await apply({ kind: "dueDate", from: DAY, to: DAY, time: { from: "16:30", to: null } });
      expect(await due()).toEqual([DAY, undefined]);
      await apply({ kind: "dueDate", from: DAY, to: null, time: { from: null, to: null } });
      await apply({ kind: "dueDate", from: null, to: DAY, time: { from: null, to: "15:00" } });
      expect(await due()).toEqual([DAY, "15:00"]);
    });

    it("stays when an app that knows of none moves the 기한, and goes when that takes it away", async () => {
      const { asMe, taskId, apply, due } = await timed();
      await apply({ kind: "dueDate", from: DAY, to: "2026-12-25" });
      expect(await due()).toEqual(["2026-12-25", "15:00"]);
      await asMe.mutation(api.tasks.update, { taskId, dueDate: "2026-12-26" });
      expect(await due()).toEqual(["2026-12-26", "15:00"]);
      await apply({ kind: "dueDate", from: "2026-12-26", to: null });
      await apply({ kind: "dueDate", from: null, to: DAY });
      expect(await due()).toEqual([DAY, undefined]);
    });

    it("and its day are changed on two devices, and both changes hold", async () => {
      const { apply, due } = await timed();
      await apply({ kind: "dueDate", from: DAY, to: "2026-12-25", time: { from: "15:00", to: "15:00" } });
      expect(await apply({ kind: "dueDate", from: DAY, to: DAY, time: { from: "15:00", to: "16:30" } })).toEqual(applied);
      expect(await due()).toEqual(["2026-12-25", "16:30"]);
    });

    it("given elsewhere first is left, and answered with its day", async () => {
      const { apply, due } = await timed();
      const change = { kind: "dueDate", from: DAY, to: DAY, time: { from: "09:00", to: "10:00" } } as const;
      expect(await apply(change)).toEqual({ status: "kept", value: { date: DAY, time: "15:00" } });
      expect(await apply({ ...change, to: null, time: { from: "09:00", to: null } })).toMatchObject({ status: "kept" });
      expect(await due()).toEqual([DAY, "15:00"]);
      await apply({ kind: "dueDate", from: DAY, to: null });
      expect(await apply(change)).toEqual({ status: "kept", value: null });
      expect(await due()).toEqual([undefined, undefined]);
    });

    it("is refused where it is none, or there is no 기한 for it", async () => {
      const { asMe, taskId, apply, due } = await timed();
      await expect(apply({ kind: "dueDate", from: DAY, to: DAY, time: { from: "15:00", to: "25:00" } })).rejects.toThrow(
        /HH:MM/u,
      );
      await expect(asMe.mutation(api.tasks.create, { title: "x", dueTime: "15:00" })).rejects.toThrow(/due date/u);
      await expect(asMe.mutation(api.tasks.create, { title: "x", dueDate: DAY, dueTime: "" })).rejects.toThrow(/HH:MM/u);
      await expect(asMe.mutation(api.tasks.update, { taskId, dueDate: null, dueTime: "15:00" })).rejects.toThrow(/due date/u);
      expect(await due()).toEqual([DAY, "15:00"]);
    });
  });

  it("leaves a value given elsewhere, and answers with it", async () => {
    const { asMe, taskId, apply, task } = await setup();
    await asMe.mutation(api.tasks.update, { taskId, title: "먼저", dueDate: "2026-12-31" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "in_progress" });
    expect(await apply({ kind: "title", from: "장보기", to: "나중" })).toEqual({ status: "kept", value: "먼저" });
    expect(await apply({ kind: "title", from: null, to: "나중" })).toEqual({ status: "kept", value: "먼저" });
    expect(await apply({ kind: "status", from: "todo", to: "done" })).toEqual({ status: "kept", value: "in_progress" });
    expect(await apply({ kind: "dueDate", from: "2026-12-24", to: null })).toEqual({ status: "kept", value: "2026-12-31" });
    expect(await task()).toMatchObject({ title: "먼저", status: "in_progress", dueDate: "2026-12-31" });
  });

  it("that changes nothing leaves what was given elsewhere", async () => {
    const { asMe, taskId, apply, task } = await setup();
    await asMe.mutation(api.tasks.update, { taskId, title: "먼저", dueDate: "2026-12-31" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "in_progress" });
    expect(await apply({ kind: "title", from: "장보기", to: "장보기" })).toEqual(applied);
    expect(await apply({ kind: "status", from: "todo", to: "todo" })).toEqual(applied);
    expect(await apply({ kind: "dueDate", from: "2026-12-24", to: "2026-12-24" })).toEqual(applied);
    expect(await task()).toMatchObject({ title: "먼저", status: "in_progress", dueDate: "2026-12-31" });
  });

  it("is no clash when elsewhere it was changed to the same", async () => {
    const { asMe, taskId, apply, task } = await setup();
    const original = await asMe.mutation(api.tasks.create, { title: "원본" });
    await asMe.mutation(api.tasks.updateStatus, {
      ...{ taskId, status: "canceled", closedReason: "duplicate", duplicateOf: original },
    });
    expect(await apply({ kind: "status", from: "todo", to: "canceled" })).toEqual(applied);
    expect(await task()).toMatchObject({ closedReason: "duplicate", duplicateOf: original });
  });

  it("from an app that only knew closed from not asks only when that differs", async () => {
    const { asMe, taskId, apply, task } = await setup();
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "in_progress" });
    expect(await apply({ kind: "status", from: null, to: "todo" })).toEqual(applied);
    expect(await apply({ kind: "status", from: null, to: "done" })).toEqual({ status: "kept", value: "in_progress" });
    expect((await task()).status).toBe("in_progress");
  });

  it("reaches a 태스크 in the 휴지통, which says so, and none that is gone", async () => {
    const { t, them, asMe, taskId, apply, task } = await setup();
    const change: TaskChange = { kind: "title", from: "장보기", to: "장 보기" };
    expect(await t.withIdentity(identityOf(them)).mutation(api.taskEdits.apply, { key: "x", taskId, change })).toEqual({
      status: "gone",
    });
    await asMe.mutation(api.tasks.trash, { taskId });
    expect(await apply(change)).toEqual({ status: "applied", isInTrash: true });
    expect(await task()).toMatchObject({ title: "장 보기", deletedAt: expect.any(Number) });
    await asMe.mutation(api.tasks.remove, { taskId });
    expect(await apply(change)).toEqual({ status: "gone" });
  });
});

describe("a change of a 완료 조건", () => {
  const value = (text: string, done = false): CriterionValue => ({ text, done });
  async function withItems() {
    const all = await setup();
    const items = async () => ((await all.task()).criteria ?? []).map(({ id, text, done }) => `${id} ${text} ${done}`);
    const change = (id: string, from: CriterionValue | null, to: CriterionValue | null) =>
      all.apply({ kind: "criterion", id, from, to });
    for (const id of ["a", "b"]) {
      await change(id, null, value(id));
    }
    const { asMe, taskId } = all;
    const elsewhere = (id: string, patch: Partial<CriterionValue>) =>
      asMe.mutation(api.criteria.update, { taskId, id, ...patch });
    return { ...all, items, change, elsewhere };
  }

  it("is merged with changes of other items, and of the other half of the same item", async () => {
    const { asMe, taskId, items, change, elsewhere } = await withItems();
    await elsewhere("a", { done: true });
    await asMe.mutation(api.criteria.remove, { taskId, id: "b" });
    await asMe.mutation(api.criteria.add, { taskId, text: "다른 기기" });
    expect(await change("a", value("a"), value("  고친\n글 "))).toEqual(applied);
    expect(await change("c", null, value("새 조건"))).toEqual(applied);
    expect(await change("b", value("b"), null)).toEqual(applied);
    expect((await items()).map((item) => item.replace(/^[0-9a-f-]{36}/u, "?"))).toEqual([
      "a 고친 글 true",
      "? 다른 기기 false",
      "c 새 조건 false",
    ]);
  });

  it("waits for the 사용자 when the same half was changed, or either side deleted it", async () => {
    const { asMe, taskId, items, change, elsewhere } = await withItems();
    await elsewhere("a", { text: "먼저" });
    expect(await change("a", value("a"), value("나중"))).toEqual({ status: "kept", value: value("먼저") });
    expect(await change("a", value("a"), null)).toEqual({ status: "kept", value: value("먼저") });
    await asMe.mutation(api.criteria.remove, { taskId, id: "b" });
    expect(await change("b", value("b"), value("b", true))).toEqual({ status: "kept", value: null });
    expect(await items()).toEqual(["a 먼저 false"]);
    // Asked again on what is there now, it goes back in.
    expect(await change("b", null, value("b", true))).toEqual(applied);
    expect(await items()).toEqual(["a 먼저 false", "b b true"]);
  });

  it("moves an item, and lets a move of one now gone go", async () => {
    const { apply, items } = await withItems();
    await apply({ kind: "criterionMove", id: "b", beforeId: "a" });
    expect(await items()).toEqual(["b b false", "a a false"]);
    for (const [id, beforeId] of [
      ["x", null],
      ["a", "x"],
    ] as const) {
      expect(await apply({ kind: "criterionMove", id, beforeId })).toEqual(applied);
    }
    expect(await items()).toEqual(["b b false", "a a false"]);
  });
});

describe("taskEdits.applyDetail", () => {
  it("saves once by key, and goes on with the run", async () => {
    const { applyDetail, task, notes } = await setup();
    const first = await applyDetail("하나", { key: "x" });
    await applyDetail("하나 둘");
    expect(await applyDetail("하나", { key: "x" })).toEqual(first);
    expect(first).toEqual({ status: "saved", isInTrash: false });
    expect(await task()).toMatchObject({ detail: detail("하나 둘"), detailVersion: 2 });
    expect(await notes()).toEqual([]);
  });

  it("puts one made on an older detail, or for a 태스크 gone for good, in a 충돌 사본", async () => {
    const { asMe, taskId, applyDetail, task, notes } = await setup();
    await asMe.mutation(api.tasks.update, { taskId, detail: detail("먼저") });
    expect(await applyDetail("나중")).toMatchObject({ status: "copied", isTaskGone: false });
    expect((await task()).detail).toBe(detail("먼저"));
    await asMe.mutation(api.tasks.remove, { taskId });
    expect(await applyDetail("지워진 뒤", { saveKey: "b" })).toMatchObject({ status: "copied", isTaskGone: true });
    expect((await notes()).map(({ title }) => title)).toEqual(["장보기 상세 (충돌 사본)", "장보기 상세 (충돌 사본)"]);
  });

  it("keeps a detail in a 태스크 in the 휴지통, and says so", async () => {
    const { asMe, taskId, applyDetail, task } = await setup();
    await asMe.mutation(api.tasks.trash, { taskId });
    expect(await applyDetail("늦은 글")).toEqual({ status: "saved", isInTrash: true });
    expect((await task()).detail).toBe(detail("늦은 글"));
  });
});
