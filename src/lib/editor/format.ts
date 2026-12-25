/**
 * What the selection menu does to the text picked (zk-note#45): which of it
 * may be formatted, what it has now, and the edits.
 *
 * A checkbox's line is its 태스크's title, which is plain text (ADR-0012), and
 * code is plain too. Both are passed over, so picking lines around them
 * formats the rest.
 */

import { type Editor, Extension } from "@tiptap/core";
import type { Mark, Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { TONE_MARK, type Tone } from "./tones.ts";

export type Format = "bold" | "italic" | "underline" | "strike" | "code";

/** What the picked text has. A format is on when all of it has it. */
export interface Formats {
  on: ReadonlySet<Format>;
  /** All of it is inline code, which holds no other format. */
  isCode: boolean;
  /** The name all of it shares, or null. */
  tones: Record<Tone, string | null>;
  /** All of it is in a link. */
  isLinked: boolean;
  /** The address of the first link in it, or null. */
  href: string | null;
}

interface Piece {
  from: number;
  to: number;
  marks: readonly Mark[];
}

/** The stretches of text in the selection that take a format. */
function pieces({ doc, selection }: EditorState): Piece[] {
  const found: Piece[] = [];
  for (const { $from, $to } of selection.ranges) {
    const [start, end] = [$from.pos, $to.pos];
    doc.nodesBetween(start, end, (node, pos, parent, index) => {
      if (node.isTextblock) {
        return !isPlainLine(node, parent, index);
      }
      if (node.isText) {
        found.push({ from: Math.max(pos, start), to: Math.min(pos + node.nodeSize, end), marks: node.marks });
      }
      return true;
    });
  }
  return found.filter(({ from, to }) => from < to);
}

const isPlainLine = (block: ProseMirrorNode, parent: ProseMirrorNode | null, index: number) =>
  block.type.spec.code === true || (parent?.type.name === "taskItem" && index === 0);

const has = (marks: readonly Mark[], name: string) => marks.some(({ type }) => type.name === name);

const FORMATS: readonly Format[] = ["bold", "italic", "underline", "strike", "code"];

/** What the picked text has, or null when none of it takes a format. */
export function formatsOf(state: EditorState): Formats | null {
  const all = pieces(state);
  if (all.length === 0) {
    return null;
  }
  const text = all.filter(({ marks }) => !has(marks, "code"));
  const nameOf = (tone: Tone) => {
    const names = new Set(text.map(({ marks }) => marks.find(({ type }) => type.name === TONE_MARK[tone])?.attrs.name));
    return names.size === 1 ? ([...names][0] ?? null) : null;
  };
  const isCode = text.length === 0;
  const isOn = (format: Format) => (format === "code" ? isCode : !isCode && text.every(({ marks }) => has(marks, format)));
  const links = text.flatMap(({ marks }) => marks.filter(({ type }) => type.name === "link"));
  return {
    on: new Set(FORMATS.filter(isOn)),
    isCode,
    tones: { color: nameOf("color"), highlight: nameOf("highlight") },
    isLinked: !isCode && links.length === text.length,
    href: links.length > 0 ? String(links[0].attrs.href ?? "") : null,
  };
}

/** Puts a mark on the picked text, or with null takes it off. The selection stays. */
function mark(editor: Editor, name: string, attrs: Record<string, unknown> | null): void {
  if (!editor.isEditable) {
    return;
  }
  const { state } = editor;
  const type = state.schema.marks[name];
  const { tr } = state;
  for (const { from, to } of pieces(state)) {
    if (attrs) {
      tr.addMark(from, to, type.create(attrs));
    } else {
      tr.removeMark(from, to, type);
    }
  }
  if (tr.docChanged) {
    editor.view.dispatch(tr);
  }
}

export const toggleFormat = (editor: Editor, format: Format): void =>
  mark(editor, format, formatsOf(editor.state)?.on.has(format) ? null : {});

export const setTone = (editor: Editor, tone: Tone, name: string | null): void =>
  mark(editor, TONE_MARK[tone], name === null ? null : { name });

export const setLink = (editor: Editor, href: string | null): void => mark(editor, "link", href === null ? null : { href });

const SPACE = /\s/u;
// No `i`: along with `u` it takes "ſ" and the Kelvin sign for letters of a scheme.
const SCHEME = /^(?<scheme>[a-zA-Z][a-zA-Z\d+.-]*):(?!\d)/u;

/** What is typed as an address, as one to link to, or null when it is none. A bare `example.com` is on the web. */
export function linkAddress(typed: string): string | null {
  const text = typed.trim();
  if (text === "" || SPACE.test(text)) {
    return null;
  }
  const scheme = SCHEME.exec(text)?.[1].toLowerCase();
  if (scheme === undefined) {
    return `https://${text}`;
  }
  return ["http", "https", "mailto", "tel"].includes(scheme) ? text : null;
}

const keptKey = new PluginKey<boolean>("keptSelection");

/** Shows what is picked while the menu has the keyboard: the browser then stops drawing the selection. */
export const KeptSelection = Extension.create({
  name: "keptSelection",
  addProseMirrorPlugins() {
    return [
      new Plugin<boolean>({
        key: keptKey,
        state: { init: () => false, apply: (tr, isKept) => tr.getMeta(keptKey) ?? isKept },
        props: {
          decorations: (state) =>
            keptKey.getState(state)
              ? DecorationSet.create(
                  state.doc,
                  state.selection.ranges.map(({ $from, $to }) =>
                    Decoration.inline($from.pos, $to.pos, { class: "kept-selection" }),
                  ),
                )
              : null,
        },
      }),
    ];
  },
});

export function keepSelectionShown(editor: Editor, isKept: boolean): void {
  if (editor.isDestroyed || keptKey.getState(editor.state) === isKept) {
    return;
  }
  editor.view.dispatch(editor.state.tr.setMeta(keptKey, isKept).setMeta("addToHistory", false));
}
