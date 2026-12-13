/**
 * 태스크 checkbox in a 노트, carrying the id that ties it to its 태스크
 * document. In markdown the id rides along as an HTML comment, invisible in
 * every other viewer and read back by ours (ADR-0003, ARCHITECTURE §4.2):
 *
 *   - [ ] 장보기 <!-- task:abc123 -->
 *
 * Parsing is the ADR-0003 prototype's (commit 55bb32a). Serialization is not:
 * the prototype let TipTap write the whole item and then spliced the comment
 * into the finished output string with a regex (ADR-0003 함정 4). Here the
 * item writes its own first line, so the comment is placed while that line is
 * being written rather than found again afterwards.
 */

import { TaskItem } from "@tiptap/extension-list";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { MarkdownSerializerState } from "./markdown-types";

/** What may appear inside `task:…`. Kept narrow so a stray comment is not read as an id. */
const TASK_COMMENT = /^\s*task:([A-Za-z0-9_-]+)\s*$/;

export function taskComment(taskId: string): string {
  return `<!-- task:${taskId} -->`;
}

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
          node.forEach((child, _offset, index) => {
            // A TaskItem's content is `paragraph block*`, so the first child is
            // the line the checkbox sits on. Writing it by hand — inline
            // content, then the comment, then the block close — is what puts
            // the comment on that line and nowhere else.
            if (index === 0 && child.isTextblock) {
              state.renderInline(child);
              if (node.attrs.taskId) {
                state.write(` ${taskComment(String(node.attrs.taskId))}`);
              }
              state.closeBlock(child);
            } else {
              state.render(child, node, index);
            }
          });
        },
        parse: {
          // markdown-it (html: true) leaves the comment in the HTML. Move it to
          // a data attribute and drop it. With nested lists an outer `li`
          // contains the inner items' checkboxes and comments too, so each
          // item only looks at what it owns (ADR-0003 함정 3).
          updateDOM(element: HTMLElement) {
            for (const item of [...element.querySelectorAll("li")]) {
              const input = [...item.getElementsByTagName("input")].find(
                (i) => i.closest("li") === item,
              );
              if (!input) continue;
              item.setAttribute("data-type", "taskItem");
              item.setAttribute("data-checked", String(input.checked));
              input.remove();

              const comment = ownTaskComment(item);
              if (comment) {
                item.setAttribute("data-task-id", comment.id);
                trimBefore(comment.node);
                comment.node.remove();
              }
            }
          },
        },
      },
    };
  },
});

/**
 * The first `task:` comment in `item`'s own content — its descendants minus
 * any nested list, whose comments belong to the items inside it. A comment
 * inside a code block never reaches here: markdown-it escapes it to text.
 */
function ownTaskComment(item: Element): { node: Comment; id: string } | null {
  const stack: ChildNode[] = [...item.childNodes].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.nodeType === 8 /* COMMENT_NODE */) {
      const m = TASK_COMMENT.exec(node.textContent ?? "");
      if (m) return { node: node as Comment, id: m[1] };
      continue;
    }
    if (node.nodeType !== 1 /* ELEMENT_NODE */) continue;
    const tag = (node as Element).tagName;
    if (tag === "UL" || tag === "OL") continue;
    stack.push(...[...node.childNodes].reverse());
  }
  return null;
}

/** Drop the space the serializer put between the title and the comment. */
function trimBefore(node: ChildNode): void {
  const prev = node.previousSibling;
  if (prev && prev.nodeType === 3 /* TEXT_NODE */) {
    prev.textContent = (prev.textContent ?? "").replace(/\s+$/, "");
  }
}
