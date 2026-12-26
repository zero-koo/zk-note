/**
 * No edit of a 태스크 is lost, applied twice or put over a value it never saw,
 * with a stand-in for the server that keeps its rules (convex/taskEdits.ts)
 * and can be made to lose its answers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import type { DetailResult, TaskResult } from "../../../../convex/appliedEdits.ts";
import type { Criterion } from "../../../../convex/criterion.ts";
import { clashWith, isNoChange, type TaskChange } from "../../../../convex/taskChange.ts";
import type { Status } from "../../../../convex/taskStatus.ts";
import { baseAt, type SeenTask } from "../edits.ts";
import { FORGET_MS, type Outbox, openOutbox, RETRY_MS, type SendEdit } from "../outbox.ts";
import { memoryDraftStorage } from "../storage.ts";
import { joined, withChange } from "../task-change.ts";
import { UNANSWERING } from "./unanswering.ts";

const TASK = "t1" as Id<"tasks">;
const SEEN: SeenTask = { title: "장보기", status: "todo", isInTrash: false };

interface Task {
  title: string;
  status: Status;
  dueDate?: string;
  dueTime?: string;
  criteria: Criterion[];
  detail: string;
  detailVersion: number;
  detailSaveKey?: string;
  isInTrash: boolean;
}

function fakeServer() {
  const applied = new Map<string, TaskResult | DetailResult>();
  const once = <R extends TaskResult | DetailResult>(key: string, apply: () => R): R => {
    if (!applied.has(key)) {
      applied.set(key, apply());
    }
    return applied.get(key) as R;
  };
  const server = {
    task: {
      ...{ title: "장보기", status: "todo", criteria: [], detail: "처음", detailVersion: 3, isInTrash: false },
    } as Task | null,
    /** The details in 충돌 사본, by the run each came from. */
    copies: new Map<string, string>(),
    /** The changes that came, each time they did. */
    sent: [] as TaskChange[],
    change: ({ key, change: asked }: Parameters<SendEdit["task"]>[0]): TaskResult => {
      server.sent.push(asked);
      return once(key, () => {
        const { task } = server;
        if (task === null) {
          return { status: "gone" };
        }
        const clash = isNoChange(asked) ? null : clashWith(task, asked);
        if (clash) {
          return { status: "kept", value: clash.value };
        }
        if (!isNoChange(asked)) {
          server.task = withChange(task, asked);
        }
        return { status: "applied", isInTrash: task.isInTrash };
      });
    },
    detail: ({ key, base, doc }: Parameters<SendEdit["detail"]>[0]): DetailResult =>
      once(key, () => {
        const { task } = server;
        if (task && (task.detailVersion === base.version || task.detailSaveKey === base.saveKey)) {
          server.task = { ...task, detail: doc, detailVersion: task.detailVersion + 1, detailSaveKey: base.saveKey };
          return { status: "saved", isInTrash: task.isInTrash };
        }
        server.copies.set(base.saveKey, doc);
        return { status: "copied", copyId: `copy-${base.saveKey}` as never, isTaskGone: task === null };
      }),
  };
  return server;
}

let server: ReturnType<typeof fakeServer>;
let storage: ReturnType<typeof memoryDraftStorage>;
const onCopied = vi.fn();
const opened: Outbox[] = [];

async function open(): Promise<Outbox> {
  const outbox = await openOutbox(storage, "u1");
  opened.push(outbox);
  return outbox;
}
const never = () => new Promise<never>(() => {});
const answering = (): SendEdit => ({
  ...UNANSWERING,
  onCopied,
  task: async (edit) => server.change(edit),
  detail: async (edit) => server.detail(edit),
});
/** The server gets the edits, and its answers never come. */
const answersLost = (): SendEdit => ({
  ...answering(),
  task: (edit) => {
    server.change(edit);
    return never();
  },
  detail: (edit) => {
    server.detail(edit);
    return never();
  },
});
const passes = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** The app closes as it is, and opens again on what is on disk. */
async function restart(outbox: Outbox): Promise<Outbox> {
  await outbox.idle();
  outbox.close();
  return await open();
}
const change = (outbox: Outbox, to: TaskChange) => outbox.changeTask(TASK, SEEN, to);
const text = (written: string, done = false) => ({ text: written, done });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  server = fakeServer();
  storage = memoryDraftStorage();
  onCopied.mockReset();
});
afterEach(() => {
  for (const outbox of opened.splice(0)) {
    outbox.close();
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** One edit of each value, by a 사용자 who saw the 태스크 as it is. */
function changeAll(outbox: Outbox) {
  change(outbox, { kind: "title", from: "장보기", to: "장보기 목록" });
  change(outbox, { kind: "status", from: "todo", to: "in_progress" });
  change(outbox, { kind: "dueDate", from: null, to: "2026-12-24" });
  change(outbox, { kind: "criterion", id: "c1", from: null, to: text("우유") });
  change(outbox, { kind: "criterion", id: "c2", from: null, to: text("빵") });
  change(outbox, { kind: "criterionMove", id: "c2", beforeId: "c1" });
  outbox.changeDetail(TASK, SEEN, "마트에서", baseAt(3));
}
const ALL_CHANGED = {
  ...{ title: "장보기 목록", status: "in_progress", dueDate: "2026-12-24", detail: "마트에서", detailVersion: 4 },
  criteria: [
    { id: "c2", text: "빵", done: false },
    { id: "c1", text: "우유", done: false },
  ],
};

describe("a 태스크 edited offline", () => {
  it("is there after a restart, and is sent once when connected", async () => {
    const first = await open();
    changeAll(first);
    const again = await restart(first);
    expect(again.unsent().taskChanges).toEqual(first.unsent().taskChanges);
    expect(again.details().get(TASK)?.doc).toBe("마트에서");
    expect(again.count()).toBe(7);

    again.connect(answering());
    await passes();
    expect(server.task).toMatchObject(ALL_CHANGED);
    expect(server.sent).toHaveLength(6);
    expect(again.hasUnsent()).toBe(false);
    await passes(FORGET_MS);
    expect(storage.rows.size).toBe(0);
  });

  it("is applied once though the app closed before the answers came", async () => {
    const first = await open();
    changeAll(first);
    // One at a time: each run of the app gets one edit through, and not its answer.
    let outbox = first;
    for (let run = 0; run < 7; run++) {
      outbox.connect(answersLost());
      await passes();
      outbox = await restart(outbox);
    }
    // Meanwhile another device goes on from the first of them.
    server.task!.title = "다른 기기의 제목";
    outbox.connect(answering());
    await passes();
    expect(server.task).toMatchObject({ ...ALL_CHANGED, title: "다른 기기의 제목" });
    expect(server.copies.size).toBe(0);
    expect(outbox.issues()).toEqual([]);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("sends the last of many changes of one value, over what it was at first", async () => {
    const outbox = await open();
    change(outbox, { kind: "status", from: "todo", to: "in_progress" });
    change(outbox, { kind: "status", from: "in_progress", to: "done" });
    change(outbox, { kind: "title", from: "장보기", to: "잘못" });
    change(outbox, { kind: "title", from: "잘못", to: "장보기" });
    expect(outbox.unsent().taskChanges.map((edit) => edit.change)).toEqual([{ kind: "status", from: "todo", to: "done" }]);
  });

  it("puts a day and a 시각 chosen one after the other into one edit, and takes both back in one", async () => {
    const outbox = await open();
    const day = "2026-12-24";
    change(outbox, { kind: "dueDate", from: null, to: day });
    change(outbox, { kind: "dueDate", from: day, to: day, time: { from: null, to: "15:00" } });
    change(outbox, { kind: "dueDate", from: day, to: "2026-12-25", time: { from: "15:00", to: "15:00" } });
    const again = await restart(outbox);
    const disconnect = again.connect(answering());
    await passes();
    expect(server.sent).toEqual([{ kind: "dueDate", from: null, to: "2026-12-25", time: { from: null, to: "15:00" } }]);
    expect(server.task).toMatchObject({ dueDate: "2026-12-25", dueTime: "15:00" });

    // Taken away and given back with another 시각, it is a change of the 시각.
    disconnect();
    change(again, { kind: "dueDate", from: "2026-12-25", to: null, time: { from: "15:00", to: null } });
    change(again, { kind: "dueDate", from: null, to: "2026-12-25" });
    expect(again.unsent().taskChanges[0].change).toMatchObject({ from: "2026-12-25", time: { from: "15:00", to: null } });
    change(again, { kind: "dueDate", from: "2026-12-25", to: "2026-12-25", time: { from: null, to: "15:00" } });
    expect(again.hasUnsent()).toBe(false);
  });

  it("moved or timed by a view that has not shown the last edit yet keeps what that did", async () => {
    const [day, next] = ["2026-12-24", "2026-12-25"];
    server.task = { ...server.task!, dueDate: day, dueTime: "09:00" };
    const outbox = await open();
    outbox.connect(answering());
    change(outbox, { kind: "dueDate", from: day, to: day, time: { from: "09:00", to: "15:00" } });
    change(outbox, { kind: "dueDate", from: day, to: next, time: { from: "09:00", to: "09:00" } });
    change(outbox, { kind: "dueDate", from: day, to: day, time: { from: "09:00", to: "16:30" } });
    await passes();
    expect(server.task).toMatchObject({ dueDate: next, dueTime: "16:30" });
    expect(outbox.issues()).toEqual([]);
  });

  it("changed back is gone at once, and does not return when the app closes", async () => {
    const outbox = await open();
    change(outbox, { kind: "status", from: "todo", to: "done" });
    change(outbox, { kind: "status", from: "done", to: "todo" });
    outbox.close();
    await passes();
    expect((await open()).hasUnsent()).toBe(false);
  });

  it("goes on from what is on its way, which is never changed", async () => {
    const outbox = await open();
    let answer = () => {};
    outbox.connect({
      ...answering(),
      task: (edit) =>
        new Promise((resolve) => {
          answer = () => resolve(server.change(edit));
        }),
    });
    change(outbox, { kind: "title", from: "장보기", to: "하나" });
    change(outbox, { kind: "title", from: "하나", to: "둘" });
    change(outbox, { kind: "title", from: "둘", to: "셋" });
    answer();
    await passes();
    answer();
    await passes();
    expect(server.sent).toEqual([
      { kind: "title", from: "장보기", to: "하나" },
      { kind: "title", from: "하나", to: "셋" },
    ]);
    expect(server.task?.title).toBe("셋");
  });
});

describe("a value given elsewhere first", () => {
  const clash = async () => {
    const outbox = await open();
    change(outbox, { kind: "dueDate", from: null, to: "2026-12-24" });
    server.task!.dueDate = "2026-12-31";
    outbox.connect(answering());
    await passes();
    return outbox;
  };

  it("stays, and the other waits for the 사용자 across restarts", async () => {
    const outbox = await clash();
    expect(server.task?.dueDate).toBe("2026-12-31");
    expect(outbox.unsent().taskChanges).toEqual([]);
    const again = await restart(outbox);
    again.connect(answering());
    await passes();
    expect(again.issues()).toMatchObject([
      { edit: { change: { to: "2026-12-24" } }, trouble: { kind: "taskKept", value: "2026-12-31" } },
    ]);
  });

  it("gives way when the 사용자 says so, unless it changed again", async () => {
    const outbox = await clash();
    server.task!.dueDate = "2027-01-01";
    outbox.insist(outbox.issues()[0].key);
    await passes();
    expect(outbox.issues()).toMatchObject([{ trouble: { value: "2027-01-01" } }]);
    outbox.insist(outbox.issues()[0].key);
    await passes();
    expect(server.task?.dueDate).toBe("2026-12-24");
    expect(outbox.hasUnsent()).toBe(false);
  });

  it.each<[TaskChange, TaskChange, Partial<Task>]>([
    [{ kind: "title", from: "장보기", to: "마트" }, { kind: "title", from: "마트", to: "장보기" }, { title: "다른 제목" }],
    [{ kind: "status", from: "todo", to: "done" }, { kind: "status", from: "done", to: "todo" }, { status: "in_progress" }],
    [
      { kind: "dueDate", from: null, to: "2026-12-24" },
      { kind: "dueDate", from: "2026-12-24", to: null },
      { dueDate: "2026-12-31" },
    ],
  ])("stays, and nothing is asked, when the 사용자 changed theirs back after it was sent", async (there, back, elsewhere) => {
    const first = await open();
    change(first, there);
    const again = await restart(first);
    change(again, back);
    Object.assign(server.task!, elsewhere);
    again.connect(answering());
    await passes();
    expect(server.task).toMatchObject(elsewhere);
    expect(again.hasUnsent()).toBe(false);
    again.close();
    await passes();
    expect((await open()).hasUnsent()).toBe(false);
  });

  it("is a 시각 the 사용자 may still put theirs over, on the day it is on by then", async () => {
    const [day, moved] = ["2026-12-24", "2026-12-31"];
    server.task = { ...server.task!, dueDate: moved, dueTime: "09:00" };
    const outbox = await open();
    change(outbox, { kind: "dueDate", from: day, to: day, time: { from: null, to: "15:00" } });
    outbox.connect(answering());
    await passes();
    const again = await restart(outbox);
    expect(again.issues()).toMatchObject([{ trouble: { kind: "taskKept", value: { date: moved, time: "09:00" } } }]);
    again.connect(answering());
    again.insist(again.issues()[0].key);
    await passes();
    expect(server.task).toMatchObject({ dueDate: moved, dueTime: "15:00" });
    expect(again.hasUnsent()).toBe(false);
  });

  it("takes its 시각 along when the 사용자 puts a moved 기한 back that was taken away elsewhere", async () => {
    const [day, next] = ["2026-12-24", "2026-12-25"];
    const outbox = await open();
    change(outbox, { kind: "dueDate", from: day, to: next, time: { from: "09:00", to: "09:00" } });
    outbox.connect(answering());
    await passes();
    outbox.insist(outbox.issues()[0].key);
    await passes();
    expect(server.task).toMatchObject({ dueDate: next, dueTime: "09:00" });
  });

  it("is asked about as the 태스크 has it by now, after a restart too", async () => {
    const outbox = await clash();
    outbox.keptNow(outbox.issues()[0].key, { date: "2027-01-02", time: "15:00" });
    const again = await restart(outbox);
    expect(again.issues()).toMatchObject([{ trouble: { kind: "taskKept", value: { date: "2027-01-02", time: "15:00" } } }]);
    server.task = { ...server.task!, dueDate: "2027-01-02", dueTime: "15:00" };
    again.connect(answering());
    again.insist(again.issues()[0].key);
    await passes();
    expect(server.task).toMatchObject({ dueDate: "2026-12-24", dueTime: "15:00" });
    expect(again.hasUnsent()).toBe(false);
  });

  it("is not in the way of a new edit made over it", async () => {
    const outbox = await clash();
    change(outbox, { kind: "dueDate", from: "2026-12-31", to: null });
    await passes();
    expect(server.task?.dueDate).toBeUndefined();
    expect(outbox.issues()).toHaveLength(1);
  });

  it.each<[string, TaskChange[], Partial<Task>]>([
    [
      "제목",
      [
        { kind: "title", from: "장보기", to: "장보기 목" },
        { kind: "title", from: "장보기 목", to: "장보기 목록" },
        { kind: "title", from: "장보기 목록", to: "장보기" },
      ],
      { title: "다른 제목" },
    ],
    [
      "완료 조건",
      [
        { kind: "criterion", id: "c1", from: text("우유"), to: text("우유 두") },
        { kind: "criterion", id: "c1", from: text("우유 두"), to: text("우유 두 통") },
        { kind: "criterion", id: "c1", from: text("우유 두 통"), to: text("우유") },
      ],
      { criteria: [{ id: "c1", text: "두유", done: false }] },
    ],
  ])(
    "is one question while the 사용자 types on in the %s, and none once it is as it was",
    async (_, [first, more, back], elsewhere) => {
      server.task!.criteria = [{ id: "c1", text: "우유", done: false }];
      const outbox = await open();
      change(outbox, first);
      Object.assign(server.task!, elsewhere);
      outbox.connect(answering());
      await passes();
      change(outbox, more);
      await passes();
      expect(outbox.issues()).toHaveLength(1);
      const again = await restart(outbox);
      expect(again.issues()).toMatchObject([{ edit: { change: { ...more, from: "from" in first && first.from } } }]);
      again.connect(answering());
      change(again, back);
      await passes();
      expect(again.hasUnsent()).toBe(false);
      expect(server.task).toMatchObject(elsewhere);
    },
  );

  it("is no clash when it is the same", async () => {
    const outbox = await open();
    change(outbox, { kind: "title", from: "장보기", to: "마트" });
    server.task!.title = "마트";
    outbox.connect(answering());
    await passes();
    expect(outbox.hasUnsent()).toBe(false);
  });
});

describe("완료 조건 changed on two devices", () => {
  beforeEach(() => {
    server.task!.criteria = [
      { id: "c1", text: "우유", done: false },
      { id: "c2", text: "빵", done: false },
    ];
  });

  it("are put together by item, and by text and check", async () => {
    const outbox = await open();
    change(outbox, { kind: "criterion", id: "c1", from: text("우유"), to: text("우유", true) });
    change(outbox, { kind: "criterion", id: "c3", from: null, to: text("잼") });
    server.task!.criteria = [
      { id: "c1", text: "우유 두 통", done: false },
      { id: "c4", text: "치즈", done: false },
    ];
    outbox.connect(answering());
    await passes();
    expect(server.task!.criteria).toEqual([
      { id: "c1", text: "우유 두 통", done: true },
      { id: "c4", text: "치즈", done: false },
      { id: "c3", text: "잼", done: false },
    ]);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("ask about one item once, with every change made of it here", async () => {
    const outbox = await open();
    let answer = () => {};
    outbox.connect({
      ...answering(),
      task: (edit) =>
        new Promise((resolve) => {
          answer = () => resolve(server.change(edit));
        }),
    });
    server.task!.criteria[0].text = "우유 두 통";
    change(outbox, { kind: "criterion", id: "c1", from: text("우유"), to: text("우유 한 통") });
    change(outbox, { kind: "criterion", id: "c1", from: text("우유 한 통"), to: text("우유 한 통", true) });
    answer();
    await passes();
    answer();
    await passes();
    expect(outbox.issues()).toMatchObject([
      { edit: { change: { from: text("우유"), to: text("우유 한 통", true) } }, trouble: { value: text("우유 두 통") } },
    ]);
    outbox.connect(answering());
    outbox.insist(outbox.issues()[0].key);
    await passes();
    expect(server.task!.criteria[0]).toEqual({ id: "c1", text: "우유 한 통", done: true });
  });

  it("bring back one deleted elsewhere only when the 사용자 says so", async () => {
    const outbox = await open();
    change(outbox, { kind: "criterion", id: "c2", from: text("빵"), to: text("빵", true) });
    server.task!.criteria.pop();
    outbox.connect(answering());
    await passes();
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "taskKept", value: null } }]);
    outbox.insist(outbox.issues()[0].key);
    await passes();
    expect(server.task!.criteria.at(-1)).toEqual({ id: "c2", text: "빵", done: true });
  });

  it("take the check of another device as the 사용자 saw it, though their text is not sent yet", async () => {
    const outbox = await open();
    change(outbox, { kind: "criterion", id: "c1", from: text("우유"), to: text("우유 두 통") });
    server.task!.criteria[0].done = true;
    change(outbox, { kind: "criterion", id: "c1", from: text("우유 두 통", true), to: text("우유 두 통") });
    outbox.connect(answering());
    await passes();
    expect(server.task!.criteria[0]).toEqual({ id: "c1", text: "우유 두 통", done: false });
    expect(outbox.issues()).toEqual([]);
  });

  it("keep the order they were moved in, one after the other", async () => {
    const outbox = await open();
    change(outbox, { kind: "criterion", id: "c3", from: null, to: text("잼") });
    change(outbox, { kind: "criterionMove", id: "c1", beforeId: null });
    change(outbox, { kind: "criterionMove", id: "c2", beforeId: null });
    change(outbox, { kind: "criterionMove", id: "c1", beforeId: "c3" });
    const shown = outbox.unsent().taskChanges.reduce((task, edit) => withChange(task, edit.change), server.task!);
    expect(shown.criteria.map(({ id }) => id)).toEqual(["c1", "c3", "c2"]);
    outbox.connect(answering());
    await passes();
    expect(server.task!.criteria).toEqual(shown.criteria);
  });
});

describe("a detail", () => {
  it("saved elsewhere first goes into one 충돌 사본, with what was typed on", async () => {
    const outbox = await open();
    const base = baseAt(3);
    outbox.changeDetail(TASK, SEEN, "하나", base);
    const again = await restart(outbox);
    again.changeDetail(TASK, SEEN, "하나 둘", base);
    Object.assign(server.task!, { detail: "다른 기기", detailVersion: 4 });
    again.connect(answering());
    await passes();
    expect(server.task?.detail).toBe("다른 기기");
    expect([...server.copies.values()]).toEqual(["하나 둘"]);
    expect(onCopied).toHaveBeenCalledWith(`copy-${base.saveKey}`, "savedElsewhere");
  });

  it("the server fails on is kept, and sent again when it changes", async () => {
    const outbox = await open();
    outbox.connect({ ...answering(), detail: () => Promise.reject(new Error("bug")) });
    outbox.changeDetail(TASK, SEEN, "하나", baseAt(3));
    for (const wait of [0, ...RETRY_MS]) {
      await passes(wait);
    }
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "failed" }, edit: { doc: "하나" } }]);
    expect(outbox.details().get(TASK)?.doc).toBe("하나");

    outbox.connect(answering());
    outbox.changeDetail(TASK, SEEN, "하나 둘", outbox.details().get(TASK)!.base);
    await passes();
    expect(server.task?.detail).toBe("하나 둘");
    expect(outbox.issues()).toEqual([]);
  });
});

describe("a 태스크 deleted elsewhere", () => {
  it("in the 휴지통 takes the edits, and that is told once", async () => {
    const outbox = await open();
    changeAll(outbox);
    server.task!.isInTrash = true;
    outbox.connect(answering());
    await passes();
    expect(server.task).toMatchObject(ALL_CHANGED);
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "inTrash" } }]);
    // The server has them all.
    expect(outbox.hasUnsent()).toBe(false);
    expect((await restart(outbox)).issues()).toHaveLength(1);
  });

  it("can be told no more, and is not after a restart", async () => {
    const outbox = await open();
    change(outbox, { kind: "title", from: "장보기", to: "마트" });
    server.task!.isInTrash = true;
    outbox.connect(answering());
    await passes();
    outbox.drop(outbox.issues()[0].key);
    outbox.close();
    await passes();
    expect((await open()).issues()).toEqual([]);
  });

  it("is not told of when it was edited in the 휴지통", async () => {
    const outbox = await open();
    server.task!.isInTrash = true;
    outbox.changeTask(TASK, { ...SEEN, isInTrash: true }, { kind: "title", from: "장보기", to: "마트" });
    outbox.connect(answering());
    await passes();
    expect(server.task?.title).toBe("마트");
    expect(outbox.issues()).toEqual([]);
  });

  it("for good leaves its detail in a copy, and the rest with the 사용자", async () => {
    const outbox = await open();
    changeAll(outbox);
    server.task = null;
    outbox.connect(answering());
    await passes();
    expect([...server.copies.values()]).toEqual(["마트에서"]);
    expect(onCopied).toHaveBeenCalledWith(expect.any(String), "taskGone");
    expect(outbox.issues().map(({ edit, trouble }) => [edit.kind === "task" && edit.change.kind, trouble.kind])).toEqual([
      ["title", "taskGone"],
      ["status", "taskGone"],
      ["dueDate", "taskGone"],
      ["criterion", "taskGone"],
      ["criterion", "taskGone"],
    ]);
  });
});

describe("what another version of the app left (ADR-0015)", () => {
  const DETAIL = { detail: "옛 앱의 상세", baseVersion: 3, saveKey: "d1" };
  const leave = (fields: object) => storage.put("u1", "task-t1", JSON.stringify({ kind: "task", taskId: TASK, ...fields }));

  it("a draft is moved here whole, and asks where the 태스크 differs", async () => {
    await leave({ title: "옛 앱의 제목", done: true, detail: DETAIL });
    const outbox = await open();
    await passes();
    expect([...storage.rows.keys()].some((id) => id.includes("task-t1"))).toBe(false);
    outbox.connect(answering());
    await passes();
    expect(server.task).toMatchObject({ title: "장보기", status: "todo", detail: "옛 앱의 상세" });
    expect(outbox.issues()).toMatchObject([
      { edit: { change: { kind: "title", to: "옛 앱의 제목" } }, trouble: { value: "장보기" } },
      { edit: { change: { kind: "status", to: "done" } }, trouble: { value: "todo" } },
    ]);
    outbox.insist(outbox.issues()[1].key);
    await passes();
    expect(server.task?.status).toBe("done");
  });

  it("asks nothing where the server has it already", async () => {
    Object.assign(server.task!, { title: "옛 앱의 제목", status: "canceled" });
    await leave({ title: "옛 앱의 제목", done: true });
    const outbox = await open();
    outbox.connect(answering());
    await passes();
    expect(server.task?.status).toBe("canceled");
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("that held a detail without a version never puts it over another", async () => {
    await leave({ detail: "더 옛 앱의 상세" });
    const outbox = await open();
    outbox.connect(answering());
    await passes();
    expect(server.task?.detail).toBe("처음");
    expect([...server.copies.values()]).toEqual(["더 옛 앱의 상세"]);
  });

  it.each([0, 1, 2, 3])("survives the app closing after %i of the writes that move it", async (writes) => {
    await leave({ title: "옛 앱의 제목", done: true, detail: DETAIL });
    const { put, remove } = storage;
    let left = writes;
    const mayPass = () => {
      const isLeft = left > 0;
      left -= 1;
      return isLeft;
    };
    storage.put = (...args) => (mayPass() ? put(...args) : new Promise(() => {}));
    storage.remove = (...args) => (mayPass() ? remove(...args) : new Promise(() => {}));
    (await open()).close();
    await passes();
    Object.assign(storage, { put, remove });

    const again = await open();
    expect(again.count()).toBe(3);
    again.connect(answering());
    await passes();
    expect(server.task).toMatchObject({ detail: "옛 앱의 상세", detailVersion: 4 });
    expect(again.issues()).toHaveLength(2);
  });

  it("an edit of a status this app does not know stays on disk, unsent", async () => {
    const edit = { kind: "task", taskId: TASK, seen: SEEN, change: { kind: "status", from: "todo", to: "someday" } };
    await storage.put(
      "u1",
      "edit-k1",
      JSON.stringify({ kind: "edit", key: "k1", seq: 1, list: "gone", trouble: null, edit }),
    );
    expect((await open()).hasUnsent()).toBe(false);
    expect(storage.rows.size).toBe(1);
  });

  it("is left where it is when it cannot be read", async () => {
    await leave({ title: 5 });
    expect((await open()).hasUnsent()).toBe(false);
    expect(storage.rows.size).toBe(1);
  });
});

it("says of a 노트 what became of the title, status and detail its checkboxes show", async () => {
  const NOTE = "n1" as Id<"notes">;
  const outbox = await open();
  const status = () => outbox.status(NOTE, [TASK]);
  change(outbox, { kind: "dueDate", from: null, to: "2026-12-24" });
  expect(status()).toBe("saved");
  for (const edit of [
    () => change(outbox, { kind: "title", from: "장보기", to: "장보기 목록" }),
    () => change(outbox, { kind: "status", from: "todo", to: "in_progress" }),
    () => outbox.changeDetail(TASK, SEEN, "마트에서", baseAt(3)),
  ]) {
    edit();
    expect(status()).toBe("pending");
    expect(outbox.status(NOTE, ["t2"])).toBe("saved");
    const disconnect = outbox.connect(answering());
    await passes();
    expect(status()).toBe("saved");
    disconnect();
  }
});

it("gives a 반복 back with a 기한 taken away and given back unsent, and keeps it as that is moved again", () => {
  const repeat = { rule: { every: "day" as const }, timeZone: "Asia/Seoul" };
  const none = { kind: "dueDate" as const, from: "2026-12-24", to: null };
  const back = { kind: "dueDate" as const, from: null, to: "2026-12-25", repeat };
  const moved = joined(joined(none, back), { kind: "dueDate", from: "2026-12-25", to: "2026-12-26" });
  expect(moved).toEqual({ kind: "dueDate", from: "2026-12-24", to: "2026-12-26", repeat });
  const task = { title: "물 주기", status: "todo" as const, dueDate: "2026-12-24", repeat };
  expect(withChange(withChange(task, none), back)).toEqual({ ...task, dueDate: "2026-12-25" });
  expect(joined(back, { ...none, from: "2026-12-25" })).toEqual({ kind: "dueDate", from: null, to: null });
});
