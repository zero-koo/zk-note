/**
 * 노트 link: a node whose attributes are the target 노트's id and the name
 * it was last seen by (ADR-0011, ADR-0014). The id is what the link points
 * at; the editor shows the target's current title, and the stored name is
 * the stand-in for a target that is gone.
 *
 * The markdown form below is what legacy markdown bodies hold and what
 * export writes. The id rides along hidden, the way a 태스크 carries its id:
 *
 *   [[회의록]]<!-- note:k57abc -->   linked to a 노트
 *   [[회의록]]                       written by hand, not linked yet
 *
 * Parsing follows ADR-0003 함정 2: tiptap-markdown renders markdown to HTML
 * with markdown-it and parses that HTML, so the inline rule needs a renderer
 * or the link evaporates. The id comment is consumed by the same rule that
 * reads the brackets, so a comment only ever belongs to the link right before
 * it, and code spans and blocks — which inline rules never see — cannot
 * produce a link at all.
 */

import { Node, mergeAttributes, nodeInputRule, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { NodeViewRenderer } from "@tiptap/core";
import { Suggestion, type SuggestionOptions } from "@tiptap/suggestion";
import type { MarkdownIt, MarkdownSerializerState } from "./markdown-types";

/** What a link node holds. `noteId` is null for a link not tied to a 노트. */
export interface WikiLinkAttrs {
  target: string;
  noteId: string | null;
}

/** A 노트 the picker offers. */
export interface LinkCandidate {
  _id: string;
  title: string;
}

/** What may appear in `note:…`: Convex ids, kept narrow so stray comments are not read as one. */
const NOTE_COMMENT = /^<!-- note:([A-Za-z0-9_-]+) -->/;

/**
 * A title as it can stand between `[[` and `]]`. Brackets and line breaks
 * would end the link early on the next parse, so they are dropped; the id,
 * not the name, says where the link goes.
 */
export function linkName(title: string): string {
  return title.replace(/[[\]\r\n]/g, "");
}

export interface WikiLinkOptions {
  /** How a link is drawn in the editor. Absent in headless use (tests). */
  nodeView: NodeViewRenderer | null;
  /** The `[[` picker's rendering. Absent in headless use. */
  picker: SuggestionOptions<LinkCandidate>["render"] | null;
}

export const WikiLink = Node.create<WikiLinkOptions>({
  name: "wikiLink",
  group: "inline",
  inline: true,
  atom: true,

  addOptions() {
    return { nodeView: null, picker: null };
  },

  addAttributes() {
    return {
      target: {
        default: "",
        parseHTML: (el: HTMLElement) => el.getAttribute("data-target") ?? "",
        renderHTML: (attrs: Record<string, unknown>) => ({
          "data-target": String(attrs.target),
        }),
      },
      noteId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-note-id"),
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.noteId ? { "data-note-id": String(attrs.noteId) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-wiki-link]" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { "data-wiki-link": "", class: "wiki-link" }),
      `[[${node.attrs.target}]]`,
    ];
  },

  addNodeView() {
    return this.options.nodeView;
  },

  addInputRules() {
    // Typing `[[name]]` out in full, without picking from the list, still
    // makes a link — an unlinked one, shown as such — instead of text that
    // the serializer would escape to `\[\[name\]\]`.
    return [
      nodeInputRule({
        // No capture group: with one, nodeInputRule replaces only the group
        // and leaves the brackets around the new node.
        find: /\[\[[^[\]\n]+\]\]$/,
        type: this.type,
        getAttributes: (match) => ({ target: match[0].slice(2, -2), noteId: null }),
      }),
    ];
  },

  addProseMirrorPlugins() {
    if (!this.options.picker) return [];
    return [
      Suggestion<LinkCandidate>({
        editor: this.editor,
        char: "[[",
        findSuggestionMatch: ({ $position }) => findLinkQuery($position),
        render: this.options.picker,
        command: ({ editor, range, props }) => insertLink(editor, range, props),
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: ProseMirrorNode) {
          const { target, noteId } = node.attrs as WikiLinkAttrs;
          // text(…, false), not write(): inside a paragraph the serializer
          // buffers inline output, and write() flushes the previous block's
          // pending blank line into that buffer — the break would land in
          // front of this link instead of before the paragraph.
          state.text(`[[${linkName(target)}]]${noteId ? `<!-- note:${noteId} -->` : ""}`, false);
        },
        parse: {
          setup(md: MarkdownIt) {
            md.inline.ruler.before("link", "wiki_link", wikiLinkRule);
            md.renderer.rules.wiki_link = (tokens, idx) => {
              const esc = md.utils.escapeHtml;
              const target = esc(tokens[idx].attrGet?.("target") ?? "");
              const noteId = tokens[idx].attrGet?.("noteId");
              const idAttr = noteId ? ` data-note-id="${esc(noteId)}"` : "";
              return `<span data-wiki-link data-target="${target}"${idAttr}>[[${target}]]</span>`;
            };
          },
        },
      },
    };
  },
});

/**
 * markdown-it inline rule: `[[target]]`, plus the `<!-- note:id -->` right
 * after it if there is one, → a `wiki_link` token.
 */
function wikiLinkRule(
  state: {
    src: string;
    pos: number;
    posMax: number;
    push: (type: string, tag: string, nesting: number) => { attrs?: unknown[][] | null };
  },
  silent: boolean,
): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x5b /* [ */) return false;
  if (state.src.charCodeAt(start + 1) !== 0x5b) return false;

  const close = state.src.indexOf("]]", start + 2);
  if (close === -1 || close > state.posMax) return false;

  const target = state.src.slice(start + 2, close);
  if (target.includes("[") || target.includes("]") || target.includes("\n")) return false;

  let end = close + 2;
  const comment = NOTE_COMMENT.exec(state.src.slice(end, state.posMax));
  if (comment) end += comment[0].length;

  if (!silent) {
    const token = state.push("wiki_link", "span", 0);
    token.attrs = [["target", target]];
    if (comment) token.attrs.push(["noteId", comment[1]]);
  }
  state.pos = end;
  return true;
}

/**
 * The `[[query` the cursor is sitting at the end of, if any. A `]` ends it:
 * from there on the input rule, not the picker, decides.
 */
export function findLinkQuery($position: {
  pos: number;
  nodeBefore: ProseMirrorNode | null;
}): { range: { from: number; to: number }; query: string; text: string } | null {
  const text = $position.nodeBefore?.isText ? ($position.nodeBefore.text ?? "") : "";
  const match = /\[\[([^[\]\n]*)$/.exec(text);
  if (!match) return null;
  const from = $position.pos - match[0].length;
  return { range: { from, to: $position.pos }, query: match[1], text: match[0] };
}

/** Replace the typed `[[query` with a link to `note`. */
export function insertLink(
  editor: Editor,
  range: { from: number; to: number },
  note: LinkCandidate,
): void {
  const attrs: WikiLinkAttrs = { target: linkName(note.title), noteId: note._id };
  editor
    .chain()
    .focus()
    .insertContentAt(range, { type: "wikiLink", attrs })
    .run();
}

/** Every linked 노트 id in a document, without repeats, in document order. */
export function linkedNoteIds(doc: ProseMirrorNode): string[] {
  const ids = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === "wikiLink" && node.attrs.noteId) ids.add(node.attrs.noteId);
  });
  return [...ids];
}

/** The names of links not tied to a 노트, without repeats, in document order. */
export function unlinkedNames(doc: ProseMirrorNode): string[] {
  const names = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === "wikiLink" && !node.attrs.noteId) names.add(node.attrs.target);
  });
  return [...names];
}

/** Marks the transaction `syncLinkNames` makes, which is not an edit to save. */
export const LINK_NAME_SYNC = "linkNameSync";

/**
 * Rewrite each link's name to its target's current title (ADR-0011). The
 * stored name is only the last title seen, a stand-in for when the target is
 * gone (ADR-0014), so this change is not saved on its own: the next save
 * carries it. A target that is gone (`null`) or not yet known (absent) keeps
 * its last name. Not undoable: the 사용자 did not make this change. Returns
 * whether anything changed.
 */
export function syncLinkNames(
  editor: Editor,
  titles: ReadonlyMap<string, string | null>,
): boolean {
  const { tr } = editor.state;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "wikiLink" || !node.attrs.noteId) return;
    const title = titles.get(node.attrs.noteId);
    if (typeof title !== "string") return;
    const name = linkName(title);
    if (name !== node.attrs.target) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, target: name });
    }
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(LINK_NAME_SYNC, true));
  return true;
}
