/**
 * A 노트 document written out as markdown, for `.md` export. Markdown is
 * only ever written, never read back (ADR-0014), so nothing here carries an
 * id. The 노트 extensions' own nodes write themselves
 * (`addStorage().markdown`); `WRITERS` replaces what tiptap-markdown gets
 * wrong for the nodes it knows.
 *
 * What is written has to read the same in GitHub, Obsidian and VS Code.
 */

import { Editor, getHTMLFromFragment, type JSONContent } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Markdown } from "tiptap-markdown";
import { type DocNode, plainCheck } from "../../../convex/noteDoc.ts";
import { noteExtensions } from "./extensions.ts";
import type { MarkdownSerializerState } from "./markdown-types.ts";
import { tonesAsKeys } from "./tones.ts";
import { wikiLinkText } from "./wiki-link.ts";

type Writer = (state: MarkdownSerializerState, node: ProseMirrorNode, parent: ProseMirrorNode, index: number) => void;

interface Serializer {
  nodes: Record<string, Writer>;
  serialize: (doc: ProseMirrorNode) => string;
}

/** Throws on a document the 노트 schema does not hold, rather than writing part of it. */
export function toMarkdown(doc: JSONContent): string {
  // html: true writes what markdown has no syntax for (an underline) as HTML
  // instead of dropping it.
  const editor = new Editor({ extensions: [...noteExtensions(), Markdown.configure({ html: true })] });
  try {
    const { serializer } = (editor.storage as unknown as { markdown: { serializer: Serializer } }).markdown;
    const nodes = Object.entries({ ...serializer.nodes, ...WRITERS }).map(([name, write]) => [name, untrimmed(write)]);
    // `nodes` is a getter on the serializer's class, so it is shadowed, not assigned.
    const ours = Object.create(serializer, { nodes: { value: Object.fromEntries(nodes) } }) as Serializer;
    // Markdown has no colors. Taken off before the text is written, or bold
    // text of two colors would come out as two: `**가****나**`.
    return ours.serialize(editor.schema.nodeFromJSON(tonesAsKeys(doc as DocNode)));
  } finally {
    editor.destroy();
  }
}

/**
 * tiptap-markdown trims the spaces inside `**` once more after each node, at
 * offsets that are stale by then: a line ending in bold lost its first
 * characters. prosemirror-markdown has already placed them, so the list the
 * trimming works from is kept empty.
 */
const untrimmed =
  (write: Writer): Writer =>
  (state, ...rest) => {
    write(state, ...rest);
    state.inlines = [];
  };

const LEADING_SPACES = /^[ \t]+/u;
const LIST_NUMBER = /^(?<number>\d+)\)(?=\s|$)/u;

const WRITERS: Record<string, Writer> = {
  paragraph(state, node) {
    // Starts the block before its inline content is buffered. Otherwise the
    // first write() in there (an image) puts the previous block's pending
    // blank line into the buffer, in the middle of this paragraph.
    state.write();
    const start = state.out.length;
    state.renderInline(node);
    // Leading spaces would make a code block, and `1)` a list: only `1.` is
    // escaped by prosemirror-markdown.
    const line = state.out.slice(start).replace(LEADING_SPACES, "").replace(LIST_NUMBER, "$<number>\\)");
    state.out = state.out.slice(0, start) + line;
    state.closeBlock(node);
  },

  text(state, node) {
    // A line break in the text shows as a space, and would start a line here.
    const text = (node.text ?? "").replace(/\s*\n\s*/gu, " ");
    if (state.inAutolink) {
      return state.text(text, false);
    }
    const escaped = text
      .replace(/&(?=#?\w+;)/gu, "&amp;")
      .replace(/</gu, "&lt;")
      .replace(/>/gu, "&gt;");
    // prosemirror-markdown spares the `_` within a word of English alone. Escaped, `#할\_일` is the 태그 `#할` to other apps.
    let done = 0;
    for (const { index, 0: around } of escaped.matchAll(/[\p{L}\p{N}]_(?=[\p{L}\p{N}])/gu)) {
      const at = index + around.length - 1;
      state.text(escaped.slice(done, at));
      state.text("_", false);
      done = at + 1;
    }
    state.text(escaped.slice(done));
  },

  hardBreak(state, node, parent, index) {
    // Not a line break in the source: the text after one would start a
    // line, where `- ` or `# ` makes a list or a heading, and a heading or a
    // table row cannot hold one. A break with nothing after it shows nothing.
    for (let i = index + 1; i < parent.childCount; i++) {
      if (parent.child(i).type !== node.type) {
        return state.text("<br>", false);
      }
    }
  },

  codeBlock(state, node) {
    const runs = node.textContent.match(/`{3,}/gu) ?? [];
    const fence = "`".repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
    state.write(`${fence}${String(node.attrs.language ?? "")}\n`);
    state.text(node.textContent, false);
    state.ensureNewLine();
    state.write(fence);
    state.closeBlock(node);
  },

  table(state, node) {
    if (fitsPipes(node)) {
      writePipeTable(state, node);
    } else {
      state.write(tableHtml(node));
    }
    state.closeBlock(node);
  },
};

/** Whether a table has one header row on top and one line of text in every cell, all that `|` syntax can say. */
function fitsPipes(table: ProseMirrorNode): boolean {
  return table.children.every((row, i) =>
    row.children.every(
      (cell) =>
        cell.type.name === (i === 0 ? "tableHeader" : "tableCell") &&
        cell.attrs.colspan === 1 &&
        cell.attrs.rowspan === 1 &&
        cell.childCount === 1 &&
        cell.child(0).type.name === "paragraph",
    ),
  );
}

function writePipeTable(state: MarkdownSerializerState, table: ProseMirrorNode): void {
  table.children.forEach((row, i) => {
    state.write("|");
    for (const cell of row.children) {
      state.write(" ");
      const start = state.out.length;
      state.renderInline(cell.child(0));
      // Every `|`, in code and URLs too: a row is split into cells before
      // anything in them is read.
      state.out = state.out.slice(0, start) + state.out.slice(start).replace(/\|/gu, "\\|");
      state.write(" |");
    }
    state.ensureNewLine();
    if (i === 0) {
      state.write(`|${" --- |".repeat(row.childCount)}`);
      state.ensureNewLine();
    }
  });
}

/** A table as HTML on one line, for cells that hold more than a line of text. */
function tableHtml(table: ProseMirrorNode): string {
  const { schema } = table.type;
  const html = getHTMLFromFragment(Fragment.from(schema.nodeFromJSON(plainForHtml(table.toJSON()))), schema);
  // A blank line, which code can hold, would end the HTML block.
  return html.replace(/\n/gu, "&#10;");
}

/**
 * Markdown is not read inside HTML, and GitHub drops `<input>`: a 노트 link
 * becomes its text, and a checkbox a list item starting with `[x]` or `[ ]`.
 */
function plainForHtml(node: JSONContent): JSONContent {
  if (node.type === "wikiLink") {
    return { type: "text", text: wikiLinkText(node.attrs?.target), marks: node.marks };
  }
  const content = node.content?.map(plainForHtml);
  if (node.type === "taskList") {
    return { type: "bulletList", content };
  }
  if (node.type === "taskItem" || plainCheck(node as DocNode) !== null) {
    const [line, ...detail] = content ?? [];
    const box = { type: "text", text: node.attrs?.checked ? "[x] " : "[ ] " };
    return { type: "listItem", content: [{ ...line, content: [box, ...(line?.content ?? [])] }, ...detail] };
  }
  return { ...node, content };
}
