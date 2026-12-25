/**
 * The body's side of moving between a 노트's title and its body with the
 * keyboard (zk-note#27), and of opening with the cursor in it (zk-note#43).
 */

import { GapCursor } from "@tiptap/pm/gapcursor";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { exitSuggestion, SuggestionPluginKey } from "@tiptap/suggestion";
import { SLASH_MENU_KEY } from "./slash-menu.ts";

export function focusStart(view: EditorView): void {
  const start = Selection.atStart(view.state.doc);
  // An 첨부 or a rule at the start would be selected whole, and what is typed next would replace it.
  const cursor = start instanceof NodeSelection ? new GapCursor(start.$from) : start;
  view.dispatch(view.state.tr.setSelection(cursor).scrollIntoView());
  view.focus();
}

/** Puts the cursor on the last line, at its end, leaving the page where it is scrolled to. */
export function focusEnd(view: EditorView): void {
  view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)));
  view.focus();
  // A body left ending in `/…` or `[[…` would open that menu, though nothing was typed.
  for (const key of [SLASH_MENU_KEY, SuggestionPluginKey]) {
    if (key.getState(view.state)?.active) {
      exitSuggestion(view, key);
    }
  }
}

/** Whether the cursor is on the top line of the block the body starts with. In a 표 that is its first cell. */
export function isOnFirstLine(view: EditorView): boolean {
  const { doc, selection } = view.state;
  const start = Selection.atStart(doc);
  if (selection.eq(start)) {
    return true;
  }
  if (!selection.empty) {
    return false;
  }
  // At 0 the cursor is in no block: it is the gap cursor before a 표, an 첨부 or a rule.
  return selection.head === 0 || (selection.$head.sameParent(start.$head) && view.endOfTextblock("up"));
}
