/// <reference types="vite/client" />
/**
 * 태스크 as project issues (issue #71): status with closed reason and time,
 * 프로젝트 and 번호, 선행 작업, 상위 태스크, links, the timeline, and the
 * one-off backfill of parents from details.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedTask, twoOwners } from "./fixtures.test";
import { TASK_REF_LIMIT } from "./limits";
import { STATUS_COALESCE_MS } from "./taskEvents";

type Setup = Awaited<ReturnType<typeof twoOwners>>;

afterEach(() => {
  vi.useRealTimers();
});

const read = (t: Setup["t"], taskId: Id<"tasks">) => t.run(async (ctx) => ctx.db.get(taskId));

const events = async (asMe: Setup["asMe"], taskId: Id<"tasks">) =>
  (await asMe.query(api.taskEvents.list, { taskId })).map((event) =>
    event.kind === "comment" ? ["comment", event.body] : [event.from, event.to, event.closedReason],
  );

const detailWith = (...taskIds: string[]) =>
  JSON.stringify(
    taskIds.map((taskId) => ({
      type: "taskList",
      content: [{ type: "taskItem", attrs: { taskId }, content: [{ type: "paragraph" }] }],
    })),
  );

describe("tasks.updateStatus", () => {
  it("sets closedAt on closing, keeps it between closed statuses, and clears it on reopening", async () => {
    vi.useFakeTimers();
    const { t, asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "버그 고치기" });

    vi.setSystemTime(1_000_000);
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    expect((await read(t, taskId))?.closedAt).toBe(1_000_000);

    vi.setSystemTime(2_000_000);
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "canceled" });
    expect(await read(t, taskId)).toMatchObject({
      status: "canceled",
      closedAt: 1_000_000,
      closedReason: "not_planned",
    });

    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "in_review" });
    const reopened = await read(t, taskId);
    expect(reopened?.closedAt).toBeUndefined();
    expect(reopened?.closedReason).toBeUndefined();
  });

  it("still takes the todo/done of a checkbox toggle", async () => {
    const { t, asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "장보기" });

    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    expect((await read(t, taskId))?.status).toBe("done");
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "todo" });
    expect((await read(t, taskId))?.status).toBe("todo");
  });

  it("closes a 태스크 made closed", async () => {
    const { t, asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "이미 한 일", status: "done" });

    expect((await read(t, taskId))?.closedAt).toBeTypeOf("number");
  });

  it("marks a duplicate with the 태스크 it duplicates, and drops both on reopening", async () => {
    const { t, asMe } = await twoOwners();
    const original = await asMe.mutation(api.tasks.create, { title: "원래" });
    const copy = await asMe.mutation(api.tasks.create, { title: "중복" });

    await asMe.mutation(api.tasks.updateStatus, {
      taskId: copy,
      status: "canceled",
      closedReason: "duplicate",
      duplicateOf: original,
    });
    expect(await read(t, copy)).toMatchObject({ closedReason: "duplicate", duplicateOf: original });
    expect((await asMe.query(api.tasks.get, { taskId: copy }))?.duplicateOf).toMatchObject({
      _id: original,
      title: "원래",
    });

    await asMe.mutation(api.tasks.updateStatus, { taskId: copy, status: "todo" });
    const reopened = await read(t, copy);
    expect(reopened?.closedReason).toBeUndefined();
    expect(reopened?.duplicateOf).toBeUndefined();
  });

  it("refuses a closed reason without canceled, a duplicate target without duplicate, and itself", async () => {
    const { t, asMe, them } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "태스크" });
    const other = await asMe.mutation(api.tasks.create, { title: "다른" });
    const theirs = await seedTask(t, them);

    await expect(
      asMe.mutation(api.tasks.updateStatus, { taskId, status: "done", closedReason: "duplicate" }),
    ).rejects.toThrow(/closed reason/);
    await expect(
      asMe.mutation(api.tasks.updateStatus, { taskId, status: "canceled", duplicateOf: other }),
    ).rejects.toThrow(/duplicate/);
    await expect(
      asMe.mutation(api.tasks.updateStatus, {
        taskId,
        status: "canceled",
        closedReason: "duplicate",
        duplicateOf: taskId,
      }),
    ).rejects.toThrow(/itself/);
    await expect(
      asMe.mutation(api.tasks.updateStatus, {
        taskId,
        status: "canceled",
        closedReason: "duplicate",
        duplicateOf: theirs,
      }),
    ).rejects.toThrow(/not found or not owned/i);
    expect((await read(t, taskId))?.status).toBe("todo");
  });
});

describe("the timeline", () => {
  it("records each status change, folding quick changes back and forth", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "장보기" });

    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "todo" });
    expect(await events(asMe, taskId)).toEqual([]);

    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "canceled", closedReason: "not_planned" });
    expect(await events(asMe, taskId)).toEqual([["todo", "canceled", "not_planned"]]);

    vi.setSystemTime(1_000_000 + STATUS_COALESCE_MS + 1);
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "in_progress" });
    expect(await events(asMe, taskId)).toEqual([
      ["todo", "canceled", "not_planned"],
      ["canceled", "in_progress", undefined],
    ]);
  });

  it("keeps a change of closed reason made by reopening and canceling again", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { asMe } = await twoOwners();
    const original = await asMe.mutation(api.tasks.create, { title: "원래" });
    const taskId = await asMe.mutation(api.tasks.create, { title: "중복" });
    await asMe.mutation(api.tasks.updateStatus, {
      taskId,
      status: "canceled",
      closedReason: "duplicate",
      duplicateOf: original,
    });

    vi.setSystemTime(1_000_000 + STATUS_COALESCE_MS + 1);
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "todo" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "canceled", closedReason: "not_planned" });

    expect(await events(asMe, taskId)).toEqual([
      ["todo", "canceled", "duplicate"],
      ["canceled", "canceled", "not_planned"],
    ]);
  });

  it("does not fold a status change into one made before a comment", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "장보기" });

    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "in_progress" });
    await asMe.mutation(api.taskEvents.addComment, { taskId, body: "  시작함  " });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "todo" });

    expect(await events(asMe, taskId)).toEqual([
      ["todo", "in_progress", undefined],
      ["comment", "시작함"],
      ["in_progress", "todo", undefined],
    ]);
  });

  it("writes nothing when the status does not change", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "장보기" });

    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "todo" });

    expect(await events(asMe, taskId)).toEqual([]);
  });

  it("adds and removes comments, refusing an empty one and status events", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "장보기" });
    await asMe.mutation(api.tasks.updateStatus, { taskId, status: "done" });
    const comment = await asMe.mutation(api.taskEvents.addComment, { taskId, body: "끝" });

    await expect(asMe.mutation(api.taskEvents.addComment, { taskId, body: "  " })).rejects.toThrow(/empty/);
    const [statusEvent] = await asMe.query(api.taskEvents.list, { taskId });
    await expect(asMe.mutation(api.taskEvents.removeComment, { eventId: statusEvent._id })).rejects.toThrow(
      /only a comment/i,
    );

    await asMe.mutation(api.taskEvents.removeComment, { eventId: comment });
    expect(await events(asMe, taskId)).toEqual([["todo", "done", undefined]]);
  });

  it("refuses another 소유자's 태스크 and comments", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedTask(t, them);
    const theirComment = await t.run(async (ctx) =>
      ctx.db.insert("taskEvents", { userId: them, taskId: theirs, kind: "comment", body: "비밀" }),
    );

    await expect(asMe.query(api.taskEvents.list, { taskId: theirs })).rejects.toThrow(/not found or not owned/i);
    await expect(asMe.mutation(api.taskEvents.addComment, { taskId: theirs, body: "끼어들기" })).rejects.toThrow(
      /not found or not owned/i,
    );
    await expect(asMe.mutation(api.taskEvents.removeComment, { eventId: theirComment })).rejects.toThrow(
      /not found or not owned/i,
    );
  });
});

describe("프로젝트 and 번호", () => {
  it("numbers 태스크 per 프로젝트 and never reuses a number", async () => {
    const { t, asMe } = await twoOwners();
    const zk = await asMe.mutation(api.projects.create, { name: "zk-note" });
    const other = await asMe.mutation(api.projects.create, { name: "other" });
    const a = await asMe.mutation(api.tasks.create, { title: "A", projectId: zk });
    const b = await asMe.mutation(api.tasks.create, { title: "B", projectId: zk });
    const c = await asMe.mutation(api.tasks.create, { title: "C" });

    expect((await read(t, a))?.number).toBe(1);
    expect((await read(t, b))?.number).toBe(2);
    expect((await read(t, c))?.number).toBeUndefined();

    await asMe.mutation(api.tasks.setProject, { taskId: a, projectId: other });
    expect(await read(t, a)).toMatchObject({ projectId: other, number: 1 });

    await asMe.mutation(api.tasks.setProject, { taskId: a, projectId: zk });
    expect((await read(t, a))?.number).toBe(3);

    await asMe.mutation(api.tasks.setProject, { taskId: a, projectId: zk });
    expect((await read(t, a))?.number).toBe(3);

    await asMe.mutation(api.tasks.setProject, { taskId: a, projectId: null });
    const left = await read(t, a);
    expect(left?.projectId).toBeUndefined();
    expect(left?.number).toBeUndefined();

    await asMe.mutation(api.tasks.setProject, { taskId: c, projectId: zk });
    expect((await read(t, c))?.number).toBe(4);
  });

  it("names 프로젝트 uniquely and lists them by name", async () => {
    const { asMe } = await twoOwners();
    await asMe.mutation(api.projects.create, { name: " zk-note " });
    await asMe.mutation(api.projects.create, { name: "blog" });

    await expect(asMe.mutation(api.projects.create, { name: "zk-note" })).rejects.toThrow(/already exists/);
    await expect(asMe.mutation(api.projects.create, { name: " " })).rejects.toThrow(/empty/);

    expect((await asMe.query(api.projects.list, {})).map((p) => p.name)).toEqual(["blog", "zk-note"]);
  });

  it("refuses another 소유자's 프로젝트", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await t.run(async (ctx) =>
      ctx.db.insert("projects", { userId: them, name: "남의 프로젝트", nextNumber: 7 }),
    );
    const mine = await asMe.mutation(api.tasks.create, { title: "내 태스크" });

    await expect(asMe.mutation(api.tasks.create, { title: "X", projectId: theirs })).rejects.toThrow(
      /not found or not owned/i,
    );
    await expect(asMe.mutation(api.tasks.setProject, { taskId: mine, projectId: theirs })).rejects.toThrow(
      /not found or not owned/i,
    );
    expect(await asMe.query(api.projects.list, {})).toEqual([]);
    expect((await t.run(async (ctx) => ctx.db.get(theirs)))?.nextNumber).toBe(7);
  });
});

describe("선행 작업", () => {
  it("adds and removes blockers, refusing itself, repeats, another 소유자's, and past the cap", async () => {
    const { t, asMe, them } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "배포" });
    const first = await asMe.mutation(api.tasks.create, { title: "테스트" });
    const theirs = await seedTask(t, them);

    await asMe.mutation(api.tasks.addBlocker, { taskId, blockerId: first });
    await expect(asMe.mutation(api.tasks.addBlocker, { taskId, blockerId: first })).rejects.toThrow(/already/i);
    await expect(asMe.mutation(api.tasks.addBlocker, { taskId, blockerId: taskId })).rejects.toThrow(/itself/);
    await expect(asMe.mutation(api.tasks.addBlocker, { taskId, blockerId: theirs })).rejects.toThrow(
      /not found or not owned/i,
    );
    await expect(asMe.mutation(api.tasks.addBlocker, { taskId: theirs, blockerId: first })).rejects.toThrow(
      /not found or not owned/i,
    );
    expect((await read(t, taskId))?.blockedBy).toEqual([first]);

    await asMe.mutation(api.tasks.removeBlocker, { taskId, blockerId: first });
    await asMe.mutation(api.tasks.removeBlocker, { taskId, blockerId: first });
    expect((await read(t, taskId))?.blockedBy).toEqual([]);

    for (let i = 0; i < TASK_REF_LIMIT; i++) {
      const blockerId = await asMe.mutation(api.tasks.create, { title: `${i}` });
      await asMe.mutation(api.tasks.addBlocker, { taskId, blockerId });
    }
    await expect(asMe.mutation(api.tasks.addBlocker, { taskId, blockerId: first })).rejects.toThrow(/at most/i);
  });

  it("shows blockers on the 태스크's page, marking one in the 휴지통 and leaving out one purged", async () => {
    const { asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "배포" });
    const [open, trashed, purged] = await Promise.all(
      ["열린", "지운", "없앤"].map((title) => asMe.mutation(api.tasks.create, { title })),
    );
    for (const blockerId of [open, trashed, purged]) {
      await asMe.mutation(api.tasks.addBlocker, { taskId, blockerId });
    }
    await asMe.mutation(api.tasks.trash, { taskId: trashed });
    await asMe.mutation(api.tasks.remove, { taskId: purged });

    const page = await asMe.query(api.tasks.get, { taskId });
    expect(page?.blockers.map((b) => [b.title, b.deleted])).toEqual([
      ["열린", false],
      ["지운", true],
    ]);
  });
});

describe("상위 태스크", () => {
  it("sets and clears a parent, refusing itself, a cycle and another 소유자's", async () => {
    const { t, asMe, them } = await twoOwners();
    const a = await asMe.mutation(api.tasks.create, { title: "A" });
    const b = await asMe.mutation(api.tasks.create, { title: "B", parentId: a });
    const c = await asMe.mutation(api.tasks.create, { title: "C" });
    const theirs = await seedTask(t, them);

    await asMe.mutation(api.tasks.update, { taskId: c, parentId: b });
    expect((await read(t, c))?.parentId).toBe(b);

    await expect(asMe.mutation(api.tasks.update, { taskId: a, parentId: a })).rejects.toThrow(/ancestor/);
    await expect(asMe.mutation(api.tasks.update, { taskId: a, parentId: c })).rejects.toThrow(/ancestor/);
    await expect(asMe.mutation(api.tasks.update, { taskId: a, parentId: theirs })).rejects.toThrow(
      /not found or not owned/i,
    );
    await expect(asMe.mutation(api.tasks.create, { title: "D", parentId: theirs })).rejects.toThrow(
      /not found or not owned/i,
    );

    await asMe.mutation(api.tasks.update, { taskId: c, parentId: null });
    expect((await read(t, c))?.parentId).toBeUndefined();
  });

  it("shows a 태스크's parent and its children not in the 휴지통", async () => {
    const { asMe } = await twoOwners();
    const zk = await asMe.mutation(api.projects.create, { name: "zk-note" });
    const parent = await asMe.mutation(api.tasks.create, { title: "부모", projectId: zk, kind: "feature" });
    const kept = await asMe.mutation(api.tasks.create, { title: "남은 자식", parentId: parent, status: "done" });
    const gone = await asMe.mutation(api.tasks.create, { title: "지운 자식", parentId: parent });
    await asMe.mutation(api.tasks.trash, { taskId: gone });

    const page = await asMe.query(api.tasks.get, { taskId: parent });
    expect(page?.task).toMatchObject({ title: "부모", kind: "feature", number: 1 });
    expect(page?.project).toEqual({ _id: zk, name: "zk-note" });
    expect(page?.children).toEqual([{ _id: kept, title: "남은 자식", number: undefined, status: "done", deleted: false }]);
    expect((await asMe.query(api.tasks.get, { taskId: kept }))?.parent).toEqual({
      _id: parent,
      title: "부모",
      number: 1,
      status: "todo",
      deleted: false,
    });
  });

  it("makes this 태스크 the parent of each checkbox its saved detail holds, keeping parents already set", async () => {
    const { t, asMe } = await twoOwners();
    const [parent, child, other, owned] = await Promise.all(
      ["부모", "완료 조건", "다른 부모", "이미 자식"].map((title) => asMe.mutation(api.tasks.create, { title })),
    );
    await asMe.mutation(api.tasks.update, { taskId: owned, parentId: other });

    await asMe.mutation(api.tasks.update, { taskId: parent, detail: detailWith(child, owned, parent) });

    expect((await read(t, child))?.parentId).toBe(parent);
    expect((await read(t, owned))?.parentId).toBe(other);
    expect((await read(t, parent))?.parentId).toBeUndefined();

    await asMe.mutation(api.tasks.update, { taskId: parent, detail: detailWith() });
    expect((await read(t, child))?.parentId).toBe(parent);
  });

  it("adopts no checkbox 태스크 in the 휴지통, and none into a parent in the 휴지통", async () => {
    const { t, asMe } = await twoOwners();
    const [parent, trashedChild, trashedParent, child] = await Promise.all(
      ["부모", "지운 자식", "지운 부모", "자식"].map((title) => asMe.mutation(api.tasks.create, { title })),
    );
    await asMe.mutation(api.tasks.trash, { taskId: trashedChild });
    await asMe.mutation(api.tasks.trash, { taskId: trashedParent });

    await asMe.mutation(api.tasks.update, { taskId: parent, detail: detailWith(trashedChild) });
    await asMe.mutation(api.tasks.update, { taskId: trashedParent, detail: detailWith(child) });

    expect((await read(t, trashedChild))?.parentId).toBeUndefined();
    expect((await read(t, child))?.parentId).toBeUndefined();
  });

  it("answers null for another 소유자's 태스크, or an id that is not one", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await seedTask(t, them);

    expect(await asMe.query(api.tasks.get, { taskId: theirs })).toBeNull();
    expect(await asMe.query(api.tasks.get, { taskId: "not-an-id" })).toBeNull();
  });
});

describe("tasks.update", () => {
  it("sets and clears 종류, and replaces links", async () => {
    const { t, asMe } = await twoOwners();
    const taskId = await asMe.mutation(api.tasks.create, { title: "태스크" });

    await asMe.mutation(api.tasks.update, {
      taskId,
      kind: "bug",
      links: [
        { url: " https://github.com/zero-koo/zk-note/pull/75 ", title: " PR " },
        { url: "http://localhost:3000/tasks" },
      ],
    });
    expect(await read(t, taskId)).toMatchObject({
      kind: "bug",
      links: [
        { url: "https://github.com/zero-koo/zk-note/pull/75", title: "PR" },
        { url: "http://localhost:3000/tasks" },
      ],
    });

    await asMe.mutation(api.tasks.update, { taskId, kind: null, links: [] });
    const cleared = await read(t, taskId);
    expect(cleared?.kind).toBeUndefined();
    expect(cleared?.links).toEqual([]);

    for (const url of [" ", "main", "javascript:alert(1)", "file:///etc/passwd", "ftp://example.com"]) {
      await expect(asMe.mutation(api.tasks.update, { taskId, links: [{ url }] })).rejects.toThrow(/http/);
    }
    await expect(
      asMe.mutation(api.tasks.update, {
        taskId,
        links: Array.from({ length: TASK_REF_LIMIT + 1 }, (_, i) => ({ url: `https://example.com/${i}` })),
      }),
    ).rejects.toThrow(/at most/i);
  });
});

describe("deleting a 태스크 for good", () => {
  it("deletes its timeline and leaves its children without a parent", async () => {
    vi.useFakeTimers();
    const { t, asMe } = await twoOwners();
    const parent = await asMe.mutation(api.tasks.create, { title: "부모" });
    const child = await asMe.mutation(api.tasks.create, { title: "자식", parentId: parent });
    await asMe.mutation(api.tasks.updateStatus, { taskId: parent, status: "done" });
    await asMe.mutation(api.taskEvents.addComment, { taskId: parent, body: "메모" });
    await asMe.mutation(api.tasks.trash, { taskId: parent });

    vi.setSystemTime(Date.now() + 31 * 24 * 60 * 60 * 1000);
    await t.mutation(internal.crons.purgeTrash, {});

    expect(await read(t, parent)).toBeNull();
    expect((await read(t, child))?.parentId).toBeUndefined();
    expect(await t.run(async (ctx) => ctx.db.query("taskEvents").collect())).toEqual([]);
  });
});

describe("backfillTaskParents", () => {
  it("gives each checkbox in a detail its 태스크 as parent, once, keeping parents already set", async () => {
    const { t, asMe, them } = await twoOwners();
    const [parent, child, adopted, keeper, kept, looped] = await Promise.all(
      ["부모", "자식", "이미 자식", "다른 부모", "그대로", "고리"].map((title) =>
        asMe.mutation(api.tasks.create, { title }),
      ),
    );
    const theirs = await seedTask(t, them);
    await t.run(async (ctx) => {
      await ctx.db.patch(adopted, { parentId: keeper });
      await ctx.db.patch(parent, { detail: detailWith(child, adopted, parent, theirs, "not-an-id") });
      // Two details holding each other: only one can be the other's parent.
      await ctx.db.patch(kept, { detail: detailWith(looped) });
      await ctx.db.patch(looped, { detail: detailWith(kept) });
      await ctx.db.patch(keeper, { detail: "- [ ] 마크다운으로 남은 상세" });
    });

    await t.mutation(internal.backfillTaskParents.run, {});
    const first = await t.run(async (ctx) => ctx.db.query("tasks").collect());
    await t.mutation(internal.backfillTaskParents.run, {});

    const parentOf = async (id: Id<"tasks">) => (await read(t, id))?.parentId;
    expect(await parentOf(child)).toBe(parent);
    expect(await parentOf(adopted)).toBe(keeper);
    expect(await parentOf(parent)).toBeUndefined();
    expect(await parentOf(theirs)).toBeUndefined();
    expect([await parentOf(kept), await parentOf(looped)].filter(Boolean)).toHaveLength(1);
    expect(await t.run(async (ctx) => ctx.db.query("tasks").collect())).toEqual(first);
  });
});
