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

import { v, type Infer } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { editAsAgent, recentEdits, undoEdit } from "./agentEdits";
import { describer, findTask, iso } from "./agentTools";
import { SEARCH_LIMIT } from "./limits";
import { EMPTY_DOC, parseDoc, type DocNode } from "./noteDoc";
import { appendLines, docLines, replaceLines, replaceProblem, taskIdOf, type Line, type NewLine } from "./noteLines";
import { bodyOf, createNote, findLiveNote, FIRST_VERSION, saveOver } from "./notes";
import { agentMutation, agentQuery, findOwned, getOwned, type Reader } from "./owner";
import { excerpt, searchTerms } from "./searchTerms";
import { sha256 } from "./tokenHash";

const DEFAULT_FIND_LIMIT = 20;

/** How many lines one read returns. */
export const READ_LINE_LIMIT = 500;

/**
 * The one place an agent reaches a 노트 through, found or named. One in the 휴지통 is not found.
 * `create_note` alone also looks one up, by what it was asked to make.
 */
async function reachableNote(ctx: Reader, id: string): Promise<Doc<"notes"> | null> {
  return await findLiveNote(ctx, id);
}

async function noteAt(ctx: Reader, id: string): Promise<Doc<"notes">> {
  const note = await reachableNote(ctx, id);
  if (note === null) throw new Error("Note not found. Give the id find_notes or create_note returns.");
  return note;
}

export const findNotesArgs = { query: v.string(), limit: v.optional(v.number()) };

/** 노트 whose title matches first, then those whose body does, each by relevance. */
export const find_notes = agentQuery({
  scope: "notes",
  args: findNotesArgs,
  handler: async (ctx, args) => {
    const query = args.query.trim();
    if (query === "") throw new Error("query is empty: give words of the note's title or text");
    const limit = Math.min(Math.max(Math.floor(args.limit ?? DEFAULT_FIND_LIMIT), 1), SEARCH_LIMIT);
    const [byTitle, byBody] = await Promise.all([
      ctx.db
        .query("notes")
        .withSearchIndex("search_titles", (q) => q.search("title", query).eq("userId", ctx.owner._id).eq("deletedAt", undefined))
        .take(limit),
      ctx.db
        .query("noteBodies")
        .withSearchIndex("search_text", (q) => q.search("text", query).eq("userId", ctx.owner._id).eq("deletedAt", undefined))
        .take(limit),
    ]);
    const matched = new Map(byBody.map((body) => [body.noteId, excerpt(body.text, searchTerms(query))]));
    const ids = [...new Set([...byTitle.map((note) => note._id), ...matched.keys()])];
    const notes = (await Promise.all(ids.map((id) => reachableNote(ctx, id)))).filter((note) => note !== null);
    return {
      notes: await Promise.all(
        notes.slice(0, limit).map(async (note) => ({ ...(await summary(ctx, note)), excerpt: matched.get(note._id) ?? null })),
      ),
    };
  },
});

export const readNoteArgs = { note: v.string(), fromLine: v.optional(v.number()) };

export const read_note = agentQuery({
  scope: "notes",
  args: readNoteArgs,
  handler: async (ctx, args) => {
    const note = await noteAt(ctx, args.note);
    const body = await bodyOf(ctx, note._id);
    const lines = docLines(parseDoc(body.doc));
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
    };
  },
});

const newLineValidator = v.union(v.object({ text: v.string() }), v.object({ task: v.string() }));

export const createNoteArgs = { title: v.string(), lines: v.optional(v.array(newLineValidator)) };

/**
 * Make a 노트 at root, where the app makes one, and save its lines as the app
 * saves a body. The same request sent again finds the 노트 it made by the hash
 * of what was asked, renamed since or not. One in the 휴지통 is as good as gone.
 */
export const create_note = agentMutation({
  scope: "notes",
  args: createNoteArgs,
  handler: async (ctx, { title: given, lines = [] }) => {
    const title = given.trim();
    if (title === "") throw new Error("title is empty");
    if (/[\r\n]/.test(title)) throw new Error("title must be one line");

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

    const namesake = await ctx.db
      .query("notes")
      .withIndex("by_title", (q) => q.eq("userId", ctx.owner._id).eq("deletedAt", undefined).eq("title", title))
      .first();
    if (namesake !== null) {
      throw new Error(
        `Note ${namesake._id} has this title already. Nothing was made. Read that one and add to it, or give another title.`,
      );
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(title)) {
      throw new Error("A date alone is the title of a daily note, which only the app makes. Nothing was made. Add words to the title.");
    }

    const noteId = await createNote(ctx, { title, saveKey });
    if (lines.length > 0) {
      const doc = appendLines(parseDoc(EMPTY_DOC), await newLines(ctx, lines));
      const note = await getOwned(ctx, "notes", noteId);
      const saved = await saveOver(ctx, note, { baseVersion: FIRST_VERSION, doc: JSON.stringify(doc), saveKey });
      if (saved.status !== "saved") throw new Error("The note changed while it was being made");
    }
    return { note: noteId, title, version, alreadyApplied: false };
  },
});

export const appendNoteArgs = { note: v.string(), version: v.number(), lines: v.array(newLineValidator) };

export const append_note = agentMutation({
  scope: "notes",
  args: appendNoteArgs,
  handler: async (ctx, { note: id, version, lines }) => {
    const note = await noteAt(ctx, id);
    if (lines.length === 0) throw new Error("lines is empty");
    return await editAsAgent(ctx, note, { version, request: { append: lines } }, async (doc) =>
      appendLines(doc, await newLines(ctx, lines)),
    );
  },
});

export const editNoteArgs = {
  note: v.string(),
  version: v.number(),
  edits: v.array(v.object({ line: v.number(), text: v.string(), to: newLineValidator })),
};

export const edit_note = agentMutation({
  scope: "notes",
  args: editNoteArgs,
  handler: async (ctx, { note: id, version, edits }) => {
    const note = await noteAt(ctx, id);
    if (edits.length === 0) throw new Error("edits is empty");
    return await editAsAgent(ctx, note, { version, request: { edit: edits } }, async (doc) => {
      const lines = docLines(doc);
      const describe = lineDescriber(ctx);
      const chosen = new Map<DocNode, NewLine>();
      for (const edit of edits) {
        const refuse = (why: string) => new Error(`Line ${edit.line} ${why}. Nothing was changed.`);
        const line = lines[edit.line - 1];
        if (line === undefined) throw refuse(`is not in the note, which has ${lines.length}`);
        if (chosen.has(line.node)) throw refuse("is given twice");
        if ((await describe(line)).text !== edit.text) throw refuse("does not read as the text you gave, whole");
        const to = await newLine(ctx, edit.to, `Line ${edit.line}`);
        const problem = replaceProblem(line, to);
        if (problem !== null) throw refuse(problem);
        chosen.set(line.node, to);
      }
      return replaceLines(doc, chosen);
    });
  },
});

export const undoNoteEditArgs = { note: v.string(), version: v.number(), edit: v.number() };

export const undo_note_edit = agentMutation({
  scope: "notes",
  args: undoNoteEditArgs,
  handler: async (ctx, args) => await undoEdit(ctx, await noteAt(ctx, args.note), args),
});

const newLines = (ctx: Reader, lines: Infer<typeof newLineValidator>[]): Promise<NewLine[]> =>
  Promise.all(lines.map((line, i) => newLine(ctx, line, `lines[${i}]`)));

async function newLine(ctx: Reader, line: Infer<typeof newLineValidator>, where: string): Promise<NewLine> {
  if ("text" in line) return line;
  const task = await findTask(ctx, line.task);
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
 * How a line reads to an agent. `text` is what an edit of the line has to
 * give back; what the text leaves out stands beside it.
 */
function lineDescriber(ctx: Reader) {
  const tasks = describer(ctx);
  return async (line: Line) => {
    const { kind, node, textNode } = line;
    const inline = await Promise.all((textNode.content ?? []).map((child) => describeInline(ctx, child)));
    const described = {
      kind,
      text: inline.map(({ text }) => text).join(""),
      ...(line.depth > 0 ? { depth: line.depth } : {}),
      ...(line.inQuote ? { inQuote: true } : {}),
      ...(line.cell === undefined ? {} : { cell: line.cell }),
      ...(inline.some(({ isFormatted }) => isFormatted) ? { formatted: true } : {}),
      ...listed("links", inline.flatMap(({ link }) => link ?? [])),
      ...listed("noteLinks", inline.flatMap(({ noteLink }) => noteLink ?? [])),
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
  text: string;
  isFormatted?: boolean;
  link?: { text: string; url: string };
  noteLink?: { title: string; note: string | null };
}> {
  if (node.type === "wikiLink") {
    const target = await reachableNote(ctx, String(node.attrs?.noteId ?? ""));
    const title = target?.title ?? String(node.attrs?.target ?? "");
    return { text: `[[${title}]]`, noteLink: { title, note: target?._id ?? null } };
  }
  if (node.type === "hardBreak") return { text: "\n" };
  if (node.type === "image") return { text: "[image]", link: { text: "[image]", url: String(node.attrs?.src ?? "") } };
  const text = node.text ?? "";
  const href = node.marks?.find((mark) => mark.type === "link")?.attrs?.href;
  return {
    text,
    isFormatted: node.marks?.some((mark) => mark.type !== "link"),
    ...(typeof href === "string" ? { link: { text, url: href } } : {}),
  };
}
