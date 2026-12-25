import { getByRole } from "@testing-library/dom";
import type { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { noteExtensions } from "../extensions.ts";
import { openEditor } from "./editor.ts";
import * as h from "./html.ts";

function caretAfter(editor: Editor, line: string): void {
  let end: number | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === line) {
      end = pos + 1 + node.content.size;
    }
  });
  if (end === undefined) {
    throw new Error(`No line says: ${line}`);
  }
  editor.commands.setTextSelection(end);
}

const type = (editor: Editor, letter: string) => editor.view.dispatch(editor.state.tr.insertText(letter));

/** The page's text from the start of the editor to the caret's line, as an on-screen keyboard counts it. */
function textBeforeLine(editor: Editor): string {
  const range = document.createRange();
  range.setStart(editor.view.dom, 0);
  range.setEnd(editor.view.domAtPos(editor.state.selection.$from.start()).node, 0);
  return range.toString();
}

const checkbox = (editor: Editor, name: RegExp) => getByRole(editor.view.dom, "checkbox", { name });

describe("typing on a checkbox line", () => {
  // Android's keyboard drops the syllable it is composing when text before the caret changes.
  it.each([
    ["a line", "장보기", h.tasks(h.task("장보기", { id: "a" }))],
    ["a line under another", "우유", h.tasks(h.task("장보기", { id: "a" }, h.tasks(h.task("우유", { id: "b" }))))],
  ])("leaves the text before %s alone", (_, line, content) => {
    const editor = openEditor({ extensions: noteExtensions(), content });
    caretAfter(editor, line);
    const before = textBeforeLine(editor);
    type(editor, "안");
    expect(textBeforeLine(editor)).toBe(before);
    type(editor, "녕");
    expect(textBeforeLine(editor)).toBe(before);
  });

  it("names the checkbox by what its line says now", () => {
    const editor = openEditor({ extensions: noteExtensions(), content: h.tasks(h.task("장보기", { id: "a" })) });
    expect(checkbox(editor, /장보기$/u)).toBeTruthy();
    caretAfter(editor, "장보기");
    type(editor, "안녕");
    expect(checkbox(editor, /장보기안녕$/u)).toBeTruthy();
  });

  it("names a checkbox without what is written under it", () => {
    const content = h.tasks(h.task("장보기", { id: "a" }, h.tasks(h.task("우유", { id: "b" }))));
    const editor = openEditor({ extensions: noteExtensions(), content });
    expect(checkbox(editor, /장보기$/u)).toBeTruthy();
    expect(checkbox(editor, /우유$/u)).toBeTruthy();
  });
});
