/** A 템플릿 in an editor: written in one, and put in an empty 노트 (ADR-0046). */

import { Extension, type Editor } from "@tiptap/core";
import { Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, Selection } from "@tiptap/pm/state";
import type { DocNode } from "../../../convex/noteDoc";
import { asTemplate, withDay } from "../../../convex/templateDoc";
import { fromStored } from "./tones";

/** Whether nothing is written in `doc`. A checkbox counts as something: it may be yet to show its 태스크. */
export const isBlank = (doc: ProseMirrorNode): boolean =>
  doc.children.every(({ type, content }) => type.name === "paragraph" && content.size === 0);

/** Put `template` in place of a blank document, as one step of undo. Does nothing to one that is not blank. */
export function insertTemplate(editor: Editor, template: DocNode, date: string): void {
  const { state, schema, view } = editor;
  if (!editor.isEditable || !isBlank(state.doc)) return;
  const next = schema.nodeFromJSON(fromStored(withDay(template, date)));
  const tr = state.tr.replaceWith(0, state.doc.content.size, next.content);
  view.dispatch(tr.setSelection(Selection.atEnd(tr.doc)).scrollIntoView());
  view.focus();
}

/** Takes in what is pasted or dropped without its 태스크 and 첨부, as the server would (`asTemplate`). */
export const TemplatePaste = Extension.create({
  name: "templatePaste",
  addProseMirrorPlugins() {
    const { schema } = this.editor;
    return [
      new Plugin({
        props: {
          transformPasted: (slice) => {
            const { content } = asTemplate({ type: "doc", content: (slice.content.toJSON() ?? []) as DocNode[] });
            return Slice.fromJSON(schema, { ...slice.toJSON(), content });
          },
        },
      }),
    ];
  },
});
