// convex/noteTools.ts
//
// How an agent finds, reads, makes and changes 노트, through the MCP route (ADR-0030).
// Every tool takes a token with the 노트 permission.
//
// An agent names a 노트 by id and what is in it by line (`noteLines.ts`). A
// change of a body gives each line's number and the text it was read with, at
// the version it was read: one that fits none of them exactly is refused.
// What an agent changes of whole 노트 is in `noteOrganizing.ts`, and how it
// reads and puts in 첨부 in `noteFiles.ts`.
//
// Errors never quote a 노트, nor an argument that may hold its words by
// mistake. A function's error is logged by the deployment.

import { type Infer, type ObjectType, v } from "convex/values";
import type { Doc } from "./_generated/dataModel.js";
import { editAsAgent, recentEdits, undoEdit } from "./agentEdits.ts";
import { recentChanges } from "./agentNoteChange.ts";
import { describer, findTask, iso, projectNamed } from "./agentTools.ts";
import { assertCalendarDate, dayNote } from "./dailyNotes.ts";
import { SEARCH_LIMIT, TRASH_RETENTION_MS } from "./limits.ts";
import { relinked, withTitles } from "./markdownLinks.ts";
import { markdownToBlocks, overflowProblem } from "./markdownRead.ts";
import { type DocNode, docLinkIds, EMPTY_DOC, FIRST_VERSION, hasColor, parseDoc, plainCheck } from "./noteDoc.ts";
import {
  addRows,
  addRowsProblem,
  appendBlocks,
  docLines,
  intoTableProblem,
  type Line,
  lineText,
  type NewBlock,
  type NewLine,
  type NewTable,
  prependBlocks,
  readLine,
  replaceLines,
  replaceProblem,
  replaceWithTable,
  rowsFor,
  tableNode,
  tableProblem,
  taskIdOf,
} from "./noteLines.ts";
import { bodyOf, createNote, findLiveNote, saveOver } from "./notes.ts";
import { type AgentMutationCtx, agentMutation, agentQuery, findOwned, getOwned, type Reader } from "./owner.ts";
import { excerpt, searchTerms } from "./searchTerms.ts";
import { noteIdsWithin, taggedNoteIds } from "./tags.ts";
import { isTag, isWithin, withAbove } from "./tagText.ts";
import { sha256 } from "./tokenHash.ts";

const DEFAULT_FIND_LIMIT = 20;

/** How many lines one read returns. */
export const READ_LINE_LIMIT = 500;

/** How many 노트 a search by date, link or 휴지통 looks through for what else was asked. */
export const FIND_SCAN = 1000;

/**
 * Where an agent reaches a 노트, found or named. One in the 휴지통 is not found,
 * but by `trash_notes` and by `find_notes` when asked for those.
 * `create_note` also looks one up, by what it was asked to make.
 */
export async function reachableNote(ctx: Reader, id: string): Promise<Doc<"notes"> | null> {
  return await findLiveNote(ctx, id);
}

export const reachableNotes = async (ctx: Reader, ids: string[]): Promise<Doc<"notes">[]> =>
  (await Promise.all(ids.map((id) => reachableNote(ctx, id)))).filter((note) => note !== null);

export async function noteAt(ctx: Reader, id: string): Promise<Doc<"notes">> {
  const note = await reachableNote(ctx, id);
  if (note === null) {
    throw new Error("Note not found. Give the id find_notes, create_note or open_daily_note returns.");
  }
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
  project: v.optional(v.string()),
  inTrash: v.optional(v.boolean()),
  skip: v.optional(v.number()),
  limit: v.optional(v.number()),
};

const LEADING_HASH = /^#/u;

/** A 태그 as an agent writes it: with its `#` or without. */
export const tagName = (written: string) => written.trim().replace(LEADING_HASH, "").normalize("NFC");

/** What `find_notes` was asked for, read. */
interface Wanted {
  query: string;
  tag: string;
  /** From `after` on, and before `before`. */
  updated: { after: number; before: number } | null;
  /** Both days included. */
  daily: { from: string; to: string } | null;
  linksTo: Doc<"notes"> | null;
  project: Doc<"projects"> | null;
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
    const skip = Math.max(Math.floor(args.skip ?? 0), 0);
    const all = await foundNotes(ctx, wanted, Math.min(skip + limit, SEARCH_LIMIT));
    const found = all.filter(({ note }) => isWanted(note, wanted)).slice(skip, skip + limit);
    return {
      notes: await Promise.all(
        found.map(async (match) => ({
          ...(await summary(ctx, match.note)),
          excerpt: match.excerpt,
          ...trashTimes(match.note),
        })),
      ),
    };
  },
});

async function wantedNotes(ctx: Reader, args: ObjectType<typeof findNotesArgs>): Promise<Wanted> {
  const { updatedAfter, updatedBefore, dailyFrom, dailyTo, linksTo, project, inTrash = false } = args;
  const wanted: Wanted = {
    query: args.query?.trim() ?? "",
    tag: tagName(args.tag ?? ""),
    updated:
      updatedAfter === undefined && updatedBefore === undefined
        ? null
        : {
            after: timeOf("updatedAfter", updatedAfter) ?? 0,
            before: timeOf("updatedBefore", updatedBefore) ?? Number.POSITIVE_INFINITY,
          },
    daily:
      dailyFrom === undefined && dailyTo === undefined
        ? null
        : { from: dayOf("dailyFrom", dailyFrom) ?? "", to: dayOf("dailyTo", dailyTo) ?? "9999-12-31" },
    linksTo: linksTo === undefined ? null : await noteAt(ctx, linksTo),
    project: project === undefined ? null : await projectNamed(ctx, project),
    inTrash,
  };
  const { query, tag, ...rest } = wanted;
  const isAny = [rest.updated, rest.daily, rest.linksTo, rest.project].every((asked) => asked === null);
  if (query === "" && tag === "" && isAny && !inTrash) {
    throw new Error("query is empty: give words of the note's title or text, or a tag, dates, linksTo, project or inTrash");
  }
  return wanted;
}

const TIME_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u;

/** A moment, which only a time with its zone says: what day it is depends on where the 소유자 is. */
function timeOf(name: string, given: string | undefined): number | undefined {
  if (given === undefined) {
    return undefined;
  }
  const isTime = TIME_WITH_ZONE.test(given);
  const time = isTime ? Date.parse(given) : Number.NaN;
  if (Number.isNaN(time)) {
    throw new Error(`${name} must be a time with its zone, such as 2026-12-25T00:00:00+09:00`);
  }
  return time;
}

function dayOf<T extends string | undefined>(name: string, given: T): T {
  if (given === undefined) {
    return given;
  }
  try {
    assertCalendarDate(given);
  } catch (cause) {
    throw new Error(`${name} must be a date, YYYY-MM-DD`, { cause });
  }
  return given;
}

/**
 * 노트 among which are those wanted: read by whichever of what was asked leaves
 * the fewest out. `words` is how many matches a search by words alone looks at.
 */
async function foundNotes(ctx: Reader, wanted: Wanted, words: number): Promise<Found[]> {
  const { query, tag, updated, daily, linksTo, project, inTrash } = wanted;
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
    const isAll = tag === "" && updated === null && daily === null && linksTo === null && project === null;
    const take = isAll ? words : SEARCH_LIMIT;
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
  if (project !== null) {
    const { after, before } = updated ?? { after: 0, before: Number.POSITIVE_INFINITY };
    const inside = ctx.db
      .query("notes")
      .withIndex("by_project_and_updated", (q) =>
        q.eq("projectId", project._id).eq("deletedAt", undefined).gte("updatedAt", after).lt("updatedAt", before),
      );
    return plain(await inside.order("desc").take(FIND_SCAN));
  }
  if (tag !== "") {
    return plain(await reachableNotes(ctx, await noteIdsWithin(ctx, tag))).sort(latestEdited);
  }
  const { after, before } = updated ?? { after: 0, before: Number.POSITIVE_INFINITY };
  const edited = ctx.db
    .query("notes")
    .withIndex("by_updated", (q) =>
      q.eq("userId", userId).eq("deletedAt", undefined).gte("updatedAt", after).lt("updatedAt", before),
    );
  return plain(await edited.order("desc").take(FIND_SCAN));
}

function isWanted(note: Doc<"notes">, { tag, updated, daily, linksTo, project }: Wanted): boolean {
  const day = note.dailyNoteDate;
  return (
    (tag === "" || note.tags.some((had) => isWithin(had, tag))) &&
    (updated === null || (note.updatedAt >= updated.after && note.updatedAt < updated.before)) &&
    (daily === null || (day !== undefined && day >= daily.from && day <= daily.to)) &&
    (linksTo === null || (note._id !== linksTo._id && note.linkedNoteIds.includes(linksTo._id))) &&
    (project === null || note.projectId === project._id)
  );
}

/** When a 노트 went to the 휴지통, and when it is deleted for good. Nothing of one outside it. */
export const trashTimes = ({ deletedAt }: Doc<"notes">) =>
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
      for (const tag of [...withAbove(tags)].filter(isTag)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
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
export const givenLine = v.object({ line: v.number(), text: v.string() });

const LINE_BREAK = /[\r\n]/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

export function titleOf(given: string): string {
  const title = given.trim();
  if (title === "") {
    throw new Error("title is empty");
  }
  if (LINE_BREAK.test(title)) {
    throw new Error("title must be one line");
  }
  return title;
}

/** Throw when another 노트 has `title`, or when it is one of a 데일리 노트. `nothing` says what was not done. */
export async function assertTitleFree(ctx: Reader, title: string, nothing: string): Promise<void> {
  const namesake = await ctx.db
    .query("notes")
    .withIndex("by_title", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("title", title))
    .first();
  if (namesake !== null) {
    throw new Error(
      `Note ${namesake._id} has this title already. ${nothing} Read that one and add to it, or give another title.`,
    );
  }
  if (DATE.test(title)) {
    throw new Error(
      `A date alone is the title of a daily note. ${nothing} Call open_daily_note for that day's, or add words to the title.`,
    );
  }
}

/** One that takes 노트. `nothing` says what was not done when it is in 보관. */
export async function openProjectNamed(ctx: Reader, name: string, nothing: string): Promise<Doc<"projects">> {
  const project = await projectNamed(ctx, name);
  if (project.archivedAt !== undefined) {
    throw new Error(`Project ${project.name} is archived and takes no notes. ${nothing}`);
  }
  return project;
}

export const createNoteArgs = {
  title: v.string(),
  lines: v.optional(v.array(newBlockValidator)),
  project: v.optional(v.string()),
};

/**
 * Make a 노트 at root, where the app makes one, and save its lines as the app
 * saves a body. The same request sent again finds the 노트 it made by the hash
 * of what was asked, renamed since or not. One in the 휴지통 is as good as gone.
 */
export const create_note = agentMutation({
  scope: "notes",
  args: createNoteArgs,
  handler: async (ctx, { title: given, lines = [], project: projectName }) => {
    const title = titleOf(given);
    const version = lines.length === 0 ? FIRST_VERSION : FIRST_VERSION + 1;
    const saveKey = `agent-create-${await sha256(JSON.stringify({ title, lines, project: projectName }))}`;
    const made = await ctx.db
      .query("notes")
      .withIndex("by_save_key", (q) => q.eq("userId", ctx.owner._id).eq("saveKey", saveKey))
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .first();
    if (made !== null) {
      return { note: made._id, title: made.title, version, alreadyApplied: true };
    }

    await assertTitleFree(ctx, title, "Nothing was made.");
    const project = projectName === undefined ? undefined : await openProjectNamed(ctx, projectName, "Nothing was made.");
    const noteId = await createNote(ctx, { title, projectId: project?._id, saveKey });
    if (lines.length > 0) {
      const doc = appendBlocks(parseDoc(EMPTY_DOC), await newBlocks(ctx, lines));
      const note = await getOwned(ctx, "notes", noteId);
      const saved = await saveOver(ctx, note, {
        baseVersion: FIRST_VERSION,
        doc: JSON.stringify(doc),
        saveKey,
        by: { kind: "agent", name: ctx.author },
      });
      if (saved.status !== "saved") {
        throw new Error("The note changed while it was being made");
      }
    }
    return { note: noteId, title, version, alreadyApplied: false };
  },
});

export const openDailyNoteArgs = { date: v.string() };

/**
 * The 데일리 노트 of a day, made as the app makes one. Its 태스크 from the
 * 템플릿 are the 소유자's own, so they bear no agent's name. One in the 휴지통
 * stays there, as in the app, and is refused: the 소유자 threw that day away.
 */
export const open_daily_note = agentMutation({
  scope: "notes",
  args: openDailyNoteArgs,
  handler: async (ctx, args) => {
    const date = dayOf("date", args.date);
    const asOwner = { ...ctx, author: undefined };
    const { note, isNew } = await dayNote(asOwner, date, { withTemplate: true });
    if (note.deletedAt !== undefined) {
      throw new Error(
        `The daily note of this date, ${note._id}, is in the trash, and a date has only one. Nothing was made. Ask the owner whether to bring it back: trash_notes does, with restore.`,
      );
    }
    const { version } = await bodyOf(ctx, note._id);
    return { note: note._id, title: note.title, date, version, created: isNew };
  },
});

export const appendNoteArgs = { note: v.string(), version: v.number(), lines: v.array(newBlockValidator) };

export const append_note = agentMutation({
  scope: "notes",
  args: appendNoteArgs,
  handler: async (ctx, args) => await addLines(ctx, args, { append: args.lines }, appendBlocks),
});

export const prependNoteArgs = appendNoteArgs;

export const prepend_note = agentMutation({
  scope: "notes",
  args: prependNoteArgs,
  handler: async (ctx, args) => await addLines(ctx, args, { prepend: args.lines }, prependBlocks),
});

async function addLines(
  ctx: AgentMutationCtx,
  { note: id, version, lines }: ObjectType<typeof appendNoteArgs>,
  request: { append: unknown } | { prepend: unknown },
  put: (doc: DocNode, added: NewBlock[]) => DocNode,
) {
  const note = await noteAt(ctx, id);
  if (lines.length === 0) {
    throw new Error("lines is empty");
  }
  return await editAsAgent(ctx, note, { version, request }, async (doc) => {
    const { relink } = await linesOf(ctx, doc);
    const added = await newBlocks(ctx, lines);
    return put(
      doc,
      added.map((block) => ("blocks" in block ? { blocks: relink(block.blocks) } : block)),
    );
  });
}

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
    if (edits.length === 0) {
      throw new Error("edits is empty");
    }
    return await editAsAgent(ctx, note, { version, request: { edit: edits } }, async (doc) => {
      const { named, relink } = await linesOf(ctx, doc);
      const chosen = new Map<DocNode, NewLine>();
      for (const edit of edits) {
        const line = await named(edit);
        if (chosen.has(line.node)) {
          throw refusedLine(edit, "is given twice");
        }
        const read =
          "text" in edit.to ? readLine(line, edit.to.text) : await taskNamed(ctx, edit.to.task, `Line ${edit.line}`);
        if ("problem" in read) {
          throw refusedLine(edit, read.problem);
        }
        const to = "inline" in read ? { ...read, inline: relink(read.inline, line) } : read;
        const problem = replaceProblem(line, to);
        if (problem !== null) {
          throw refusedLine(edit, problem);
        }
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
    if (lines.length === 0) {
      throw new Error("lines is empty: append_note adds a table without replacing any");
    }
    if (table.rows.length === 0) {
      throw new Error("table.rows is empty: the lines would be gone with nothing in their place");
    }
    return await editAsAgent(ctx, note, { version, request: { intoTable: { lines, table } } }, async (doc) => {
      const { named, relink } = await linesOf(ctx, doc);
      const replaced: DocNode[] = [];
      for (const [i, given] of lines.entries()) {
        if (given.line !== lines[0].line + i) {
          throw refusedLine(given, "does not come right after the one before it");
        }
        const line = await named(given);
        const problem = intoTableProblem(doc, line);
        if (problem !== null) {
          throw refusedLine(given, problem);
        }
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
    if (rows.length === 0) {
      throw new Error("rows is empty");
    }
    return await editAsAgent(ctx, note, { version, request: { addRows: { table: given, rows } } }, async (doc) => {
      const { named, relink } = await linesOf(ctx, doc);
      const { inTable } = await named(given);
      if (inTable === undefined) {
        throw refusedLine(given, "is not in a table");
      }
      const problem = addRowsProblem(inTable.node, rows);
      if (problem !== null) {
        throw new Error(`Not added: ${problem}. Nothing was changed.`);
      }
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

export const refusedLine = ({ line }: { line: number }, why: string) =>
  new Error(`Line ${line} ${why}. Nothing was changed.`);

/** A body's lines as an agent names them, and its 노트 links as an agent writes them. */
export async function linesOf(ctx: Reader, doc: DocNode) {
  const lines = docLines(doc);
  // As `read_note` shows them. The body keeps the names it has.
  const shown = withTitles(doc, await linkTitles(ctx, doc));
  const shownLines = docLines(shown);
  const describe = lineDescriber(ctx);
  return {
    async named(given: Infer<typeof givenLine>): Promise<Line> {
      const line = lines[given.line - 1];
      if (line === undefined) {
        throw refusedLine(given, `is not in the note, which has ${lines.length}`);
      }
      const { text } = await describe(shownLines[given.line - 1]);
      if (text !== given.text) {
        throw refusedLine(given, "does not read as the text you gave, whole");
      }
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
  if (problem !== null) {
    throw new Error(`${where}: ${problem}. Nothing was changed.`);
  }
  return table;
}

/** Texts that follow one another are one Markdown text, a blank line between them. An empty one is an empty line. */
async function newBlocks(ctx: Reader, given: Infer<typeof newBlockValidator>[]): Promise<NewBlock[]> {
  const blocks: NewBlock[] = [];
  let texts: string[] = [];
  const read = () => {
    const markdown = texts.join("\n\n");
    const problem = overflowProblem(markdown);
    if (problem !== null) {
      throw new Error(problem);
    }
    if (texts.length > 0) {
      blocks.push({ blocks: markdownToBlocks(markdown) });
    }
    texts = [];
  };
  for (const [i, block] of given.entries()) {
    if ("text" in block) {
      texts.push(block.text.trim() === "" ? "<br>" : block.text);
      continue;
    }
    read();
    if ("table" in block) {
      blocks.push({ blocks: [tableNode(checkedTable(block.table, `lines[${i}].table`))] });
    } else {
      blocks.push(await taskNamed(ctx, block.task, `lines[${i}]`));
    }
  }
  read();
  return blocks;
}

async function taskNamed(ctx: Reader, ref: string, where: string): Promise<{ taskId: string }> {
  const task = await findTask(ctx, ref);
  if (task === null) {
    throw new Error(`${where}: task not found. Nothing was changed.`);
  }
  if (task.deletedAt !== undefined) {
    throw new Error(`${where}: the task is in the trash. Nothing was changed.`);
  }
  return { taskId: task._id };
}

async function summary(ctx: Reader, note: Doc<"notes">) {
  const folder = note.folderId === undefined ? null : await findOwned(ctx, "folders", note.folderId);
  const project = note.projectId === undefined ? null : await findOwned(ctx, "projects", note.projectId);
  return {
    note: note._id,
    title: note.title,
    folder: folder?.name ?? null,
    project: project?.name ?? null,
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
        if (taskId === null) {
          return { ...described, task: null, checked: node.attrs?.checked === true };
        }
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
  (items.length > 0 ? { [name]: items } : {}) as Partial<Record<K, T[]>>;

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
  if (node.type === "image") {
    return { link: { text: "[image]", url: String(node.attrs?.src ?? "") } };
  }
  const href = node.marks?.find((mark) => mark.type === "link")?.attrs?.href;
  return typeof href === "string" ? { link: { text: node.text ?? "", url: href } } : {};
}
