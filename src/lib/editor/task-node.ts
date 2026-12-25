/**
 * 태스크 checkbox in a 노트, carrying the id that ties it to its 태스크
 * document. Export writes it as a plain `- [ ] 장보기`, without the id
 * (ADR-0014).
 */

import { TaskItem } from "@tiptap/extension-list";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Decoration } from "@tiptap/pm/view";
import { known } from "../known.ts";
import type { MarkdownSerializerState } from "./markdown-types.ts";
import { isDrawnInProgress } from "./task-status.ts";

export const TaskNode = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      taskId: {
        default: null,
        // Enter at the end of an item would otherwise hand the new, empty item
        // the same id — two checkboxes claiming one 태스크.
        keepOnSplit: false,
        parseHTML: (el: HTMLElement) => el.getAttribute("data-task-id"),
        renderHTML: (attrs: Record<string, unknown>) => (attrs.taskId ? { "data-task-id": String(attrs.taskId) } : {}),
      },
      // Marks an item stored without a 태스크, by an app that closed or is
      // from before it could be made at once. Whether it still has none is
      // the server's to say (`useTaskSync`). Never saved.
      waits: { default: false, keepOnSplit: false, rendered: false },
      // False until the checkbox shows its 태스크. A stored 노트 holds only
      // the id (ADR-0014), so every checkbox opens unfilled and is drawn as
      // a placeholder until the 태스크 is looked up. Never saved, and not
      // read from pasted HTML: a pasted copy shows its 태스크 too.
      filled: {
        default: false,
        keepOnSplit: false,
        parseHTML: () => false,
        renderHTML: (attrs: Record<string, unknown>) => (attrs.taskId && !attrs.filled ? { "data-task-unfilled": "" } : {}),
      },
    };
  },

  // TaskItem keeps a copy of the line in a hidden <span> before it, rewritten
  // on every letter. On Android that makes the keyboard drop the syllable it is
  // composing (zk-note#21). The box's aria-label says the same, so the <span>
  // is taken out of the page.
  addNodeView() {
    const renderItem = this.parent?.();
    if (!renderItem) {
      return null;
    }
    return (props) => {
      const view = renderItem(props);
      const item = view.dom as HTMLElement;
      item.querySelector("label > span")?.remove();
      const input = known(item.querySelector<HTMLInputElement>("label > input"), "the checkbox of a 태스크");
      // Half checked while 진행 중, as `checkedOf` says of the other checkboxes. Only a script can say so.
      let isHalf = false;
      const show = (decorations: readonly Decoration[]) => {
        isHalf = isDrawnInProgress(decorations);
        input.indeterminate = isHalf;
      };
      show(props.decorations as readonly Decoration[]);
      // A press takes it away, also one that changes nothing.
      input.addEventListener("change", () => {
        input.indeterminate = isHalf;
      });
      return {
        ...view,
        update(node, decorations, innerDecorations) {
          const isTaken = view.update?.(node, decorations, innerDecorations) ?? false;
          if (isTaken) {
            show(decorations);
          }
          return isTaken;
        },
      };
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: ProseMirrorNode) {
          state.write(node.attrs.checked ? "[x] " : "[ ] ");
          state.renderContent(node);
        },
      },
    };
  },
});
