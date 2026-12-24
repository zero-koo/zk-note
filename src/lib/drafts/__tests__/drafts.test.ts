import { describe, it, expect, vi } from "vitest";
import { createDraftBook, memoryDraftStorage, openDraftBook, type DetailEdit } from "../book";
import type { Id } from "../../../../convex/_generated/dataModel";
import { openDrafts } from "../drafts";
import { sendTaskFields, type TaskMutations } from "../send";

const DETAIL: DetailEdit = { detail: "[]", baseVersion: 2, saveKey: "d1" };

function taskMutations() {
  return {
    update: vi.fn<TaskMutations["update"]>().mockResolvedValue(null),
    saveDetail: vi.fn<TaskMutations["saveDetail"]>().mockResolvedValue({ status: "saved" }),
    updateStatus: vi.fn<TaskMutations["updateStatus"]>().mockResolvedValue(null),
  };
}

describe("draft book", () => {
  it("does not show one 사용자's drafts to another", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    book.changeTask("t1", { title: "하나" });
    await book.idle();

    expect((await openDraftBook(storage, "u2")).found).toEqual([]);
  });

  it("keeps the newest of many quick writes", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    for (let i = 0; i < 20; i++) book.changeTask("t1", { title: `v${i}` });
    await book.idle();

    expect((await openDraftBook(storage, "u1")).found).toEqual([{ kind: "task", taskId: "t1", title: "v19" }]);
  });

  it("skips a stored draft it cannot read", async () => {
    const storage = memoryDraftStorage();
    await storage.put("u1", "task-x", "not json");
    await storage.put("u1", "task-y", JSON.stringify({ kind: "task", taskId: 5 }));
    await storage.put("u1", "task-t1", JSON.stringify({ kind: "task", taskId: "t1", done: true }));

    expect((await openDraftBook(storage, "u1")).found).toEqual([{ kind: "task", taskId: "t1", done: true }]);
  });

  it("finds a 태스크's detail with the version it was made on", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    book.changeTask("t1", { detail: DETAIL });
    await book.idle();

    const reopened = await openDraftBook(storage, "u1");
    expect(reopened.found).toEqual([{ kind: "task", taskId: "t1", detail: DETAIL }]);
    expect(reopened.unsentDetail("t1")).toEqual(DETAIL);
  });

  it("takes a detail kept by an app from before versions as made on the first one", async () => {
    const storage = memoryDraftStorage();
    await storage.put("u1", "task-t1", JSON.stringify({ kind: "task", taskId: "t1", detail: "[]" }));

    expect((await openDraftBook(storage, "u1")).unsentDetail("t1")).toEqual({
      detail: "[]",
      baseVersion: 0,
      saveKey: expect.any(String),
    });
  });

  it("merges 태스크 fields, and forgets a field only while it still holds the value sent", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    book.changeTask("t1", { title: "하나" });
    book.changeTask("t1", { done: true });
    book.changeTask("t1", { title: "둘" });
    book.settleTask("t1", { title: "하나" });
    book.settleTask("t1", { done: true });
    await book.idle();

    expect((await openDraftBook(storage, "u1")).found).toEqual([{ kind: "task", taskId: "t1", title: "둘" }]);

    book.settleTask("t1", { title: "둘" });
    await book.idle();
    expect((await openDraftBook(storage, "u1")).found).toEqual([]);
  });
});

describe("the 사용자's unsent edits", () => {
  const BASE = { version: 3, saveKey: "k1" };
  const NOTE = "n1" as Id<"notes">;
  const edit = (drafts: Awaited<ReturnType<typeof openDrafts>>, text: string) => {
    drafts.notes.changeBody(NOTE, "회의", text, BASE);
    drafts.tasks.changeTask("t1", { title: text });
  };

  it("are kept on when they could not be deleted", async () => {
    const storage = memoryDraftStorage();
    const drafts = await openDrafts(storage, "u1");
    edit(drafts, "하나");
    storage.remove = () => Promise.reject(new Error("disk"));

    await expect(drafts.discard()).rejects.toThrow("disk");
    edit(drafts, "이어 쓴 글");
    await drafts.idle();
    drafts.notes.close();
    const again = await openDrafts(storage, "u1");
    expect(again.notes.body(NOTE)?.doc).toBe("이어 쓴 글");
    expect(again.tasks.found).toMatchObject([{ title: "이어 쓴 글" }]);
  });

  it("are deleted when discarded, and one still being written does not come back", async () => {
    const storage = memoryDraftStorage();
    const others = await openDrafts(storage, "u2");
    edit(others, "남의 글");
    await others.idle();
    const drafts = await openDrafts(storage, "u1");
    edit(drafts, "하나");

    const discarded = drafts.discard();
    edit(drafts, "늦은 편집");
    await discarded;
    edit(drafts, "더 늦은 편집");
    await drafts.idle();

    expect(await storage.list("u1")).toEqual([]);
    expect(await storage.list("u2")).toHaveLength(2);
  });
});

describe("sending drafts", () => {
  it("keeps a 태스크 change while it is out, and sends each field where it goes", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    const mutations = taskMutations();
    let land!: () => void;
    mutations.updateStatus.mockReturnValueOnce(new Promise((resolve) => (land = () => resolve(null))));

    const sent = sendTaskFields(book, mutations, "t1", { title: "제목", done: true });
    await book.idle();
    expect((await openDraftBook(storage, "u1")).found).toEqual([
      { kind: "task", taskId: "t1", title: "제목", done: true },
    ]);
    expect(mutations.update).toHaveBeenCalledWith({ taskId: "t1", title: "제목" });
    expect(mutations.updateStatus).toHaveBeenCalledWith({ taskId: "t1", status: "done" });

    land();
    await sent;
    await book.idle();
    expect((await openDraftBook(storage, "u1")).found).toEqual([]);
  });

  it("sends a detail with the version it was made on, and answers with the 충돌 사본 it went into", async () => {
    const book = createDraftBook(memoryDraftStorage(), "u1");
    const mutations = taskMutations();
    mutations.saveDetail.mockResolvedValue({ status: "conflict", copyId: "copy1" as Id<"notes"> });

    expect(await sendTaskFields(book, mutations, "t1", { detail: DETAIL })).toBe("copy1");
    expect(mutations.saveDetail).toHaveBeenCalledWith({ taskId: "t1", ...DETAIL });
    expect(book.unsentDetail("t1")).toBeUndefined();
  });

  it("forgets a 태스크 change the backend refused", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    const mutations = taskMutations();
    mutations.saveDetail.mockRejectedValueOnce(new Error("gone"));

    await expect(sendTaskFields(book, mutations, "t1", { detail: DETAIL })).rejects.toThrow("gone");
    await book.idle();

    expect((await openDraftBook(storage, "u1")).found).toEqual([]);
  });
});
