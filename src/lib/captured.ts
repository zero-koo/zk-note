/** What a 빠른 캡처 becomes: lines at the end of a 노트, or a 태스크 (ADR-0045). */

import type { Editor } from "@tiptap/core";
import type { DocNode } from "../../convex/noteDoc.ts";
import type { NewTaskValues } from "./drafts/edits.ts";
import { type DueInTitle, dueIn } from "./due-in-title.ts";
import { localDate } from "./local-date.ts";
import type { Capture, CaptureTarget } from "./platform/types.ts";

const linesOf = (text: string): string[] => text.trim().split("\n");

/** Its title as written, and where that begins. */
export function titleIn(text: string): { title: string; from: number } {
  return { title: linesOf(text)[0], from: text.length - text.trimStart().length };
}

const paragraphOf = (line: string): DocNode =>
  line === "" ? { type: "paragraph" } : { type: "paragraph", content: [{ type: "text", text: line }] };

export const paragraphsOf = (text: string): DocNode[] => linesOf(text).map(paragraphOf);

/** Longer, a first line is a paragraph that was shared or pasted, and no title. */
const TITLE_MAX = 200;
/** What is left of an emoji cut in two, which Convex refuses. */
const HALF_LETTER = /[\uD800-\uDBFF]$/u;
const isTitle = (line: string): boolean => line.length <= TITLE_MAX;

/** Where a 기한 may be said in what is being written: the title of a 태스크, if it has one. */
export function dueSourceIn(text: string, to: CaptureTarget): string | null {
  const { title } = titleIn(text);
  return to === "task" && isTitle(title) ? title : null;
}

/** The first line is its title, and the rest its 상세, which has all of it when that line is too long for one. */
export function taskOf(text: string): NewTaskValues {
  const [first, ...rest] = linesOf(text);
  const title = isTitle(first) ? first : `${first.slice(0, TITLE_MAX).replace(HALF_LETTER, "")}…`;
  const detail = (isTitle(first) ? rest.join("\n") : text).trim();
  return { title: title.trim(), ...(detail !== "" && { detail: JSON.stringify(paragraphsOf(detail)) }) };
}

/** Less than the 1MB a 노트 may have, which there may be much of already. */
const MAX_BYTES = 500_000;
export const isTooLong = (text: string): boolean => new Blob([JSON.stringify(paragraphsOf(text))]).size > MAX_BYTES;

/** What is kept to be put in. `due` is what the title said, which it then is without. */
export function captureOf(id: string, { text, to, due }: { text: string; to: CaptureTarget; due?: DueInTitle }): Capture {
  const at = new Date();
  return withDue({ id, text, to, date: localDate(at), at: at.getTime() }, due);
}

function withDue(capture: Capture, due: DueInTitle | undefined): Capture {
  if (due === undefined) {
    return capture;
  }
  const { title, from } = titleIn(capture.text);
  const text = due.title + capture.text.slice(from + title.length);
  return { ...capture, text, dueDate: due.dueDate, dueTime: due.dueTime };
}

/** `capture` with the 기한 its title said on the day it was written, from a window that does not read any. */
export function withDueSaid(capture: Capture): Capture {
  const source = dueSourceIn(capture.text, capture.to);
  return withDue(capture, source === null ? undefined : dueIn(source, capture.date));
}

const isEmptyLine = (block?: DocNode) => block?.type === "paragraph" && !block.content?.length;

/** `doc`, a stored body, with `blocks` at its end: before the empty line it may end with, as in an editor. */
export function withAtEnd(doc: DocNode, blocks: DocNode[]): DocNode {
  const content = doc.content ?? [];
  const end = isEmptyLine(content.at(-1)) ? content.length - 1 : content.length;
  return { ...doc, content: [...content.slice(0, end), ...blocks, ...content.slice(end)] };
}

/**
 * The same in an open editor, where the cursor stays with the text it is in.
 * Undo passes over it: what is undone there is what was typed there.
 */
export function putAtEnd(editor: Editor, blocks: DocNode[]): void {
  const { doc, schema, tr } = editor.state;
  const { lastChild } = doc;
  const isBeforeLast = lastChild !== null && isEmptyLine(lastChild.toJSON() as DocNode);
  const end = doc.content.size - (isBeforeLast ? lastChild.nodeSize : 0);
  const nodes = blocks.map((block) => schema.nodeFromJSON(block));
  editor.view.dispatch(tr.insert(end, nodes).setMeta("addToHistory", false));
}
