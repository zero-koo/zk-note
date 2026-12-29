/// <reference types="vite/client" />
/**
 * The 태스크 list an app keeps up from what changed (`src/lib/synced-tasks.ts`)
 * against what `tasks.list` answers, after edits of every kind picked at
 * random (ADR-0059). The limits are small here, so that the closed 태스크 a
 * list leaves out, and changes that come cut short, are among them.
 */
import type { FunctionReference } from "convex/server";
import { getFunctionName } from "convex/server";
import { convexToJson, jsonToConvex } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Base, type BaseStore, createSyncedTasks, REREAD_MS } from "../src/lib/synced-tasks.ts";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { twoOwners } from "./fixtures.test.ts";
import { TRASH_RETENTION_MS } from "./limits.ts";
import { STATUSES, type Status } from "./taskStatus.ts";
import { hashToken } from "./tokenHash.ts";
import { tracked } from "./trackedDb.ts";

const rereads = vi.hoisted(() => ({ limit: 0 }));
vi.mock("./limits.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./limits.ts")>()),
  LIST_LIMIT: 4,
  TASK_CHANGE_LIMIT: 5,
  get TASK_REREAD_LIMIT() {
    return rereads.limit;
  },
}));

const noop = () => undefined;

type Setup = Awaited<ReturnType<typeof twoOwners>>;
type TaskId = Id<"tasks">;

/** An app's Convex client over the test backend: what is subscribed to is asked again on `turn`, and told when it differs. */
function appClient({ asMe }: Setup) {
  interface Sub {
    query: FunctionReference<"query">;
    args: Record<string, unknown>;
    value: unknown;
    error?: unknown;
    json?: string;
    listener: () => void;
  }
  const subs = new Set<Sub>();
  const asked: string[] = [];
  let refused = false;
  const changes = new Map<string, (value: unknown) => unknown>();
  const pending = new Set<object>();
  let isHeld = false;
  const ask = async (query: FunctionReference<"query">, args: Record<string, unknown>) => {
    const name = getFunctionName(query);
    asked.push(name);
    if (refused && name.startsWith("taskChanges:")) {
      throw new Error(`Could not find public function for '${name}'`);
    }
    const mine = {};
    pending.add(mine);
    try {
      const value = await asMe.query(query, args as never);
      return await (changes.get(name)?.(value) ?? value);
    } finally {
      pending.delete(mine);
    }
  };
  /** Until every question is answered and what waits on the answers has run. */
  const idle = async () => {
    do {
      await new Promise((resolve) => setTimeout(resolve, 0));
    } while (pending.size > (isHeld ? 1 : 0));
  };
  return {
    asked,
    subscribed: () => [...subs].map(({ query }) => getFunctionName(query)),
    refuse: () => {
      refused = true;
    },
    /** The next answer to `name` is held, and `turn` does not wait for it, until the returned function is called. */
    holdNext(name: string) {
      let release = noop as () => void;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      changes.set(name, async (value) => {
        changes.delete(name);
        isHeld = true;
        await released;
        isHeld = false;
        return value;
      });
      return { isHolding: () => isHeld, release: () => release() };
    },
    /** What is answered to `name` from now on, in place of the server's answer. */
    answer: (name: string, change: (value: unknown) => unknown) => changes.set(name, change),
    /** Until nothing is left to tell. */
    async turn() {
      for (let isTold = true; isTold; ) {
        isTold = false;
        await idle();
        for (const sub of [...subs]) {
          let json: string;
          try {
            sub.value = await ask(sub.query, sub.args);
            json = JSON.stringify(convexToJson(sub.value as never));
          } catch (error) {
            sub.error = error;
            json = "error";
          }
          if (json !== sub.json && subs.has(sub)) {
            sub.json = json;
            sub.listener();
            isTold = true;
          }
        }
        await idle();
      }
    },
    client: {
      watchQuery: (query: FunctionReference<"query">, args: Record<string, unknown>) => {
        let sub: Sub | undefined;
        return {
          localQueryResult: () => {
            if (sub?.error !== undefined) {
              throw sub.error;
            }
            return sub?.value;
          },
          onUpdate: (listener: () => void) => {
            const mine: Sub = { query, args, value: undefined, listener };
            sub = mine;
            subs.add(mine);
            return () => subs.delete(mine);
          },
        };
      },
      query: ask,
    } as never,
  };
}

/** As the device keeps it: written out, and read back anew. */
function memoryStore(): BaseStore & { json: string | undefined } {
  const store = {
    json: undefined as string | undefined,
    ready: Promise.resolve(),
    get: () => (store.json === undefined ? undefined : (jsonToConvex(JSON.parse(store.json)) as unknown as Base)),
    put: (base: Base) => {
      store.json = JSON.stringify(convexToJson(base as never));
    },
    remove: () => {
      store.json = undefined;
    },
  };
  return store;
}

function openApp(setup: Setup, store = memoryStore(), now?: () => number) {
  const app = appClient(setup);
  const tasks = createSyncedTasks(app.client, store, now);
  const close = tasks.onUpdate(noop);
  return { ...app, store, tasks, close };
}
type App = ReturnType<typeof openApp>;

const listOf = async ({ asMe }: Setup) => JSON.parse(JSON.stringify(await asMe.query(api.tasks.list, {})));
const shownBy = ({ tasks }: App) => JSON.parse(JSON.stringify(tasks.localQueryResult() ?? null));

/** The same picks for the same seed. */
function dice(seed: number) {
  let state = seed;
  return {
    pick<T>(from: readonly T[]): T {
      state = (state * 48_271) % 2_147_483_647;
      return from[state % from.length];
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T00:00:00Z") });
  rereads.limit = 4;
});
afterEach(() => {
  vi.useRealTimers();
});

/** Every way a 태스크 is changed, as the app and the scheduler do it. */
function edits({ t, asMe }: Setup, { pick }: ReturnType<typeof dice>) {
  const all = async () => await t.run(async (ctx) => await ctx.db.query("tasks").collect());
  const projects = async () => await t.run(async (ctx) => await ctx.db.query("projects").collect());
  const some = async (isTrashed = false): Promise<TaskId | undefined> =>
    pick((await all()).filter(({ deletedAt }) => (isTrashed ? deletedAt !== undefined : deletedAt === undefined)))?._id;
  const on =
    (act: (taskId: TaskId) => Promise<unknown>, isTrashed = false) =>
    async () => {
      const taskId = await some(isTrashed);
      if (taskId) {
        await act(taskId);
      }
    };
  const status = (): Status => pick(STATUSES);
  let projectCount = 0;
  return {
    make: async () => {
      const projectId = pick([undefined, ...(await projects()).map(({ _id }) => _id)]);
      await asMe.mutation(api.tasks.create, { title: "새 일", status: status(), projectId });
    },
    makeBelow: on(async (parentId) => await asMe.mutation(api.tasks.create, { title: "하위", parentId })),
    title: on(async (taskId) => await asMe.mutation(api.tasks.update, { taskId, title: `제목 ${Date.now()}` })),
    order: on(async (taskId) => await asMe.mutation(api.tasks.update, { taskId, sortOrder: Date.now() })),
    tags: on(async (taskId) => await asMe.mutation(api.tasks.update, { taskId, tags: [pick(["가", "나"])] })),
    due: on(async (taskId) => await asMe.mutation(api.tasks.update, { taskId, dueDate: pick(["2026-12-30", null]) })),
    detail: on(async (taskId) => await asMe.mutation(api.tasks.update, { taskId, detail: '{"type":"doc","content":[]}' })),
    status: on(async (taskId) => await asMe.mutation(api.tasks.updateStatus, { taskId, status: status() })),
    parent: on(
      async (taskId) => await asMe.mutation(api.tasks.update, { taskId, parentId: pick([null, await some()]) ?? null }),
    ),
    move: on(async (taskId) => {
      const projectId = pick([null, ...(await projects()).map(({ _id }) => _id)]);
      await asMe.mutation(api.tasks.setProject, { taskId, projectId });
    }),
    block: on(async (taskId) => {
      const blockerId = await some();
      if (blockerId) {
        await asMe.mutation(api.tasks.addBlocker, { taskId, blockerId });
      }
    }),
    unblock: on(async (taskId) => {
      const { blockedBy = [] } = (await all()).find(({ _id }) => _id === taskId) ?? {};
      if (blockedBy.length > 0) {
        await asMe.mutation(api.tasks.removeBlocker, { taskId, blockerId: blockedBy[0] });
      }
    }),
    byAgent: on(async (task) => {
      const tokenHash = await hashToken("the agent's");
      if ((await asMe.query(api.apiTokens.list, {})).length === 0) {
        await asMe.mutation(api.apiTokens.create, { name: "제로", hash: tokenHash, scopes: [] });
      }
      const below = { parent: pick([null, (await some()) ?? null]), status: status() };
      await t.mutation(internal.agentTools.update_task, { tokenHash, task, addCriteria: ["조건"], ...below });
    }),
    comment: on(async (taskId) => await asMe.mutation(api.taskEvents.addComment, { taskId, body: "말" })),
    trash: on(async (taskId) => await asMe.mutation(api.tasks.trash, { taskId })),
    restore: on(async (taskId) => await asMe.mutation(api.tasks.restore, { taskId }), true),
    remove: on(async (taskId) => await asMe.mutation(api.tasks.remove, { taskId })),
    empty: async () => {
      const { seen } = await asMe.query(api.trash.contents, { of: "tasks" });
      await asMe.mutation(api.trash.purge, { seen });
    },
    makeProject: async () => {
      projectCount += 1;
      await asMe.mutation(api.projects.create, { name: `프로젝트 ${projectCount}` });
    },
    removeProject: async () => {
      const [gone, other] = await projects();
      if (gone) {
        const placement = pick([
          { to: "none" as const },
          { to: "trash" as const },
          ...(other ? [{ to: "project" as const, projectId: other._id }] : []),
        ]);
        await asMe.mutation(api.projects.remove, { projectId: gone._id, placement });
      }
    },
    purge: async () => {
      vi.setSystemTime(Date.now() + TRASH_RETENTION_MS + 1);
      await t.mutation(internal.crons.purgeTrash, {});
    },
  };
}

describe("the 태스크 list kept up from what changed", () => {
  it.each(Array.from({ length: 12 }, (_, seed) => [seed + 1]))(
    "is what tasks.list answers after random edits: %i",
    async (seed) => {
      // A limit this small on the changes has all of them read again often.
      rereads.limit = Number.POSITIVE_INFINITY;
      const setup = await twoOwners();
      const random = dice(seed);
      const does = edits(setup, random);
      await does.makeProject();
      await does.makeProject();
      // At one time, so that reading all again after a week rights nothing here.
      const open = (store?: ReturnType<typeof memoryStore>) => openApp(setup, store, () => 0);
      let app = open();
      const names = Object.keys(does) as (keyof typeof does)[];
      // Made and closed more than the rest, which take 태스크 away.
      const often = [...names, "make", "make", "make", "make", "makeBelow", "status", "status", "status", "parent"] as const;
      for (let i = 0; i < 70; i++) {
        const done: string[] = [];
        for (let burst = random.pick([1, 1, 1, 3, 9]); burst > 0; burst--) {
          // Two in the same millisecond now and then.
          vi.setSystemTime(Date.now() + random.pick([0, 1, 1000]));
          const name = random.pick(often);
          done.push(name);
          // Some have to be refused: a 태스크 under itself, or waiting on itself.
          await does[name]().catch(noop);
        }
        if (random.pick([true, false, false, false, false])) {
          app.close();
          app = open(app.store);
        }
        await app.turn();
        expect(shownBy(app), `${i}: ${done.join()}`).toEqual(await listOf(setup));
      }
      // It never fell back to reading the whole list.
      expect(app.asked).not.toContain("tasks:list");
    },
  );

  const three = async (setup: Setup) =>
    await Promise.all(["하나", "둘", "셋"].map(async (title) => await setup.asMe.mutation(api.tasks.create, { title })));

  it("reads no page again when the app opens again", async () => {
    const setup = await twoOwners();
    await three(setup);
    const first = openApp(setup);
    await first.turn();
    first.close();
    await setup.asMe.mutation(api.tasks.create, { title: "꺼진 사이" });

    const second = openApp(setup, first.store);
    await second.turn();

    expect(second.tasks.localQueryResult()?.map(({ title }) => title)).toContain("꺼진 사이");
    expect(new Set(second.asked)).toEqual(new Set(["taskChanges:since"]));
  });

  it("does not keep what an edit shows before the server has said it", async () => {
    const setup = await twoOwners();
    const app = openApp(setup);
    await app.turn();
    const before = app.store.json;

    app.answer("taskChanges:since", (value) => Promise.resolve({ ...(value as object), isExpected: true }));
    await three(setup);
    await app.turn();
    expect(shownBy(app)).toHaveLength(3);
    expect(app.store.json).toBe(before);

    app.answer("taskChanges:since", (value) => Promise.resolve(value));
    await app.turn();
    expect(app.store.get()?.tasks).toHaveLength(3);
  });

  it.each(["renewed", "older than what the app has read"])(
    "reads all again when the changes on the server are %s",
    async (how) => {
      const setup = await twoOwners();
      const [taskId] = await three(setup);
      const app = openApp(setup);
      await app.turn();
      // As a backup brought back: past every function.
      await setup.t.run(async (ctx) => {
        await ctx.db.patch(taskId, { title: "되살린 제목" });
        if (how !== "renewed") {
          const last = await ctx.db.query("taskChanges").withIndex("by_at").order("desc").first();
          if (last) {
            await ctx.db.delete(last._id);
          }
        }
      });
      if (how === "renewed") {
        await setup.t.mutation(internal.trackedDb.renew, {});
      }

      await app.turn();

      expect(shownBy(app)).toEqual(await listOf(setup));
      expect(shownBy(app)[2].title).toBe("되살린 제목");
    },
  );

  it("reads all again after a week, which rights a 태스크 whose change was missed", async () => {
    const setup = await twoOwners();
    const [taskId] = await three(setup);
    let now = Date.now();
    const app = openApp(setup, memoryStore(), () => now);
    await app.turn();
    await setup.t.run(async (ctx) => await ctx.db.patch(taskId, { title: "빠뜨린 제목" }));
    app.close();

    now += REREAD_MS + 1;
    const later = openApp(setup, app.store, () => now);
    await later.turn();

    expect(shownBy(later)).toEqual(await listOf(setup));
  });

  it("reads the whole list as before from a server that knows no changes", async () => {
    const setup = await twoOwners();
    await three(setup);
    const app = openApp(setup);
    app.refuse();
    await app.turn();

    expect(shownBy(app)).toEqual(await listOf(setup));
    expect(app.subscribed()).toEqual(["tasks:list"]);
    expect(app.store.json).toBeUndefined();
  });

  /** The waits of `ms` or more that are asked for while `act` runs. They do not end by themselves. */
  async function waitsOf(ms: number, act: () => Promise<void>) {
    const waits: { ms: number; end: () => void }[] = [];
    const real = globalThis.setTimeout;
    const spy = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(((end: () => void, after = 0) =>
        after >= ms ? waits.push({ ms: after, end }) : real(end, after)) as never);
    try {
      await act();
    } finally {
      spy.mockRestore();
    }
    return waits;
  }

  it("waits longer and longer to read all again when it has to over and over", async () => {
    const setup = await twoOwners();
    const [taskId] = await three(setup);
    let now = Date.now();
    const app = openApp(setup, memoryStore(), () => now);
    await app.turn();
    const pagesOfOne = app.asked.filter((name) => name === "taskChanges:page").length;

    const waits = await waitsOf(60_000, async () => {
      for (let i = 0; i < 20; i++) {
        await setup.t.mutation(internal.trackedDb.renew, {});
        await app.turn();
      }
    });
    expect(app.asked.filter((name) => name === "taskChanges:page")).toHaveLength(4 * pagesOfOne);
    expect(waits.map(({ ms }) => ms)).toEqual([60_000]);
    expect(shownBy(app)).toHaveLength(3);

    await setup.asMe.mutation(api.tasks.update, { taskId, title: "기다린 뒤" });
    now += 60_000;
    const next = await waitsOf(60_000, async () => {
      waits[0].end();
      await app.turn();
      expect(shownBy(app)).toEqual(await listOf(setup));
      await setup.t.mutation(internal.trackedDb.renew, {});
      await app.turn();
    });
    expect(next.map(({ ms }) => ms)).toEqual([120_000]);
  });

  it("shows what is told while it waits to read all again", async () => {
    const setup = await twoOwners();
    const [taskId] = await three(setup);
    const app = openApp(setup);
    await app.turn();
    await waitsOf(60_000, async () => {
      for (let i = 0; i < 5; i++) {
        await setup.t.mutation(internal.trackedDb.renew, {});
        await app.turn();
      }
      const reads = app.asked.filter((name) => name === "taskChanges:page").length;
      await setup.asMe.mutation(api.tasks.update, { taskId, title: "기다리는 동안" });
      await three(setup);
      await app.turn();

      expect(shownBy(app)).toEqual(await listOf(setup));
      expect(app.asked.filter((name) => name === "taskChanges:page")).toHaveLength(reads);
    });
  });

  it("opens on nothing older when too many changed while it was closed", async () => {
    const setup = await twoOwners();
    await three(setup);
    const first = openApp(setup);
    await first.turn();
    first.close();
    const all = await setup.t.run(async (ctx) => await ctx.db.query("tasks").collect());
    await setup.t.run(async (ctx) => {
      await Promise.all(all.map(({ _id }) => ctx.db.patch(_id, { title: "새 제목" })));
    });
    await setup.t.mutation(internal.trackedDb.renew, {});

    const second = openApp(setup, first.store);
    const shown = new Set<string>();
    second.tasks.listen(() => {
      for (const { title } of second.tasks.localQueryResult() ?? []) {
        shown.add(title);
      }
    });
    await second.turn();

    expect([...shown]).toEqual(["새 제목"]);
  });

  it("reads them from the server when the device does not answer", async () => {
    const setup = await twoOwners();
    await three(setup);
    let app: App | undefined;
    const waits = await waitsOf(3000, async () => {
      app = openApp(setup, { ...memoryStore(), ready: new Promise(noop) });
      await app.turn();
    });
    expect(app && shownBy(app)).toBeNull();
    waits[0].end();
    await app?.turn();

    expect(app && shownBy(app)).toEqual(await listOf(setup));
  });

  it("does not take in closed 태스크 read before what it has since heard of them", async () => {
    const setup = await twoOwners();
    const closed: TaskId[] = [];
    for (let i = 0; i < 6; i++) {
      vi.setSystemTime(Date.now() + 1000);
      closed.push(await setup.asMe.mutation(api.tasks.create, { title: `닫힌 일 ${i}`, status: "done" }));
    }
    const app = openApp(setup);
    await app.turn();

    // The page that fills the gap is read, and its answer held.
    const page = app.holdNext("taskChanges:page");
    await setup.asMe.mutation(api.tasks.updateStatus, { taskId: closed[5], status: "todo" });
    await app.turn();
    expect(page.isHolding()).toBe(true);
    // One on that page changes, with enough others for the changes to be taken in.
    await setup.asMe.mutation(api.tasks.update, { taskId: closed[1], title: "새 제목" });
    await three(setup);
    await app.turn();
    page.release();
    await app.turn();

    expect(shownBy(app)).toEqual(await listOf(setup));
  });

  it("tells of what follows a 태스크 also after another owner's were too many to tell of", async () => {
    const setup = await twoOwners();
    const { t, them } = setup;
    const mine = await Promise.all(Array.from({ length: 6 }, async () => (await three(setup))[0]));
    const [parentId, childId] = await t.run(async (ctx) => {
      const task = { userId: them, title: "남의 일", status: "todo" as const, tags: [], sortOrder: 0, updatedAt: 0 };
      const above = await ctx.db.insert("tasks", task);
      return [above, await ctx.db.insert("tasks", { ...task, parentId: above })];
    });
    await t.run(async (ctx) => {
      const { db } = tracked(ctx);
      for (const taskId of mine) {
        await db.patch(taskId, { title: "한꺼번에" });
      }
      await db.patch(parentId, { projectId: undefined });
    });

    const told = await t.run(async (ctx) => await ctx.db.query("taskChanges").collect());
    expect(told.filter(({ userId }) => userId === them).map(({ taskId }) => taskId)).toEqual([parentId, childId]);
  });

  it("tells of nobody else's 태스크", async () => {
    const setup = await twoOwners();
    const app = openApp(setup);
    await app.turn();
    await setup.t.run(async (ctx) => {
      const userId = setup.them;
      const taskId = await ctx.db.insert("tasks", {
        userId,
        title: "남의 일",
        status: "todo",
        tags: [],
        sortOrder: 0,
        updatedAt: 0,
      });
      await ctx.db.insert("taskChanges", { userId, taskId, at: ctx.db.vars.commitTs });
    });
    await app.turn();

    expect(shownBy(app)).toEqual([]);
  });
});
