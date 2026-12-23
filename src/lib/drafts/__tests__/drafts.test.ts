import { describe, it, expect, vi } from "vitest";
import { createDraftBook, memoryDraftStorage, openDraftBook, type DetailEdit, type NoteDraft } from "../book";
import { sendNoteDraft, sendTaskFields, type NoteMutations, type TaskMutations } from "../send";

const NOTE: NoteDraft = { kind: "note", noteId: "n1", baseVersion: 3, saveKey: "k1", doc: '{"type":"doc"}' };

const DETAIL: DetailEdit = { detail: "[]", baseVersion: 2, saveKey: "d1" };

function taskMutations() {
  return {
    update: vi.fn<TaskMutations["update"]>().mockResolvedValue(null),
    saveDetail: vi.fn<TaskMutations["saveDetail"]>().mockResolvedValue({ status: "saved" }),
    updateStatus: vi.fn<TaskMutations["updateStatus"]>().mockResolvedValue(null),
  };
}

describe("draft book", () => {
  it("finds a 노트 draft again after the app is reopened, and not once it is dropped", async () => {
    const storage = memoryDraftStorage();
    const first = createDraftBook(storage, "u1");
    first.putNote(NOTE);
    await first.idle();

    expect((await openDraftBook(storage, "u1")).found).toEqual([NOTE]);

    first.dropNote(NOTE.saveKey);
    await first.idle();
    expect((await openDraftBook(storage, "u1")).found).toEqual([]);
  });

  it("does not show one 사용자's drafts to another", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    book.putNote(NOTE);
    await book.idle();

    expect((await openDraftBook(storage, "u2")).found).toEqual([]);
  });

  it("keeps the newest of many quick writes", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    for (let i = 0; i < 20; i++) book.putNote({ ...NOTE, doc: `v${i}` });
    await book.idle();

    expect((await openDraftBook(storage, "u1")).found).toEqual([{ ...NOTE, doc: "v19" }]);
  });

  it("skips a stored draft it cannot read", async () => {
    const storage = memoryDraftStorage();
    await storage.put("u1", "note-x", "not json");
    await storage.put("u1", "note-y", JSON.stringify({ kind: "note", noteId: 5 }));
    await storage.put("u1", "note-k1", JSON.stringify(NOTE));

    expect((await openDraftBook(storage, "u1")).found).toEqual([NOTE]);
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

describe("drafts not sent yet", () => {
  const bookOf = async (storage = memoryDraftStorage()) => {
    const book = await openDraftBook(storage, "u1");
    let sent = false;
    void book.sent().then(() => (sent = true));
    return { book, isSent: async () => (await Promise.resolve(), sent) };
  };

  it("are over once every 노트 and 태스크 has landed", async () => {
    const storage = memoryDraftStorage();
    await storage.put("u1", "note-k0", JSON.stringify({ ...NOTE, saveKey: "k0" }));
    const { book, isSent } = await bookOf(storage);
    book.putNote(NOTE);
    book.changeTask("t1", { title: "하나" });

    book.dropNote("k0");
    book.dropNote("k1");
    expect([book.hasUnsent(), await isSent()]).toEqual([true, false]);
    book.settleTask("t1", { title: "하나" });
    expect([book.hasUnsent(), await isSent()]).toEqual([false, true]);
  });

  it("are over at once when there are none", async () => {
    const { book, isSent } = await bookOf();
    expect([book.hasUnsent(), await isSent()]).toEqual([false, true]);
  });

  it("are deleted when discarded, and an edit still being written does not come back", async () => {
    const storage = memoryDraftStorage();
    await storage.put("u2", "note-k2", JSON.stringify({ ...NOTE, saveKey: "k2" }));
    const { book } = await bookOf(storage);
    book.putNote(NOTE);
    book.changeTask("t1", { title: "하나" });

    const discarded = book.discard();
    book.putNote({ ...NOTE, doc: "늦은 편집" });
    await discarded;
    book.changeTask("t1", { title: "둘" });
    await book.idle();

    expect((await openDraftBook(storage, "u1")).found).toEqual([]);
    expect((await openDraftBook(storage, "u2")).found).toHaveLength(1);
  });
});

describe("sending drafts", () => {
  it("sends a 노트 draft from the version it was made on, then drops it", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    book.putNote({ ...NOTE, title: "새 제목" });
    const mutations: NoteMutations = {
      update: vi.fn().mockResolvedValue(null),
      saveBody: vi.fn().mockResolvedValue({ status: "saved" }),
    };

    expect(await sendNoteDraft(book, mutations, { ...NOTE, title: "새 제목" })).toBeNull();
    await book.idle();

    expect(mutations.update).toHaveBeenCalledWith({ noteId: "n1", title: "새 제목" });
    expect(mutations.saveBody).toHaveBeenCalledWith({
      noteId: "n1",
      baseVersion: 3,
      doc: NOTE.doc,
      saveKey: "k1",
    });
    expect((await openDraftBook(storage, "u1")).found).toEqual([]);
  });

  it("answers with the 충돌 사본 a draft went into", async () => {
    const book = createDraftBook(memoryDraftStorage(), "u1");
    const mutations: NoteMutations = {
      update: vi.fn(),
      saveBody: vi.fn().mockResolvedValue({ status: "conflict", copyId: "copy1" }),
    };

    expect(await sendNoteDraft(book, mutations, NOTE)).toBe("copy1");
    expect(mutations.update).not.toHaveBeenCalled();
  });

  it("keeps a 노트 draft whose send fails", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    book.putNote(NOTE);
    const mutations: NoteMutations = { update: vi.fn(), saveBody: vi.fn().mockRejectedValue(new Error("x")) };

    await expect(sendNoteDraft(book, mutations, NOTE)).rejects.toThrow("x");
    await book.idle();

    expect((await openDraftBook(storage, "u1")).found).toEqual([NOTE]);
  });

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
    mutations.saveDetail.mockResolvedValue({ status: "conflict", copyId: "copy1" });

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
