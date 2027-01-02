// convex/notes.ts
//
// Every function here is declared with the 소유자 wrapper (ADR-0002), so the
// owner is already resolved when a handler body starts. Notes are reached
// through `getOwned`, which also covers the references handed in as arguments
// — the 폴더 a note belongs to, and the 노트 it links to.
//
// A 노트's body lives in `noteBodies`, one ProseMirror JSON document per
// 노트, written only through `saveOver` and `saveConflictCopy` (ADR-0014). Everything else here
// works on the metadata in `notes` and never reads a body.
//
// A 노트 in the 휴지통 (ADR-0029) is left out by every reader but `get`,
// `getBody` and `trashed`. Its derived rows stay, so it comes back whole.

import { v } from "convex/values";
import { internal } from "./_generated/api.js";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx } from "./_generated/server.js";
import { addedByAgents, editMaking, withAdditions } from "./agentAdditions.ts";
import { dropChanges } from "./agentNoteChange.ts";
import {
  applyOnce,
  type BodyResult,
  type MoveResult,
  type NoteMade,
  type TitleResult,
  type TrashResult,
} from "./appliedEdits.ts";
import { dropAttachmentRefs, indexAttachmentRefs } from "./attachments.ts";
import { dropFavorite } from "./favorites.ts";
import { type BodyAuthor, keepReplaced } from "./keptVersions.ts";
import {
  LINK_PICKER_LIMIT,
  LINK_TARGET_LIMIT,
  LIST_LIMIT,
  NOTE_TASK_LIMIT,
  SEARCH_LIMIT,
  TRASH_RETENTION_MS,
} from "./limits.ts";
import {
  BODY_MAX_BYTES,
  type DocNode,
  docBytes,
  docLinkContexts,
  docTaskIds,
  EMPTY_DOC,
  FIRST_VERSION,
  type LinkContext,
  parseDoc,
  searchText,
  withDropped,
} from "./noteDoc.ts";
import type { OwnerMutationCtx, OwnerQueryCtx, Reader } from "./owner.ts";
import { findOwned, getOwned, getOwnedIfPresent, ownerMutation, ownerQuery } from "./owner.ts";
import { docTags, type Retag, retagged } from "./tagText.ts";
import { trashAsMade } from "./taskTree.ts";

/** `findOwned` for a 노트, answering `null` for one in the 휴지통 too. */
export async function findLiveNote(ctx: Reader, noteId: string): Promise<Doc<"notes"> | null> {
  const note = await findOwned(ctx, "notes", noteId);
  return note?.deletedAt === undefined ? note : null;
}

/** List 노트 for the 소유자, optionally filtered by 폴더. */
export const list = ownerQuery({
  args: {
    folderId: v.optional(v.id("folders")),
  },
  handler: async (ctx, args) => {
    if (args.folderId !== undefined) {
      await getOwned(ctx, "folders", args.folderId);
      return await ctx.db
        .query("notes")
        .withIndex("by_folder", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("folderId", args.folderId))
        .order("desc")
        .take(LIST_LIMIT);
    }
    return await ctx.db
      .query("notes")
      .withIndex("by_updated", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined))
      .order("desc")
      .take(LIST_LIMIT);
  },
});

/**
 * Get a single 노트 by ID. One in the 휴지통 is refused like one that is gone,
 * unless `withTrashed` says the app can tell it by its `deletedAt`: an app from
 * before the 휴지통 had 노트 would open it for editing.
 */
export const get = ownerQuery({
  args: { noteId: v.id("notes"), withTrashed: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    if (note.deletedAt !== undefined && !args.withTrashed) {
      throw new Error("Note is in the trash");
    }
    return note;
  },
});

/** Create a new 노트 with an empty body. 데일리 노트 come from `dayNote` instead. */
export const create = ownerMutation({
  args: {
    title: v.string(),
    folderId: v.optional(v.id("folders")),
    tags: v.optional(v.array(v.string())),
  },
  // `tags` is taken and left unread: a 노트 has the 태그 in its body (ADR-0038).
  handler: async (ctx, { title, folderId }) => {
    await getOwnedIfPresent(ctx, "folders", folderId);
    return await createNote(ctx, { title, folderId });
  },
});

/** `create` once per `key` (ADR-0026). A 폴더 deleted meanwhile does not hold the 노트 back. */
export const applyCreate = ownerMutation({
  args: { key: v.string(), title: v.string(), folderId: v.optional(v.id("folders")) },
  handler: async (ctx, { key, title, folderId }): Promise<NoteMade> =>
    await applyOnce(ctx, key, async (): Promise<NoteMade> => {
      const folder = folderId && (await findOwned(ctx, "folders", folderId));
      const noteId = await createNote(ctx, { title, folderId: folder?._id });
      return { status: "made", noteId, without: folder === null ? ["folder"] : [] };
    }),
});

/** `create` for the app and for an agent, which names its request in `saveKey` (ADR-0030). The caller has checked that `folderId` and `projectId` are the 소유자's. */
export async function createNote(
  ctx: OwnerMutationCtx,
  {
    title,
    folderId,
    projectId,
    saveKey,
  }: { title: string; folderId?: Id<"folders">; projectId?: Id<"projects">; saveKey?: string },
): Promise<Id<"notes">> {
  const noteId = await ctx.db.insert("notes", {
    userId: ctx.owner._id,
    title,
    folderId,
    projectId,
    tags: [],
    linkedNoteIds: [],
    isDailyNote: false,
    saveKey,
    updatedAt: Date.now(),
  });
  await insertEmptyBody(ctx, noteId);
  return noteId;
}

/** The body every new 노트 starts with, 데일리 노트 included. */
export async function insertEmptyBody(ctx: OwnerMutationCtx, noteId: Id<"notes">): Promise<void> {
  await ctx.db.insert("noteBodies", {
    userId: ctx.owner._id,
    noteId,
    doc: EMPTY_DOC,
    version: FIRST_VERSION,
    text: "",
  });
}

/** Update a 노트's title or 폴더. Bumps updatedAt. `tags` is left unread, as in `create`. The body goes through `saveBody` or `applyBody`. */
// `isDailyNote` and `dailyNoteDate` are intentionally NOT updatable here —
// daily-note identity is immutable after creation (CONTEXT.md).
export const update = ownerMutation({
  args: {
    noteId: v.id("notes"),
    title: v.optional(v.string()),
    folderId: v.optional(v.id("folders")),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    await getOwnedIfPresent(ctx, "folders", args.folderId);

    const patch: Partial<Doc<"notes">> = { updatedAt: Date.now() };
    if (args.title !== undefined) {
      patch.title = args.title;
    }
    if (args.folderId !== undefined) {
      patch.folderId = args.folderId;
    }
    await ctx.db.patch(note._id, patch);
  },
});

async function findBody(ctx: { db: OwnerQueryCtx["db"] }, noteId: Id<"notes">) {
  return await ctx.db
    .query("noteBodies")
    .withIndex("by_note", (q) => q.eq("noteId", noteId))
    .unique();
}

/** The body of a 노트 that is there. */
export async function bodyOf(ctx: { db: OwnerQueryCtx["db"] }, noteId: Id<"notes">): Promise<Doc<"noteBodies">> {
  const body = await findBody(ctx, noteId);
  if (body === null) {
    throw new Error("Note has no body");
  }
  return body;
}

/**
 * A 노트's body: the stored document and its version. Every 노트 is made
 * with one (`insertEmptyBody`, ADR-0014).
 */
export const getBody = ownerQuery({
  args: { noteId: v.id("notes") },
  handler: async (ctx, args): Promise<{ doc: string; version: number }> => {
    const note = await getOwned(ctx, "notes", args.noteId);
    const body = await bodyOf(ctx, note._id);
    return { doc: body.doc, version: body.version };
  },
});

/** What a 충돌 사본's title adds to the title of the 노트 it was refused from. */
const CONFLICT_COPY_SUFFIX = " (충돌 사본)";

/**
 * Save a 노트's body, if nobody else has since `baseVersion`, the version
 * the editor started from.
 *
 * A stale base is not an error but an expected outcome (ADR-0014). The 노트
 * keeps what was saved first, and the refused document goes into a 충돌
 * 사본: a new 노트 in the same 폴더 and 프로젝트, whose id the answer carries. `saveKey`
 * names the run of edits the document came from. The same key arriving
 * again — a retry, or later edits on the same stale base — updates that
 * 사본 rather than making another, unless the 사본 has been edited since.
 * A refused document the 노트 already holds loses nothing, so it is
 * answered as saved: a save replayed after it landed.
 *
 * A 노트 in the 휴지통 takes no document, whatever its base. Written there it
 * would be purged with the 노트, unseen (ADR-0029).
 *
 * A save made on the version before a rename of 태그 is not stale (ADR-0038):
 * it is put under the rename, which stays a version of its own. The answer is
 * the version before that one, so the editor takes in the renamed text next.
 *
 * The search text, `linkedNoteIds`, the `noteLinks` rows behind
 * backlinks, the 태그 with their `noteTags` rows, the `noteTaskRefs` rows and
 * the `attachmentRefs` rows are derived here from the document.
 * Links to anything that is not one of the 소유자's 노트 are left out.
 */
export const saveBody = ownerMutation({
  args: {
    noteId: v.id("notes"),
    baseVersion: v.number(),
    doc: v.string(),
    saveKey: v.string(),
  },
  handler: async (ctx, { noteId, ...save }) =>
    await saveOver(ctx, await getOwned(ctx, "notes", noteId), { ...save, by: undefined }),
});

/**
 * `saveBody` on a 노트 already read. An agent's changes are saved by it too
 * (ADR-0030), and a 지난 모습 put back (ADR-0052): `by` says so. An app may be
 * from before something in the body and have dropped it (`withDropped`). The
 * `doc` of the others is made here.
 *
 * What was written on a new 데일리 노트 while it was blank takes the place of
 * the 템플릿 another device started that day from meanwhile, 태스크 and all
 * (ADR-0046): nobody has written in it, so nothing is lost.
 *
 * What agents have only put above and below the version this was made on stays
 * around it, as a version of its own (ADR-0030). The answer is the version
 * before that one, as for a rename.
 */
export async function saveOver(
  ctx: OwnerMutationCtx,
  note: Doc<"notes">,
  { baseVersion, doc: sent, saveKey, by }: { baseVersion: number; doc: string; saveKey: string; by: BodyAuthor | undefined },
): Promise<{ status: "saved"; version: number } | { status: "conflict"; version: number; copyId: Id<"notes"> }> {
  const body = await bodyOf(ctx, note._id);
  const current = body.version;
  const retags = body.retags ?? [];
  const missedRetags = retags.filter(({ version }) => version > baseVersion);
  const templateAt = baseVersion === FIRST_VERSION ? body.templateAt : undefined;
  const isAsTemplate = templateAt !== undefined && body.by?.kind !== "agent";
  // Nothing but the renames came after the version this was made on.
  const isCurrent = isAsTemplate || current - baseVersion === missedRetags.length;
  const seen = templateAt === undefined ? baseVersion : FIRST_VERSION + 1;
  const added = isCurrent || by !== undefined ? null : await addedByAgents(ctx, body, seen);
  // One moved up since may be in the text a refused save was made on.
  const lacking = isCurrent ? missedRetags : retags.filter(({ made }) => made > baseVersion);
  const last = templateAt === undefined ? (added?.before ?? body.doc) : EMPTY_DOC;
  const doc = by === undefined ? JSON.stringify(withDropped(renamed(sent, lacking), parseDoc(last))) : sent;
  const hasAdditions = added !== null && added.above.length + added.below.length > 0;
  const together = added && JSON.stringify(withAdditions(parseDoc(doc), added));
  const fits = together !== null && docBytes(together) <= BODY_MAX_BYTES;
  if ((isCurrent || fits) && note.deletedAt === undefined) {
    const version = await writeBody(ctx, note._id, body, {
      doc: together ?? doc,
      saveKey,
      by,
      missedRetags: isCurrent ? missedRetags : [],
      hasAdditions,
    });
    if (hasAdditions) {
      const made = { version: version + 1, runBaseVersion: version, doc };
      // No request made it, so none sent again is taken for it.
      await ctx.db.insert("agentEdits", {
        ...{ userId: ctx.owner._id, noteId: note._id, requestHash: "" },
        ...{ ...made, ...added.row },
      });
    }
    if (templateAt !== undefined) {
      await trashAsMade(ctx, docTaskIds(parseDoc(added?.before ?? body.doc)), templateAt);
    }
    return { status: "saved", version };
  }
  if (body.doc === doc) {
    return { status: "saved", version: current - missedRetags.length };
  }
  const merged = await editMaking(ctx, note._id, current);
  if (merged?.mergedSince !== undefined && merged.doc === doc) {
    return { status: "saved", version: merged.runBaseVersion };
  }
  const { title, projectId } = note;
  const folderId = await folderStillThere(ctx, note);
  const copyId = await saveConflictCopy(ctx, { title, folderId, projectId, doc, saveKey });
  return { status: "conflict", version: current, copyId };
}

/**
 * `saveBody` for an edit kept on the device until it is answered (ADR-0026):
 * the same `key` is applied once, however often it arrives. The document of a
 * 노트 deleted meanwhile goes into a 충돌 사본 too. That of one deleted for good
 * is named after `title`, the last title the device saw.
 */
export const applyBody = ownerMutation({
  args: {
    key: v.string(),
    noteId: v.id("notes"),
    title: v.string(),
    baseVersion: v.number(),
    doc: v.string(),
    saveKey: v.string(),
  },
  handler: async (ctx, { key, noteId, title, baseVersion, doc, saveKey }): Promise<BodyResult> =>
    await applyOnce(ctx, key, async (): Promise<BodyResult> => {
      const note = await findOwned(ctx, "notes", noteId);
      if (note === null) {
        const copyId = await saveConflictCopy(ctx, { title, doc, saveKey });
        return { status: "copied", copyId, isNoteGone: true };
      }
      const saved = await saveOver(ctx, note, { baseVersion, doc, saveKey, by: undefined });
      if (saved.status === "saved") {
        return saved;
      }
      return { status: "copied", copyId: saved.copyId, isNoteGone: note.deletedAt !== undefined };
    }),
});

/**
 * Rename a 노트 from the title the device saw, once per `key` (ADR-0026). A
 * title given elsewhere meanwhile stays, and is answered for the 사용자 to
 * choose. `from` is null when it is not known, and only fits the same title.
 * One in the 휴지통 answers as any other: it may come back.
 */
export const applyTitle = ownerMutation({
  args: {
    key: v.string(),
    noteId: v.id("notes"),
    from: v.union(v.string(), v.null()),
    to: v.string(),
  },
  handler: async (ctx, { key, noteId, from, to }): Promise<TitleResult> =>
    await applyOnce(ctx, key, async (): Promise<TitleResult> => {
      const note = await findOwned(ctx, "notes", noteId);
      if (note === null) {
        return { status: "kept", title: null };
      }
      if (note.title === to) {
        return { status: "renamed" };
      }
      if (note.title !== from) {
        return { status: "kept", title: note.title };
      }
      await setTitle(ctx, note._id, to);
      return { status: "renamed" };
    }),
});

/** Links to the 노트 show it by the title it has now, so none is written anew (ADR-0011). */
export async function setTitle(ctx: OwnerMutationCtx, noteId: Id<"notes">, title: string): Promise<void> {
  await ctx.db.patch(noteId, { title, updatedAt: Date.now() });
}

/**
 * Put a refused document in the 충돌 사본 its run of edits already has, or in
 * a new one if that is in the 휴지통. `title` is that of what it was refused from.
 */
export async function saveConflictCopy(
  ctx: OwnerMutationCtx,
  copyOf: { title: string; folderId?: Id<"folders">; projectId?: Id<"projects">; doc: string; saveKey: string },
): Promise<Id<"notes">> {
  const { title, folderId, projectId, doc, saveKey } = copyOf;
  const last = await ctx.db
    .query("notes")
    .withIndex("by_save_key", (q) => q.eq("userId", ctx.owner._id).eq("saveKey", saveKey))
    .order("desc")
    .first();
  const lastBody = last !== null && last.deletedAt === undefined ? await findBody(ctx, last._id) : null;
  const body = lastBody?.saveKey === saveKey ? lastBody : null;
  const copyId =
    body?.noteId ??
    (await ctx.db.insert("notes", {
      userId: ctx.owner._id,
      title: title + CONFLICT_COPY_SUFFIX,
      folderId,
      projectId,
      tags: [],
      linkedNoteIds: [],
      isDailyNote: false,
      saveKey,
      updatedAt: Date.now(),
    }));
  await writeBody(ctx, copyId, body, { doc, saveKey, by: undefined });
  return copyId;
}

/**
 * Write `doc` as the body of `noteId` at the version after `body`'s, with
 * what is derived from it. Returns that version. The renames of 태그 in
 * `missedRetags`, which `doc` has already been through, count as the versions after it,
 * and so does what agents added to it, if `hasAdditions`.
 * `body` goes into the 지난 기록 when it is due (ADR-0052).
 */
export async function writeBody(
  ctx: OwnerMutationCtx,
  noteId: Id<"notes">,
  body: Doc<"noteBodies"> | null,
  {
    doc,
    saveKey,
    by,
    missedRetags = [],
    hasAdditions = false,
  }: { doc: string; saveKey: string; by: BodyAuthor | undefined; missedRetags?: Retags; hasAdditions?: boolean },
): Promise<number> {
  const size = docBytes(doc);
  if (size > BODY_MAX_BYTES) {
    throw new Error("Note body is too large");
  }
  const parsed = parseDoc(doc);
  const text = searchText(parsed, size);

  const linked = await indexLinks(ctx, noteId, parsed);
  await indexTags(ctx, noteId, parsed);
  await indexTaskRefs(ctx, noteId, parsed);
  await indexAttachmentRefs(ctx, noteId, parsed);

  const saved = (body?.version ?? 0) + 1;
  const retags = [
    ...(body?.retags ?? []).filter((retag) => !missedRetags.includes(retag)),
    ...missedRetags.map((retag, i) => ({ ...retag, version: saved + 1 + i })),
  ];
  // A save that changes nothing leaves whose it is, and since when.
  const written = body?.doc === doc ? { savedAt: body.savedAt, by: body.by } : { savedAt: Date.now(), by };
  const next = {
    doc,
    version: saved + missedRetags.length + (hasAdditions ? 1 : 0),
    text,
    saveKey,
    ...written,
    retags,
    // An agent's change leaves it to be told from what the 소유자 wrote.
    templateAt: by?.kind === "agent" ? body?.templateAt : undefined,
  };
  if (body === null) {
    await ctx.db.insert("noteBodies", { userId: ctx.owner._id, noteId, ...next });
  } else {
    const longest = await keepReplaced(ctx, body, next);
    await ctx.db.patch(body._id, { ...next, longest });
  }
  await ctx.db.patch(noteId, { linkedNoteIds: linked, updatedAt: Date.now() });
  return saved;
}

type Retags = NonNullable<Doc<"noteBodies">["retags"]>;

/** The document `doc` after `retags`, or as it is when the longer names would not fit. */
export function renamed(doc: string, retags: Retag[]): DocNode {
  const parsed = parseDoc(doc);
  const next = retags.reduce(retagged, parsed);
  return next !== parsed && docBytes(JSON.stringify(next)) > BODY_MAX_BYTES ? parsed : next;
}

/** How many renames in a row a save may have missed. One that missed more goes into a 충돌 사본. */
const RETAGS_KEPT = 50;

/**
 * Rename a 태그 in a 노트's body, in the 휴지통 or not, as a version of its own.
 * It is no edit of the 노트, so `updatedAt` stays. A body so full that the
 * longer name does not fit keeps its text. Returns the size of the body read.
 */
export async function retagNote(ctx: OwnerMutationCtx, noteId: Id<"notes">, retag: Retag): Promise<number> {
  const body = await bodyOf(ctx, noteId);
  const bytes = docBytes(body.doc);
  const parsed = parseDoc(body.doc);
  const next = retagged(parsed, retag);
  if (next === parsed) {
    return bytes;
  }
  const doc = JSON.stringify(next);
  const size = docBytes(doc);
  if (size > BODY_MAX_BYTES) {
    return bytes;
  }
  const version = body.version + 1;
  const retags = [...(body.retags ?? []), { version, made: version, ...retag }].slice(-RETAGS_KEPT);
  await ctx.db.patch(body._id, { doc, version, text: searchText(next, size), retags });
  await indexTags(ctx, noteId, next);
  return bytes;
}

/** Match `tags` of a 노트 and its `noteTags` rows to the 태그 in `doc`. */
export async function indexTags(
  ctx: Pick<OwnerMutationCtx, "db" | "owner">,
  noteId: Id<"notes">,
  doc: DocNode,
): Promise<void> {
  const tags = docTags(doc);
  const wanted = new Set(tags);
  // Bounded by `NOTE_TAG_LIMIT`.
  const rows = await ctx.db
    .query("noteTags")
    .withIndex("by_note", (q) => q.eq("noteId", noteId))
    .collect();
  for (const row of rows) {
    if (!wanted.delete(row.tag)) {
      await ctx.db.delete(row._id);
    }
  }
  for (const tag of wanted) {
    await ctx.db.insert("noteTags", { userId: ctx.owner._id, noteId, tag });
  }
  await ctx.db.patch(noteId, { tags });
}

/**
 * Match the `noteLinks` rows from `sourceId` to the links in `doc`: one per
 * linked 노트 of the 소유자 other than itself, carrying the text around the
 * first link to it. Returns every linked 노트 of the 소유자, in document order.
 */
export async function indexLinks(
  ctx: Pick<OwnerMutationCtx, "db" | "owner">,
  sourceId: Id<"notes">,
  doc: DocNode,
): Promise<Id<"notes">[]> {
  const linked: Id<"notes">[] = [];
  const wanted = new Map<Id<"notes">, LinkContext>();
  for (const [id, context] of docLinkContexts(doc)) {
    const target = await findOwned(ctx, "notes", id);
    if (target === null) {
      continue;
    }
    linked.push(target._id);
    if (target._id !== sourceId) {
      wanted.set(target._id, context);
    }
  }
  // Bounded by the links one body can hold, which the loop above already read.
  const rows = await ctx.db
    .query("noteLinks")
    .withIndex("by_source", (q) => q.eq("sourceId", sourceId))
    .collect();
  for (const row of rows) {
    const context = wanted.get(row.targetId);
    wanted.delete(row.targetId);
    if (context === undefined) {
      await ctx.db.delete(row._id);
    } else if (context.before !== row.before || context.after !== row.after) {
      await ctx.db.patch(row._id, context);
    }
  }
  for (const [targetId, context] of wanted) {
    await ctx.db.insert("noteLinks", { userId: ctx.owner._id, sourceId, targetId, ...context });
  }
  return linked;
}

/**
 * Match the `noteTaskRefs` rows of `noteId` to the checkboxes in `doc`: one
 * per 태스크 of the 소유자 it has a checkbox for, in the 휴지통 or not.
 */
export async function indexTaskRefs(
  ctx: Pick<OwnerMutationCtx, "db" | "owner">,
  noteId: Id<"notes">,
  doc: DocNode,
): Promise<void> {
  const wanted = new Set<Id<"tasks">>();
  for (const id of new Set(docTaskIds(doc))) {
    const task = await findOwned(ctx, "tasks", id);
    if (task !== null) {
      wanted.add(task._id);
    }
  }
  // Bounded by the checkboxes one body can hold, which the loop above already read.
  const rows = await ctx.db
    .query("noteTaskRefs")
    .withIndex("by_note", (q) => q.eq("noteId", noteId))
    .collect();
  for (const row of rows) {
    if (!wanted.delete(row.taskId)) {
      await ctx.db.delete(row._id);
    }
  }
  for (const taskId of wanted) {
    await ctx.db.insert("noteTaskRefs", { userId: ctx.owner._id, noteId, taskId });
  }
}

/**
 * The 노트 whose bodies link to this one, most recently edited first, each
 * with the text around its link, and this 노트's title for the previews to
 * mark. `null` when the id is not one of the 소유자's 노트, or is in the
 * 휴지통: the right panel sits outside the 노트 screen's error handling, as for `tasks.forNote`.
 */
export const backlinks = ownerQuery({
  args: { noteId: v.string() },
  handler: async (ctx, args) => {
    const note = await findLiveNote(ctx, args.noteId);
    if (note === null) {
      return null;
    }
    const rows = await ctx.db
      .query("noteLinks")
      .withIndex("by_target", (q) => q.eq("targetId", note._id))
      .take(LIST_LIMIT);
    const links = await Promise.all(
      rows.map(async (row) => {
        const source = await findLiveNote(ctx, row.sourceId);
        return source === null
          ? null
          : {
              noteId: source._id,
              title: source.title,
              isDailyNote: source.isDailyNote,
              updatedAt: source.updatedAt,
              before: row.before,
              after: row.after,
            };
      }),
    );
    return {
      title: note.title,
      links: links.filter((link) => link !== null).sort((a, b) => b.updatedAt - a.updatedAt),
    };
  },
});

/** Move a 노트 to the 휴지통 (ADR-0029). One already there keeps its time. */
export const trash = ownerMutation({
  args: { noteId: v.id("notes") },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    if (note.deletedAt === undefined) {
      await trashNote(ctx, note._id);
    }
  },
});

export const trashNote = async (ctx: OwnerMutationCtx, noteId: Id<"notes">): Promise<void> =>
  await setDeletedAt(ctx, noteId, Date.now());

export const restore = ownerMutation({
  args: { noteId: v.id("notes") },
  handler: async (ctx, args) => await restoreNote(ctx, await getOwned(ctx, "notes", args.noteId)),
});

/** `trash`, or `restore` when `to` is false, once per `key` (ADR-0026). */
export const applyTrash = ownerMutation({
  args: { key: v.string(), noteId: v.id("notes"), to: v.boolean() },
  handler: async (ctx, { key, noteId, to }): Promise<TrashResult> =>
    await applyOnce(ctx, key, async (): Promise<TrashResult> => {
      const note = await findOwned(ctx, "notes", noteId);
      if (note === null) {
        return { status: "gone" };
      }
      if (to !== (note.deletedAt !== undefined)) {
        if (to) {
          await trashNote(ctx, note._id);
        } else {
          await restoreNote(ctx, note);
        }
      }
      return { status: "moved" };
    }),
});

/** Bring a 노트 back from the 휴지통, to root if its 폴더 is gone. */
export async function restoreNote(ctx: OwnerMutationCtx, note: Doc<"notes">): Promise<void> {
  await ctx.db.patch(note._id, { folderId: await folderStillThere(ctx, note) });
  await setDeletedAt(ctx, note._id, undefined);
}

async function setDeletedAt(ctx: OwnerMutationCtx, noteId: Id<"notes">, deletedAt: number | undefined): Promise<void> {
  await ctx.db.patch(noteId, { deletedAt });
  const body = await findBody(ctx, noteId);
  if (body !== null) {
    await ctx.db.patch(body._id, { deletedAt });
  }
}

/** A 노트's 폴더. One deleted while the 노트 was in the 휴지통 did not take it along (`folders.remove`). */
async function folderStillThere(ctx: Reader, { folderId }: Doc<"notes">): Promise<Id<"folders"> | undefined> {
  return folderId && (await findOwned(ctx, "folders", folderId))?._id;
}

/**
 * The 소유자's 노트 in the 휴지통, most recently deleted first, each with when
 * it will be purged.
 */
export const trashed = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const notes = await ctx.db
      .query("notes")
      // A live 노트 has no `deletedAt`, which sorts before every number.
      .withIndex("by_updated", (q) => q.eq("userId", ctx.owner._id).gt("deletedAt", 0))
      .order("desc")
      .take(LIST_LIMIT);
    return notes.flatMap(({ _id, title, isDailyNote, dailyNoteDate, folderId, projectId, deletedAt }) =>
      deletedAt === undefined
        ? []
        : [
            {
              ...{ _id, title, isDailyNote, dailyNoteDate, folderId, projectId, deletedAt },
              purgeAt: deletedAt + TRASH_RETENTION_MS,
            },
          ],
    );
  },
});

/** Delete a 노트 by ID, for good. The app moves one to the 휴지통 instead (`trash`). */
export const remove = ownerMutation({
  args: { noteId: v.id("notes") },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    if (!(await deleteNote(ctx, note._id, NOTE_TASK_LIMIT))) {
      throw new Error("Note has too many tasks to delete at once");
    }
  },
});

/**
 * Delete a 노트 for good. Its 태스크 outlive it (CONTEXT.md, ADR-0012): they
 * stay, and only stop pointing at the 노트. A 첨부 no other body shows is
 * orphaned, and purged later with its stored file (ADR-0019).
 *
 * False when it has more than `taskLimit` 태스크. That many are unlinked, and
 * the 노트 is left for another call.
 */
export async function deleteNote(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
  noteId: Id<"notes">,
  taskLimit: number,
): Promise<boolean> {
  const tasks = await ctx.db
    .query("tasks")
    .withIndex("by_linked_note", (q) => q.eq("linkedNoteId", noteId))
    .take(taskLimit + 1);
  for (const task of tasks.slice(0, taskLimit)) {
    await ctx.db.patch(task._id, { linkedNoteId: undefined });
  }
  if (tasks.length > taskLimit) {
    return false;
  }

  for await (const link of ctx.db.query("noteLinks").withIndex("by_source", (q) => q.eq("sourceId", noteId))) {
    await ctx.db.delete(link._id);
  }
  for await (const ref of ctx.db.query("noteTaskRefs").withIndex("by_note", (q) => q.eq("noteId", noteId))) {
    await ctx.db.delete(ref._id);
  }
  for await (const row of ctx.db.query("noteTags").withIndex("by_note", (q) => q.eq("noteId", noteId))) {
    await ctx.db.delete(row._id);
  }
  await dropAttachmentRefs(ctx, noteId);
  await dropChanges(ctx, noteId);
  await dropFavorite(ctx, noteId);
  await ctx.scheduler.runAfter(0, internal.crons.dropAgentEdits, { noteId });
  await ctx.scheduler.runAfter(0, internal.crons.dropNoteVersions, { noteId });
  const body = await findBody(ctx, noteId);
  if (body !== null) {
    await ctx.db.delete(body._id);
  }
  await ctx.db.delete(noteId);
  return true;
}

/**
 * Move a 노트 into a 폴더, or to root when folderId is undefined.
 *
 * Separate from `update` because there an absent folderId means "leave it",
 * so `update` cannot file a 노트 back at root. A move is not an edit, so
 * updatedAt is left alone.
 */
export const move = ownerMutation({
  args: {
    noteId: v.id("notes"),
    folderId: v.optional(v.id("folders")),
  },
  handler: async (ctx, args) => {
    const note = await getOwned(ctx, "notes", args.noteId);
    await getOwnedIfPresent(ctx, "folders", args.folderId);
    await ctx.db.patch(note._id, { folderId: args.folderId });
  },
});

/**
 * `move` once per `key`, from the 폴더 the device saw the 노트 in (`null` is
 * root). Moved elsewhere meanwhile it stays, and that is answered for the
 * 사용자 to choose (ADR-0026). A 폴더 deleted moved its 노트 up, which nobody
 * asked for of this one, so that is no move elsewhere.
 */
export const applyMove = ownerMutation({
  args: {
    key: v.string(),
    noteId: v.id("notes"),
    from: v.union(v.id("folders"), v.null()),
    to: v.union(v.id("folders"), v.null()),
  },
  handler: async (ctx, { key, noteId, from, to }): Promise<MoveResult> =>
    await applyOnce(ctx, key, async (): Promise<MoveResult> => {
      const note = await findOwned(ctx, "notes", noteId);
      if (note === null) {
        return { status: "gone" };
      }
      const now = note.folderId ?? null;
      if (now === to) {
        return { status: "moved" };
      }
      if (to !== null && (await findOwned(ctx, "folders", to)) === null) {
        return { status: "folderGone" };
      }
      const isFromGone = from !== null && (await findOwned(ctx, "folders", from)) === null;
      if (now !== from && !isFromGone) {
        const folder = now && (await findOwned(ctx, "folders", now));
        return { status: "kept", folder: folder && { _id: folder._id, name: folder.name } };
      }
      await ctx.db.patch(note._id, { folderId: to ?? undefined });
      return { status: "moved" };
    }),
});

/**
 * Full-text search over 노트 bodies — their text and their links' names —
 * scoped to the 소유자. Optionally filtered by a single tag.
 */
export const search = ownerQuery({
  args: {
    query: v.string(),
    tag: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const bodies = await ctx.db
      .query("noteBodies")
      .withSearchIndex("search_text", (q) =>
        q.search("text", args.query).eq("userId", ctx.owner._id).eq("deletedAt", undefined),
      )
      // Bounded by relevance order: the tag filter below narrows this page,
      // it does not reach past it.
      .take(SEARCH_LIMIT);
    const notes = (await Promise.all(bodies.map((b) => ctx.db.get(b.noteId)))).filter((n): n is Doc<"notes"> => n !== null);

    // The search index does not hold the 태그, so the filter runs in memory.
    // An empty string counts as "no filter", as it always has.
    const { tag } = args;
    if (tag) {
      return notes.filter((n) => n.tags.includes(tag));
    }
    return notes;
  },
});

/**
 * 노트 link targets for the picker the editor opens on `[[`, matched by title.
 * An empty query offers the most recently edited 노트 instead (ADR-0011).
 */
export const searchTitles = ownerQuery({
  args: { query: v.string() },
  handler: async (ctx, args) => {
    const query = args.query.trim();
    const notes =
      query === ""
        ? await ctx.db
            .query("notes")
            .withIndex("by_updated", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined))
            .order("desc")
            .take(LINK_PICKER_LIMIT)
        : await ctx.db
            .query("notes")
            .withSearchIndex("search_titles", (q) =>
              q.search("title", query).eq("userId", ctx.owner._id).eq("deletedAt", undefined),
            )
            .take(LINK_PICKER_LIMIT);
    return notes.map((n) => ({ _id: n._id, title: n.title }));
  },
});

/**
 * The current title of each linked 노트, or `null` for one that is gone, in
 * the 휴지통, or was never the 소유자's. The editor shows links by these titles, so a
 * renamed target is followed and a deleted one shows as broken (ADR-0011).
 *
 * Ids arrive as plain strings: they are read out of a 노트's body, which is
 * whatever the client saved.
 */
export const linkTargets = ownerQuery({
  args: { noteIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const ids = [...new Set(args.noteIds)].slice(0, LINK_TARGET_LIMIT);
    return await Promise.all(
      ids.map(async (noteId) => {
        const note = await findLiveNote(ctx, noteId);
        return { noteId, title: note?.title ?? null };
      }),
    );
  },
});

/**
 * For each name of an id-less 노트 link, the one 노트 with exactly that
 * title, or `null` when there is none or more than one — a name that fits two
 * 노트 says nothing about which was meant (ADR-0011).
 */
export const resolveTitles = ownerQuery({
  args: { titles: v.array(v.string()) },
  handler: async (ctx, args) => {
    const titles = [...new Set(args.titles)].slice(0, LIST_LIMIT);
    return await Promise.all(
      titles.map(async (title) => {
        const matches = await ctx.db
          .query("notes")
          .withIndex("by_title", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("title", title))
          .take(2);
        return { title, noteId: matches.length === 1 ? matches[0]._id : null };
      }),
    );
  },
});
