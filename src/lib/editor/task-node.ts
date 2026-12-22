/**
 * 태스크 checkbox in a 노트, carrying the id that ties it to its 태스크
 * document. Export writes it as a plain `- [ ] 장보기`, without the id
 * (ADR-0014).
 */

import { TaskItem } from "@tiptap/extension-list";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { MarkdownSerializerState } from "./markdown-types";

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
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.taskId ? { "data-task-id": String(attrs.taskId) } : {},
      },
      // Marks an item whose 태스크 is being created, so the id can be put on
      // the right item when the answer arrives. Never saved.
      pendingKey: { default: null, keepOnSplit: false, rendered: false },
      // False until the checkbox shows its 태스크. A stored 노트 holds only
      // the id (ADR-0014), so every checkbox opens unfilled and is drawn as
      // a placeholder until the 태스크 is looked up. Never saved, and not
      // read from pasted HTML: a pasted copy shows its 태스크 too.
      filled: {
        default: false,
        keepOnSplit: false,
        parseHTML: () => false,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.taskId && !attrs.filled ? { "data-task-unfilled": "" } : {},
      },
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
