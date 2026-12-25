/** What undoing a tick says of the 태스크's status (ADR-0036), with the 노트 changed around the checkbox meanwhile. */

import type { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import type { DocNode } from "../../../../convex/noteDoc.ts";
import type { Status } from "../../../../convex/taskStatus.ts";
import { adoptDoc } from "../adopt-doc.ts";
import { noteExtensions } from "../extensions.ts";
import { withShownTasks } from "../task-refs.ts";
import { restoredStatuses, showTaskStates, TaskStatus } from "../task-status.ts";
import { openEditor } from "./editor.ts";
import * as h from "./html.ts";

const items = ({ state }: Editor) => {
  const found: { id: string; pos: number }[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name === "taskItem") {
      found.push({ id: node.attrs.taskId, pos });
    }
  });
  return found;
};

/** Ticks or unticks the checkbox of `id` as a press on it does. */
function press(editor: Editor, id: string): void {
  const { pos } = items(editor).find((item) => item.id === id)!;
  const { attrs } = editor.state.doc.nodeAt(pos)!;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...attrs, checked: !attrs.checked }));
}

/** The empty last line that the editor puts in at the first change. */
const withLastLine = (html: string) => `${html}<p></p>`;

/** A 노트 of `html` that shows its 태스크, each in `status`. */
function open(html: string, status: Status): Editor {
  const editor = openEditor({ extensions: [...noteExtensions(), TaskStatus], content: withLastLine(html) });
  const { tr } = editor.state;
  for (const { pos } of items(editor)) {
    tr.setNodeMarkup(pos, undefined, { ...tr.doc.nodeAt(pos)!.attrs, filled: true });
  }
  editor.view.dispatch(tr.setMeta("addToHistory", false));
  showTaskStates(editor, { statuses: items(editor).map(({ id }) => [id, status]), frozen: [] });
  return editor;
}

/** By the 태스크's id, the status an undo brought back. */
const restored = (editor: Editor) =>
  Object.fromEntries(
    items(editor).flatMap(({ id, pos }) => {
      const status = restoredStatuses(editor.state).get(pos);
      return status ? [[id, status]] : [];
    }),
  );

const list = (...ids: string[]) => h.tasks(...ids.map((id) => h.task(id, { id })));

describe("undoing a tick", () => {
  it.each([
    ["right before it", list("a", "b"), list("a", "new", "b")],
    ["before the first", list("b"), list("new", "b")],
    ["after it", list("a", "b"), list("a", "b", "new")],
    ["above the list", list("a", "b"), `<p>글</p>${list("a", "b")}`],
  ])("brings back the status with something put in from elsewhere %s", (_, before, after) => {
    const editor = open(before, "in_progress");
    press(editor, "b");
    // As the 노트 screen takes in a body saved elsewhere.
    const saved = openEditor({ extensions: noteExtensions(), content: withLastLine(after) }).getJSON() as DocNode;
    adoptDoc(editor, withShownTasks(saved, editor.getJSON() as DocNode));
    editor.commands.undo();
    expect(restored(editor)).toEqual({ b: "in_progress" });

    // And with more put in before the 태스크 hears of it.
    const { pos } = items(editor).find(({ id }) => id === "b")!;
    const blank = editor.schema.nodes.taskItem.createAndFill()!;
    editor.view.dispatch(editor.state.tr.insert(pos, blank).setMeta("addToHistory", false));
    expect(restored(editor)).toEqual({ b: "in_progress" });
  });

  it("brings it back for a checkbox under another, and nothing for the one above", () => {
    const editor = open(h.tasks(h.task("a", { id: "a" }, list("b"))), "in_review");
    press(editor, "b");
    editor.commands.undo();
    expect(restored(editor)).toEqual({ b: "in_review" });
  });

  it("says nothing of a checkbox that took the place of the ticked one", () => {
    const editor = open(list("a", "b"), "in_progress");
    press(editor, "b");
    const { pos } = items(editor).find(({ id }) => id === "b")!;
    const other = editor.schema.nodes.taskItem.createAndFill({ taskId: "other" })!;
    const { tr } = editor.state;
    editor.view.dispatch(tr.replaceWith(pos, pos + tr.doc.nodeAt(pos)!.nodeSize, other).setMeta("addToHistory", false));
    editor.commands.undo();
    expect(restored(editor)).toEqual({});
  });

  it("says nothing of it once the checkbox is pressed by hand", () => {
    const editor = open(list("a"), "draft");
    press(editor, "a");
    editor.commands.undo();
    press(editor, "a");
    expect(restored(editor)).toEqual({});
    press(editor, "a");
    expect(restored(editor)).toEqual({});
  });
});
