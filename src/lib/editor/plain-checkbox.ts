/**
 * 체크박스 (ADR-0032): a checkbox that is no 태스크. It is a list item
 * whose `checked` is true or false; a bullet's is null. The tick lives in the
 * document and nowhere else.
 *
 * It is not a node type of its own because an app from before it empties a
 * 노트 holding a type it does not know. That app shows this one as a bullet,
 * and the server puts back the boxes it drops (`withPlainChecks`).
 */

import { InputRule, type NodeViewRendererProps } from "@tiptap/core";
import { ListItem } from "@tiptap/extension-list";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import { findWrapping } from "@tiptap/pm/transform";
import type { NodeView } from "@tiptap/pm/view";
import { isPlainCheckbox, joinLists, turnLines } from "./blocks.ts";
import type { MarkdownSerializerState } from "./markdown-types.ts";

/** What makes one when typed at the start of a line, round where a 태스크's is square. */
const TYPED = /^\s*\((?<tick>[ x])?\)\s$/u;

export const PlainCheckbox = ListItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      checked: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const check = el.getAttribute("data-check");
          return check === null ? null : check === "true";
        },
        renderHTML: ({ checked }: Record<string, unknown>) =>
          typeof checked === "boolean" ? { "data-check": String(checked) } : {},
      },
    };
  },

  addNodeView() {
    // A bullet is drawn as any node without a view is.
    return (props) => (isPlainCheckbox(props.node) ? checkboxView(props) : (null as unknown as NodeView));
  },

  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      // The next item is of the same kind, not ticked.
      Enter: ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.depth < 3) {
          return false;
        }
        const item = $from.node(-1);
        // Enter on an empty last line leaves the inner list for a new item of the outer one.
        const isLeaving = $from.parent.content.size === 0 && $from.indexAfter(-1) === item.childCount;
        if (!isLeaving) {
          return editor.commands.splitListItem(this.name, isPlainCheckbox(item) ? { checked: false } : {});
        }
        const outer = $from.node(-3);
        return editor.commands.command(({ tr, commands }) => {
          if (!commands.splitListItem(this.name)) {
            return false;
          }
          if (isPlainCheckbox(outer)) {
            tr.setNodeAttribute(tr.selection.$from.before(-1), "checked", false);
          }
          return true;
        });
      },
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: TYPED,
        handler: ({ state, range, match }) => {
          const { tr } = state;
          const $line = tr.doc.resolve(range.from);
          const holder = $line.node(-1);
          // Those lines are a 태스크's title, or have a box already.
          if ($line.index(-1) === 0 && (holder.type.name === "taskItem" || isPlainCheckbox(holder))) {
            return null;
          }
          tr.delete(range.from, range.to);
          return makePlainCheckbox(tr, match[1] === "x") ? undefined : null;
        },
      }),
    ];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: MarkdownSerializerState, node: ProseMirrorNode) {
          if (isPlainCheckbox(node)) {
            state.write(node.attrs.checked ? "[x] " : "[ ] ");
          }
          state.renderContent(node);
        },
      },
    };
  },
});

function checkboxView({ node, view, getPos }: NodeViewRendererProps): NodeView {
  const dom = document.createElement("li");
  const label = document.createElement("label");
  const input = document.createElement("input");
  const content = document.createElement("div");
  label.contentEditable = "false";
  input.type = "checkbox";
  label.append(input);
  dom.append(label, content);

  let shown = node;
  const show = () => {
    dom.dataset.check = String(shown.attrs.checked);
    input.checked = shown.attrs.checked;
    input.setAttribute("aria-label", `체크박스 ${shown.firstChild?.textContent ?? ""}`.trim());
  };
  show();
  // Ticking leaves the caret, and a phone's keyboard, where they are.
  input.addEventListener("mousedown", (event) => event.preventDefault());
  input.addEventListener("change", () => {
    const pos = getPos();
    if (view.editable && pos !== undefined) {
      view.dispatch(view.state.tr.setNodeAttribute(pos, "checked", input.checked));
    }
    // An edit not taken leaves the box as it was.
    show();
  });

  return {
    dom,
    contentDOM: content,
    update(next) {
      if (!isPlainCheckbox(next)) {
        return false;
      }
      shown = next;
      show();
      return true;
    },
    ignoreMutation: (mutation) => mutation.type !== "selection" && !content.contains(mutation.target),
  };
}

/** Makes the line the cursor of `tr` is on a 체크박스: a bullet in place, any other, a number too, in a list of its own. */
export function makePlainCheckbox(tr: Transaction, checked = false): boolean {
  const { listItem, bulletList, orderedList } = tr.doc.type.schema.nodes;
  const { $from } = tr.selection;
  if ($from.node(-1).type !== listItem || $from.index(-1) !== 0) {
    const line = $from.blockRange();
    const wrapping = line && findWrapping(line, bulletList);
    if (!wrapping) {
      return false;
    }
    tr.wrap(line, wrapping);
    joinLists(tr, [tr.selection.$from.before(-2)]);
  } else if ($from.node(-2).type === orderedList) {
    turnLines(tr, "plainCheckbox");
  }
  tr.setNodeAttribute(tr.selection.$from.before(-1), "checked", checked);
  return true;
}
