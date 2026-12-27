/**
 * Managing 프로젝트 (ADR-0022): what the list and a 프로젝트's page read,
 * renaming, 보관, and deleting one that still holds 태스크. And the rule that
 * a 하위 태스크 without a 프로젝트 follows its 상위's (ADR-0018).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { twoOwners } from "./fixtures.test.ts";
import { PROJECT_TASK_LIMIT } from "./limits.ts";
import { isClosed, type Status } from "./taskStatus.ts";

type Setup = Awaited<ReturnType<typeof twoOwners>>;

const NOW = Date.UTC(2026, 11, 22);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const read = async (t: Setup["t"], id: Id<"tasks">) => {
  const task = await t.run((ctx) => ctx.db.get(id));
  if (task === null) {
    throw new Error("gone");
  }
  return task;
};

/** A 프로젝트 with two 티켓, the first with a 하위 태스크 that follows it, and one below that. */
async function withTickets() {
  const setup = await twoOwners();
  const { asMe } = setup;
  const zk = await asMe.mutation(api.projects.create, { name: "zk-note" });
  const first = await asMe.mutation(api.tasks.create, { title: "첫 티켓", projectId: zk });
  const second = await asMe.mutation(api.tasks.create, { title: "둘째 티켓", projectId: zk });
  const child = await asMe.mutation(api.tasks.create, { title: "하위", parentId: first });
  const nested = await asMe.mutation(api.tasks.create, { title: "그 아래", parentId: child });
  return { ...setup, zk, first, second, child, nested };
}

describe("projects.overview", () => {
  it("counts open 티켓 by status, leaving out closed ones and the 휴지통", async () => {
    const { asMe, zk, first } = await withTickets();
    await asMe.mutation(api.tasks.updateStatus, { taskId: first, status: "in_review" });
    await asMe.mutation(api.tasks.create, { title: "끝남", projectId: zk, status: "done" });
    const gone = await asMe.mutation(api.tasks.create, { title: "버림", projectId: zk });
    await asMe.mutation(api.tasks.trash, { taskId: gone });

    const [project] = await asMe.query(api.projects.overview, {});
    expect(project).toMatchObject({ name: "zk-note", archived: false });
    expect(project.open).toEqual([
      { status: "draft", count: 0 },
      { status: "todo", count: 3 },
      { status: "in_progress", count: 0 },
      { status: "in_review", count: 1 },
    ]);
  });

  it("counts the 하위 태스크 that follow, as the 태스크 list and the 프로젝트's page do", async () => {
    const { asMe, zk, first, child } = await withTickets();
    const counts = async () => {
      const isOpen = (task: { status: Status }) => !isClosed(task.status);
      const [project] = await asMe.query(api.projects.overview, {});
      const listed = await asMe.query(api.tasks.list, {});
      const page = await asMe.query(api.projects.get, { projectId: zk });
      return {
        overview: project.open.reduce((sum, { count }) => sum + count, 0),
        list: listed.filter((task) => isOpen(task) && (task.projectId ?? task.followedProjectId) === zk).length,
        page: page?.rows.filter(({ task }) => isOpen(task)).length,
      };
    };
    expect(await counts()).toEqual({ overview: 4, list: 4, page: 4 });

    await asMe.mutation(api.tasks.updateStatus, { taskId: child, status: "done" });
    expect(await counts()).toEqual({ overview: 3, list: 3, page: 3 });

    await asMe.mutation(api.tasks.trash, { taskId: first });
    expect(await counts()).toEqual({ overview: 2, list: 2, page: 2 });
  });

  it("puts the most recently active first, a comment counting as activity", async () => {
    const { asMe, first } = await withTickets();
    vi.setSystemTime(NOW + 1000);
    await asMe.mutation(api.projects.create, { name: "blog" });
    const names = async () => (await asMe.query(api.projects.overview, {})).map((p) => p.name);
    expect(await names()).toEqual(["blog", "zk-note"]);

    vi.setSystemTime(NOW + 2000);
    await asMe.mutation(api.taskEvents.addComment, { taskId: first, body: "확인함" });
    expect(await names()).toEqual(["zk-note", "blog"]);
    expect((await asMe.query(api.projects.overview, {}))[0].activeAt).toBe(NOW + 2000);
  });

  it("shows nothing of another 소유자's", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await t.run((ctx) => ctx.db.insert("projects", { userId: them, name: "남의 것", nextNumber: 1 }));
    expect(await asMe.query(api.projects.overview, {})).toEqual([]);
    expect(await asMe.query(api.projects.get, { projectId: theirs })).toBeNull();
    expect(await asMe.query(api.projects.contents, { projectId: theirs })).toBeNull();
    for (const change of [
      asMe.mutation(api.projects.rename, { projectId: theirs, name: "내 것" }),
      asMe.mutation(api.projects.setArchived, { projectId: theirs, archived: true }),
      asMe.mutation(api.projects.setColor, { projectId: theirs, color: "red" }),
      asMe.mutation(api.projects.remove, { projectId: theirs }),
    ]) {
      await expect(change).rejects.toThrow(/not owned/u);
    }
  });
});

describe("projects.get", () => {
  it("lists the 티켓 in 번호 order with 막힘 and 하위 진행, then the 하위 태스크 that follow them", async () => {
    const { asMe, zk, first, second, child } = await withTickets();
    await asMe.mutation(api.tasks.addBlocker, { taskId: second, blockerId: first });
    await asMe.mutation(api.tasks.updateStatus, { taskId: child, status: "done" });

    const rows = async () => (await asMe.query(api.projects.get, { projectId: zk }))?.rows;
    expect((await rows())?.map((r) => [r.task.number, r.blocked, r.progress])).toEqual([
      [1, false, { closed: 1, total: 1 }],
      [2, true, null],
      [undefined, false, { closed: 0, total: 1 }],
      [undefined, false, null],
    ]);

    await asMe.mutation(api.tasks.updateStatus, { taskId: first, status: "done" });
    expect((await rows())?.[1].blocked).toBe(false);
  });

  it("keeps the 하위 태스크 that follow a 티켓 in the 휴지통, as the 태스크 list does", async () => {
    const { asMe, zk, first, second, child, nested } = await withTickets();
    await asMe.mutation(api.tasks.trash, { taskId: first });
    const listed = (await asMe.query(api.tasks.list, {})).filter((task) => (task.projectId ?? task.followedProjectId) === zk);
    const shown = (await asMe.query(api.projects.get, { projectId: zk }))?.rows.map((r) => r.task._id);
    expect(shown).toEqual([second, child, nested]);
    expect(listed.map((task) => task._id).sort()).toEqual([...shown!].sort());
  });
});

describe("projects.setColor", () => {
  it("gives a color, changes it, and takes it away", async () => {
    const { asMe, zk } = await withTickets();
    const color = async () => (await asMe.query(api.projects.list, {}))[0].color;
    expect(await color()).toBeUndefined();
    for (const next of ["teal", "red"] as const) {
      await asMe.mutation(api.projects.setColor, { projectId: zk, color: next });
      expect(await color()).toBe(next);
    }
    await asMe.mutation(api.projects.setColor, { projectId: zk, color: null });
    expect(await color()).toBeUndefined();
  });
});

describe("projects.rename", () => {
  it("keeps every 번호 and refuses a name that is taken, by a 보관 one too", async () => {
    const { t, asMe, zk, second } = await withTickets();
    const blog = await asMe.mutation(api.projects.create, { name: "blog" });
    await asMe.mutation(api.projects.setArchived, { projectId: blog, archived: true });

    await asMe.mutation(api.projects.rename, { projectId: zk, name: " 제로노트 " });
    expect((await asMe.query(api.projects.get, { projectId: zk }))?.project.name).toBe("제로노트");
    expect((await read(t, second)).number).toBe(2);

    await expect(asMe.mutation(api.projects.rename, { projectId: zk, name: "blog" })).rejects.toThrow(/already exists/u);
    await expect(asMe.mutation(api.projects.rename, { projectId: zk, name: " " })).rejects.toThrow(/empty/u);
    await asMe.mutation(api.projects.rename, { projectId: zk, name: "제로노트" });
  });
});

describe("projects.setArchived", () => {
  it("takes no new 태스크 while in 보관, keeps what it holds, and comes back", async () => {
    const { t, asMe, zk, first } = await withTickets();
    const loose = await asMe.mutation(api.tasks.create, { title: "밖" });
    await asMe.mutation(api.projects.setArchived, { projectId: zk, archived: true });

    await expect(asMe.mutation(api.tasks.create, { title: "X", projectId: zk })).rejects.toThrow(/archived/u);
    await expect(asMe.mutation(api.tasks.setProject, { taskId: loose, projectId: zk })).rejects.toThrow(/archived/u);
    expect(await read(t, first)).toMatchObject({ projectId: zk, number: 1 });

    await asMe.mutation(api.projects.setArchived, { projectId: zk, archived: false });
    await asMe.mutation(api.tasks.setProject, { taskId: loose, projectId: zk });
    expect((await read(t, loose)).number).toBe(3);
  });
});

describe("projects.remove", () => {
  it("refuses while 태스크 remain and no placement is given", async () => {
    const { asMe, zk } = await withTickets();
    expect(await asMe.query(api.projects.contents, { projectId: zk })).toEqual({
      tasks: 2,
      followers: 2,
      stranded: 0,
      notes: 0,
      tooMany: false,
    });
    await expect(asMe.mutation(api.projects.remove, { projectId: zk })).rejects.toThrow(/still has tasks/u);
    expect(await asMe.query(api.projects.list, {})).toHaveLength(1);
  });

  it("moves them to another 프로젝트 in their old order, numbered after what it has", async () => {
    const { t, asMe, zk, first, second, child } = await withTickets();
    const blog = await asMe.mutation(api.projects.create, { name: "blog" });
    await asMe.mutation(api.tasks.create, { title: "글", projectId: blog });

    await asMe.mutation(api.projects.remove, { projectId: zk, placement: { to: "project", projectId: blog } });
    expect(await read(t, first)).toMatchObject({ projectId: blog, number: 2 });
    expect(await read(t, second)).toMatchObject({ projectId: blog, number: 3 });
    expect((await read(t, child)).projectId).toBeUndefined();
    expect((await asMe.query(api.tasks.get, { taskId: child }))?.followedProject?.name).toBe("blog");
    expect((await asMe.query(api.projects.list, {})).map((p) => [p.name, p.nextNumber])).toEqual([["blog", 4]]);
  });

  it("leaves them in no 프로젝트", async () => {
    const { t, asMe, zk, first } = await withTickets();
    await asMe.mutation(api.projects.remove, { projectId: zk, placement: { to: "none" } });
    const task = await read(t, first);
    expect([task.projectId, task.number, task.deletedAt]).toEqual([undefined, undefined, undefined]);
  });

  it("sends them to the 휴지통 with the 하위 태스크 that follow them, not one with a 프로젝트 of its own", async () => {
    const { t, asMe, zk, first, child, nested } = await withTickets();
    const blog = await asMe.mutation(api.projects.create, { name: "blog" });
    const elsewhere = await asMe.mutation(api.tasks.create, { title: "따로", parentId: first, projectId: blog });

    await asMe.mutation(api.projects.remove, { projectId: zk, placement: { to: "trash" } });
    for (const id of [first, child, nested]) {
      expect((await read(t, id)).deletedAt).toBe(NOW);
    }
    expect(await read(t, elsewhere)).toMatchObject({ projectId: blog, number: 1 });
    expect((await read(t, elsewhere)).deletedAt).toBeUndefined();

    await asMe.mutation(api.tasks.restore, { taskId: first });
    expect((await asMe.query(api.tasks.get, { taskId: first }))?.project).toBeNull();
  });

  it("goes without a placement when only the 휴지통 holds its 태스크, which lose their 번호", async () => {
    const { t, asMe } = await twoOwners();
    const zk = await asMe.mutation(api.projects.create, { name: "zk-note" });
    const task = await asMe.mutation(api.tasks.create, { title: "버림", projectId: zk });
    await asMe.mutation(api.tasks.trash, { taskId: task });

    await asMe.mutation(api.projects.remove, { projectId: zk });
    expect((await read(t, task)).number).toBeUndefined();
    expect((await read(t, task)).projectId).toBeUndefined();
  });

  it("sends 하위 태스크 whose 티켓 is already in the 휴지통 after it, wherever the rest go", async () => {
    const { t, asMe, zk, first, second, child, nested } = await withTickets();
    await asMe.mutation(api.tasks.trash, { taskId: first });
    expect(await asMe.query(api.projects.contents, { projectId: zk })).toMatchObject({ tasks: 1, followers: 0, stranded: 2 });

    await asMe.mutation(api.projects.remove, { projectId: zk, placement: { to: "none" } });
    for (const id of [child, nested]) {
      expect((await read(t, id)).deletedAt).toBe(NOW);
    }
    expect((await read(t, second)).deletedAt).toBeUndefined();
  });

  it("reaches a 하위 태스크 below one in the 휴지통", async () => {
    const { t, asMe, zk, child, nested } = await withTickets();
    await asMe.mutation(api.tasks.trash, { taskId: child });
    await asMe.mutation(api.projects.remove, { projectId: zk, placement: { to: "trash" } });
    expect((await read(t, nested)).deletedAt).toBe(NOW);
  });

  it("refuses a target that is itself, in 보관, or another 소유자's, changing nothing", async () => {
    const { t, asMe, them, zk, first } = await withTickets();
    const old = await asMe.mutation(api.projects.create, { name: "old" });
    await asMe.mutation(api.projects.setArchived, { projectId: old, archived: true });
    const theirs = await t.run((ctx) => ctx.db.insert("projects", { userId: them, name: "남의 것", nextNumber: 1 }));

    for (const projectId of [zk, old, theirs]) {
      await expect(
        asMe.mutation(api.projects.remove, { projectId: zk, placement: { to: "project", projectId } }),
      ).rejects.toThrow();
    }
    expect(await read(t, first)).toMatchObject({ projectId: zk, number: 1 });
  });

  it("refuses past the limit rather than half-doing it", async () => {
    const { t, asMe, me } = await twoOwners();
    const zk = await asMe.mutation(api.projects.create, { name: "zk-note" });
    await t.run(async (ctx) => {
      for (let number = 1; number <= PROJECT_TASK_LIMIT + 1; number++) {
        await ctx.db.insert("tasks", {
          userId: me,
          title: `${number}`,
          status: "todo",
          tags: [],
          sortOrder: number,
          updatedAt: 0,
          projectId: zk,
          number,
        });
      }
    });
    await expect(asMe.mutation(api.projects.remove, { projectId: zk, placement: { to: "none" } })).rejects.toThrow(
      /At most/u,
    );
    expect((await asMe.query(api.projects.contents, { projectId: zk }))?.tooMany).toBe(true);
    expect(await asMe.query(api.projects.list, {})).toHaveLength(1);
  });
});

describe("a 하위 태스크 without a 프로젝트 follows its 상위's", () => {
  const followed = async (asMe: Setup["asMe"], id: Id<"tasks">) =>
    (await asMe.query(api.tasks.list, {})).find((task) => task._id === id)?.followedProjectId;

  it("at any depth, taking no 번호, and along when the 상위 moves or leaves", async () => {
    const { t, asMe, zk, first, child, nested } = await withTickets();
    expect(await followed(asMe, child)).toBe(zk);
    expect(await followed(asMe, nested)).toBe(zk);
    expect((await read(t, child)).number).toBeUndefined();

    const blog = await asMe.mutation(api.projects.create, { name: "blog" });
    await asMe.mutation(api.tasks.setProject, { taskId: first, projectId: blog });
    expect(await followed(asMe, nested)).toBe(blog);

    await asMe.mutation(api.tasks.setProject, { taskId: first, projectId: null });
    expect(await followed(asMe, child)).toBeUndefined();
  });

  it("but not once it has its own", async () => {
    const { asMe, child, nested } = await withTickets();
    const blog = await asMe.mutation(api.projects.create, { name: "blog" });
    await asMe.mutation(api.tasks.setProject, { taskId: child, projectId: blog });
    expect(await followed(asMe, child)).toBeUndefined();
    expect(await followed(asMe, nested)).toBe(blog);
  });
});

describe("a 프로젝트 with as many 태스크 as can be placed at once", () => {
  it.each(["none", "trash", "project"] as const)("is removed within what one transaction may read: %s", async (to) => {
    const { t, asMe, me } = await twoOwners({ transactionLimits: true });
    const projectId = await asMe.mutation(api.projects.create, { name: "큰 것" });
    const other = await asMe.mutation(api.projects.create, { name: "받을 것" });
    for (let made = 0; made < PROJECT_TASK_LIMIT; made += 100) {
      await t.run(async (ctx) => {
        for (let i = 0; i < 100; i++) {
          const task = { userId: me, title: "일", status: "todo" as const, tags: [], sortOrder: 0, updatedAt: 0 };
          await ctx.db.insert("tasks", { ...task, projectId, number: made + i + 1 });
        }
      });
    }

    await asMe.mutation(api.projects.remove, { projectId, placement: to === "project" ? { to, projectId: other } : { to } });

    expect(await asMe.query(api.projects.list, {})).toHaveLength(1);
  });
});
