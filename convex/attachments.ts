// convex/attachments.ts
//
// Every function here is declared with the 소유자 wrapper (ADR-0002), so the
// owner is already resolved when a handler body starts. Attachments are
// reached through `getOwned`, which also covers the 노트 an attachment hangs
// off — handed in as an argument on create and on listByNote.
//
// Attachment handling using Convex File Storage.
// Upload flow:
//   1. Client calls generateUploadUrl() to get a short-lived upload URL.
//   2. Client POSTs the file to that URL (returns a storageId).
//   3. Client calls create() with the storageId + metadata.

import { v } from "convex/values";
import { findOwned, getOwned, ownerMutation, ownerQuery } from "./owner";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { ATTACHMENT_LIMIT } from "./limits";

/** List all 첨부 for a given 노트. */
export const listByNote = ownerQuery({
  args: { noteId: v.id("notes") },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    return await ctx.db
      .query("attachments")
      .withIndex("by_note", (q) => q.eq("noteId", note._id))
      .take(ATTACHMENT_LIMIT);
  },
});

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
    if (attachment === null) return null;
    const url = await ctx.storage.getUrl(attachment.storageId);
    if (url === null) return null;
    const { _id, fileName, mimeType, size } = attachment;
    return { _id, fileName, mimeType, size, url };
  },
});

/**
 * Generate a short-lived upload URL for Convex File Storage.
 * The client uploads directly to this URL, then calls create() with the
 * returned storageId.
 */
export const generateUploadUrl = ownerMutation({
  args: {},
  handler: async (ctx) => {
    return await ctx.storage.generateUploadUrl();
  },
});

/** Save 첨부 metadata after a successful file upload. */
export const create = ownerMutation({
  args: {
    noteId: v.id("notes"),
    storageId: v.id("_storage"),
    fileName: v.string(),
    mimeType: v.string(),
    size: v.number(),
  },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);

    // The stored file is a reference argument too. Files have no 소유자 field,
    // so the attachment record pointing at one is what establishes who it
    // belongs to: refuse a file already claimed. Otherwise a 소유자 could hang
    // someone else's file off their own 노트 and then delete it through
    // `remove` below — and two records of one 소유자 sharing a file would lose
    // it to the first `remove`.
    //
    // Residual gap: a file uploaded but not yet attached is claimed by nobody,
    // so this cannot catch it. Closing that needs an owner recorded at upload
    // time, which is a schema change beyond ADR-0002 — storage ids are
    // unguessable, so the exposure is a caller re-using an id they already saw.
    const claimed = await ctx.db
      .query("attachments")
      .withIndex("by_storage", (q) => q.eq("storageId", args.storageId))
      .first();
    if (claimed !== null) {
      throw new Error("Not found or not owned: _storage");
    }

    return await ctx.db.insert("attachments", {
      userId: ctx.owner._id,
      noteId: note._id,
      storageId: args.storageId,
      fileName: args.fileName,
      mimeType: args.mimeType,
      size: args.size,
    });
  },
});

/**
 * Delete a 첨부 record and its stored file.
 */
export const remove = ownerMutation({
  args: { attachmentId: v.id("attachments") },
  handler: async (ctx, args) => {
    await removeAttachment(ctx, await getOwned(ctx, "attachments", args.attachmentId));
  },
});

/** A record alone would leave its file behind with nothing pointing at it. */
export async function removeAttachment(ctx: MutationCtx, attachment: Doc<"attachments">): Promise<void> {
  await ctx.storage.delete(attachment.storageId);
  await ctx.db.delete(attachment._id);
}
