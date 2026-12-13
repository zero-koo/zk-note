import { describe, it, expect, vi } from "vitest";
import { createDraftBook, memoryDraftStorage, openDraftBook, type NoteDraft } from "../book";
import { sendNoteDraft, sendTaskFields, type NoteMutations, type TaskMutations } from "../send";

const NOTE: NoteDraft = { kind: "note", noteId: "n1", baseVersion: 3, saveKey: "k1", doc: '{"type":"doc"}' };

function taskMutations(): TaskMutations & { update: ReturnType<typeof vi.fn>; updateStatus: ReturnType<typeof vi.fn> } {
  return { update: vi.fn().mockResolvedValue(null), updateStatus: vi.fn().mockResolvedValue(null) };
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
    expect(mutations.update).toHaveBeenCalledWith({ taskId: "t1", title: "제목", detail: undefined });
    expect(mutations.updateStatus).toHaveBeenCalledWith({ taskId: "t1", status: "done" });

    land();
    await sent;
    await book.idle();
    expect((await openDraftBook(storage, "u1")).found).toEqual([]);
  });

  it("forgets a 태스크 change the backend refused", async () => {
    const storage = memoryDraftStorage();
    const book = createDraftBook(storage, "u1");
    const mutations = taskMutations();
    mutations.update.mockRejectedValueOnce(new Error("gone"));

    await expect(sendTaskFields(book, mutations, "t1", { detail: "[]" })).rejects.toThrow("gone");
    await book.idle();

    expect((await openDraftBook(storage, "u1")).found).toEqual([]);
  });
});
