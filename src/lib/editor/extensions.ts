/**
 * The one extension set a 노트 is edited with. Every place that turns a 노트's
 * markdown into a document and back — the editor screen and the round-trip
 * tests — goes through this list, so the tests exercise the real path.
 *
 * Registration is where silent data loss hides (ADR-0003 함정 1): StarterKit v3
 * ships neither Image nor Table, and a node type the schema does not know is
 * simply dropped on parse. Removing either line below deletes every image or
 * table in a 노트 on its next save.
 */

import type { Editor, Extensions } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskList } from "@tiptap/extension-list";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "tiptap-markdown";
import { TaskNode } from "./task-node";
import { WikiLink, type WikiLinkOptions } from "./wiki-link";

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

/** The 노트's markdown as it would be saved. */
export function getMarkdown(editor: Editor): string {
  return (
    editor.storage as unknown as { markdown: { getMarkdown: () => string } }
  ).markdown.getMarkdown();
}
