/// <reference types="vite/client" />
/**
 * What `tasks.list` answers once a 소유자 has more 태스크 than one list reads
 * (zk-note#39): every open one, however old, and the latest closed ones.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { twoOwners } from "./fixtures.test";
import { LIST_LIMIT, OPEN_TASK_LIMIT } from "./limits";

type Setup = Awaited<ReturnType<typeof twoOwners>>;
type Fields = Partial<Omit<Doc<"tasks">, "_id" | "_creationTime">>;

const add = async ({ t, me }: Setup, tasks: Fields[]): Promise<Id<"tasks">[]> =>
  await t.run(async (ctx) => {
    const ids = [];
    for (const fields of tasks) {
      ids.push(
        await ctx.db.insert("tasks", { userId: me, title: "", status: "todo", tags: [], sortOrder: 0, updatedAt: 0, ...fields }),
      );
    }
    return ids;
  });

const times = (count: number, fields: (i: number) => Fields) => Array.from({ length: count }, (_, i) => fields(i));

const titles = async ({ asMe }: Setup) => (await asMe.query(api.tasks.list, {})).map((task) => task.title);

describe("tasks.list past LIST_LIMIT", () => {
  it("has every open 태스크 when newer closed ones alone fill the list", async () => {
    const setup = await twoOwners();
    await add(setup, [
      { title: "초안", status: "draft" },
      { title: "할 일" },
      { title: "진행 중", status: "in_progress" },
      { title: "리뷰 중", status: "in_review" },
    ]);
    await add(setup, times(LIST_LIMIT + 5, (i) => ({ title: `닫힘 ${i}`, status: "done", closedAt: i + 1 })));

    expect((await titles(setup)).slice(-4)).toEqual(["리뷰 중", "진행 중", "할 일", "초안"]);
  });

  it("keeps the closed 태스크 closed last, whenever they were made", async () => {
    const setup = await twoOwners();
    await add(setup, [
      { title: "오래전에 만들어 방금 닫음", status: "done", closedAt: 10_000 },
      { title: "닫은 때를 모름", status: "done" },
      { title: "안 하기로 함", status: "canceled", closedAt: 1 },
    ]);
    await add(setup, times(LIST_LIMIT, (i) => ({ title: `닫힘 ${i}`, status: "done", closedAt: i + 1 })));

    const listed = await titles(setup);
    expect(listed).toHaveLength(LIST_LIMIT + 1);
    expect(listed).toContain("오래전에 만들어 방금 닫음");
    expect(listed).toContain("안 하기로 함");
    expect(listed).not.toContain("닫은 때를 모름");
    expect(listed).not.toContain("닫힘 0");
  });

  it("has the closed 하위 태스크 of an open 태스크, however long ago they closed", async () => {
    const setup = await twoOwners();
    const [parentId] = await add(setup, [{ title: "상위" }]);
    await add(setup, [
      { title: "닫힌 하위", status: "done", closedAt: 1, parentId },
      { title: "버린 하위", status: "done", closedAt: 1, parentId, deletedAt: 1 },
    ]);
    await add(setup, times(LIST_LIMIT, (i) => ({ title: `닫힘 ${i}`, status: "done", closedAt: i + 2 })));

    const listed = await titles(setup);
    expect(listed.filter((title) => title === "닫힌 하위")).toHaveLength(1);
    expect(listed).not.toContain("버린 하위");
  });

  it("stops at OPEN_TASK_LIMIT, 진행 중 before 초안", async () => {
    const setup = await twoOwners();
    await add(setup, [{ title: "진행 중", status: "in_progress" }]);
    await add(setup, times(OPEN_TASK_LIMIT, () => ({ title: "초안", status: "draft" })));

    const listed = await titles(setup);
    expect(listed).toHaveLength(OPEN_TASK_LIMIT);
    expect(listed).toContain("진행 중");
  });
});

describe("other reads past their old caps", () => {
  it("projects.get has an old open 태스크 behind PROJECT_TASK_LIMIT closed ones, and says it is cut", async () => {
    const setup = await twoOwners();
    const projectId = await setup.asMe.mutation(api.projects.create, { name: "zk-note" });
    const get = async () => (await setup.asMe.query(api.projects.get, { projectId }))!;
    await add(setup, [{ title: "오래된 할 일", projectId, number: 1 }]);
    expect((await get()).cut).toBe(false);
    await add(setup, times(OPEN_TASK_LIMIT, (i) => ({ title: "닫힘", status: "done", projectId, number: i + 2 })));

    const { rows, cut } = await get();
    expect(rows[0].task.title).toBe("오래된 할 일");
    expect(rows).toHaveLength(OPEN_TASK_LIMIT);
    expect(cut).toBe(true);
  });

  it("calendar.range has the last days of a month with more than LIST_LIMIT due", async () => {
    const setup = await twoOwners();
    await add(setup, times(LIST_LIMIT, () => ({ status: "done", dueDate: "2026-12-01" })));
    await add(setup, [{ title: "월말", dueDate: "2026-12-31" }]);

    const { tasks } = await setup.asMe.query(api.calendar.range, { from: "2026-12-01", to: "2026-12-31" });
    expect(tasks.at(-1)?.title).toBe("월말");
  });

  it("notes.linkTargets names the 노트 of every 태스크 listed", async () => {
    const { t, me, asMe } = await twoOwners();
    const noteIds = await t.run(async (ctx) => {
      const ids = [];
      for (let i = 0; i < LIST_LIMIT + 5; i++) {
        ids.push(
          await ctx.db.insert("notes", { userId: me, title: `노트 ${i}`, tags: [], linkedNoteIds: [], isDailyNote: false, updatedAt: 0 }),
        );
      }
      return ids;
    });

    expect((await asMe.query(api.notes.linkTargets, { noteIds })).at(-1)?.title).toBe(`노트 ${LIST_LIMIT + 4}`);
  });
});
