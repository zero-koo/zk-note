/**
 * The one extension set a 노트 is edited with. Every place that opens a 노트's
 * body — the editor screen and the tests, from a stored JSON document or from
 * legacy markdown — goes through this list, so the tests exercise the real path.
 *
 * The stored document follows this set's schema (ADR-0014): removing or
 * renaming a node type makes every 노트 holding one fail to open. From
 * markdown the loss is silent instead (ADR-0003 함정 1): StarterKit v3 ships
 * neither Image nor Table, and a node type the schema does not know is
 * dropped on parse.
 */

import type { Editor, Extensions } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskList } from "@tiptap/extension-list";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "tiptap-markdown";
import { TaskNode } from "./task-node";
import { WikiLink, type WikiLinkOptions } from "./wiki-link";
import { stripTasks } from "./task-refs";
import type { DocNode } from "../../../convex/noteDoc";

/**
 * `links` plugs in the parts of 노트 links that need the running app — how a
 * link is drawn and the `[[` picker. Headless use leaves them out; parsing
 * and serializing do not depend on them.
 */
export function noteExtensions(links: Partial<WikiLinkOptions> = {}): Extensions {
  return [
    StarterKit,
    TaskList,
    // Without `nested`, a 태스크 indented under another 태스크 is parsed as a
    // sibling list and comes back un-indented.
    TaskNode.configure({ nested: true }),
    WikiLink.configure(links),
    // Inline, because tiptap-markdown writes an image as inline text and
    // never closes a block after it: a block image swallows the next block
    // onto its line — a table after it is no longer a table.
    Image.configure({ inline: true }),
    TableKit,
    // html: true is what lets the 태스크 id comment survive parsing at all.
    Markdown.configure({ html: true, transformPastedText: false }),
  ];
}

/**
 * The editor's document as a 노트 body is stored (ADR-0014): a checkbox with
 * an id is kept as a reference to its 태스크 once it has shown the 태스크
 * (`stripTasks`).
 */
export function storedDoc(editor: Editor): string {
  return JSON.stringify(stripTasks(editor.getJSON() as DocNode, { keepUnfilled: true }));
}

/**
 * What a saved body says, apart from the 태스크 its checkboxes show. Two
 * documents with the same `bodyKey` need not be saved over each other.
 */
export function bodyKey(editor: Editor): string {
  return JSON.stringify(stripTasks(editor.getJSON() as DocNode));
}

/** The editor's document as markdown, the form legacy bodies were stored in. */
export function getMarkdown(editor: Editor): string {
  return (
    editor.storage as unknown as { markdown: { getMarkdown: () => string } }
  ).markdown.getMarkdown();
}
