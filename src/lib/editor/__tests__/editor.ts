import { Editor, type EditorOptions } from "@tiptap/core";
import { onTestFinished } from "vitest";

/**
 * An editor that closes when its test finishes. ProseMirror reads `document`
 * on a 20ms timer after an edit, so an editor left open can outlive the test
 * environment and fail the run with "document is not defined".
 */
export function openEditor(options: Partial<EditorOptions>): Editor {
  const editor = new Editor(options);
  onTestFinished(() => editor.destroy());
  return editor;
}
