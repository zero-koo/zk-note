// convex/noteOrganizing.ts
//
// How an agent keeps 노트 in order, through the MCP route (ADR-0040): titles,
// 태그, the 프로젝트 and the 휴지통. Each tool takes a token with the 노트 permission, and does
// only what can be taken back. Errors never quote a 노트, as in `noteTools.ts`.

import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import { editAsAgent, hasMade } from "./agentEdits.ts";
import { recordChange, wasTitled } from "./agentNoteChange.ts";
import { docBytes, parseDoc } from "./noteDoc.ts";
import { putNoteInProject } from "./noteProjects.ts";
import { bodyOf, restoreNote, setTitle, trashNote } from "./notes.ts";
import {
  assertTitleFree,
  noteAt,
  openProjectNamed,
  reachableNote,
  reachableNotes,
  tagName,
  titleOf,
  trashTimes,
} from "./noteTools.ts";
import { type AgentMutationCtx, agentMutation, findOwned, getOwned, type Reader } from "./owner.ts";
import { withoutTags, withTags } from "./tagLines.ts";
import { isReversible, notesToRename, renameIn, runningRenames } from "./tags.ts";
import { docTags, isTag } from "./tagText.ts";

/**
 * How many 노트 a tool for several changes at a time, and how much
 * text and how many links to 노트 those may hold together. A transaction reads
 * 16 MiB, each body several times over with the one kept before it, and 4,096
 * index ranges, one for each link.
 */
export const NOTES_AT_ONCE = 30;
const BYTES_AT_ONCE = 1_000_000;
const LINKS_AT_ONCE = 2000;

/** How many 노트 an agent may rename a 태그 in. A bigger rename is the 소유자's to make, in the app. */
export const RENAME_NOTE_LIMIT = 500;

export const renameNoteArgs = { note: v.string(), title: v.string() };

/**
 * Rename a 노트 as the app does. The title it had is in the answer, and in
 * `agentChanges` when the answer is lost. One an agent took from it may be
 * given back though it is one no agent may give: the app allows two alike.
 */
export const rename_note = agentMutation({
  scope: "notes",
  args: renameNoteArgs,
  handler: async (ctx, { note: id, title: given }) => {
    const note = await noteAt(ctx, id);
    if (note.isDailyNote) {
      throw new Error("A daily note keeps its date as its title. Nothing was changed.");
    }
    const was = note.title;
    const isGivenBack = await wasTitled(ctx, note._id, given);
    const title = isGivenBack ? given : titleOf(given);
    if (title === was) {
      return { note: note._id, title, was, alreadyApplied: true };
    }
    if (!isGivenBack) {
      await assertTitleFree(ctx, title, "Nothing was changed.");
    }
    await setTitle(ctx, note._id, title);
    await recordChange(ctx, note._id, { kind: "title", from: was, to: title });
    return { note: note._id, title, was, alreadyApplied: false };
  },
});

export const tagNotesArgs = {
  notes: v.array(v.string()),
  add: v.optional(v.array(v.string())),
  remove: v.optional(v.array(v.string())),
};

interface TaggedNote {
  note: Id<"notes">;
  title: string;
  was: string[];
  tags: string[];
  version: number;
  undo: number | null;
  alreadyApplied: boolean;
}

/** Each 노트 changed is an agent's edit of its own, so `undo_note_edit` takes back one or all of them. */
export const tag_notes = agentMutation({
  scope: "notes",
  args: tagNotesArgs,
  handler: async (ctx, { notes: ids, ...args }) => {
    const add = tagNames("add", args.add);
    const remove = tagNames("remove", args.remove);
    if (add.size + remove.size === 0) {
      throw new Error("Give tags to add or to remove");
    }
    if ([...add].some((tag) => remove.has(tag))) {
      throw new Error("A tag is both to add and to remove. Nothing was changed.");
    }
    await assertNoRenameRunning(ctx);
    const request = { tags: { add: [...add], remove: [...remove] } };
    const changed: TaggedNote[] = [];
    for (const { note, body } of await notesAtOnce(ctx, ids, reachableNote)) {
      const { version } = body;
      const doc = parseDoc(body.doc);
      const was = docTags(doc);
      const had = new Set(was);
      const next = withTags(
        withoutTags(doc, remove),
        [...add].filter((tag) => !had.has(tag)),
      );
      const tags = docTags(next);
      if ([...add].some((tag) => !tags.includes(tag))) {
        throw new Error(`Note ${note._id} has too many tags to add another. Nothing was changed.`);
      }
      const about = { note: note._id, title: note.title, was, tags };
      if (tags.length === was.length && was.every((tag) => tags.includes(tag))) {
        const isAgain = await hasMade(ctx, note, version, request);
        changed.push({ ...about, version, undo: isAgain ? version : null, alreadyApplied: true });
        continue;
      }
      const applied = await editAsAgent(ctx, note, { version, request }, async () => next);
      changed.push({ ...about, version: applied.version, undo: applied.version, alreadyApplied: false });
    }
    return { notes: changed };
  },
});

function tagNames(name: string, given: string[] = []): Set<string> {
  const tags = given.map(tagName);
  const wrong = tags.findIndex((tag) => !isTag(tag));
  if (wrong !== -1) {
    throw new Error(`${name}[${wrong}] ${NOT_A_TAG}`);
  }
  return new Set(tags);
}

const NOTHING_CHANGED = "Nothing was changed.";

const NOT_A_TAG =
  "is not a tag: letters, digits, `_`, `-`, and `/` between one and what is under it, with a letter in it and no spaces, " +
  "and not a color like fff. Nothing was changed.";

/** Until a rename is done, neither the bodies nor the index say which 노트 have which 태그. */
async function assertNoRenameRunning(ctx: Reader): Promise<void> {
  if ((await runningRenames(ctx)).length === 0) {
    return;
  }
  throw new Error("A rename of a tag is still going. Nothing was changed. Try again in a minute.");
}

/** The 노트 named, each once, with their bodies: all of them, or none when one is not there or they are too much for one time. */
async function notesAtOnce(
  ctx: Reader,
  ids: string[],
  find: (ctx: Reader, id: string) => Promise<Doc<"notes"> | null>,
): Promise<{ note: Doc<"notes">; body: Doc<"noteBodies"> }[]> {
  if (ids.length === 0) {
    throw new Error("notes is empty");
  }
  if (ids.length > NOTES_AT_ONCE) {
    throw new Error(`${ids.length} notes are more than the ${NOTES_AT_ONCE} taken at a time. Nothing was changed.`);
  }
  const found: { note: Doc<"notes">; body: Doc<"noteBodies"> }[] = [];
  let [bytes, links] = [0, 0];
  for (const [i, id] of ids.entries()) {
    const note = await find(ctx, id);
    if (note === null) {
      throw new Error(`notes[${i}] is not found. Nothing was changed.`);
    }
    if (found.some((earlier) => earlier.note._id === note._id)) {
      continue;
    }
    const body = await bodyOf(ctx, note._id);
    bytes += docBytes(body.doc);
    links += note.linkedNoteIds.length;
    if (found.length > 0 && (bytes > BYTES_AT_ONCE || links > LINKS_AT_ONCE)) {
      throw new Error(
        "These notes are too long, or link to too many others, to change at once: give fewer of them. Nothing was changed.",
      );
    }
    found.push({ note, body });
  }
  return found;
}

export const renameTagArgs = { tag: v.string(), to: v.string(), notes: v.optional(v.number()) };

/**
 * Rename a 태그 as the app does, once told in how many 노트. One that renaming
 * it back would not undo is refused.
 */
export const rename_tag = agentMutation({
  scope: "notes",
  args: renameTagArgs,
  handler: async (ctx, args) => {
    const [from] = tagNames("tag", [args.tag]);
    const [to] = tagNames("to", [args.to]);
    if (from === to) {
      throw new Error("tag and to are the same. Nothing was changed.");
    }
    await assertNoRenameRunning(ctx);
    const noteIds = await notesToRename(ctx, { from, to });
    if (noteIds.length === 0) {
      throw new Error("No note has this tag. Nothing was changed. If you asked for this before, it was done: see list_tags.");
    }
    if (noteIds.length > RENAME_NOTE_LIMIT) {
      throw new Error(`${noteIds.length} notes have it, more than ${RENAME_NOTE_LIMIT}: the owner can rename it in the app.`);
    }
    if (!(await isReversible(ctx, { from, to }))) {
      throw new Error(
        "Notes have the new name, or one under it, already. If you asked for this before, it was done: see list_tags. " +
          "If not, two tags would become one, which no rename takes apart again: the owner can do that in the app. " +
          "Nothing was changed. list_tags leaves out tags only notes in the trash have.",
      );
    }
    const inTrash = noteIds.length - (await reachableNotes(ctx, noteIds)).length;
    const about = { tag: from, to, notes: noteIds.length, inTrash };
    if (args.notes === undefined) {
      return { ...about, renamed: false };
    }
    if (args.notes !== noteIds.length) {
      throw new Error(`${noteIds.length} notes have this tag now, not ${args.notes}. Nothing was changed.`);
    }
    await renameIn(ctx, noteIds, { from, to });
    for (const noteId of noteIds) {
      await recordChange(ctx, noteId, { kind: "tag", from, to });
    }
    return { ...about, renamed: true };
  },
});

export const putNotesInProjectArgs = { notes: v.array(v.string()), project: v.union(v.string(), v.null()) };

interface PutNote {
  note: Id<"notes">;
  title: string;
  was: string | null;
  project: string | null;
  alreadyApplied: boolean;
}

/** Put 노트 in a 프로젝트, or out of the one they are in. One already so stays as it is. None leaves a 프로젝트 in 보관, which would not take it back. */
export const put_notes_in_project = agentMutation({
  scope: "notes",
  args: putNotesInProjectArgs,
  handler: async (ctx, { notes: ids, project: name }) => {
    const project = name === null ? null : await openProjectNamed(ctx, name, NOTHING_CHANGED);
    const put: PutNote[] = [];
    for (const { note } of await notesAtOnce(ctx, ids, reachableNote)) {
      if (note.isDailyNote) {
        throw new Error(`Note ${note._id} is a daily note, which is in no project. ${NOTHING_CHANGED}`);
      }
      const had = note.projectId === undefined ? null : await findOwned(ctx, "projects", note.projectId);
      const [was, now] = [had?.name ?? null, project?.name ?? null];
      const alreadyApplied = had?._id === project?._id;
      if (!alreadyApplied) {
        if (had?.archivedAt !== undefined) {
          throw new Error(
            `Note ${note._id} is in ${had.name}, which is archived: only the owner takes it out. ${NOTHING_CHANGED}`,
          );
        }
        await putNoteInProject(ctx, note, project?._id ?? null);
        await recordChange(ctx, note._id, { kind: "project", from: was, to: now });
      }
      put.push({ note: note._id, title: note.title, was, project: now, alreadyApplied });
    }
    return { notes: put };
  },
});

export const trashNotesArgs = { notes: v.array(v.string()), restore: v.optional(v.boolean()) };

type MovedNote = {
  note: Id<"notes">;
  title: string;
  inTrash: boolean;
  alreadyApplied: boolean;
} & ReturnType<typeof trashTimes>;

/** Move 노트 to the 휴지통, or bring them back. One already there, or already back, stays as it is. */
export const trash_notes = agentMutation({
  scope: "notes",
  args: trashNotesArgs,
  handler: async (ctx, { notes: ids, restore = false }) => {
    const moved: MovedNote[] = [];
    for (const { note } of await notesAtOnce(ctx, ids, (_, id) => findOwned(ctx, "notes", id))) {
      const isLive = note.deletedAt === undefined;
      const alreadyApplied = isLive === restore;
      if (!alreadyApplied) {
        await moveNote(ctx, note, restore);
      }
      const now = await getOwned(ctx, "notes", note._id);
      moved.push({ note: now._id, title: now.title, inTrash: !restore, ...trashTimes(now), alreadyApplied });
    }
    return { notes: moved };
  },
});

async function moveNote(ctx: AgentMutationCtx, note: Doc<"notes">, restore: boolean): Promise<void> {
  if (restore) {
    await restoreNote(ctx, note);
  } else {
    await trashNote(ctx, note._id);
  }
  await recordChange(ctx, note._id, { kind: restore ? "restored" : "trashed" });
}
