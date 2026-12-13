/**
 * Folding a 태스크's detail under its checkbox in a 노트 (issue #12,
 * ADR-0013). Whether a detail is folded belongs to the 태스크, like its
 * title, so every view of it folds together. This extension only draws it:
 * a button before each checkbox's line, and the detail hidden while folded.
 * The screen feeds in which 태스크 are folded (`showFolded`) and hears about
 * a button press through `storage.onFold`.
 *
 * A checkbox with no detail has nothing to fold. Its button opens an empty
 * line under it instead, which is how a detail is started.
 */

import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

interface FoldState {
  folded: ReadonlySet<string>;
  decorations: DecorationSet;
}

export interface TaskFoldStorage {
  onFold: (taskId: string, folded: boolean) => void;
}

const foldKey = new PluginKey<FoldState>("taskFold");

export const TaskFold = Extension.create<unknown, TaskFoldStorage>({
  name: "taskFold",
  // Ahead of TaskItem's own Enter.
  priority: 1000,

  addStorage() {
    return { onFold: () => {} };
  },

  addKeyboardShortcuts() {
    return {
      // Splitting a line at its end hands the blocks under it to the new
      // checkbox. Folded, that would move a detail out of sight, so the new
      // checkbox goes after the folded one instead.
      Enter: ({ editor }) => {
        const { state } = editor;
        const { $from, empty } = state.selection;
        const depth = $from.depth - 1;
        if (!empty || depth < 1) return false;
        const item = $from.node(depth);
        const folded = foldKey.getState(state)?.folded;
        if (
          item.type.name !== "taskItem" ||
          $from.index(depth) !== 0 ||
          $from.parentOffset !== $from.parent.content.size ||
          item.childCount < 2 ||
          !folded?.has(String(item.attrs.taskId))
        ) {
          return false;
        }
        const after = $from.after(depth);
        return editor.commands.command(({ tr }) => {
          tr.insert(after, item.type.create(null, state.schema.nodes.paragraph.create()));
          tr.setSelection(TextSelection.create(tr.doc, after + 2));
          return true;
        });
      },
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    return [
      new Plugin<FoldState>({
        key: foldKey,
        state: {
          init: (_, state) => ({ folded: new Set(), decorations: draw(state.doc, new Set(), storage) }),
          apply(tr, prev) {
            const folded: ReadonlySet<string> | undefined = tr.getMeta(foldKey);
            if (!folded && !tr.docChanged) return prev;
            const next = folded ?? prev.folded;
            return { folded: next, decorations: draw(tr.doc, next, storage) };
          },
        },
        props: {
          decorations: (state) => foldKey.getState(state)?.decorations,
        },
      }),
    ];
  },
});

/** Fold the detail of exactly these 태스크 in this editor. */
export function showFolded(editor: Editor, taskIds: Iterable<string>): void {
  if (editor.isDestroyed) return;
  const current = foldKey.getState(editor.state)?.folded;
  const folded = new Set(taskIds);
  if (!current) return;
  if (current.size === folded.size && [...folded].every((id) => current.has(id))) return;
  editor.view.dispatch(editor.state.tr.setMeta(foldKey, folded).setMeta("addToHistory", false));
}

function draw(doc: ProseMirrorNode, folded: ReadonlySet<string>, storage: TaskFoldStorage): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "taskItem" || !node.attrs.taskId) return;
    const taskId = String(node.attrs.taskId);
    const look: Look = node.childCount < 2 ? "empty" : folded.has(taskId) ? "folded" : "open";
    if (look === "folded") {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { "data-folded": "" }));
    }
    decorations.push(
      Decoration.widget(pos + 1, (view, getPos) => foldButton(view, getPos, taskId, look, storage), {
        side: -1,
        key: `fold:${taskId}:${look}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
  });
  return DecorationSet.create(doc, decorations);
}

type Look = "empty" | "folded" | "open";

const LABEL: Record<Look, string> = {
  empty: "상세 쓰기",
  folded: "상세 펼치기",
  open: "상세 접기",
};

function foldButton(
  view: EditorView,
  getPos: () => number | undefined,
  taskId: string,
  look: Look,
  storage: TaskFoldStorage,
): HTMLElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "task-fold";
  button.contentEditable = "false";
  button.dataset.look = look;
  button.setAttribute("aria-label", LABEL[look]);
  if (look !== "empty") button.setAttribute("aria-expanded", String(look === "open"));
  button.textContent = look === "open" ? "▾" : "▸";
  // Keep the editor's selection where it is; the press is handled on click.
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", () => {
    const at = getPos();
    if (at === undefined || !view.editable) return;
    press(view.state, view, at - 1, taskId, storage);
  });
  return button;
}

function press(
  state: EditorState,
  view: EditorView,
  itemPos: number,
  taskId: string,
  storage: TaskFoldStorage,
): void {
  const item = state.doc.nodeAt(itemPos);
  const prev = foldKey.getState(state)?.folded ?? new Set<string>();
  if (!item || item.type.name !== "taskItem") return;

  const folded = new Set(prev);
  const fold = item.childCount > 1 && !prev.has(taskId);
  if (fold) folded.add(taskId);
  else folded.delete(taskId);
  const tr = state.tr.setMeta(foldKey, folded);

  if (item.childCount < 2) {
    const end = itemPos + item.nodeSize - 1;
    tr.insert(end, state.schema.nodes.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, end + 1));
  }
  view.dispatch(tr);
  view.focus();
  if (fold !== prev.has(taskId)) storage.onFold(taskId, fold);
}
