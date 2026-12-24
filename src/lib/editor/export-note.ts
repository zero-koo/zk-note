/**
 * One 노트 as a `.md` file (ADR-0014, ADR-0024). A body holds only the ids
 * of its 태스크, linked 노트 and 첨부, so what they are now is looked up and
 * put into the document first, and the result is written as markdown. This
 * works from a body alone: the 노트 need not be open.
 */

import type { ConvexReactClient } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { LIST_LIMIT } from "../../../convex/limits";
import { type DocNode, docAttachmentIds, docLinkIds, docTaskIds, parseDetail } from "../../../convex/noteDoc";
import { isClosed } from "../../../convex/taskStatus";
import { NEW_NOTE_TITLE } from "../note-title";
import { MISSING_ATTACHMENT } from "./attachment";
import { toMarkdown } from "./markdown";
import { fillTasks, unfilledTaskIds, type TaskContent } from "./task-refs";
import { linkName } from "./wiki-link";

type Client = Pick<ConvexReactClient, "query">;

/** A 노트 to export: its title, and its body as stored or as an open editor has it. */
export interface NoteToExport {
  title: string;
  doc: DocNode;
}

export async function exportNote(
  client: Client,
  { title, doc }: NoteToExport,
): Promise<{ fileName: string; markdown: string }> {
  const filled = fillTasks(doc, await lookUpTasks(client, doc));
  const [titles, attachments] = await Promise.all([lookUpTitles(client, filled), lookUpAttachments(client, filled)]);

  const resolve = (node: DocNode): DocNode => {
    if (node.type === "attachment") return attachmentLine(attachments.get(String(node.attrs?.attachmentId)));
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
async function lookUpTasks(client: Client, doc: DocNode): Promise<Map<string, TaskContent>> {
  const tasks = new Map<string, TaskContent>();
  const asked = new Set<string>();
  let ids = unfilledTaskIds(doc);
  while (ids.length > 0) {
    ids.forEach((id) => asked.add(id));
    const answers = await inChunks(ids, (taskIds) => client.query(api.tasks.lookup, { taskIds }));
    const inside = new Set<string>();
    for (const { taskId, task } of answers) {
      if (!task) continue;
      tasks.set(taskId, { title: task.title, done: isClosed(task.status), detail: task.detail });
      for (const id of docTaskIds(parseDetail(task.detail ?? ""))) if (!asked.has(id)) inside.add(id);
    }
    ids = [...inside];
  }
  return tasks;
}

async function lookUpTitles(client: Client, doc: DocNode) {
  const answers = await inChunks(docLinkIds(doc), (noteIds) => client.query(api.notes.linkTargets, { noteIds }));
  return new Map<string, string | null>(answers.map(({ noteId, title }) => [noteId, title]));
}

async function lookUpAttachments(client: Client, doc: DocNode) {
  return new Map(
    await Promise.all(
      docAttachmentIds(doc).map(
        async (attachmentId) => [attachmentId, await client.query(api.attachments.get, { attachmentId })] as const,
      ),
    ),
  );
}

/** Past a cap of its own, `LIST_LIMIT` or more, a call leaves ids out without saying so. */
async function inChunks<T>(ids: string[], ask: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += LIST_LIMIT) chunks.push(ids.slice(i, i + LIST_LIMIT));
  return (await Promise.all(chunks.map(ask))).flat();
}

/** An 첨부 as a line of its own: the image, or a link to the file (ADR-0024). */
function attachmentLine(file: { fileName: string; mimeType: string; url: string } | null | undefined): DocNode {
  let shown: DocNode;
  if (!file) shown = { type: "text", text: MISSING_ATTACHMENT };
  else if (file.mimeType.startsWith("image/")) shown = { type: "image", attrs: { src: file.url, alt: file.fileName } };
  else shown = { type: "text", text: file.fileName || file.url, marks: [{ type: "link", attrs: { href: file.url } }] };
  return { type: "paragraph", content: [shown] };
}

/** What a file name may take on the file systems we save to, less `.md`. */
const STEM_MAX_BYTES = 255 - ".md".length;

/** Names Windows keeps for devices, whatever follows a dot. */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\s*(\.|$))/i;

/**
 * A 노트's title as a file name without its extension. The same on every
 * platform, so a 노트 exported on two devices lands on the same name.
 */
export function fileStem(title: string): string {
  const clean = title
    .normalize("NFC")
    .replace(/[/\\:*?"<>|\p{Cc}]/gu, " ")
    // Invisible, or turning the name around. Not all of \p{Cf}: emoji are joined by one of those.
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "")
    .replace(RESERVED, "_$1");
  let stem = "";
  let bytes = 0;
  // By grapheme, so an emoji made of several code points is not cut either.
  for (const { segment } of new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(clean)) {
    bytes += new TextEncoder().encode(segment).length;
    if (bytes > STEM_MAX_BYTES) break;
    stem += segment;
  }
  return stem.replace(/[. ]+$/, "") || NEW_NOTE_TITLE;
}
