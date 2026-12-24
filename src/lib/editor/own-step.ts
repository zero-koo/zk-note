import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";

/** Has what `edit` does undone by itself: undo brings back what was typed before it, and takes nothing written after it. */
export function asOwnStep(editor: Editor, edit: () => void): void {
  const endStep = () => editor.view.dispatch(closeHistory(editor.state.tr));
  endStep();
  edit();
  endStep();
}
