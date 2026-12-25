/**
 * The one extension set a 노트 is edited with. Every place that opens a 노트's
 * body — the editor screen and the tests — goes through this list, so the
 * tests exercise the real path.
 *
 * The stored document follows this set's schema (ADR-0014): removing or
 * renaming a node type makes every 노트 holding one fail to open.
 */

import type { Editor, Extensions } from "@tiptap/core";
import { Heading } from "@tiptap/extension-heading";
import Image from "@tiptap/extension-image";
import { TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import type { DocNode } from "../../../convex/noteDoc.ts";
import { keymapFor } from "../shortcuts.ts";
import { Attachment, type AttachmentOptions } from "./attachment.ts";
import { CopiedText } from "./clipboard.ts";
import { CodeBlock } from "./code-block.ts";
import { KeptSelection } from "./format.ts";
import { NumberColumns } from "./number-columns.ts";
import { PlainCheckbox } from "./plain-checkbox.ts";
import { TaskNode } from "./task-node.ts";
import { stripTasks } from "./task-refs.ts";
import { Highlight, TextColor, toStored } from "./tones.ts";
import { WikiLink, type WikiLinkOptions } from "./wiki-link.ts";

/**
 * With the keys of the kinds the menus name alone. The editor's own for a
 * fourth to a sixth heading would leave the 태스크 of a line behind.
 */
const NoteHeading = Heading.extend({
  addKeyboardShortcuts() {
    const toggle = (level: 1 | 2 | 3) => () => this.editor.commands.toggleHeading({ level });
    return {
      ...keymapFor("heading1", toggle(1)),
      ...keymapFor("heading2", toggle(2)),
      ...keymapFor("heading3", toggle(3)),
    };
  },
});

/**
 * `links` and `attachments` plug in the parts that need the running app —
 * how a link or an 첨부 is drawn, the `[[` picker, uploading. Headless use
 * leaves them out; parsing and serializing do not depend on them.
 */
export function noteExtensions({
  links = {},
  attachments = {},
}: {
  links?: Partial<WikiLinkOptions>;
  attachments?: Partial<AttachmentOptions>;
} = {}): Extensions {
  return [
    StarterKit.configure({ codeBlock: false, heading: false, listItem: false }),
    NoteHeading,
    TextColor,
    Highlight,
    KeptSelection,
    CopiedText,
    CodeBlock,
    PlainCheckbox,
    TaskList,
    // A 태스크 may hold 태스크 under it.
    TaskNode.configure({
      nested: true,
      // The line alone: TaskItem's own label runs on into the detail under it.
      a11y: { checkboxLabel: (item) => `태스크 ${item.firstChild?.textContent ?? ""}`.trim() },
    }),
    WikiLink.configure(links),
    // Inline, because tiptap-markdown writes an image as inline text and
    // never closes a block after it: a block image swallows the next block
    // onto its line. Stored bodies hold inline images, so this stays.
    Image.configure({ inline: true }),
    TableKit,
    NumberColumns,
    Attachment.configure(attachments),
  ];
}

/**
 * The editor's document as a 노트 body is stored (ADR-0014): a checkbox with
 * an id is kept as a reference to its 태스크 once it has shown the 태스크
 * (`stripTasks`), and a color as a key (`toStored`).
 */
export function storedDoc(editor: Editor): string {
  const doc = stripTasks(editor.getJSON() as DocNode, { keepUnfilled: true });
  return JSON.stringify({ ...doc, content: toStored(doc.content ?? []) });
}

/**
 * What a saved body says, apart from the 태스크 its checkboxes show. Two
 * documents with the same `bodyKey` need not be saved over each other.
 */
export function bodyKey(editor: Editor): string {
  return JSON.stringify(stripTasks(editor.getJSON() as DocNode));
}
