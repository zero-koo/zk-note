// convex/attachments.ts
//
// Every function here is declared with the 소유자 wrapper (ADR-0002), so the
// owner is already resolved when a handler body starts. Attachments are
// reached through `findOwned`, and the 노트 an upload goes into is checked
// on create.
//
// Attachment handling using Convex File Storage.
// Upload flow:
//   1. Client calls generateUploadUrl() to get a short-lived upload URL.
//   2. Client POSTs the file to that URL (returns a storageId).
//   3. Client calls applyCreate(), or create(), with the storageId + metadata,
//      an image's size among them. One without it is given it by
//      recordImageSize() when it is first drawn.
//
// A 첨부 lives while a body shows it (ADR-0019). Bodies hold only its id
// (ADR-0014): a 노트's body or a 태스크's detail, any number of them. Each
// save matches `attachmentRefs` to the body. A 첨부 no body shows is marked
// `orphanedAt`, and the purge in `crons.ts` deletes it and its file once
// `ORPHAN_RETENTION_MS` has passed with nothing showing it again.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { type AttachmentMade, applyOnce } from "./appliedEdits.ts";
import { imageSizeValidator, plausibleSize } from "./imageSize.ts";
import { NOTE_VERSION_RETENTION_MS } from "./limits.ts";
import { type DocNode, docAttachmentIds } from "./noteDoc.ts";
import { findOwned, getOwned, type OwnerMutationCtx, ownerMutation, ownerQuery } from "./owner.ts";

/**
 * How long a 첨부 no body shows is kept before it is purged. ⌘Z, a draft
 * left on a device (ADR-0015) or a 충돌 사본 can show it again meanwhile.
 * It was in a body until then, so the 지난 기록 may show it for as long as
 * that keeps a body (ADR-0052). The two days on top are for the purges, which
 * run once a day and not at the same time.
 */
export const ORPHAN_RETENTION_MS = NOTE_VERSION_RETENTION_MS + 2 * 24 * 60 * 60 * 1000;

/** A body that can show 첨부: a 노트's, or a 태스크's detail. */
export type AttachmentHolder = Id<"notes"> | Id<"tasks">;

/**
 * What a 노트 body needs to show one 첨부, or null when it is gone or not the
 * 소유자's. The body holds only the id (ADR-0014), so the file's URL is looked
 * up each time it is shown. Takes any string because the id comes out of a
 * body, which is whatever the client saved.
 */
export const get = ownerQuery({
  args: { attachmentId: v.string() },
  handler: async (ctx, args) => {
    const attachment = await findOwned(ctx, "attachments", args.attachmentId);
    if (attachment === null) {
      return null;
    }
    const url = await ctx.storage.getUrl(attachment.storageId);
    if (url === null) {
      return null;
    }
    const { _id, fileName, mimeType, size, imageSize } = attachment;
    return { _id, fileName, mimeType, size, url, imageSize };
  },
});

/**
 * Generate a short-lived upload URL for Convex File Storage.
 * The client uploads directly to this URL, then calls create() with the
 * returned storageId.
 */
export const generateUploadUrl = ownerMutation({
  args: {},
  handler: async (ctx) => await ctx.storage.generateUploadUrl(),
});

/** Makes an 첨부 of the 소유자 out of an uploaded file. */
export async function createAttachment(
  ctx: OwnerMutationCtx,
  {
    storageId,
    imageSize,
    ...about
  }: Pick<Doc<"attachments">, "noteId" | "storageId" | "fileName" | "mimeType" | "size" | "imageSize">,
): Promise<Id<"attachments">> {
  // The stored file is a reference argument too. Files have no 소유자 field,
  // so the attachment record pointing at one is what establishes who it
  // belongs to: refuse a file already claimed. Otherwise a 소유자 could hang
  // someone else's file off their own 노트 and leave it to be purged with
  // their own 첨부 — and two records of one 소유자 sharing a file would lose
  // it to the first purge.
  //
  // Residual gap: a file uploaded but not yet attached is claimed by nobody,
  // so this cannot catch it. Closing that needs an owner recorded at upload
  // time, which is a schema change beyond ADR-0002 — storage ids are
  // unguessable, so the exposure is a caller re-using an id they already saw.
  const claimed = await ctx.db
    .query("attachments")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  if (claimed !== null) {
    throw new Error("Not found or not owned: _storage");
  }

  // No body shows it until the one it was put into is saved.
  return await ctx.db.insert("attachments", {
    userId: ctx.owner._id,
    storageId,
    ...about,
    imageSize: plausibleSize(imageSize),
    orphanedAt: Date.now(),
  });
}

/** Save 첨부 metadata after a successful file upload. */
export const create = ownerMutation({
  args: {
    noteId: v.id("notes"),
    storageId: v.id("_storage"),
    fileName: v.string(),
    mimeType: v.string(),
    size: v.number(),
    imageSize: v.optional(imageSizeValidator),
  },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    return await createAttachment(ctx, { ...args, noteId: note._id });
  },
});

/**
 * `create`, once for each `key` (ADR-0026). The 노트 may have been deleted for
 * good since: what was written in it goes into a 충돌 사본, which shows the 첨부.
 */
export const applyCreate = ownerMutation({
  args: {
    key: v.string(),
    noteId: v.union(v.id("notes"), v.null()),
    storageId: v.id("_storage"),
    fileName: v.string(),
    mimeType: v.string(),
    size: v.number(),
    imageSize: v.optional(imageSizeValidator),
  },
  handler: async (ctx, { key, noteId, ...file }): Promise<AttachmentMade> =>
    await applyOnce(ctx, key, async (): Promise<AttachmentMade> => {
      const note = noteId && (await findOwned(ctx, "notes", noteId));
      return { status: "made", attachmentId: await createAttachment(ctx, { ...file, noteId: note?._id }) };
    }),
});

/**
 * Notes how large an image is that was uploaded without its size, by the
 * client that just drew it. The first to say so is taken at its word: what an
 * 첨부 holds never changes, so there is one write for each image ever.
 */
export const recordImageSize = ownerMutation({
  args: { attachmentId: v.id("attachments"), imageSize: imageSizeValidator },
  handler: async (ctx, { attachmentId, imageSize }) => {
    const attachment = await findOwned(ctx, "attachments", attachmentId);
    const size = plausibleSize(imageSize);
    if (attachment === null || attachment.imageSize !== undefined || size === undefined) {
      return;
    }
    await ctx.db.patch(attachmentId, { imageSize: size });
  },
});

/**
 * Match the `attachmentRefs` rows of `holderId` to the 첨부 blocks in `doc`:
 * one per 첨부 of the 소유자 it shows. A 첨부 it starts showing is no longer
 * orphaned. One it stops showing that no other body shows becomes orphaned.
 */
export async function indexAttachmentRefs(
  ctx: Pick<OwnerMutationCtx, "db" | "owner">,
  holderId: AttachmentHolder,
  doc: DocNode,
): Promise<void> {
  const wanted = new Set<Id<"attachments">>();
  for (const id of docAttachmentIds(doc)) {
    const attachment = await findOwned(ctx, "attachments", id);
    if (attachment === null) {
      continue;
    }
    wanted.add(attachment._id);
    if (attachment.orphanedAt !== undefined) {
      await ctx.db.patch(attachment._id, { orphanedAt: undefined });
    }
  }
  await matchRefs(ctx.db, holderId, wanted, ctx.owner._id);
}

/** Forget every 첨부 a body showed, for a body that is going away. */
export async function dropAttachmentRefs(ctx: Pick<MutationCtx, "db">, holderId: AttachmentHolder): Promise<void> {
  await matchRefs(ctx.db, holderId, new Set(), null);
}

/**
 * Leave `holderId` with exactly one row per 첨부 in `shown`, all of them
 * `userId`'s. A 첨부 that loses its last row is orphaned.
 */
async function matchRefs(
  db: MutationCtx["db"],
  holderId: AttachmentHolder,
  shown: ReadonlySet<Id<"attachments">>,
  userId: Id<"users"> | null,
): Promise<void> {
  const missing = new Set(shown);
  // Bounded by the 첨부 one body can hold.
  const rows = await db
    .query("attachmentRefs")
    .withIndex("by_holder", (q) => q.eq("holderId", holderId))
    .collect();
  for (const row of rows) {
    if (missing.delete(row.attachmentId)) {
      continue;
    }
    await db.delete(row._id);
    await orphanIfUnshown(db, row.attachmentId);
  }
  if (userId === null) {
    return;
  }
  for (const attachmentId of missing) {
    await db.insert("attachmentRefs", { userId, holderId, attachmentId });
  }
}

/** Mark a 첨부 no body shows as orphaned, from now. One already marked keeps its time. */
export async function orphanIfUnshown(db: MutationCtx["db"], attachmentId: Id<"attachments">): Promise<void> {
  const ref = await db
    .query("attachmentRefs")
    .withIndex("by_attachment", (q) => q.eq("attachmentId", attachmentId))
    .first();
  if (ref !== null) {
    return;
  }
  const attachment = await db.get(attachmentId);
  if (attachment !== null && attachment.orphanedAt === undefined) {
    await db.patch(attachmentId, { orphanedAt: Date.now() });
  }
}

/** Delete an orphaned 첨부 for good, its stored file with it. */
export async function purgeAttachment(ctx: MutationCtx, attachment: Doc<"attachments">): Promise<void> {
  await ctx.storage.delete(attachment.storageId);
  await ctx.db.delete(attachment._id);
}
