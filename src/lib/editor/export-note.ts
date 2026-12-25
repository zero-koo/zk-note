/**
 * One 노트 as a `.md` file (ADR-0014, ADR-0024). A body holds only the ids
 * of its 태스크, linked 노트 and 첨부, so what they are now is looked up and
 * put into the document first, and the result is written as markdown. This
 * works from a body alone: the 노트 need not be open.
 */

import type { ConvexReactClient } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { LIST_LIMIT } from "../../../convex/limits.ts";
import {
  type DocNode,
  docAttachmentIds,
  docLinkIds,
  docTaskIds,
  linkName,
  parseDetail,
  parseDoc,
} from "../../../convex/noteDoc.ts";
import { isClosed } from "../../../convex/taskStatus.ts";
import { NO_URL } from "../attachment-files.ts";
import { isLocalId, NotMadeError } from "../drafts/names.ts";
import type { Outbox } from "../drafts/outbox.ts";
import { NEW_NOTE_TITLE } from "../note-title.ts";
import { type KeptResults, newestById } from "../query-cache.tsx";
import { MISSING_ATTACHMENT } from "./attachment.ts";
import { toMarkdown } from "./markdown.ts";
import { fillTasks, type TaskContent, unfilledTaskIds } from "./task-refs.ts";

type FoundTask = FunctionReturnType<typeof api.tasks.lookup>[number];
type FoundTitle = FunctionReturnType<typeof api.notes.linkTargets>[number];

/** Where an export gets what the ids in a body stand for. Each rejects when it cannot say. */
export interface ExportSource {
  note: (noteId: Id<"notes">) => Promise<NoteToExport>;
  tasks: (taskIds: string[]) => Promise<FoundTask[]>;
  /** May leave out a 노트 whose title it does not know. */
  titles: (noteIds: string[]) => Promise<FoundTitle[]>;
  attachment: (attachmentId: string) => Promise<FunctionReturnType<typeof api.attachments.get>>;
}

/** Rejects with a `NotMadeError` when asked for what only this device has yet. */
export function serverSource(client: Pick<ConvexReactClient, "query">): ExportSource {
  const needMade = (ids: string[]) => {
    if (ids.some(isLocalId)) {
      throw new NotMadeError();
    }
  };
  return {
    async note(noteId) {
      needMade([noteId]);
      const [note, body] = await Promise.all([
        client.query(api.notes.get, { noteId }),
        client.query(api.notes.getBody, { noteId }),
      ]);
      return { title: note.title, doc: parseDoc(body.doc) };
    },
    async tasks(ids) {
      needMade(ids);
      return inChunks(ids, (taskIds) => client.query(api.tasks.lookup, { taskIds }));
    },
    async titles(ids) {
      needMade(ids);
      return inChunks(ids, (noteIds) => client.query(api.notes.linkTargets, { noteIds }));
    },
    async attachment(attachmentId) {
      needMade([attachmentId]);
      return await client.query(api.attachments.get, { attachmentId });
    },
  };
}

/**
 * What this device kept, with the edits not sent yet in it, as the screens
 * show it (ADR-0026). It rejects rather than leave a hole in the file.
 */
export function deviceSource(kept: KeptResults, outbox: Pick<Outbox, "body" | "unsent" | "details">): ExportSource {
  const need = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) {
      throw new Error(`This device has not kept the ${what}.`);
    }
    return value;
  };
  // As the 노트's own screen has them first, so that the file says what the screen does.
  const taskAnswers = (taskIds: string[]) => [kept.get(api.tasks.lookup, { taskIds }) ?? [], ...kept.all(api.tasks.lookup)];
  return {
    async note(noteId) {
      const note = need(kept.get(api.notes.get, { noteId, withTrashed: true }), "노트's title");
      const doc = outbox.body(noteId)?.doc ?? need(kept.get(api.notes.getBody, { noteId }), "노트's body").doc;
      return { title: outbox.unsent().titles.get(noteId) ?? note.title, doc: parseDoc(doc) };
    },
    async tasks(ids) {
      const known = newestById(taskAnswers(ids), ({ taskId }) => taskId);
      return ids.map((id) => {
        const found = need(known.get(id), "태스크");
        const unsent = outbox.details().get(id);
        return found.task && unsent ? { ...found, task: { ...found.task, detail: unsent.doc } } : found;
      });
    },
    // One not known is written by the name in the body, as the screen shows it.
    async titles(ids) {
      const known = newestById(kept.all(api.notes.linkTargets), ({ noteId }) => noteId);
      return ids.flatMap((id) => known.get(id) ?? []);
    },
    attachment: async (attachmentId) => need(kept.get(api.attachments.get, { attachmentId }), "첨부"),
  };
}

/** A 노트 to export: its title, and its body as stored or as an open editor has it. */
export interface NoteToExport {
  title: string;
  doc: DocNode;
}

export async function exportNote(
  source: ExportSource,
  { title, doc }: NoteToExport,
): Promise<{ fileName: string; markdown: string }> {
  const filled = fillTasks(doc, await lookUpTasks(source, doc));
  const [titles, attachments] = await Promise.all([lookUpTitles(source, filled), lookUpAttachments(source, filled)]);

  const resolve = (node: DocNode): DocNode => {
    if (node.type === "attachment") {
      return attachmentLine(attachments.get(String(node.attrs?.attachmentId)));
    }
    if (node.type === "wikiLink") {
      // An untitled target keeps the name it was last seen by, as on screen.
      const current = linkName(titles.get(String(node.attrs?.noteId)) ?? "");
      return current === "" ? node : { ...node, attrs: { ...node.attrs, target: current } };
    }
    return node.content ? { ...node, content: node.content.map(resolve) } : node;
  };
  return { fileName: `${fileStem(title)}.md`, markdown: `${toMarkdown(resolve(filled)).trimEnd()}\n` };
}

/** Every 태스크 `doc` has yet to show, and those inside their details, however deep. */
async function lookUpTasks(source: ExportSource, doc: DocNode): Promise<Map<string, TaskContent>> {
  const tasks = new Map<string, TaskContent>();
  const asked = new Set<string>();
  let ids = unfilledTaskIds(doc);
  while (ids.length > 0) {
    for (const id of ids) {
      asked.add(id);
    }
    const answers = await source.tasks(ids);
    const inside = new Set<string>();
    for (const { taskId, task } of answers) {
      if (!task) {
        continue;
      }
      tasks.set(taskId, { title: task.title, done: isClosed(task.status), detail: task.detail });
      for (const id of docTaskIds(parseDetail(task.detail ?? ""))) {
        if (!asked.has(id)) {
          inside.add(id);
        }
      }
    }
    ids = [...inside];
  }
  return tasks;
}

async function lookUpTitles(source: ExportSource, doc: DocNode) {
  const answers = await source.titles(docLinkIds(doc));
  return new Map<string, string | null>(answers.map(({ noteId, title }) => [noteId, title]));
}

async function lookUpAttachments(source: ExportSource, doc: DocNode) {
  return new Map(
    await Promise.all(
      docAttachmentIds(doc).map(async (attachmentId) => [attachmentId, await source.attachment(attachmentId)] as const),
    ),
  );
}

/** Past a cap of its own, `LIST_LIMIT` or more, a call leaves ids out without saying so. */
async function inChunks<T>(ids: string[], ask: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += LIST_LIMIT) {
    chunks.push(ids.slice(i, i + LIST_LIMIT));
  }
  return (await Promise.all(chunks.map(ask))).flat();
}

/** An 첨부 as a line of its own: the image, or a link to the file (ADR-0024). One not uploaded yet has no address, and is named. */
function attachmentLine(file: { fileName: string; mimeType: string; url: string } | null | undefined): DocNode {
  let shown: DocNode;
  if (!file) {
    shown = { type: "text", text: MISSING_ATTACHMENT };
  } else if (file.url === NO_URL) {
    shown = { type: "text", text: `${file.fileName} (아직 올리지 않은 첨부)` };
  } else if (file.mimeType.startsWith("image/")) {
    shown = { type: "image", attrs: { src: file.url, alt: file.fileName } };
  } else {
    shown = { type: "text", text: file.fileName || file.url, marks: [{ type: "link", attrs: { href: file.url } }] };
  }
  return { type: "paragraph", content: [shown] };
}

/** What a file name may take on the file systems we save to, less `.md`. */
const STEM_MAX_BYTES = 255 - ".md".length;

/** Names Windows keeps for devices, whatever follows a dot. */
const RESERVED = /^(?<device>con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\s*(?:\.|$))/iu;
const LEADING_DOTS = /^[. ]+/u;
const TRAILING_DOTS = /[. ]+$/u;

/**
 * A 노트's title as a file name without its extension. The same on every
 * platform, so a 노트 exported on two devices lands on the same name.
 */
export function fileStem(title: string): string {
  const clean = title
    .normalize("NFC")
    .replace(/[/\\:*?"<>|\p{Cc}]/gu, " ")
    // Invisible, or turning the name around. Not all of \p{Cf}: emoji are joined by one of those.
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/gu, "")
    .replace(/\s+/gu, " ")
    .replace(LEADING_DOTS, "")
    .replace(RESERVED, "_$<device>");
  let stem = "";
  let bytes = 0;
  // By grapheme, so an emoji made of several code points is not cut either.
  for (const { segment } of new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(clean)) {
    bytes += new TextEncoder().encode(segment).length;
    if (bytes > STEM_MAX_BYTES) {
      break;
    }
    stem += segment;
  }
  return stem.replace(TRAILING_DOTS, "") || NEW_NOTE_TITLE;
}
