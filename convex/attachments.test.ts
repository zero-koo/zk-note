/// <reference types="vite/client" />
/**
 * 첨부 ownership. An attachment hangs off a 노트, so the note handed in as an
 * argument must belong to the 소유자 as well as the 첨부 itself
 * (ADR-0002).
 */
import { describe, it, expect } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedAttachment, seedNote, twoOwners } from "./fixtures.test";

async function setup() {
  const { t, asMe, them } = await twoOwners();
  const note = await seedNote(t, them);
  const { attachment, storageId } = await seedAttachment(t, them, note);
  return { t, asMe, theirs: { note, attachment, storageId } };
}

describe("attachments", () => {
  it("refuses an upload URL to a caller with no identity", async () => {
    const { t } = await setup();

    await expect(t.mutation(api.attachments.generateUploadUrl, {})).rejects.toThrow(/not authenticated/i);
  });

  it("refuses to attach to another 소유자's 노트", async () => {
    const { asMe, theirs } = await setup();

    await expect(
      asMe.mutation(api.attachments.create, {
        noteId: theirs.note,
        storageId: theirs.storageId,
        fileName: "mine.png",
        mimeType: "image/png",
        size: 4,
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  // The stored file is a reference handed in as an argument just like the 노트
  // is. Without this check a 소유자 can plant another 소유자's file on their own
  // 노트 and have it purged along with their own 첨부.
  it("refuses to attach another 소유자's stored file to my own 노트", async () => {
    const { asMe, theirs } = await setup();
    const myNote = (await asMe.mutation(api.notes.create, {
      title: "내 노트",
    })) as Id<"notes">;

    await expect(
      asMe.mutation(api.attachments.create, {
        noteId: myNote,
        storageId: theirs.storageId,
        fileName: "stolen.png",
        mimeType: "image/png",
        size: 9,
      }),
    ).rejects.toThrow(/not found or not owned/i);
  });

  it("keeps another 소유자's stored file intact when that attach is refused", async () => {
    const { t, asMe, theirs } = await setup();
    const myNote = (await asMe.mutation(api.notes.create, {
      title: "내 노트",
    })) as Id<"notes">;

    await expect(
      asMe.mutation(api.attachments.create, {
        noteId: myNote,
        storageId: theirs.storageId,
        fileName: "stolen.png",
        mimeType: "image/png",
        size: 9,
      }),
    ).rejects.toThrow();

    const stillStored = await t.run(async (ctx) => ctx.storage.getUrl(theirs.storageId));
    expect(stillStored).not.toBeNull();
  });

  it("shows my own 첨부 by id, with a URL to its file", async () => {
    const { t, asMe } = await setup();
    const myNote = (await asMe.mutation(api.notes.create, { title: "내 노트" })) as Id<"notes">;
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["그림"])));
    const attachmentId = await asMe.mutation(api.attachments.create, {
      noteId: myNote,
      storageId,
      fileName: "그림.png",
      mimeType: "image/png",
      size: 6,
    });

    const shown = await asMe.query(api.attachments.get, { attachmentId });
    expect(shown).toMatchObject({ fileName: "그림.png", mimeType: "image/png", size: 6 });
    expect(shown?.url).toMatch(/^https?:/);
  });

  it("shows nothing for another 소유자's 첨부, or an id that is not one", async () => {
    const { asMe, theirs } = await setup();

    expect(await asMe.query(api.attachments.get, { attachmentId: theirs.attachment })).toBeNull();
    expect(await asMe.query(api.attachments.get, { attachmentId: "not-an-id" })).toBeNull();
  });

  it("refuses a second 첨부 on a stored file I already attached", async () => {
    const { t, asMe } = await setup();
    const myNote = (await asMe.mutation(api.notes.create, { title: "내 노트" })) as Id<"notes">;
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["그림"])));
    const meta = { noteId: myNote, storageId, fileName: "그림.png", mimeType: "image/png", size: 6 };
    await asMe.mutation(api.attachments.create, meta);

    await expect(asMe.mutation(api.attachments.create, meta)).rejects.toThrow(/not found or not owned/i);
  });

  describe("applyCreate", () => {
    const FILE = { fileName: "그림.png", mimeType: "image/png", size: 6 };
    async function uploaded() {
      const { t, asMe, theirs } = await setup();
      const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["그림"])));
      return { t, asMe, theirs, storageId };
    }

    it("makes one 첨부 for a key however often it is sent", async () => {
      const { t, asMe, storageId } = await uploaded();
      const noteId = await asMe.mutation(api.notes.create, { title: "내 노트" });
      const send = () => asMe.mutation(api.attachments.applyCreate, { key: "k", noteId, storageId, ...FILE });
      const { attachmentId } = await send();
      expect(await send()).toEqual({ status: "made", attachmentId });
      expect(await asMe.query(api.attachments.get, { attachmentId })).toMatchObject(FILE);
      expect(await t.run((ctx) => ctx.db.get(attachmentId))).toMatchObject({ noteId });
    });

    it("makes it without the 노트 where that is gone, given up, or another's", async () => {
      const { t, asMe, theirs, storageId } = await uploaded();
      const gone = await asMe.mutation(api.notes.create, { title: "지울 노트" });
      await t.run((ctx) => ctx.db.delete(gone));
      const other = await t.run(async (ctx) => ctx.storage.store(new Blob(["둘"])));
      const third = await t.run(async (ctx) => ctx.storage.store(new Blob(["셋"])));
      for (const [key, noteId, file] of [
        ["a", gone, storageId],
        ["b", null, other],
        ["c", theirs.note, third],
      ] as const) {
        const { attachmentId } = await asMe.mutation(api.attachments.applyCreate, { key, noteId, storageId: file, ...FILE });
        expect((await t.run((ctx) => ctx.db.get(attachmentId)))?.noteId).toBeUndefined();
      }
    });

    it("refuses another 소유자's stored file", async () => {
      const { asMe, theirs } = await uploaded();
      await expect(
        asMe.mutation(api.attachments.applyCreate, { key: "k", noteId: null, storageId: theirs.storageId, ...FILE }),
      ).rejects.toThrow(/not found or not owned/i);
    });
  });
});
