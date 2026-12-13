/**
 * Marks the checkboxes whose 태스크 is in progress (issue #46), so a 노트
 * draws them in the 진행 중 look of DESIGN.md 「체크박스」. A checkbox holds
 * only done or not (ADR-0012), so the status is drawn over it, never stored:
 * the screen feeds in which 태스크 are in progress (`showInProgress`).
 */

import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

interface StatusState {
  inProgress: ReadonlySet<string>;
  decorations: DecorationSet;
}

const statusKey = new PluginKey<StatusState>("taskStatus");

export const TaskStatus = Extension.create({
  name: "taskStatus",

  addProseMirrorPlugins() {
    return [
      new Plugin<StatusState>({
        key: statusKey,
        state: {
          init: (_, state) => ({ inProgress: new Set(), decorations: draw(state.doc, new Set()) }),
          apply(tr, prev) {
            const inProgress: ReadonlySet<string> | undefined = tr.getMeta(statusKey);
            if (!inProgress && !tr.docChanged) return prev;
            const next = inProgress ?? prev.inProgress;
            return { inProgress: next, decorations: draw(tr.doc, next) };
          },
        },
        props: {
          decorations: (state) => statusKey.getState(state)?.decorations,
        },
      }),
    ];
  },
});

/** Draw exactly these 태스크 as in progress in this editor. */
export function showInProgress(editor: Editor, taskIds: Iterable<string>): void {
  const current = statusKey.getState(editor.state)?.inProgress;
  if (editor.isDestroyed || !current) return;
  const next = new Set(taskIds);
  if (current.size === next.size && [...next].every((id) => current.has(id))) return;
  editor.view.dispatch(editor.state.tr.setMeta(statusKey, next).setMeta("addToHistory", false));
}

function draw(doc: ProseMirrorNode, inProgress: ReadonlySet<string>): DecorationSet {
  if (inProgress.size === 0) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "taskItem" || !node.attrs.taskId) return;
    // A checked box is done here, whatever the 태스크 said a moment ago.
    if (!node.attrs.checked && inProgress.has(String(node.attrs.taskId))) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { "data-status": "in_progress" }));
    }
  });
  return DecorationSet.create(doc, decorations);
}
