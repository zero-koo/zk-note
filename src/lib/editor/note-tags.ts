/**
 * 태그 in the 노트 editor (ADR-0038). A 태그 is plain text: this paints what
 * reads as one, and opens a list to finish one from as it is typed. Nothing
 * of it is in the document, so an app that knows no 태그 shows the same text.
 *
 * While 한글 is being composed the paint only moves along with the text. To
 * wrap or unwrap the characters under an IME would end its composition.
 */

import { type Editor, Extension, type Range } from "@tiptap/core";
import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Suggestion, type SuggestionOptions } from "@tiptap/suggestion";
import {
  type FoundTag,
  goesOnWithTag,
  HOLDS_NO_TAGS,
  MARKS_WITHOUT_TAGS,
  NO_TAG,
  tagBeingTyped,
  tagsIn,
} from "../../../convex/tagText.ts";
import { ADOPTED_DOC } from "./adopt-doc.ts";

/** A line as `tagsIn` reads it, a character for each position in it. */
const lineText = (line: ProseMirrorNode): string => {
  let text = "";
  line.forEach((node) => {
    if (node.type.name === "hardBreak") {
      text += "\n";
    } else if (!node.isText) {
      text += NO_TAG.repeat(node.nodeSize);
    } else if (node.marks.some(({ type }) => MARKS_WITHOUT_TAGS.has(type.name))) {
      text += NO_TAG.repeat(node.nodeSize);
    } else {
      text += node.text;
    }
  });
  return text;
};

const read = new WeakMap<ProseMirrorNode, FoundTag[]>();
/** The 태그 in one line. A line that did not change is the same node still. */
function lineTags(line: ProseMirrorNode): FoundTag[] {
  let tags = read.get(line);
  if (tags === undefined) {
    tags = tagsIn(lineText(line));
    read.set(line, tags);
  }
  return tags;
}

/** The 태그 in a 노트, with where they stand in it. */
export function tagsInDoc(doc: ProseMirrorNode): FoundTag[] {
  const found: FoundTag[] = [];
  doc.descendants((node, pos) => {
    if (HOLDS_NO_TAGS.has(node.type.name)) {
      return false;
    }
    if (!node.isTextblock) {
      return true;
    }
    for (const { tag, from, to } of lineTags(node)) {
      found.push({ tag, from: pos + 1 + from, to: pos + 1 + to });
    }
    return false;
  });
  return found;
}

const paint = (doc: ProseMirrorNode) =>
  DecorationSet.create(
    doc,
    // What is composed at its end joins it, rather than stand beside it until the syllable is done.
    tagsInDoc(doc).map(({ from, to }) => Decoration.inline(from, to, { class: "tag" }, { inclusiveEnd: true })),
  );

const PAINT_KEY = new PluginKey<DecorationSet>("noteTags");
const COMPOSED = "noteTagsComposed";

const paintPlugin = () =>
  new Plugin<DecorationSet>({
    key: PAINT_KEY,
    state: {
      init: (_, { doc }) => paint(doc),
      apply: (tr, painted) => {
        if (tr.getMeta(COMPOSED)) {
          return paint(tr.doc);
        }
        if (!tr.docChanged) {
          return painted;
        }
        return tr.getMeta("composition") === undefined ? paint(tr.doc) : painted.map(tr.mapping, tr.doc);
      },
    },
    props: {
      decorations: (state) => PAINT_KEY.getState(state),
    },
    view: (view) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // ProseMirror takes in the composed text up to 20ms after the composition ends.
      const afterComposing = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!(view.isDestroyed || view.composing)) {
            view.dispatch(view.state.tr.setMeta(COMPOSED, true));
          }
        }, 50);
      };
      view.dom.addEventListener("compositionend", afterComposing);
      return {
        destroy: () => {
          clearTimeout(timer);
          view.dom.removeEventListener("compositionend", afterComposing);
        },
      };
    },
  });

/** The 태그 the cursor is at the end of, as far as it is typed. */
function findTagQuery($position: ResolvedPos): { range: Range; query: string; text: string } | null {
  const { parent, parentOffset } = $position;
  if (!parent.isTextblock) {
    return null;
  }
  for (let depth = $position.depth; depth > 0; depth--) {
    if (HOLDS_NO_TAGS.has($position.node(depth).type.name)) {
      return null;
    }
  }
  const line = lineText(parent);
  const typed = tagBeingTyped(line.slice(0, parentOffset));
  if (typed === null || goesOnWithTag(line.slice(parentOffset))) {
    return null;
  }
  const from = $position.start() + typed.from;
  return { range: { from, to: $position.pos }, query: typed.query, text: line.slice(typed.from, parentOffset) };
}

/** The 태그 in the 노트 on screen but for the one being typed, which would find itself. */
export const otherTagsIn = ({ doc, selection }: EditorState): string[] =>
  tagsInDoc(doc)
    .filter(({ from, to }) => selection.from <= from || selection.from > to)
    .map(({ tag }) => tag);

export const TAG_PICKER_KEY = new PluginKey("noteTagSuggestion");

export interface NoteTagsOptions {
  /** What to offer for what is typed, and how the list is drawn. Absent in headless use. */
  picker: { items: (editor: Editor, query: string) => string[]; render: SuggestionOptions<string>["render"] } | null;
}

/** For the 노트 editor alone: a 태스크 has no 태그, so its detail's editor does not take this. */
export const NoteTags = Extension.create<NoteTagsOptions>({
  name: "noteTags",

  addOptions() {
    return { picker: null };
  },

  addProseMirrorPlugins() {
    const { picker } = this.options;
    if (picker === null) {
      return [paintPlugin()];
    }
    return [
      paintPlugin(),
      Suggestion<string>({
        editor: this.editor,
        pluginKey: TAG_PICKER_KEY,
        char: "#",
        decorationClass: "",
        findSuggestionMatch: ({ $position }) => findTagQuery($position),
        // It opens by typing, not by putting the cursor after a 태그 or by another device's edit.
        shouldShow: ({ editor, transaction }) =>
          (transaction.docChanged && !transaction.getMeta(ADOPTED_DOC)) ||
          TAG_PICKER_KEY.getState(editor.state)?.active === true,
        items: ({ editor, query }) => picker.items(editor, query),
        render: picker.render,
        command: ({ editor, range, props: tag }) => {
          const { state } = editor;
          const lineEnd = state.doc.resolve(range.to).end();
          const isBeforeSpace = range.to < lineEnd && state.doc.textBetween(range.to, range.to + 1) === " ";
          editor
            .chain()
            .focus()
            .command(({ tr }) => {
              // Keeps the marks of the text it finishes.
              tr.insertText(`#${tag}${range.to === lineEnd ? " " : ""}`, range.from, range.to);
              if (isBeforeSpace) {
                tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(range.to) + 1));
              }
              return true;
            })
            .run();
        },
      }),
    ];
  },
});
