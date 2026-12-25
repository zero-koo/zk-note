/// <reference types="vite/client" />
/**
 * A 첨부 lives while a body shows it (ADR-0019): a 노트's body or a
 * 태스크's detail, any number of them. Once none does for the retention, the
 * purge deletes it and its stored file. Showing it again before then keeps it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { ORPHAN_RETENTION_MS } from "./attachments.ts";
import { seedAttachment, twoOwners } from "./fixtures.test.ts";

type Setup = Awaited<ReturnType<typeof twoOwners>>;

const attachmentBlock = (attachmentId: string) => ({ type: "attachment", attrs: { attachmentId } });
const body = (...attachmentIds: string[]) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "본문" }] }, ...attachmentIds.map(attachmentBlock)],
  });
const detail = (...attachmentIds: string[]) => JSON.stringify(attachmentIds.map(attachmentBlock));

async function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const owners = await twoOwners();
  const { t, asMe } = owners;

  const upload = async (noteId: Id<"notes">) => {
    const storageId = await t.run(async (ctx) => ctx.storage.store(new Blob(["그림"])));
    const attachmentId = await asMe.mutation(api.attachments.create, {
      noteId,
      storageId,
      fileName: "그림.png",
      mimeType: "image/png",
      size: 6,
    });
    return { attachmentId, storageId };
  };
  const save = async (noteId: Id<"notes">, doc: string) => {
    const { version } = await asMe.query(api.notes.getBody, { noteId });
    const result = await asMe.mutation(api.notes.saveBody, { noteId, baseVersion: version, doc, saveKey: "k" });
    expect(result.status).toBe("saved");
  };
  const note = (title: string) => asMe.mutation(api.notes.create, { title });
  const shown = async (attachmentId: Id<"attachments">) => (await asMe.query(api.attachments.get, { attachmentId })) !== null;
  const fileKept = async (storageId: Id<"_storage">) => (await t.run(async (ctx) => ctx.storage.getUrl(storageId))) !== null;
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const purge = () => t.mutation(internal.crons.purgeOrphanedAttachments, {});

  return { ...owners, upload, save, note, shown, fileKept, later, purge };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("a 첨부 taken out of every body", () => {
  it("is purged with its stored file once the retention has passed, and not before", async () => {
    const { upload, save, note, shown, fileKept, later, purge } = await setup();
    const noteId = await note("A");
    const { attachmentId, storageId } = await upload(noteId);
    await save(noteId, body(attachmentId));

    await save(noteId, body());
    later(ORPHAN_RETENTION_MS - 1);
    await purge();
    expect(await shown(attachmentId)).toBe(true);

    later(2);
    await purge();
    expect(await shown(attachmentId)).toBe(false);
    expect(await fileKept(storageId)).toBe(false);
  });

  it("is kept when a body shows it again before the retention passes, as ⌘Z does", async () => {
    const { upload, save, note, shown, fileKept, later, purge } = await setup();
    const noteId = await note("A");
    const { attachmentId, storageId } = await upload(noteId);
    await save(noteId, body(attachmentId));

    await save(noteId, body());
    later(ORPHAN_RETENTION_MS / 2);
    await save(noteId, body(attachmentId));
    later(ORPHAN_RETENTION_MS);
    await purge();

    expect(await shown(attachmentId)).toBe(true);
    expect(await fileKept(storageId)).toBe(true);
  });

  it("is counted from when it was taken out last", async () => {
    const { upload, save, note, shown, later, purge } = await setup();
    const noteId = await note("A");
    const { attachmentId } = await upload(noteId);
    await save(noteId, body(attachmentId));
    await save(noteId, body());
    later(ORPHAN_RETENTION_MS / 2);
    await save(noteId, body(attachmentId));
    await save(noteId, body());

    later(ORPHAN_RETENTION_MS / 2 + 1);
    await purge();
    expect(await shown(attachmentId)).toBe(true);
  });
});

describe("a 첨부 in a 충돌 사본", () => {
  it("stays while the 사본 shows it, after the 노트 itself lets it go", async () => {
    const { asMe, upload, save, note, shown, later, purge } = await setup();
    const noteId = await note("A");
    const { attachmentId } = await upload(noteId);
    await save(noteId, body(attachmentId));
    const { version: stale } = await asMe.query(api.notes.getBody, { noteId });
    await save(noteId, body());

    const refused = await asMe.mutation(api.notes.saveBody, {
      noteId,
      baseVersion: stale,
      doc: body(attachmentId),
      saveKey: "다른 기기",
    });
    expect(refused.status).toBe("conflict");
    later(ORPHAN_RETENTION_MS + 1);
    await purge();

    expect(await shown(attachmentId)).toBe(true);
  });
});

describe("a 첨부 copied into another 노트", () => {
  it("stays while either 노트 shows it, and is purged once neither does", async () => {
    const { upload, save, note, shown, later, purge } = await setup();
    const original = await note("원본");
    const copy = await note("복사본");
    const { attachmentId } = await upload(original);
    await save(original, body(attachmentId));
    await save(copy, body(attachmentId));

    await save(original, body());
    later(ORPHAN_RETENTION_MS + 1);
    await purge();
    expect(await shown(attachmentId)).toBe(true);

    await save(copy, body());
    later(ORPHAN_RETENTION_MS + 1);
    await purge();
    expect(await shown(attachmentId)).toBe(false);
  });

  it("stays when the 노트 it was uploaded into is deleted", async () => {
    const { asMe, upload, save, note, shown, later, purge } = await setup();
    const original = await note("원본");
    const copy = await note("복사본");
    const shared = await upload(original);
    const own = await upload(original);
    await save(original, body(shared.attachmentId, own.attachmentId));
    await save(copy, body(shared.attachmentId));

    await asMe.mutation(api.notes.remove, { noteId: original });
    later(ORPHAN_RETENTION_MS + 1);
    await purge();

    expect(await shown(shared.attachmentId)).toBe(true);
    expect(await shown(own.attachmentId)).toBe(false);
  });
});

describe("a 첨부 in a 태스크's detail", () => {
  it("lives while the detail shows it, through the 휴지통, and goes once the 태스크 is purged", async () => {
    const { t, asMe, upload, save, note, shown, later, purge } = await setup();
    const noteId = await note("A");
    const { attachmentId } = await upload(noteId);
    const taskId = await asMe.mutation(api.tasks.create, { title: "할 일", detail: detail(attachmentId) });
    await save(noteId, body());

    await asMe.mutation(api.tasks.trash, { taskId });
    later(ORPHAN_RETENTION_MS + 1);
    await purge();
    expect(await shown(attachmentId)).toBe(true);

    await t.mutation(internal.crons.purgeTrash, {});
    later(ORPHAN_RETENTION_MS + 1);
    await purge();
    expect(await shown(attachmentId)).toBe(false);
  });

  it("follows the detail as it is edited", async () => {
    const { asMe, upload, note, shown, later, purge } = await setup();
    const noteId = await note("A");
    const { attachmentId } = await upload(noteId);
    const taskId = await asMe.mutation(api.tasks.create, { title: "할 일" });
    await asMe.mutation(api.tasks.update, { taskId, detail: detail(attachmentId) });
    later(ORPHAN_RETENTION_MS + 1);
    await purge();
    expect(await shown(attachmentId)).toBe(true);

    await asMe.mutation(api.tasks.update, { taskId, detail: "" });
    later(ORPHAN_RETENTION_MS + 1);
    await purge();
    expect(await shown(attachmentId)).toBe(false);
  });
});

describe("an uploaded 첨부", () => {
  it("is purged when no body ever showed it, as when its upload landed with nowhere to go", async () => {
    const { upload, note, shown, fileKept, later, purge } = await setup();
    const { attachmentId, storageId } = await upload(await note("A"));

    later(ORPHAN_RETENTION_MS + 1);
    await purge();

    expect(await shown(attachmentId)).toBe(false);
    expect(await fileKept(storageId)).toBe(false);
  });
});

describe("another 소유자's 첨부", () => {
  it("is not kept alive by my body naming it", async () => {
    const { t, them, save, note, later, purge } = await setup();
    const theirNote = await t.run(async (ctx) =>
      ctx.db.insert("notes", { userId: them, title: "남의", tags: [], linkedNoteIds: [], isDailyNote: false, updatedAt: 0 }),
    );
    const theirs = await seedAttachment(t, them, theirNote);
    await t.run(async (ctx) => ctx.db.patch(theirs.attachment, { orphanedAt: Date.now() }));
    const mine = await note("A");

    await save(mine, body(theirs.attachment));
    later(ORPHAN_RETENTION_MS + 1);
    await purge();

    expect(await t.run(async (ctx) => ctx.db.get(theirs.attachment))).toBeNull();
  });
});

describe("backfillAttachmentRefs", () => {
  async function savedBeforeCounting({ t, me }: Pick<Setup, "t" | "me">) {
    return await t.run(async (ctx) => {
      const insert = async (shownIn: Id<"notes">) => {
        const storageId = await ctx.storage.store(new Blob(["그림"]));
        return await ctx.db.insert("attachments", {
          userId: me,
          noteId: shownIn,
          storageId,
          fileName: "그림.png",
          mimeType: "image/png",
          size: 6,
        });
      };
      const noteId = await ctx.db.insert("notes", {
        userId: me,
        title: "예전 노트",
        tags: [],
        linkedNoteIds: [],
        isDailyNote: false,
        updatedAt: 0,
      });
      const inBody = await insert(noteId);
      const inDetail = await insert(noteId);
      const unshown = await insert(noteId);
      await ctx.db.insert("noteBodies", { userId: me, noteId, doc: body(inBody), version: 1, text: "본문" });
      const task = { userId: me, title: "할 일", status: "todo" as const, tags: [], sortOrder: 0, updatedAt: 0 };
      await ctx.db.insert("tasks", { ...task, detail: detail(inDetail) });
      await ctx.db.insert("tasks", { ...task, detail: "마크다운 시절의 상세" });
      return { inBody, inDetail, unshown };
    });
  }

  it("counts what bodies and details show and orphans the rest, past a detail still in markdown, and can run again", async () => {
    const owners = await setup();
    const { t, shown, later, purge } = owners;
    const { inBody, inDetail, unshown } = await savedBeforeCounting(owners);

    await t.mutation(internal.backfillAttachmentRefs.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.mutation(internal.backfillAttachmentRefs.run, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    later(ORPHAN_RETENTION_MS + 1);
    await purge();

    expect(await shown(inBody)).toBe(true);
    expect(await shown(inDetail)).toBe(true);
    expect(await shown(unshown)).toBe(false);
  });
});

describe("crons.purgeOrphanedAttachments", () => {
  it("keeps going past one batch until every expired 첨부 is gone", async () => {
    const { t, me, later, purge } = await setup();
    await t.run(async (ctx) => {
      const noteId = await ctx.db.insert("notes", {
        userId: me,
        title: "A",
        tags: [],
        linkedNoteIds: [],
        isDailyNote: false,
        updatedAt: 0,
      });
      for (let i = 0; i < 150; i++) {
        const storageId = await ctx.storage.store(new Blob([`파일 ${i}`]));
        await ctx.db.insert("attachments", {
          userId: me,
          noteId,
          storageId,
          fileName: `${i}.png`,
          mimeType: "image/png",
          size: 4,
          orphanedAt: Date.now(),
        });
      }
    });

    later(ORPHAN_RETENTION_MS + 1);
    await purge();
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run(async (ctx) => ctx.db.query("attachments").collect())).toEqual([]);
  });
});
