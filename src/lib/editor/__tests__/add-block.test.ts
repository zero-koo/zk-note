/** The + beside a block (zk-note#208): where the new line goes, and the slash menu it opens without a "/". */

import type { Editor } from "@tiptap/core";
import { undo } from "@tiptap/pm/history";
import { afterEach, describe, expect, it } from "vitest";
import { addBlock, BlockMenu } from "../block-menu.ts";
import { type Row, rowsBetween } from "../blocks.ts";
import { noteExtensions } from "../extensions.ts";
import { closeSlashMenu, insertSimpleBlock, SlashMenuExtension, type SlashSession } from "../slash-menu.ts";
import { showTaskStates, TaskStatus } from "../task-status.ts";
import { openEditor } from "./editor.ts";
import { TABLE, task, tasks } from "./html.ts";

function open(content: string) {
  let menu: SlashSession | null = null;
  const set = (session: SlashSession | null) => {
    menu = session;
  };
  const editor = openEditor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: [
      ...noteExtensions(),
      BlockMenu,
      TaskStatus,
      SlashMenuExtension.configure({
        render: () => ({ onStart: set, onUpdate: set, onExit: () => set(null), onKeyDown: () => false }),
      }),
    ],
    content: `${content}<p></p>`,
  });
  return { editor, menu: () => menu };
}
afterEach(() => document.body.replaceChildren());

/** The innermost block that says `text`, or the first empty one. */
function rowOf({ state: { doc } }: Editor, text: string): Row {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === text) {
      at = pos + 1;
    }
  });
  return rowsBetween(doc, at, at)[0];
}

/** The body with "|" typed where the cursor is, less the empty last line. */
function shown(editor: Editor): string {
  editor.view.dispatch(editor.state.tr.insertText("|"));
  return editor
    .getHTML()
    .replace(/<p><\/p>$/u, "")
    .replace(/ (?:data-type|data-check|data-checked|data-task-id|data-status|data-filled)="[^"]*"/gu, "");
}

describe("addBlock", () => {
  it.each([
    ["a paragraph", "<p>가</p><p>나</p>", "<p>가</p><p>|</p><p>나</p>"],
    ["a heading", "<h2>가</h2><p>나</p>", "<h2>가</h2><p>|</p><p>나</p>"],
    [
      "a quote, past all of it",
      "<blockquote><p>가</p><p>다</p></blockquote>",
      "<blockquote><p>가</p><p>다</p></blockquote><p>|</p>",
    ],
    ["code", "<pre><code>가</code></pre>", "<pre><code>가</code></pre><p>|</p>"],
    [
      "the middle of a list",
      "<ul><li><p>가</p></li><li><p>나</p></li></ul>",
      "<ul><li><p>가</p></li></ul><p>|</p><ul><li><p>나</p></li></ul>",
    ],
    [
      "a numbered list, which goes on counting",
      "<ol><li><p>가</p></li><li><p>나</p></li></ol>",
      '<ol><li><p>가</p></li></ol><p>|</p><ol start="2"><li><p>나</p></li></ol>',
    ],
    [
      "an item, past what is under it",
      "<ul><li><p>가</p><ul><li><p>다</p></li></ul></li></ul>",
      "<ul><li><p>가</p><ul><li><p>다</p></li></ul></li></ul><p>|</p>",
    ],
    [
      "one under an item, staying under it",
      "<ul><li><p>다</p><ul><li><p>가</p></li></ul></li></ul>",
      "<ul><li><p>다</p><ul><li><p>가</p></li></ul><p>|</p></li></ul>",
    ],
  ])("puts a line of text after %s", (_, before, after) => {
    const { editor, menu } = open(before);
    addBlock(editor, rowOf(editor, "가"), "below");
    expect(menu()).not.toBeNull();
    expect(shown(editor)).toBe(after);
    expect(menu()).toBeNull();
  });

  it.each([
    ["table", TABLE],
    ["horizontalRule", "<hr>"],
  ])("goes under a whole %s", (name, content) => {
    const { editor, menu } = open(content);
    addBlock(editor, { pos: 0, node: editor.state.doc.child(0) }, "below");
    expect(menu()).not.toBeNull();
    editor.view.dispatch(editor.state.tr.insertText("새 글"));
    expect(editor.state.doc.children.map(({ type }) => type.name)).toEqual([name, "paragraph", "paragraph"]);
    expect(editor.state.doc.child(1).textContent).toBe("새 글");
  });

  it.each(["통밀", ""])("does nothing beside a line that says %j in a 태스크 that takes no change", (text) => {
    const { editor, menu } = open(tasks(task("빵", { id: "a" }, `<p>${text}</p>`)));
    const before = editor.state.doc;
    showTaskStates(editor, { statuses: [], frozen: [["a", "deleted"]] });
    addBlock(editor, rowOf(editor, text), "below");
    expect(menu()).toBeNull();
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it("opens no menu in a body that is only read", () => {
    const { editor, menu } = open("<p></p>");
    editor.setEditable(false);
    addBlock(editor, rowOf(editor, ""), "below");
    expect(menu()).toBeNull();
  });

  it.each([
    ["the first block", "<p>가</p>", "<p>|</p><p>가</p>"],
    ["the first of a list", "<ul><li><p>가</p></li></ul>", "<p>|</p><ul><li><p>가</p></li></ul>"],
  ])("puts it before %s when asked to", (_, before, after) => {
    const { editor } = open(before);
    addBlock(editor, rowOf(editor, "가"), "above");
    expect(shown(editor)).toBe(after);
  });

  it.each([
    ["paragraph", "<p></p><p>나</p>"],
    ["heading", "<h1></h1><p>나</p>"],
    ["item", "<ul><li><p></p></li></ul><p>나</p>"],
    ["checkbox", '<ul><li data-check="false"><p></p></li></ul><p>나</p>'],
    ["quote", "<blockquote><p></p></blockquote><p>나</p>"],
  ])("opens on an empty %s itself", (_, content) => {
    const { editor, menu } = open(content);
    const before = editor.state.doc;
    addBlock(editor, rowOf(editor, ""), "below");
    expect(menu()).not.toBeNull();
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it("goes under a 태스크 with no title and empty code, which hold no block", () => {
    for (const content of [
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p></p></li></ul>',
      "<pre><code></code></pre>",
    ]) {
      const { editor, menu } = open(content);
      addBlock(editor, rowOf(editor, ""), "below");
      expect(menu()).not.toBeNull();
      expect(editor.state.doc.childCount).toBe(3);
      expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    }
  });

  it("is taken back by one undo, which closes the menu", () => {
    const { editor, menu } = open("<p>가</p><p>나</p>");
    const before = editor.state.doc;
    addBlock(editor, rowOf(editor, "가"), "below");
    undo(editor.state, editor.view.dispatch);
    expect(editor.state.doc.eq(before)).toBe(true);
    expect(menu()).toBeNull();
  });
});

describe("the menu opened without a slash", () => {
  it("stays through a change elsewhere, and goes when the cursor leaves", () => {
    const { editor, menu } = open("<p>가</p><p>나</p>");
    addBlock(editor, rowOf(editor, "가"), "below");
    editor.view.dispatch(editor.state.tr.insertText("앞", 1));
    const at = editor.state.selection.from;
    expect(menu()?.range).toEqual({ from: at, to: at });
    editor.commands.setTextSelection(1);
    expect(menu()).toBeNull();
  });

  it("puts in what is chosen, in place of the line", () => {
    const { editor, menu } = open("<p>가</p>");
    addBlock(editor, rowOf(editor, "가"), "below");
    insertSimpleBlock(editor, menu()!.range, "codeBlock");
    expect(editor.state.doc.children.map(({ type }) => type.name)).toEqual(["paragraph", "codeBlock", "paragraph"]);
    expect(menu()).toBeNull();
  });

  it("gives way to the one a typed slash opens", async () => {
    const { editor, menu } = open("<p>가</p>");
    addBlock(editor, rowOf(editor, "가"), "below");
    editor.view.dispatch(editor.state.tr.insertText("/"));
    await Promise.resolve();
    expect(menu()?.range).toEqual({ from: 4, to: 5 });
    closeSlashMenu(editor);
    expect(menu()).toBeNull();
    expect(editor.state.doc.child(1).textContent).toBe("/");
  });
});
