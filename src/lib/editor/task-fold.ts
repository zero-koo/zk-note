/**
 * Folding a 태스크's detail under its checkbox in a 노트 (issue #12,
 * ADR-0013). Whether a detail is folded belongs to the 태스크, like its
 * title, so every view of it folds together. This extension only draws it:
 * a button beside each checkbox's line, and the detail hidden while folded.
 * The screen feeds in which 태스크 are folded (`showFolded`) and hears about
 * a button press through `storage.taskFold.onFold`.
 *
 * A checkbox with no detail has nothing to fold. Its button opens an empty
 * line under it instead, which is how a detail is started.
 */

import { type Editor, Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { noop } from "../noop.ts";

export interface TaskFoldStorage {
  onFold: (taskId: string, folded: boolean) => void;
}

declare module "@tiptap/core" {
  interface Storage {
    taskFold: TaskFoldStorage;
  }
}

interface FoldState {
  folded: ReadonlySet<string>;
  decorations: DecorationSet;
}

const foldKey = new PluginKey<FoldState>("taskFold");

export const TaskFold = Extension.create<unknown, TaskFoldStorage>({
  name: "taskFold",
  // Ahead of TaskItem's own Enter.
  priority: 1000,

  addStorage() {
    return { onFold: noop };
  },

  addKeyboardShortcuts() {
    return {
      // Splitting a checkbox's line hands the blocks under it to the new
      // checkbox. Folded, that would move a detail out of sight, so the rest
      // of the line becomes a new checkbox after the folded one instead.
      Enter: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        const depth = $from.depth - 1;
        if (!empty || depth < 1) {
          return false;
        }
        const item = $from.node(depth);
        if (
          item.type.name !== "taskItem" ||
          $from.index(depth) !== 0 ||
          look(item, foldKey.getState(state)?.folded) !== "folded"
        ) {
          return false;
        }
        const after = $from.after(depth);
        const lineEnd = $from.end();
        const rest = state.doc.slice($from.pos, lineEnd).content;
        return editor.commands.command(({ tr }) => {
          tr.delete($from.pos, lineEnd);
          const at = tr.mapping.map(after);
          tr.insert(at, item.type.create(null, state.schema.nodes.paragraph.create(null, rest)));
          tr.setSelection(TextSelection.create(tr.doc, at + 2));
          return true;
        });
      },
    };
  },

  addProseMirrorPlugins() {
    const { storage } = this;
    return [
      new Plugin<FoldState>({
        key: foldKey,
        state: {
          init: (_, state) => ({
            folded: new Set(),
            decorations: draw(state.doc, new Set(), storage),
          }),
          apply(tr, prev) {
            const folded: ReadonlySet<string> | undefined = tr.getMeta(foldKey);
            if (!(folded || tr.docChanged)) {
              return prev;
            }
            const next = folded ?? prev.folded;
            return { folded: next, decorations: draw(tr.doc, next, storage) };
          },
        },
        props: {
          decorations: (state) => foldKey.getState(state)?.decorations,
        },
        view: (view) => {
          markButtons(view);
          return { update: markButtons };
        },
      }),
    ];
  },
});

/** Fold the detail of exactly these 태스크 in this editor. */
export function showFolded(editor: Editor, taskIds: Iterable<string>): void {
  const current = foldKey.getState(editor.state)?.folded;
  if (editor.isDestroyed || !current) {
    return;
  }
  const folded = new Set(taskIds);
  if (current.size === folded.size && [...folded].every((id) => current.has(id))) {
    return;
  }
  editor.view.dispatch(editor.state.tr.setMeta(foldKey, folded).setMeta("addToHistory", false));
}

type Look = "empty" | "folded" | "open";

/** How a checkbox's detail shows. An empty line under it is not a detail yet. */
function look(item: ProseMirrorNode, folded: ReadonlySet<string> | undefined): Look {
  let hasDetail = false;
  item.forEach((child, _offset, index) => {
    if (index > 0 && !(child.isTextblock && child.content.size === 0)) {
      hasDetail = true;
    }
  });
  if (!hasDetail) {
    return "empty";
  }
  return folded?.has(String(item.attrs.taskId)) ? "folded" : "open";
}

/**
 * Every checkbox has the button from the start, disabled and see-through until
 * its 태스크 is made (`markButtons`, globals.css). Android's keyboard drops the syllable it is composing
 * when something before the caret appears or disappears, and the 태스크's id
 * can arrive in the middle of one (zk-note#25).
 */
function draw(doc: ProseMirrorNode, folded: ReadonlySet<string>, storage: TaskFoldStorage): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "taskItem") {
      return;
    }
    const shown = look(node, folded);
    if (shown === "folded") {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { "data-folded": "" }));
    }
    decorations.push(
      Decoration.widget(pos + 1, (view, getPos) => foldButton(view, getPos, shown, storage), {
        side: -1,
        key: `fold:${shown}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
  });
  return DecorationSet.create(doc, decorations);
}

/** Changed on the buttons in place: drawing them anew is what `draw` avoids. */
function markButtons(view: EditorView): void {
  const atCaret = lineAtCaret(view);
  for (const button of view.dom.querySelectorAll<HTMLButtonElement>(".task-fold")) {
    const line = button.closest("li");
    button.disabled = !line?.hasAttribute("data-task-id");
    button.toggleAttribute("data-at-caret", line === atCaret);
  }
}

/** The innermost checkbox the caret is in, for a finger, which has no line to hover over. */
function lineAtCaret(view: EditorView): Node | null {
  const { $head } = view.state.selection;
  for (let { depth } = $head; depth > 0; depth -= 1) {
    if ($head.node(depth).type.name === "taskItem") {
      return view.nodeDOM($head.before(depth));
    }
  }
  return null;
}

const LABEL: Record<Look, string> = {
  empty: "상세 쓰기",
  folded: "상세 펼치기",
  open: "상세 접기",
};

function foldButton(view: EditorView, getPos: () => number | undefined, shown: Look, storage: TaskFoldStorage): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "task-fold";
  button.contentEditable = "false";
  button.dataset.look = shown;
  button.setAttribute("aria-label", LABEL[shown]);
  if (shown !== "empty") {
    button.setAttribute("aria-expanded", String(shown === "open"));
  }
  // Keep the editor's selection where it is; the press is handled on click.
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", () => {
    const at = getPos();
    // Reading takes folding too; only starting a detail writes.
    if (at === undefined || (!view.editable && shown === "empty")) {
      return;
    }
    press(view.state, view, at - 1, storage);
  });
  return button;
}

function press(state: EditorState, view: EditorView, itemPos: number, storage: TaskFoldStorage): void {
  const item = state.doc.nodeAt(itemPos);
  if (!item?.attrs.taskId) {
    return;
  }
  const taskId = String(item.attrs.taskId);
  const prev = foldKey.getState(state)?.folded ?? new Set<string>();
  const shown = look(item, prev);
  const folded = new Set(prev);
  if (shown === "open") {
    folded.add(taskId);
  } else {
    folded.delete(taskId);
  }
  const tr = state.tr.setMeta(foldKey, folded);

  if (shown === "empty") {
    const end = itemPos + item.nodeSize - 1;
    const last = item.lastChild;
    // Reuse an empty line already under the checkbox rather than stacking another.
    if (item.childCount > 1 && last?.isTextblock && last.content.size === 0) {
      tr.setSelection(TextSelection.create(tr.doc, end - 1));
    } else {
      tr.insert(end, state.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, end + 1));
    }
  }
  view.dispatch(tr);
  view.focus();
  if (folded.has(taskId) !== prev.has(taskId)) {
    storage.onFold(taskId, folded.has(taskId));
  }
}
