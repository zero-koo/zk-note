/// <reference types="vite/client" />
/**
 * 완료 조건 (ADR-0023): changing one item at a time leaves the others alone,
 * they are no 태스크, and `migrateCriteria` turns the 하위 태스크 of the 티켓
 * it is given, and only those, into them.
 */
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedTask, twoOwners } from "./fixtures.test.ts";
import { CRITERIA_LIMIT } from "./limits.ts";

type Setup = Awaited<ReturnType<typeof twoOwners>>;

const read = async (t: Setup["t"], taskId: Id<"tasks">) => (await t.run(async (ctx) => ctx.db.get(taskId)))!;
const items = async (t: Setup["t"], taskId: Id<"tasks">) =>
  ((await read(t, taskId)).criteria ?? []).map(({ text, done }) => `${done ? "x" : "-"} ${text}`);

async function withCriteria(...texts: string[]) {
  const setup = await twoOwners();
  const taskId = await setup.asMe.mutation(api.tasks.create, { title: "로그인 고치기" });
  for (const text of texts) {
    await setup.asMe.mutation(api.criteria.add, { taskId, text });
  }
  const ids = ((await read(setup.t, taskId)).criteria ?? []).map(({ id }) => id);
  return { ...setup, taskId, ids };
}

describe("criteria", () => {
  it("adds, rewords, checks, moves and deletes one item, the others as they were", async () => {
    const { t, asMe, taskId, ids } = await withCriteria("재현된다", " 고쳐\n진다 ", "테스트가 있다");
    expect(new Set(ids).size).toBe(3);
    expect(await items(t, taskId)).toEqual(["- 재현된다", "- 고쳐 진다", "- 테스트가 있다"]);

    await asMe.mutation(api.criteria.update, { taskId, id: ids[1], done: true });
    await asMe.mutation(api.criteria.update, { taskId, id: ids[1], text: "고쳐진다" });
    await asMe.mutation(api.criteria.move, { taskId, id: ids[2], beforeId: ids[0] });
    expect(await items(t, taskId)).toEqual(["- 테스트가 있다", "- 재현된다", "x 고쳐진다"]);

    await asMe.mutation(api.criteria.move, { taskId, id: ids[2], beforeId: null });
    await asMe.mutation(api.criteria.remove, { taskId, id: ids[0] });
    expect(await items(t, taskId)).toEqual(["x 고쳐진다", "- 테스트가 있다"]);
    expect((await read(t, taskId)).criteria?.map(({ id }) => id)).toEqual([ids[1], ids[2]]);
  });

  it("keeps every check when several are made at once", async () => {
    const { t, asMe, taskId, ids } = await withCriteria("하나", "둘", "셋");
    await Promise.all(ids.map((id) => asMe.mutation(api.criteria.update, { taskId, id, done: true })));
    expect(await items(t, taskId)).toEqual(["x 하나", "x 둘", "x 셋"]);
  });

  it("leaves the status alone when every item is checked, and none is a 태스크", async () => {
    const { t, asMe, taskId, ids } = await withCriteria("하나");
    await asMe.mutation(api.criteria.update, { taskId, id: ids[0], done: true });
    expect((await read(t, taskId)).status).toBe("todo");
    expect((await asMe.query(api.tasks.list, {})).map((task) => task._id)).toEqual([taskId]);
    expect((await asMe.query(api.tasks.get, { taskId }))?.children).toEqual([]);
  });

  it("refuses an empty item, one that is gone, one too many, and another 소유자's 태스크", async () => {
    const { t, asMe, them, taskId, ids } = await withCriteria("하나");
    await expect(asMe.mutation(api.criteria.add, { taskId, text: " " })).rejects.toThrow(/needs text/u);
    await expect(asMe.mutation(api.criteria.update, { taskId, id: ids[0], text: "" })).rejects.toThrow(/needs text/u);
    await expect(asMe.mutation(api.criteria.remove, { taskId, id: "nope" })).rejects.toThrow(/not found/u);
    const theirs = await seedTask(t, them);
    for (const change of [
      asMe.mutation(api.criteria.add, { taskId: theirs, text: "하나" }),
      asMe.mutation(api.criteria.update, { taskId: theirs, id: "a", done: true }),
      asMe.mutation(api.criteria.remove, { taskId: theirs, id: "a" }),
      asMe.mutation(api.criteria.move, { taskId: theirs, id: "a", beforeId: null }),
    ]) {
      await expect(change).rejects.toThrow(/not owned/u);
    }

    await t.run(async (ctx) => {
      const criteria = Array.from({ length: CRITERIA_LIMIT }, (_, i) => ({ id: `${i}`, text: `${i}`, done: false }));
      await ctx.db.patch(taskId, { criteria });
    });
    await expect(asMe.mutation(api.criteria.add, { taskId, text: "하나 더" })).rejects.toThrow(/At most/u);
  });
});

describe("migrateCriteria", () => {
  /** Two 티켓, each with 하위 태스크 written the old way. */
  async function withOldCriteria() {
    const setup = await twoOwners();
    const { asMe } = setup;
    const projectId = await asMe.mutation(api.projects.create, { name: "zk-note" });
    const ticket = await asMe.mutation(api.tasks.create, { title: "로그인", projectId });
    const other = await asMe.mutation(api.tasks.create, { title: "검색", projectId });
    const below = async (parentId: Id<"tasks">, title: string, more = {}) =>
      await asMe.mutation(api.tasks.create, { title, parentId, ...more });
    const met = await below(ticket, "재현된다", { status: "done", sortOrder: 9 });
    const open = await below(ticket, "고쳐진다", { sortOrder: 1 });
    const untouched = await below(other, "진짜 하위");
    const run = async (args: { numbers: number[]; keep?: Id<"tasks">[]; acceptLoss?: boolean; apply?: boolean }) =>
      await setup.t.mutation(internal.migrateCriteria.run, { project: "zk-note", ...args });
    return { ...setup, projectId, ticket, other, met, open, untouched, below, run };
  }

  it("says what it would do and changes nothing until told to apply", async () => {
    const { t, ticket, met, open, run } = await withOldCriteria();
    expect(await run({ numbers: [1] })).toEqual({
      applied: false,
      tickets: [
        {
          ref: "zk-note#1",
          title: "로그인",
          items: [
            { id: met, text: "재현된다", done: true, loses: [] },
            { id: open, text: "고쳐진다", done: false, loses: [] },
          ],
        },
      ],
    });
    expect((await read(t, ticket)).criteria).toBeUndefined();
    expect((await read(t, open)).deletedAt).toBeUndefined();
  });

  it("moves order and checks over, the 하위 태스크 to the 휴지통, and touches no 티켓 not named", async () => {
    const { t, asMe, ticket, other, met, open, untouched, run } = await withOldCriteria();
    await run({ numbers: [1], apply: true });

    expect(await items(t, ticket)).toEqual(["x 재현된다", "- 고쳐진다"]);
    expect((await asMe.query(api.tasks.trashed, {})).map((task) => task._id).sort()).toEqual([met, open].sort());
    expect((await read(t, other)).criteria).toBeUndefined();
    expect((await read(t, untouched)).deletedAt).toBeUndefined();
    expect((await asMe.query(api.tasks.get, { taskId: other }))?.children.map((c) => c._id)).toEqual([untouched]);
  });

  it("adds nothing twice, even after a 하위 태스크 is restored, and keeps later changes", async () => {
    const { t, asMe, ticket, open, run } = await withOldCriteria();
    await run({ numbers: [1], apply: true });
    await asMe.mutation(api.criteria.update, { taskId: ticket, id: open, done: true });
    await run({ numbers: [1], apply: true });
    await asMe.mutation(api.tasks.restore, { taskId: open });
    await run({ numbers: [1], apply: true });

    expect(await items(t, ticket)).toEqual(["x 재현된다", "x 고쳐진다"]);
    expect((await read(t, open)).deletedAt).toBeTypeOf("number");
  });

  it("refuses to drop what an item cannot hold, unless it is kept or the loss is accepted", async () => {
    const { t, asMe, projectId, ticket, below, run } = await withOldCriteria();
    const numbered = await below(ticket, "하위 티켓", { projectId });
    const discussed = await below(ticket, "문구가 맞다");
    const noteId = await asMe.mutation(api.notes.create, { title: "회의" });
    await below(ticket, "회의에서 나온 일", { linkedNoteId: noteId });
    await asMe.mutation(api.taskEvents.addComment, { taskId: discussed, body: "확인함" });

    await expect(run({ numbers: [1], apply: true })).rejects.toThrow(
      /하위 티켓" \(number\).*문구가 맞다" \(comments\).*나온 일" \(note of its own\)/u,
    );
    expect((await read(t, ticket)).criteria).toBeUndefined();

    await run({ numbers: [1], keep: [numbered], acceptLoss: true, apply: true });
    expect(await items(t, ticket)).toEqual(["x 재현된다", "- 고쳐진다", "- 문구가 맞다", "- 회의에서 나온 일"]);
    expect((await read(t, numbered)).deletedAt).toBeUndefined();
  });

  it("names a 종류, a date, and another 태스크 waiting on it among the losses", async () => {
    const { asMe, ticket, other, met, open, below, run } = await withOldCriteria();
    await asMe.mutation(api.tasks.addBlocker, { taskId: other, blockerId: open });
    const kind = await below(ticket, "종류가\n있다", { kind: "bug" });
    const dated = await below(ticket, "날짜가 있다", { linkedDate: "2026-12-22" });
    const [{ items: found }] = (await run({ numbers: [1] })).tickets;
    expect(found.map(({ id, text, loses }) => [id, text, loses])).toEqual([
      [met, "재현된다", []],
      [open, "고쳐진다", ["a blocker or original of another task"]],
      [kind, "종류가 있다", ["kind"]],
      [dated, "날짜가 있다", ["date of its own"]],
    ]);
  });

  it("refuses a 프로젝트 or 번호 that is not there", async () => {
    const { t, run } = await withOldCriteria();
    await expect(run({ numbers: [1, 99], apply: true })).rejects.toThrow(/zk-note#99/u);
    await expect(t.mutation(internal.migrateCriteria.run, { project: "없음", numbers: [1] })).rejects.toThrow(
      /Unknown project/u,
    );
  });
});
