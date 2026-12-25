/**
 * Swap a document saved elsewhere into an open editor (ADR-0014).
 *
 * Only the stretch that differs is replaced, so a cursor outside it stays
 * where it was and one inside it is mapped like for any other edit. The
 * change is not undoable: the 사용자 did not make it here.
 */

import type { Editor } from "@tiptap/core";
import type { DocNode } from "../../../convex/noteDoc.ts";
import { known } from "../known.ts";
import { fromStored } from "./tones.ts";

/** Marks the transaction, so the editor does not save back what it received. */
export const ADOPTED_DOC = "adoptedDoc";

export function adoptDoc(editor: Editor, doc: DocNode): void {
  const next = editor.schema.nodeFromJSON(fromStored(doc));
  const { doc: current, tr } = editor.state;
  const start = current.content.findDiffStart(next.content);
  if (start === null) {
    return;
  }
  let { a: end, b: nextEnd } = known(current.content.findDiffEnd(next.content), "the end of what differs");
  // Repeated content can make the shared tail overlap the shared head.
  const overlap = start - Math.min(end, nextEnd);
  if (overlap > 0) {
    end += overlap;
    nextEnd += overlap;
  }
  tr.replace(start, end, next.slice(start, nextEnd));
  editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(ADOPTED_DOC, true));
}
