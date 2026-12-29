// convex/crons.ts
//
// Scheduled jobs. They run with no caller, so like the one-off backfills they
// are internal functions outside the 소유자 wrapper (ADR-0002).

import { cronJobs } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { AGENT_EDIT_RETENTION_MS } from "./agentEdits.ts";
import { APPLIED_EDIT_RETENTION_MS } from "./appliedEdits.ts";
import { ORPHAN_RETENTION_MS, purgeAttachment } from "./attachments.ts";
import { NOTE_VERSION_RETENTION_MS, TRASH_RETENTION_MS } from "./limits.ts";
import { deleteNote } from "./notes.ts";
import { continueRename } from "./tags.ts";
import { deleteTask } from "./tasks.ts";
import { indexTaskText } from "./taskTexts.ts";
import { internalMutation } from "./trackedDb.ts";
import { purgeSeen as purgeSeenIn, seenValidator } from "./trash.ts";

const PURGE_BATCH = 100;

/** `agentEdits` and `noteVersions` rows hold or name a whole body each, up to 1 MB: this many fit in what one mutation may read. */
const BODY_BATCH = 10;

/**
 * Delete for good the 태스크 that have sat in the 휴지통 past
 * `TRASH_RETENTION_MS`, every 소유자's, a batch at a time (ADR-0017).
 */
export const purgeTrash = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - TRASH_RETENTION_MS;
    const expired = await ctx.db
      .query("tasks")
      .withIndex("by_deleted_at", (q) => q.gt("deletedAt", 0).lt("deletedAt", cutoff))
      .take(PURGE_BATCH);
    for (const task of expired) {
      await deleteTask(ctx, task._id);
    }
    if (expired.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.purgeTrash, {});
    }
    return { purged: expired.length };
  },
});

/**
 * Delete for good the 노트 that have sat in the 휴지통 past
 * `TRASH_RETENTION_MS`, every 소유자's (ADR-0029). One at a time: a body may be
 * 1 MiB of the 16 a transaction reads. One with more 태스크 than a run
 * unlinks is still the first in line for the next.
 */
export const purgeTrashedNotes = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - TRASH_RETENTION_MS;
    const expired = await ctx.db
      .query("notes")
      .withIndex("by_deleted_at", (q) => q.gt("deletedAt", 0).lt("deletedAt", cutoff))
      .first();
    if (expired === null) {
      return;
    }
    await deleteNote(ctx, expired._id, PURGE_BATCH);
    await ctx.scheduler.runAfter(0, internal.crons.purgeTrashedNotes, {});
  },
});

/** Go on with what the 소유자 had deleted for good where one transaction had no room for it (`trash.purge`, ADR-0060). */
export const purgeSeen = internalMutation({
  args: { userId: v.id("users"), seen: v.array(seenValidator) },
  handler: async (ctx, { userId, seen }) => {
    await purgeSeenIn(ctx, userId, seen);
  },
});

/**
 * Delete for good the 첨부 no body has shown for `ORPHAN_RETENTION_MS`,
 * their stored files with them, a batch at a time (ADR-0019).
 */
export const purgeOrphanedAttachments = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - ORPHAN_RETENTION_MS;
    const expired = await ctx.db
      .query("attachments")
      .withIndex("by_orphaned_at", (q) => q.gt("orphanedAt", 0).lt("orphanedAt", cutoff))
      .take(PURGE_BATCH);
    for (const attachment of expired) {
      await purgeAttachment(ctx, attachment);
    }
    if (expired.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.purgeOrphanedAttachments, {});
    }
    return { purged: expired.length };
  },
});

/** Forget the keys of edits applied longer than `APPLIED_EDIT_RETENTION_MS` ago, a batch at a time (ADR-0026). */
export const purgeAppliedEdits = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - APPLIED_EDIT_RETENTION_MS;
    const expired = await ctx.db
      .query("appliedEdits")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
      .take(PURGE_BATCH);
    for (const edit of expired) {
      await ctx.db.delete(edit._id);
    }
    if (expired.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.purgeAppliedEdits, {});
    }
    return { purged: expired.length };
  },
});

/** Forget the bodies agents replaced longer than `AGENT_EDIT_RETENTION_MS` ago, a batch at a time (ADR-0030). */
export const purgeAgentEdits = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - AGENT_EDIT_RETENTION_MS;
    const expired = await ctx.db
      .query("agentEdits")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
      .take(BODY_BATCH);
    for (const edit of expired) {
      await ctx.db.delete(edit._id);
    }
    if (expired.length === BODY_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.purgeAgentEdits, {});
    }
    return { purged: expired.length };
  },
});

/** Forget what else agents changed of 노트, as long ago (ADR-0040). */
export const purgeAgentNoteChanges = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - AGENT_EDIT_RETENTION_MS;
    const expired = await ctx.db
      .query("agentNoteChanges")
      .withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff))
      .take(PURGE_BATCH);
    for (const row of expired) {
      await ctx.db.delete(row._id);
    }
    if (expired.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.purgeAgentNoteChanges, {});
    }
    return { purged: expired.length };
  },
});

/** Forget the addresses that no longer work (ADR-0041). */
export const purgeFileGrants = internalMutation({
  args: {},
  handler: async (ctx) => {
    const expired = await ctx.db
      .query("fileGrants")
      .withIndex("by_expires_at", (q) => q.lte("expiresAt", Date.now()))
      .take(PURGE_BATCH);
    for (const grant of expired) {
      await ctx.db.delete(grant._id);
    }
    if (expired.length === PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.purgeFileGrants, {});
    }
    return { purged: expired.length };
  },
});

/** Forget the bodies agents replaced in a 노트 that was deleted, a batch at a time. */
export const dropAgentEdits = internalMutation({
  args: { noteId: v.id("notes") },
  handler: async (ctx, { noteId }) => {
    const edits = await ctx.db
      .query("agentEdits")
      .withIndex("by_note_and_version", (q) => q.eq("noteId", noteId))
      .take(BODY_BATCH);
    for (const edit of edits) {
      await ctx.db.delete(edit._id);
    }
    if (edits.length === BODY_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.dropAgentEdits, { noteId });
    }
  },
});

/** Delete a batch of `versions`, bodies and all. Returns whether there may be more. */
async function dropVersions(
  ctx: MutationCtx,
  versions: { take: (n: number) => Promise<Doc<"noteVersions">[]> },
): Promise<boolean> {
  const some = await versions.take(BODY_BATCH);
  for (const { _id, bodyId } of some) {
    await ctx.db.delete(bodyId);
    await ctx.db.delete(_id);
  }
  return some.length === BODY_BATCH;
}

/** Forget the 지난 기록 older than `NOTE_VERSION_RETENTION_MS`, a batch at a time (ADR-0052). */
export const purgeNoteVersions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - NOTE_VERSION_RETENTION_MS;
    const expired = ctx.db.query("noteVersions").withIndex("by_creation_time", (q) => q.lt("_creationTime", cutoff));
    if (await dropVersions(ctx, expired)) {
      await ctx.scheduler.runAfter(0, internal.crons.purgeNoteVersions, {});
    }
  },
});

/** Forget the 지난 기록 of a 노트 that was deleted, a batch at a time. */
export const dropNoteVersions = internalMutation({
  args: { noteId: v.id("notes") },
  handler: async (ctx, { noteId }) => {
    if (
      await dropVersions(
        ctx,
        ctx.db.query("noteVersions").withIndex("by_note", (q) => q.eq("noteId", noteId)),
      )
    ) {
      await ctx.scheduler.runAfter(0, internal.crons.dropNoteVersions, { noteId });
    }
  },
});

/** Go on with a rename of a 태그 in the 노트 the transaction before had no room for (`tags.rename`, ADR-0038). */
export const renameTag = internalMutation({
  args: { renameId: v.id("tagRenames") },
  handler: async (ctx, { renameId }) => {
    const rename = await ctx.db.get(renameId);
    const owner = rename && (await ctx.db.get(rename.userId));
    if (owner !== null) {
      await continueRename({ ...ctx, owner }, renameId);
    }
  },
});

/** Match the search text of 태스크 to them where the change to them left no room for it (`trashTasks`). */
export const indexTaskTexts = internalMutation({
  args: { taskIds: v.array(v.id("tasks")) },
  handler: async (ctx, { taskIds }) => {
    for (const taskId of taskIds.slice(0, PURGE_BATCH)) {
      await indexTaskText(ctx, taskId);
    }
    if (taskIds.length > PURGE_BATCH) {
      await ctx.scheduler.runAfter(0, internal.crons.indexTaskTexts, { taskIds: taskIds.slice(PURGE_BATCH) });
    }
  },
});

const crons = cronJobs();

crons.interval("purge trash", { hours: 24 }, internal.crons.purgeTrash, {});
crons.interval("purge trashed notes", { hours: 24 }, internal.crons.purgeTrashedNotes, {});
crons.interval("purge orphaned attachments", { hours: 24 }, internal.crons.purgeOrphanedAttachments, {});
crons.interval("purge applied edits", { hours: 24 }, internal.crons.purgeAppliedEdits, {});
crons.interval("purge agent edits", { hours: 24 }, internal.crons.purgeAgentEdits, {});
crons.interval("purge agent note changes", { hours: 24 }, internal.crons.purgeAgentNoteChanges, {});
crons.interval("purge note versions", { hours: 24 }, internal.crons.purgeNoteVersions, {});
crons.interval("purge file grants", { hours: 24 }, internal.crons.purgeFileGrants, {});
crons.interval("tell late due reminders", { hours: 1 }, internal.reminderJobs.tellLate, {});

export default crons;
