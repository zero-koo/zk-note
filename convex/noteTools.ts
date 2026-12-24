// convex/noteTools.ts
//
// How an agent finds, reads, makes and changes 노트, through the MCP route (ADR-0030).
// Every tool takes a token with the 노트 permission.
//
// An agent names a 노트 by id and what is in it by line (`noteLines.ts`). A
// change gives each line's number and the text it was read with, at the
// version it was read: one that fits none of them exactly is refused.
//
// Errors never quote a 노트, nor an argument that may hold its words by
// mistake. A function's error is logged by the deployment.

import { v, type Infer, type ObjectType } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { editAsAgent, recentEdits, undoEdit } from "./agentEdits";
import { recentChanges, recordChange } from "./agentNoteChange";
import { describer, findTask, iso } from "./agentTools";
import { assertCalendarDate } from "./dailyNotes";
import { SEARCH_LIMIT, TRASH_RETENTION_MS } from "./limits";
import { docBytes, docLinkIds, EMPTY_DOC, FIRST_VERSION, hasColor, parseDoc, plainCheck, type DocNode } from "./noteDoc";
import {
  addRows,
  addRowsProblem,
  appendBlocks,
  docLines,
  intoTableProblem,
  lineText,
  readLine,
  replaceLines,
  replaceProblem,
  replaceWithTable,
  rowsFor,
  tableNode,
  tableProblem,
  taskIdOf,
  type Line,
  type NewBlock,
  type NewLine,
  type NewTable,
} from "./noteLines";
import { markdownToBlocks, overflowProblem } from "./markdownRead";
import { relinked, withTitles } from "./markdownLinks";
import { bodyOf, createNote, findLiveNote, restoreNote, saveOver, setTitle, trashNote } from "./notes";
import { agentMutation, agentQuery, findOwned, getOwned, type AgentMutationCtx, type Reader } from "./owner";
import { excerpt, searchTerms } from "./searchTerms";
import { withoutTags, withTags } from "./tagLines";
import { noteIdsWithin, notesToRename, renameIn, runningRenames, taggedNoteIds, wouldMerge } from "./tags";
import { docTags, isTag, isWithin, withAbove } from "./tagText";
import { sha256 } from "./tokenHash";

const DEFAULT_FIND_LIMIT = 20;

/** How many lines one read returns. */
export const READ_LINE_LIMIT = 500;

/**
 * How many 노트 `tag_notes` and `trash_notes` change at a time, and how much
 * text those may hold together: a transaction reads and writes each body a few
 * times over, of 16 MiB each way.
 */
export const NOTES_AT_ONCE = 30;
const BYTES_AT_ONCE = 2_000_000;

/** How many 노트 an agent may rename a 태그 in. A bigger rename is the 소유자's to make, in the app. */
export const RENAME_NOTE_LIMIT = 500;

/** How many 노트 a search by date, link or 휴지통 looks through for what else was asked. */
export const FIND_SCAN = 1000;

/**
 * Where an agent reaches a 노트, found or named. One in the 휴지통 is not found,
 * but by `trash_notes` and by `find_notes` when asked for those.
 * `create_note` also looks one up, by what it was asked to make.
 */
async function reachableNote(ctx: Reader, id: string): Promise<Doc<"notes"> | null> {
  return await findLiveNote(ctx, id);
}

const reachableNotes = async (ctx: Reader, ids: string[]): Promise<Doc<"notes">[]> =>
  (await Promise.all(ids.map((id) => reachableNote(ctx, id)))).filter((note) => note !== null);

async function noteAt(ctx: Reader, id: string): Promise<Doc<"notes">> {
  const note = await reachableNote(ctx, id);
  if (note === null) throw new Error("Note not found. Give the id find_notes or create_note returns.");
  return note;
}

export const findNotesArgs = {
  query: v.optional(v.string()),
  tag: v.optional(v.string()),
  updatedAfter: v.optional(v.string()),
  updatedBefore: v.optional(v.string()),
  dailyFrom: v.optional(v.string()),
  dailyTo: v.optional(v.string()),
  linksTo: v.optional(v.string()),
  inTrash: v.optional(v.boolean()),
  limit: v.optional(v.number()),
};

/** A 태그 as an agent writes it: with its `#` or without. */
const tagName = (written: string) => written.trim().replace(/^#/, "").normalize("NFC");

/** What `find_notes` was asked for, read. */
interface Wanted {
  query: string;
  tag: string;
  /** From `after` on, and before `before`. */
  updated: { after: number; before: number } | null;
  /** Both days included. */
  daily: { from: string; to: string } | null;
  linksTo: Doc<"notes"> | null;
  inTrash: boolean;
}

interface Found {
  note: Doc<"notes">;
  excerpt: string | null;
}

/**
 * 노트 whose title matches first, then those whose body does, each by relevance.
 * With no words, 데일리 노트 asked for by date come latest date first, those in
 * the 휴지통 latest thrown away first, and others latest edit first.
 */
export const find_notes = agentQuery({
  scope: "notes",
  args: findNotesArgs,
  handler: async (ctx, args) => {
    const wanted = await wantedNotes(ctx, args);
    const limit = Math.min(Math.max(Math.floor(args.limit ?? DEFAULT_FIND_LIMIT), 1), SEARCH_LIMIT);
    const found = (await foundNotes(ctx, wanted, limit)).filter(({ note }) => isWanted(note, wanted)).slice(0, limit);
    return {
      notes: await Promise.all(
        found.map(async ({ note, excerpt }) => ({ ...(await summary(ctx, note)), excerpt, ...trashTimes(note) })),
      ),
    };
  },
});

async function wantedNotes(ctx: Reader, args: ObjectType<typeof findNotesArgs>): Promise<Wanted> {
  const { updatedAfter, updatedBefore, dailyFrom, dailyTo, linksTo, inTrash = false } = args;
  const wanted: Wanted = {
    query: args.query?.trim() ?? "",
    tag: tagName(args.tag ?? ""),
    updated:
      updatedAfter === undefined && updatedBefore === undefined
        ? null
        : { after: timeOf("updatedAfter", updatedAfter) ?? 0, before: timeOf("updatedBefore", updatedBefore) ?? Infinity },
    daily:
      dailyFrom === undefined && dailyTo === undefined
        ? null
        : { from: dayOf("dailyFrom", dailyFrom) ?? "", to: dayOf("dailyTo", dailyTo) ?? "9999-12-31" },
    linksTo: linksTo === undefined ? null : await noteAt(ctx, linksTo),
    inTrash,
  };
  const { query, tag, updated, daily } = wanted;
  if (query === "" && tag === "" && updated === null && daily === null && wanted.linksTo === null && !inTrash) {
    throw new Error("query is empty: give words of the note's title or text, or a tag, dates, linksTo or inTrash");
  }
  return wanted;
}

/** A moment, which only a time with its zone says: what day it is depends on where the 소유자 is. */
function timeOf(name: string, given: string | undefined): number | undefined {
  if (given === undefined) return undefined;
  const isTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(given);
  const time = isTime ? Date.parse(given) : Number.NaN;
  if (Number.isNaN(time)) throw new Error(`${name} must be a time with its zone, such as 2026-12-25T00:00:00+09:00`);
  return time;
}

function dayOf(name: string, given: string | undefined): string | undefined {
  if (given === undefined) return undefined;
  try {
    assertCalendarDate(given);
  } catch {
    throw new Error(`${name} must be a date, YYYY-MM-DD`);
  }
  return given;
}

/** 노트 among which are those wanted: read by whichever of what was asked leaves the fewest out. */
async function foundNotes(ctx: Reader, wanted: Wanted, limit: number): Promise<Found[]> {
  const { query, tag, updated, daily, linksTo, inTrash } = wanted;
  const userId = ctx.owner._id;
  const plain = (notes: Doc<"notes">[]): Found[] => notes.map((note) => ({ note, excerpt: null }));
  const latestEdited = (a: Found, b: Found) => b.note.updatedAt - a.note.updatedAt;

  if (inTrash) {
    const trashed = await ctx.db
      .query("notes")
      .withIndex("by_updated", (q) => q.eq("userId", userId).gt("deletedAt", 0))
      .order("desc")
      .take(FIND_SCAN);
    // The search leaves out what is in the 휴지통, so words are looked for in the titles here.
    const terms = searchTerms(query);
    return plain(trashed.filter(({ title }) => terms.every((term) => title.toLowerCase().includes(term))));
  }
  if (query !== "") {
    // The search filters by nothing else, so what it finds is filtered after: look at as many as it may give.
    const isAll = tag === "" && updated === null && daily === null && linksTo === null;
    const take = isAll ? limit : SEARCH_LIMIT;
    const [byTitle, byBody] = await Promise.all([
      ctx.db
        .query("notes")
        .withSearchIndex("search_titles", (q) => q.search("title", query).eq("userId", userId).eq("deletedAt", undefined))
        .take(take),
      ctx.db
        .query("noteBodies")
        .withSearchIndex("search_text", (q) => q.search("text", query).eq("userId", userId).eq("deletedAt", undefined))
        .take(take),
    ]);
    const matched = new Map(byBody.map((body) => [body.noteId, excerpt(body.text, searchTerms(query))]));
    const ids = [...new Set([...byTitle.map((note) => note._id), ...matched.keys()])];
    return (await reachableNotes(ctx, ids)).map((note) => ({ note, excerpt: matched.get(note._id) ?? null }));
  }
  if (linksTo !== null) {
    const rows = await ctx.db
      .query("noteLinks")
      .withIndex("by_target", (q) => q.eq("targetId", linksTo._id))
      .take(FIND_SCAN);
    const around = new Map(rows.map((row) => [row.sourceId, `${row.before}[[${linksTo.title}]]${row.after}`]));
    const sources = await reachableNotes(ctx, [...around.keys()]);
    return sources.map((note) => ({ note, excerpt: around.get(note._id) ?? null })).sort(latestEdited);
  }
  if (daily !== null) {
    const days = ctx.db
      .query("notes")
      .withIndex("by_deleted_and_daily_date", (q) =>
        q
          .eq("userId", userId)
          .eq("deletedAt", undefined)
          .eq("isDailyNote", true)
          .gte("dailyNoteDate", daily.from)
          .lte("dailyNoteDate", daily.to),
      );
    return plain(await days.order("desc").take(FIND_SCAN));
  }
  if (tag !== "") return plain(await reachableNotes(ctx, await noteIdsWithin(ctx, tag))).sort(latestEdited);
  const { after, before } = updated ?? { after: 0, before: Infinity };
  const edited = ctx.db
    .query("notes")
    .withIndex("by_updated", (q) =>
      q.eq("userId", userId).eq("deletedAt", undefined).gte("updatedAt", after).lt("updatedAt", before),
    );
  return plain(await edited.order("desc").take(FIND_SCAN));
}

function isWanted(note: Doc<"notes">, { tag, updated, daily, linksTo }: Wanted): boolean {
  const day = note.dailyNoteDate;
  return (
    (tag === "" || note.tags.some((had) => isWithin(had, tag))) &&
    (updated === null || (note.updatedAt >= updated.after && note.updatedAt < updated.before)) &&
    (daily === null || (day !== undefined && day >= daily.from && day <= daily.to)) &&
    (linksTo === null || (note._id !== linksTo._id && note.linkedNoteIds.includes(linksTo._id)))
  );
}

/** When a 노트 went to the 휴지통, and when it is deleted for good. Nothing of one outside it. */
const trashTimes = ({ deletedAt }: Doc<"notes">) =>
  deletedAt === undefined ? {} : { deletedAt: iso(deletedAt), purgeAt: iso(deletedAt + TRASH_RETENTION_MS) };

/** Every 태그 the 소유자's 노트 have, by name, with how many have it or one under it. */
export const list_tags = agentQuery({
  scope: "notes",
  args: {},
  handler: async (ctx) => {
    const { noteIds, cut } = await taggedNoteIds(ctx);
    const counts = new Map<string, number>();
    for (const { tags } of await reachableNotes(ctx, noteIds)) {
      // `#2026/여름` is under 2026, which is no 태그 to write.
      for (const tag of [...withAbove(tags)].filter(isTag)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    const tags = [...counts].map(([tag, count]) => ({ tag, notes: count }));
    return { tags: tags.sort((a, b) => (a.tag < b.tag ? -1 : 1)), cut };
  },
});

export const readNoteArgs = { note: v.string(), fromLine: v.optional(v.number()) };

export const read_note = agentQuery({
  scope: "notes",
  args: readNoteArgs,
  handler: async (ctx, args) => {
    const note = await noteAt(ctx, args.note);
    const body = await bodyOf(ctx, note._id);
    const doc = parseDoc(body.doc);
    const lines = docLines(withTitles(doc, await linkTitles(ctx, doc)));
    const start = Math.max(Math.floor(args.fromLine ?? 1), 1) - 1;
    const end = start + READ_LINE_LIMIT;
    const describe = lineDescriber(ctx);
    return {
      ...(await summary(ctx, note)),
      version: body.version,
      lines: await Promise.all(
        lines.slice(start, end).map(async (line, i) => ({ line: start + i + 1, ...(await describe(line)) })),
      ),
      nextLine: end < lines.length ? end + 1 : null,
      agentEdits: (await recentEdits(ctx, note, body.version)).map((edit) => ({
        version: edit.version,
        author: edit.author,
        at: iso(edit._creationTime),
        ...(edit.undoes === undefined ? {} : { undoes: edit.undoes }),
      })),
      ...listed(
        "agentChanges",
        (await recentChanges(ctx, note._id)).map(({ _creationTime, author, change }) => ({
          author,
          at: iso(_creationTime),
          ...change,
        })),
      ),
    };
  },
});

const textLine = v.object({ text: v.string() });
const taskLine = v.object({ task: v.string() });
const newLineValidator = v.union(textLine, taskLine);
const tableRows = v.array(v.array(v.string()));
const newTableValidator = v.object({ header: v.array(v.string()), rows: tableRows });
const newBlockValidator = v.union(textLine, taskLine, v.object({ table: newTableValidator }));
const givenLine = v.object({ line: v.number(), text: v.string() });

function titleOf(given: string): string {
  const title = given.trim();
  if (title === "") throw new Error("title is empty");
  if (/[\r\n]/.test(title)) throw new Error("title must be one line");
  return title;
}

const noteTitled = async (ctx: Reader, title: string): Promise<Doc<"notes"> | null> =>
  await ctx.db
    .query("notes")
    .withIndex("by_title", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("title", title))
    .first();

/** Whether a title is one of a 데일리 노트. */
const isDate = (title: string) => /^\d{4}-\d{2}-\d{2}$/.test(title);

export const createNoteArgs = { title: v.string(), lines: v.optional(v.array(newBlockValidator)) };

/**
 * Make a 노트 at root, where the app makes one, and save its lines as the app
 * saves a body. The same request sent again finds the 노트 it made by the hash
 * of what was asked, renamed since or not. One in the 휴지통 is as good as gone.
 */
export const create_note = agentMutation({
  scope: "notes",
  args: createNoteArgs,
  handler: async (ctx, { title: given, lines = [] }) => {
    const title = titleOf(given);
    const version = lines.length === 0 ? FIRST_VERSION : FIRST_VERSION + 1;
    const saveKey = `agent-create-${await sha256(JSON.stringify({ title, lines }))}`;
    const made = await ctx.db
      .query("notes")
      .withIndex("by_save_key", (q) => q.eq("userId", ctx.owner._id).eq("saveKey", saveKey))
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .first();
    if (made !== null) {
      return { note: made._id, title: made.title, version, alreadyApplied: true };
    }

    const namesake = await noteTitled(ctx, title);
    if (namesake !== null) {
      throw new Error(
        `Note ${namesake._id} has this title already. Nothing was made. Read that one and add to it, or give another title.`,
      );
    }
    if (isDate(title)) {
      throw new Error(
        "A date alone is the title of a daily note, which only the app makes. Nothing was made. Add words to the title.",
      );
    }

    const noteId = await createNote(ctx, { title, saveKey });
    if (lines.length > 0) {
      const doc = appendBlocks(parseDoc(EMPTY_DOC), await newBlocks(ctx, lines));
      const note = await getOwned(ctx, "notes", noteId);
      const saved = await saveOver(ctx, note, {
        baseVersion: FIRST_VERSION,
        doc: JSON.stringify(doc),
        saveKey,
        writer: "agent",
      });
      if (saved.status !== "saved") throw new Error("The note changed while it was being made");
    }
    return { note: noteId, title, version, alreadyApplied: false };
  },
});

export const appendNoteArgs = { note: v.string(), version: v.number(), lines: v.array(newBlockValidator) };

export const append_note = agentMutation({
  scope: "notes",
  args: appendNoteArgs,
  handler: async (ctx, { note: id, version, lines }) => {
    const note = await noteAt(ctx, id);
    if (lines.length === 0) throw new Error("lines is empty");
    return await editAsAgent(ctx, note, { version, request: { append: lines } }, async (doc) => {
      const { relink } = await linesOf(ctx, doc);
      const added = await newBlocks(ctx, lines);
      return appendBlocks(
        doc,
        added.map((block) => ("blocks" in block ? { blocks: relink(block.blocks) } : block)),
      );
    });
  },
});

export const editNoteArgs = {
  note: v.string(),
  version: v.number(),
  edits: v.array(givenLine.extend({ to: newLineValidator })),
};

export const edit_note = agentMutation({
  scope: "notes",
  args: editNoteArgs,
  handler: async (ctx, { note: id, version, edits }) => {
    const note = await noteAt(ctx, id);
    if (edits.length === 0) throw new Error("edits is empty");
    return await editAsAgent(ctx, note, { version, request: { edit: edits } }, async (doc) => {
      const { named, relink } = await linesOf(ctx, doc);
      const chosen = new Map<DocNode, NewLine>();
      for (const edit of edits) {
        const line = await named(edit);
        if (chosen.has(line.node)) throw refusedLine(edit, "is given twice");
        const read =
          "text" in edit.to ? readLine(line, edit.to.text) : await taskNamed(ctx, edit.to.task, `Line ${edit.line}`);
        if ("problem" in read) throw refusedLine(edit, read.problem);
        const to = "inline" in read ? { ...read, inline: relink(read.inline, line) } : read;
        const problem = replaceProblem(line, to);
        if (problem !== null) throw refusedLine(edit, problem);
        chosen.set(line.node, to);
      }
      return replaceLines(doc, chosen);
    });
  },
});

export const turnNoteLinesIntoTableArgs = {
  note: v.string(),
  version: v.number(),
  lines: v.array(givenLine),
  table: newTableValidator,
};

export const turn_note_lines_into_table = agentMutation({
  scope: "notes",
  args: turnNoteLinesIntoTableArgs,
  handler: async (ctx, { note: id, version, lines, table }) => {
    const note = await noteAt(ctx, id);
    if (lines.length === 0) throw new Error("lines is empty: append_note adds a table without replacing any");
    if (table.rows.length === 0) throw new Error("table.rows is empty: the lines would be gone with nothing in their place");
    return await editAsAgent(ctx, note, { version, request: { intoTable: { lines, table } } }, async (doc) => {
      const { named, relink } = await linesOf(ctx, doc);
      const replaced: DocNode[] = [];
      for (const [i, given] of lines.entries()) {
        if (given.line !== lines[0].line + i) throw refusedLine(given, "does not come right after the one before it");
        const line = await named(given);
        const problem = intoTableProblem(doc, line);
        if (problem !== null) throw refusedLine(given, problem);
        replaced.push(line.node);
      }
      return replaceWithTable(doc, replaced, relink([tableNode(checkedTable(table, "table"))])[0]);
    });
  },
});

export const addNoteTableRowsArgs = {
  note: v.string(),
  version: v.number(),
  table: givenLine,
  rows: tableRows,
};

export const add_note_table_rows = agentMutation({
  scope: "notes",
  args: addNoteTableRowsArgs,
  handler: async (ctx, { note: id, version, table: given, rows }) => {
    const note = await noteAt(ctx, id);
    if (rows.length === 0) throw new Error("rows is empty");
    return await editAsAgent(ctx, note, { version, request: { addRows: { table: given, rows } } }, async (doc) => {
      const { named, relink } = await linesOf(ctx, doc);
      const { inTable } = await named(given);
      if (inTable === undefined) throw refusedLine(given, "is not in a table");
      const problem = addRowsProblem(inTable.node, rows);
      if (problem !== null) throw new Error(`Not added: ${problem}. Nothing was changed.`);
      return addRows(doc, inTable.node, relink(rowsFor(inTable.node, rows)));
    });
  },
});

export const undoNoteEditArgs = { note: v.string(), version: v.number(), edit: v.number() };

export const undo_note_edit = agentMutation({
  scope: "notes",
  args: undoNoteEditArgs,
  handler: async (ctx, args) => await undoEdit(ctx, await noteAt(ctx, args.note), args),
});

export const renameNoteArgs = { note: v.string(), title: v.string() };

/** Rename a 노트 as the app does. The title it had is in the answer, and in `agentChanges` when the answer is lost. */
export const rename_note = agentMutation({
  scope: "notes",
  args: renameNoteArgs,
  handler: async (ctx, { note: id, title: given }) => {
    const note = await noteAt(ctx, id);
    const title = titleOf(given);
    if (note.isDailyNote) throw new Error("A daily note keeps its date as its title. Nothing was changed.");
    const was = note.title;
    if (title === was) return { note: note._id, title, was, alreadyApplied: true };
    const namesake = await noteTitled(ctx, title);
    if (namesake !== null) {
      throw new Error(`Note ${namesake._id} has this title already. Nothing was changed. Give another title.`);
    }
    if (isDate(title))
      throw new Error("A date alone is the title of a daily note. Nothing was changed. Add words to the title.");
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

/** Each 노트 changed is an agent's edit of its own, so `undo_note_edit` takes back one or all of them. */
export const tag_notes = agentMutation({
  scope: "notes",
  args: tagNotesArgs,
  handler: async (ctx, { notes: ids, ...args }) => {
    const add = tagNames("add", args.add);
    const remove = tagNames("remove", args.remove);
    if (add.size + remove.size === 0) throw new Error("Give tags to add or to remove");
    if ([...add].some((tag) => remove.has(tag))) throw new Error("A tag is both to add and to remove. Nothing was changed.");
    const changed = [];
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
        changed.push({ ...about, version, alreadyApplied: true });
        continue;
      }
      const request = { tags: { add: [...add], remove: [...remove] } };
      changed.push({ ...about, ...(await editAsAgent(ctx, note, { version, request }, async () => next)) });
    }
    return { notes: changed };
  },
});

function tagNames(name: string, given: string[] = []): Set<string> {
  const tags = given.map(tagName);
  const wrong = tags.findIndex((tag) => !isTag(tag));
  if (wrong !== -1) throw new Error(`${name}[${wrong}] ${NOT_A_TAG}`);
  return new Set(tags);
}

const NOT_A_TAG =
  "is not a tag: letters, digits, `_`, `-`, and `/` between one and what is under it, with a letter in it and no spaces, " +
  "and not a color like fff. Nothing was changed.";

/** The 노트 named, each once, with their bodies: all of them, or none when one is not there or they are too much for one time. */
async function notesAtOnce(
  ctx: Reader,
  ids: string[],
  find: (ctx: Reader, id: string) => Promise<Doc<"notes"> | null>,
): Promise<{ note: Doc<"notes">; body: Doc<"noteBodies"> }[]> {
  if (ids.length === 0) throw new Error("notes is empty");
  if (ids.length > NOTES_AT_ONCE) {
    throw new Error(`${ids.length} notes are more than the ${NOTES_AT_ONCE} taken at a time. Nothing was changed.`);
  }
  const found: { note: Doc<"notes">; body: Doc<"noteBodies"> }[] = [];
  let bytes = 0;
  for (const [i, id] of ids.entries()) {
    const note = await find(ctx, id);
    if (note === null) throw new Error(`notes[${i}] is not found. Nothing was changed.`);
    if (found.some((earlier) => earlier.note._id === note._id)) continue;
    const body = await bodyOf(ctx, note._id);
    bytes += docBytes(body.doc);
    if (found.length > 0 && bytes > BYTES_AT_ONCE) {
      throw new Error("These notes are too long to change at once: give fewer of them. Nothing was changed.");
    }
    found.push({ note, body });
  }
  return found;
}

export const renameTagArgs = { tag: v.string(), to: v.string(), notes: v.optional(v.number()) };

/**
 * Rename a 태그 as the app does, once told in how many 노트. One that would join
 * another 태그 is refused: renaming it back would take the other along.
 */
export const rename_tag = agentMutation({
  scope: "notes",
  args: renameTagArgs,
  handler: async (ctx, args) => {
    const [from] = tagNames("tag", [args.tag]);
    const [to] = tagNames("to", [args.to]);
    if (from === to) throw new Error("tag and to are the same. Nothing was changed.");
    // Until it is done, the index does not say which 노트 have which name.
    if ((await runningRenames(ctx)).length > 0) {
      throw new Error("Another rename of a tag is still going. Nothing was changed. Try again in a minute.");
    }
    const noteIds = await notesToRename(ctx, { from, to });
    if (noteIds.length === 0) {
      throw new Error("No note has this tag. Nothing was changed. If you asked for this before, it was done: see list_tags.");
    }
    if (noteIds.length > RENAME_NOTE_LIMIT) {
      throw new Error(`${noteIds.length} notes have it, more than ${RENAME_NOTE_LIMIT}: the owner can rename it in the app.`);
    }
    if (await wouldMerge(ctx, { from, to })) {
      throw new Error(
        "Notes have the new name, or one under it, already. The two would become one tag, which no rename takes apart again: " +
          "the owner can do that in the app. Nothing was changed. list_tags leaves out tags only notes in the trash have.",
      );
    }
    const inTrash = noteIds.length - (await reachableNotes(ctx, noteIds)).length;
    const about = { tag: from, to, notes: noteIds.length, inTrash };
    if (args.notes === undefined) return { ...about, renamed: false };
    if (args.notes !== noteIds.length) {
      throw new Error(`${noteIds.length} notes have this tag now, not ${args.notes}. Nothing was changed.`);
    }
    await renameIn(ctx, noteIds, { from, to });
    for (const noteId of noteIds) await recordChange(ctx, noteId, { kind: "tag", from, to });
    return { ...about, renamed: true };
  },
});

export const trashNotesArgs = { notes: v.array(v.string()), restore: v.optional(v.boolean()) };

/** Move 노트 to the 휴지통, or bring them back. One already there, or already back, stays as it is. */
export const trash_notes = agentMutation({
  scope: "notes",
  args: trashNotesArgs,
  handler: async (ctx, { notes: ids, restore = false }) => {
    const moved = [];
    for (const { note } of await notesAtOnce(ctx, ids, (_, id) => findOwned(ctx, "notes", id))) {
      const alreadyApplied = (note.deletedAt === undefined) === restore;
      if (!alreadyApplied) await moveNote(ctx, note, restore);
      const now = await getOwned(ctx, "notes", note._id);
      moved.push({ note: now._id, title: now.title, inTrash: !restore, ...trashTimes(now), alreadyApplied });
    }
    return { notes: moved };
  },
});

async function moveNote(ctx: AgentMutationCtx, note: Doc<"notes">, restore: boolean): Promise<void> {
  if (restore) await restoreNote(ctx, note);
  else await trashNote(ctx, note._id);
  await recordChange(ctx, note._id, { kind: restore ? "restored" : "trashed" });
}

const refusedLine = ({ line }: { line: number }, why: string) => new Error(`Line ${line} ${why}. Nothing was changed.`);

/** A body's lines as an agent names them, and its 노트 links as an agent writes them. */
async function linesOf(ctx: Reader, doc: DocNode) {
  const lines = docLines(doc);
  // As `read_note` shows them. The body keeps the names it has.
  const shown = withTitles(doc, await linkTitles(ctx, doc));
  const shownLines = docLines(shown);
  const describe = lineDescriber(ctx);
  return {
    async named(given: Infer<typeof givenLine>): Promise<Line> {
      const line = lines[given.line - 1];
      if (line === undefined) throw refusedLine(given, `is not in the note, which has ${lines.length}`);
      const { text } = await describe(shownLines[given.line - 1]);
      if (text !== given.text) throw refusedLine(given, "does not read as the text you gave, whole");
      return line;
    },
    /** `nodes`, new in the body, with the links it had. Those of `from`, the line they replace, come first. */
    relink(nodes: DocNode[], from?: Line): DocNode[] {
      return relinked(nodes, [...(from === undefined ? [] : [shownLines[lines.indexOf(from)].textNode]), shown]);
    },
  };
}

/** What the 노트 a body links to are called now. One that is gone is left out. */
async function linkTitles(ctx: Reader, doc: DocNode): Promise<Map<string, string>> {
  const targets = await Promise.all(docLinkIds(doc).map((id) => reachableNote(ctx, id)));
  return new Map(targets.flatMap((note) => (note === null ? [] : [[note._id, note.title]])));
}

function checkedTable(table: NewTable, where: string): NewTable {
  const problem = tableProblem(table);
  if (problem !== null) throw new Error(`${where}: ${problem}. Nothing was changed.`);
  return table;
}

/** Texts that follow one another are one Markdown text, a blank line between them. An empty one is an empty line. */
async function newBlocks(ctx: Reader, given: Infer<typeof newBlockValidator>[]): Promise<NewBlock[]> {
  const blocks: NewBlock[] = [];
  let texts: string[] = [];
  const read = () => {
    const markdown = texts.join("\n\n");
    const problem = overflowProblem(markdown);
    if (problem !== null) throw new Error(problem);
    if (texts.length > 0) blocks.push({ blocks: markdownToBlocks(markdown) });
    texts = [];
  };
  for (const [i, block] of given.entries()) {
    if ("text" in block) {
      texts.push(block.text.trim() === "" ? "<br>" : block.text);
      continue;
    }
    read();
    if ("table" in block) blocks.push({ blocks: [tableNode(checkedTable(block.table, `lines[${i}].table`))] });
    else blocks.push(await taskNamed(ctx, block.task, `lines[${i}]`));
  }
  read();
  return blocks;
}

async function taskNamed(ctx: Reader, ref: string, where: string): Promise<{ taskId: string }> {
  const task = await findTask(ctx, ref);
  if (task === null) throw new Error(`${where}: task not found. Nothing was changed.`);
  if (task.deletedAt !== undefined) throw new Error(`${where}: the task is in the trash. Nothing was changed.`);
  return { taskId: task._id };
}

async function summary(ctx: Reader, note: Doc<"notes">) {
  const folder = note.folderId === undefined ? null : await findOwned(ctx, "folders", note.folderId);
  return {
    note: note._id,
    title: note.title,
    folder: folder?.name ?? null,
    dailyNoteDate: note.dailyNoteDate ?? null,
    tags: note.tags,
    updatedAt: iso(note.updatedAt),
  };
}

/**
 * How a line reads to an agent. `text` is its Markdown, which an edit of the
 * line has to give back; what the text leaves out stands beside it.
 */
function lineDescriber(ctx: Reader) {
  const tasks = describer(ctx);
  return async (line: Line) => {
    const { kind, node, textNode } = line;
    const inline = await Promise.all((textNode.content ?? []).map((child) => describeInline(ctx, child)));
    const described = {
      kind,
      text: lineText(line),
      ...(line.depth > 0 ? { depth: line.depth } : {}),
      ...(line.inQuote ? { inQuote: true } : {}),
      ...(line.inTable === undefined ? {} : { cell: line.inTable.cell }),
      ...(hasColor(textNode) ? { colored: true } : {}),
      ...listed(
        "links",
        inline.flatMap(({ link }) => link ?? []),
      ),
      ...listed(
        "noteLinks",
        inline.flatMap(({ noteLink }) => noteLink ?? []),
      ),
    };
    switch (kind) {
      case "heading":
        return { ...described, level: Number(node.attrs?.level ?? 1) };
      case "code":
        return { ...described, language: String(node.attrs?.language ?? "") };
      case "attachment": {
        const file = await findOwned(ctx, "attachments", String(node.attrs?.attachmentId ?? ""));
        return { ...described, attachment: file && { fileName: file.fileName, mimeType: file.mimeType, size: file.size } };
      }
      case "plainCheckbox":
        return { ...described, checked: plainCheck(node) };
      case "checkbox": {
        const taskId = taskIdOf(node);
        if (taskId === null) return { ...described, task: null, checked: node.attrs?.checked === true };
        const task = await findOwned(ctx, "tasks", taskId);
        // What its line may still hold from before ADR-0014 is not the 태스크's title.
        return { ...described, text: task?.title ?? "", task: task && (await tasks.link(task)) };
      }
      default:
        return described;
    }
  };
}

const listed = <K extends string, T>(name: K, items: T[]) =>
  (items.length > 0 ? { [name]: items } : {}) as { [name in K]?: T[] };

async function describeInline(
  ctx: Reader,
  node: DocNode,
): Promise<{
  link?: { text: string; url: string };
  noteLink?: { title: string; note: string | null };
}> {
  if (node.type === "wikiLink") {
    const target = await reachableNote(ctx, String(node.attrs?.noteId ?? ""));
    return { noteLink: { title: target?.title ?? String(node.attrs?.target ?? ""), note: target?._id ?? null } };
  }
  if (node.type === "image") return { link: { text: "[image]", url: String(node.attrs?.src ?? "") } };
  const href = node.marks?.find((mark) => mark.type === "link")?.attrs?.href;
  return typeof href === "string" ? { link: { text: node.text ?? "", url: href } } : {};
}
