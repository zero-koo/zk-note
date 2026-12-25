/** What a 빠른 캡처 becomes: lines at the end of a 노트, or a 태스크 (ADR-0045). */

import type { Editor } from "@tiptap/core";
import type { DocNode } from "../../convex/noteDoc.ts";
import type { NewTaskValues } from "./drafts/edits.ts";

const linesOf = (text: string): string[] => text.trim().split("\n");

/** Its title as written, and where that begins. */
export function titleIn(text: string): { title: string; from: number } {
  return { title: linesOf(text)[0], from: text.length - text.trimStart().length };
}

const paragraphOf = (line: string): DocNode =>
  line === "" ? { type: "paragraph" } : { type: "paragraph", content: [{ type: "text", text: line }] };

export const paragraphsOf = (text: string): DocNode[] => linesOf(text).map(paragraphOf);

/** The first line is its title, and the rest its 상세. */
export function taskOf(text: string): NewTaskValues {
  const [title, ...rest] = linesOf(text);
  const detail = rest.join("\n").trim();
  return { title: title.trim(), ...(detail !== "" && { detail: JSON.stringify(paragraphsOf(detail)) }) };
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
