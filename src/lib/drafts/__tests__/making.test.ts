/** What is made on this device goes by a local id until the server has made it, once (ADR-0026). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { baseAt } from "../edits.ts";
import { isLocalId } from "../names.ts";
import { type Outbox, openOutbox, RETRY_MS, SEND_DELAY_MS, type SendEdit } from "../outbox.ts";
import { memoryDraftStorage } from "../storage.ts";
import { UNANSWERING } from "./unanswering.ts";

const FOLDER = { id: "f1" as Id<"folders">, name: "일" };
const NOTE = { _id: "n1" as Id<"notes">, title: "회의", isDailyNote: false, updatedAt: 3 };

/** What the server was sent, in order, and what it says: every edit once for its key. */
function fakeServer() {
  const answers = new Map<string, unknown>();
  let ids = 0;
  const server = {
    log: [] as string[],
    received: [] as Record<string, unknown>[],
    made: 0,
    days: new Map<string, Id<"notes">>(),
    move: { status: "moved" } as Awaited<ReturnType<SendEdit["move"]>>,
    noteProject: { status: "put" } as Awaited<ReturnType<SendEdit["noteProject"]>>,
    archived: null as string | null,
    trash: { status: "moved" } as Awaited<ReturnType<SendEdit["trash"]>>,
    isFolderGone: false,
  };
  const once = <T>(edit: { key?: string; kind: string }, apply: () => T): T => {
    server.log.push(edit.kind);
    server.received.push(edit);
    // No edit may arrive with an id only this device knows.
    const { noteId, taskId, ...rest } = edit as Record<string, unknown>;
    const isMade = edit.kind.startsWith("new");
    expect(JSON.stringify(isMade ? rest : edit)).not.toContain("local-");
    const key = edit.key ?? "";
    if (edit.key === undefined || !answers.has(key)) {
      answers.set(key, apply());
    }
    return answers.get(key) as T;
  };
  const make = (kind: string) => {
    server.made += 1;
    ids += 1;
    return `${kind}${ids}`;
  };
  const send: SendEdit = {
    ...UNANSWERING,
    newNote: async (e) =>
      once(e, () => ({
        status: "made",
        noteId: make("note") as Id<"notes">,
        without: server.isFolderGone ? ["folder" as const] : [],
      })),
    newDay: async (e) =>
      once(e, () => {
        if (!server.days.has(e.date)) {
          server.days.set(e.date, make("day") as Id<"notes">);
        }
        return server.days.get(e.date)!;
      }),
    newTask: async (e) => once(e, () => ({ status: "made", taskId: make("task") as Id<"tasks">, without: [] })),
    body: async (e) => once(e, () => ({ status: "saved", version: e.base.version + 1 })),
    title: async (e) => once(e, () => ({ status: "renamed" })),
    task: async (e) => once(e, () => ({ status: "applied", isInTrash: false })),
    detail: async (e) => once(e, () => ({ status: "saved", isInTrash: false })),
    move: async (e) => once(e, () => server.move),
    noteProject: async (e) =>
      once(e, () =>
        server.archived !== null && e.to?.id === server.archived ? { status: "projectGone" } : server.noteProject,
      ),
    trash: async (e) => once(e, () => server.trash),
  };
  return { ...server, send, server };
}

let fake: ReturnType<typeof fakeServer>;
let storage: ReturnType<typeof memoryDraftStorage>;
const opened: Outbox[] = [];

async function open(): Promise<Outbox> {
  const outbox = await openOutbox(storage, "u1");
  opened.push(outbox);
  return outbox;
}
/** The app closes as it is, and opens again on what is on disk. */
async function restart(outbox: Outbox): Promise<Outbox> {
  await outbox.idle();
  outbox.close();
  return await open();
}
const passes = (ms = SEND_DELAY_MS) => vi.advanceTimersByTimeAsync(ms);
const bodyWith = (taskId: string) =>
  JSON.stringify({ type: "doc", content: [{ type: "taskList", content: [{ type: "taskItem", attrs: { taskId } }] }] });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake = fakeServer();
  storage = memoryDraftStorage();
});
afterEach(() => {
  for (const outbox of opened.splice(0)) {
    outbox.close();
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a 노트 made offline", () => {
  it("is on disk at once, and made once after a restart, before what was written in it", async () => {
    const first = await open();
    const noteId = first.makeNote("제목 없음", FOLDER.id);
    expect(isLocalId(noteId)).toBe(true);
    first.changeTitle(noteId, "제목 없음", "여행");
    first.changeBody(noteId, "여행", "글", baseAt(1));

    const outbox = await restart(first);
    expect(outbox.unsent().made.get(noteId)).toMatchObject({ title: "제목 없음", folderId: "f1" });
    expect(outbox.unsent().titles.get(noteId)).toBe("여행");
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.log).toEqual(["newNote", "title", "body"]);
    expect(fake.server.received[1].noteId).toBe("note1");
    expect(outbox.hasUnsent()).toBe(false);
    expect(outbox.idOf(noteId)).toBe("note1");
  });

  it("is made once when the app closes before the answer", async () => {
    const first = await open();
    first.connect({
      ...fake.send,
      newNote: (edit) => {
        void fake.send.newNote(edit);
        return new Promise(() => {});
      },
    });
    first.makeNote("제목 없음", null);
    await passes();
    const outbox = await restart(first);
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.log).toEqual(["newNote", "newNote"]);
    expect(fake.server.made).toBe(1);
  });

  it("is there once when the app closes right after the answer, and opens with no server", async () => {
    const first = await open();
    first.connect(fake.send);
    const noteId = first.makeNote("제목 없음", null);
    await passes(0);
    expect(first.idOf(noteId)).toBe("note1");
    first.close();
    const outbox = await open();
    expect(outbox.unsent().made.size).toBe(0);
    expect(outbox.idOf(noteId)).toBe("note1");
    expect(outbox.count()).toBe(0);
  });

  it("goes by its real id after a restart, with what was still to be sent of it", async () => {
    const first = await open();
    first.connect({ ...UNANSWERING, newNote: fake.send.newNote });
    const noteId = first.makeNote("제목 없음", null);
    first.changeBody(noteId, "제목 없음", "글", baseAt(1));
    await passes(0);
    expect(first.idOf(noteId)).toBe("note1");
    expect(first.body(noteId)).toMatchObject({ noteId: "note1", doc: "글" });

    const outbox = await restart(first);
    expect(outbox.idOf(noteId)).toBe("note1");
    expect(outbox.body("note1" as Id<"notes">)?.doc).toBe("글");
    expect(outbox.unsent().made.size).toBe(0);
  });

  it("keeps the editor that has it open told of its body", async () => {
    const outbox = await open();
    const noteId = outbox.makeNote("제목 없음", null);
    const onSaved = vi.fn();
    outbox.watchBody(noteId, { onSaved, onCopied: vi.fn(), onDropped: vi.fn() });
    outbox.changeBody(noteId, "제목 없음", "글", { version: 1, saveKey: "k" });
    outbox.connect(fake.send);
    await passes();
    expect(onSaved).toHaveBeenCalledWith("k", expect.objectContaining({ version: 2 }));
    // The editor goes on under the local id for a while.
    outbox.changeBody(noteId, "제목 없음", "글 더", baseAt(2));
    await passes();
    expect(fake.server.received.at(-1)).toMatchObject({ kind: "body", noteId: "note1", doc: "글 더" });
  });

  it("whose 폴더 is gone is told of, and is not asked about when signing out", async () => {
    fake.server.isFolderGone = true;
    const outbox = await open();
    outbox.connect(fake.send);
    outbox.makeNote("제목 없음", FOLDER.id);
    await passes();
    expect(outbox.issues()).toMatchObject([
      { trouble: { kind: "madeWithout", without: ["folder"] }, edit: { noteId: "note1" } },
    ]);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("goes to the 휴지통 after it is made and written", async () => {
    const outbox = await open();
    const noteId = outbox.makeNote("버릴 것", null);
    outbox.changeBody(noteId, "버릴 것", "글", baseAt(1));
    outbox.trashNote({ ...NOTE, _id: noteId, title: "버릴 것" }, true);
    outbox.connect(fake.send);
    await passes(0);
    expect(fake.server.log).toEqual(["newNote", "body", "noteTrash"]);
    expect(fake.server.received[2]).toMatchObject({ noteId: "note1", to: true });
  });
});

describe("데일리 노트 made offline", () => {
  it("is one for a day, and the one the server has where another device made it first", async () => {
    fake.server.days.set("2026-12-24", "theirs" as Id<"notes">);
    const outbox = await open();
    const noteId = outbox.makeDay("2026-12-24");
    expect(outbox.makeDay("2026-12-24")).toBe(noteId);
    outbox.changeBody(noteId, "2026-12-24", "글", baseAt(1));
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.received.at(-1)).toMatchObject({ kind: "body", noteId: "theirs" });
  });

  it("holds nothing to lose until something is written", async () => {
    const outbox = await open();
    const noteId = outbox.makeDay("2026-12-24");
    expect(outbox.hasUnsent()).toBe(false);
    outbox.changeBody(noteId, "2026-12-24", "글", baseAt(1));
    expect(outbox.count()).toBe(1);
  });
});

describe("태스크 made offline", () => {
  it("arrives before the 노트 whose checkbox it is, which then has its real id", async () => {
    const outbox = await open();
    const noteId = outbox.makeNote("장보기", null);
    const taskId = outbox.makeTask({ title: "우유", linkedNoteId: noteId });
    outbox.changeBody(noteId, "장보기", bodyWith(taskId), baseAt(1));
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.log).toEqual(["newNote", "newTask", "body"]);
    expect(fake.server.received[1].task).toEqual({ title: "우유", linkedNoteId: "note1" });
    expect(fake.server.received[2].doc).toBe(bodyWith("task2"));
  });

  it("arrives after its 상위 태스크, and its detail after what the detail shows", async () => {
    const outbox = await open();
    const parentId = outbox.makeTask({ title: "여행" });
    const childId = outbox.makeTask({ title: "짐 싸기", parent: { id: parentId, title: "여행", status: "todo" } });
    outbox.changeDetail(parentId, { title: "여행", status: "todo", isInTrash: false }, bodyWith(childId), baseAt(0));
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.log).toEqual(["newTask", "newTask", "detail"]);
    expect(fake.server.received[1]).toHaveProperty("task.parent.id", "task1");
    expect(fake.server.received[2]).toMatchObject({ taskId: "task1", doc: bodyWith("task2") });
  });

  it("that is refused holds what points at it, until it is given up", async () => {
    const outbox = await open();
    const parentId = outbox.makeTask({ title: "여행" });
    const childId = outbox.makeTask({ title: "짐 싸기", parent: { id: parentId, title: "여행", status: "todo" } });
    outbox.changeTask(
      parentId,
      { title: "여행", status: "todo", isInTrash: false },
      { kind: "dueDate", from: null, to: "2026-12-25" },
    );
    outbox.connect({
      ...fake.send,
      newTask: async (edit) => (edit.taskId === parentId ? Promise.reject(new Error("no")) : fake.send.newTask(edit)),
    });
    for (const wait of [...RETRY_MS, 0]) {
      await passes(wait);
    }
    expect(fake.server.log).toEqual([]);
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "failed" }, edit: { kind: "newTask", taskId: parentId } }]);

    outbox.drop(outbox.issues()[0].key);
    await passes();
    expect(fake.server.received.map(({ task }) => task)).toEqual([{ title: "짐 싸기" }]);
    expect(outbox.idOf(childId)).toBe("task1");
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("that is refused is tried again with the next edit of what it is, or of what points at it", async () => {
    const outbox = await open();
    const noteId = outbox.makeNote("여행", null);
    let isBroken = true;
    outbox.connect({
      ...fake.send,
      newNote: async (edit) => (isBroken ? Promise.reject(new Error("no")) : fake.send.newNote(edit)),
    });
    for (const wait of [...RETRY_MS, 0]) {
      await passes(wait);
    }
    expect(outbox.issues()).toHaveLength(1);

    isBroken = false;
    outbox.changeBody(noteId, "여행", "글", baseAt(1));
    await passes();
    expect(fake.server.log).toEqual(["newNote", "body"]);
    expect(outbox.issues()).toEqual([]);
  });

  it("waits for another tab to make what an edit here points at", async () => {
    const taskId = "local-00000000-0000-4000-8000-000000000001";
    const edit = { kind: "newTask", taskId, task: { title: "우유" }, at: 1 };
    const theirs = { kind: "localEdit", key: "k1", seq: 1, list: "another tab", edit, trouble: null };
    const outbox = await open();
    await storage.put("u1", "edit-k1", JSON.stringify(theirs));
    outbox.changeBody(NOTE._id, "회의", bodyWith(taskId), baseAt(1));
    outbox.connect(fake.send);
    await passes(5000);
    expect(fake.server.log).toEqual([]);

    await storage.put(
      "u1",
      `made-${taskId}`,
      JSON.stringify({ kind: "made", localId: taskId, realId: "t9", at: Date.now() }),
    );
    await storage.remove("u1", "edit-k1");
    await passes(1000);
    expect(fake.server.received.map(({ doc }) => doc)).toEqual([bodyWith("t9")]);
  });

  it("is left on disk by an app from before there were local ids", async () => {
    const outbox = await open();
    outbox.makeTask({ title: "우유" });
    await outbox.idle();
    const [[, value]] = await storage.list("u1");
    expect(JSON.parse(value).kind).toBe("localEdit");
  });
});

describe("moving a 노트 offline", () => {
  it("there and back is nothing, and in two steps is one", async () => {
    const outbox = await open();
    outbox.moveNote(NOTE._id, "회의", null, FOLDER);
    outbox.moveNote(NOTE._id, "회의", FOLDER, null);
    expect(outbox.hasUnsent()).toBe(false);
    const other = { id: "f2" as Id<"folders">, name: "집" };
    outbox.moveNote(NOTE._id, "회의", null, FOLDER);
    outbox.moveNote(NOTE._id, "회의", FOLDER, other);
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.received).toMatchObject([{ from: null, to: other }]);
  });

  it("over a move made elsewhere asks, and goes there when told to", async () => {
    fake.server.move = { status: "kept", folder: { _id: "f2" as Id<"folders">, name: "집" } };
    const outbox = await open();
    outbox.connect(fake.send);
    outbox.moveNote(NOTE._id, "회의", null, FOLDER);
    await passes();
    const [issue] = outbox.issues();
    expect(issue.trouble).toEqual({ kind: "moveKept", folder: { id: "f2", name: "집" } });
    expect(outbox.unsent().moves.size).toBe(0);
    fake.server.move = { status: "moved" };
    outbox.insist(issue.key);
    await passes();
    expect(fake.server.received.at(-1)).toMatchObject({ from: { id: "f2" }, to: FOLDER });
    expect(outbox.issues()).toEqual([]);
  });

  it("to a 폴더 that is gone, or of a 노트 that is, waits for the 사용자", async () => {
    const outbox = await open();
    outbox.connect(fake.send);
    for (const [status, kind] of [
      ["folderGone", "folderGone"],
      ["gone", "noteGone"],
    ] as const) {
      fake.server.move = { status };
      outbox.moveNote(NOTE._id, "회의", null, FOLDER);
      await passes();
      expect(outbox.issues()).toMatchObject([{ trouble: { kind } }]);
      expect(outbox.hasUnsent()).toBe(true);
    }
  });
});

describe("the 프로젝트 of a 노트 offline", () => {
  const APP = { id: "p1" as Id<"projects">, name: "앱" };
  const HOME = { id: "p2" as Id<"projects">, name: "이사" };

  it("is kept across a restart and sent once, the last one chosen", async () => {
    const first = await open();
    first.putInProject(NOTE, null, APP);
    first.putInProject(NOTE, APP, HOME);
    const outbox = await restart(first);
    expect(outbox.unsent().noteProjects.get("n1")).toMatchObject({ from: null, to: HOME });
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.received).toMatchObject([{ noteId: "n1", from: null, to: HOME }]);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("there and back is nothing", async () => {
    const outbox = await open();
    outbox.putInProject(NOTE, APP, null);
    outbox.putInProject(NOTE, null, APP);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("chosen again after a restart goes from where the 노트 is, when the first one chosen takes it no more", async () => {
    const first = await open();
    first.putInProject(NOTE, null, APP);
    const outbox = await restart(first);
    outbox.putInProject(NOTE, APP, HOME);
    fake.server.archived = APP.id;
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.received).toMatchObject([{ to: APP }, { from: null, to: HOME }]);
    expect(outbox.issues()).toEqual([]);
    expect(outbox.hasUnsent()).toBe(false);
  });

  it("of a 노트 made there too goes after the 노트, by its real id", async () => {
    const first = await open();
    const noteId = first.makeNote("제목 없음", null, APP);
    expect(first.unsent().noteProjects.get(noteId)).toMatchObject({ to: APP });
    const outbox = await restart(first);
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.log).toEqual(["newNote", "noteProject"]);
    expect(fake.server.received[1]).toMatchObject({ noteId: "note1", from: null, to: APP });
  });

  it("over one chosen elsewhere asks, across a restart, and is that when told to", async () => {
    fake.server.noteProject = { status: "kept", project: { _id: HOME.id, name: HOME.name } };
    const first = await open();
    first.connect(fake.send);
    first.putInProject(NOTE, null, APP);
    await passes();
    const outbox = await restart(first);
    const [issue] = outbox.issues();
    expect(issue.trouble).toEqual({ kind: "projectKept", project: HOME });
    expect(outbox.unsent().noteProjects.size).toBe(0);
    fake.server.noteProject = { status: "put" };
    outbox.connect(fake.send);
    outbox.insist(issue.key);
    await passes();
    expect(fake.server.received.at(-1)).toMatchObject({ from: HOME, to: APP });
    expect(outbox.issues()).toEqual([]);
  });

  it("that is gone, or of a 노트 that is, waits for the 사용자", async () => {
    const outbox = await open();
    outbox.connect(fake.send);
    for (const [status, kind] of [
      ["projectGone", "projectGone"],
      ["gone", "noteGone"],
    ] as const) {
      fake.server.noteProject = { status };
      outbox.putInProject(NOTE, null, APP);
      await passes();
      expect(outbox.issues()).toMatchObject([{ trouble: { kind } }]);
    }
  });
});

describe("the 휴지통 offline", () => {
  it("there and back is nothing", async () => {
    const outbox = await open();
    outbox.trashNote(NOTE, true);
    expect(outbox.unsent().trashes.get("n1")).toMatchObject({ to: true });
    outbox.trashNote(NOTE, false);
    expect(outbox.hasUnsent()).toBe(false);
  });

  describe("of a day made here, which the server may have had there all along (zk-note#182)", () => {
    const today = (_id: Id<"notes">) => ({ ...NOTE, _id, title: "2026-12-26", isDailyNote: true });

    it("brings it back when it was moved there and back", async () => {
      const outbox = await open();
      const day = today(outbox.makeDay("2026-12-26"));
      outbox.trashNote(day, true);
      outbox.trashNote(day, false);
      outbox.connect(fake.send);
      await passes();
      expect(fake.server.log).toEqual(["newDay", "noteTrash"]);
      expect(fake.server.received[1]).toMatchObject({ noteId: "day1", to: false });
    });

    it.each([
      [false, 2],
      [true, 3],
    ])("goes by what was pressed last after the server has given its id (to the 휴지통: %s)", async (to, presses) => {
      const first = await open();
      const day = today(first.makeDay("2026-12-26"));
      first.changeBody(day._id, "2026-12-26", "글", baseAt(1));
      first.trashNote(day, true);
      first.connect({ ...UNANSWERING, newDay: fake.send.newDay });
      await passes(0);
      expect(first.idOf(day._id)).toBe("day1");
      for (let press = 2; press <= presses; press += 1) {
        first.trashNote(day, press % 2 === 1);
      }
      const outbox = await restart(first);
      outbox.connect(fake.send);
      await passes();
      expect(fake.server.received.at(-1)).toMatchObject({ kind: "noteTrash", noteId: "day1", to });
    });

    it("brings it back though the server failed on moving it there", async () => {
      const outbox = await open();
      const day = today(outbox.makeDay("2026-12-26"));
      outbox.connect({
        ...fake.send,
        trash: async (edit) => (edit.to ? Promise.reject(new Error("down")) : fake.send.trash(edit)),
      });
      outbox.trashNote(day, true);
      await passes(0);
      expect(fake.server.log).toEqual(["newDay"]);
      outbox.trashNote(day, false);
      await passes(RETRY_MS[0] + RETRY_MS[1]);
      expect(fake.server.received.at(-1)).toMatchObject({ kind: "noteTrash", noteId: "day1", to: false });
      expect(outbox.hasUnsent()).toBe(false);
    });
  });

  it("there and back is nothing for a 노트 made here, and for a day the server has", async () => {
    const outbox = await open();
    const noteId = outbox.makeNote("제목 없음", null);
    for (const note of [
      { ...NOTE, _id: noteId },
      { ...NOTE, isDailyNote: true },
    ]) {
      outbox.trashNote(note, true);
      outbox.trashNote(note, false);
    }
    outbox.connect(fake.send);
    await passes();
    expect(fake.server.log).toEqual(["newNote"]);
  });

  it("takes what was typed before along, and what is typed after a restore waits for it", async () => {
    const outbox = await open();
    outbox.changeBody(NOTE._id, "회의", "앞", baseAt(3));
    outbox.trashNote(NOTE, true);
    outbox.connect(fake.send);
    await passes(0);
    outbox.trashNote(NOTE, false);
    outbox.changeBody(NOTE._id, "회의", "뒤", baseAt(4));
    await passes();
    expect(fake.server.log).toEqual(["body", "noteTrash", "noteTrash", "body"]);
  });

  it("asks nothing where a 노트 to be trashed is gone, and tells where one to be brought back is", async () => {
    fake.server.trash = { status: "gone" };
    const outbox = await open();
    outbox.connect(fake.send);
    outbox.trashNote(NOTE, true);
    await passes();
    expect(outbox.issues()).toEqual([]);
    outbox.trashNote(NOTE, false);
    await passes();
    expect(outbox.issues()).toMatchObject([{ trouble: { kind: "noteGone" }, edit: { kind: "noteTrash", to: false } }]);
  });
});

describe("the 태그 of what is not sent yet", () => {
  const doc = (text: string) =>
    JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

  it("are those of its text, and the same answer while they do not change", async () => {
    const outbox = await open();
    const noteId = outbox.makeNote("제주", null);
    outbox.changeBody(noteId, "제주", doc("#여행 가자"), baseAt(1));
    const tags = outbox.tags();
    expect(tags.get(noteId)).toEqual({ title: "제주", tags: ["여행"] });
    outbox.changeBody(noteId, "제주", doc("#여행 가자, 곧"), baseAt(1));
    expect(outbox.tags()).toBe(tags);
  });
});
