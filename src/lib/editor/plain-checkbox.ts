/**
 * 단순 체크박스 (ADR-0032): a checkbox that is no 태스크. It is a list item
 * whose `checked` is true or false; a bullet's is null. The tick lives in the
 * document and nowhere else.
 *
 * It is not a node type of its own because an app from before it empties a
 * 노트 holding a type it does not know. That app shows this one as a bullet,
 * and the server puts back the boxes it drops (`withPlainChecks`).
 */

import { InputRule, type Editor, type NodeViewRendererProps } from "@tiptap/core";
import { ListItem } from "@tiptap/extension-list";
import { Fragment, type Node as ProseMirrorNode, type NodeType } from "@tiptap/pm/model";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { canJoin, findWrapping } from "@tiptap/pm/transform";
import type { NodeView } from "@tiptap/pm/view";
import type { MarkdownSerializerState } from "./markdown-types";

/** What makes one when typed at the start of a line, round where a 태스크's is square. */
const TYPED = /^\s*\(([ x])?\)\s$/;

export const isPlainCheckbox = (node: ProseMirrorNode): boolean =>
  node.type.name === "listItem" && typeof node.attrs.checked === "boolean";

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
        if ($from.depth < 3) return false;
        const item = $from.node(-1);
        // Enter on an empty last line leaves the inner list for a new item of the outer one.
        const isLeaving = $from.parent.content.size === 0 && $from.indexAfter(-1) === item.childCount;
        if (!isLeaving) return editor.commands.splitListItem(this.name, isPlainCheckbox(item) ? { checked: false } : {});
        const outer = $from.depth > 4 ? $from.node(-3) : null;
        return editor.commands.command(({ tr, commands }) => {
          if (!commands.splitListItem(this.name)) return false;
          if (outer && isPlainCheckbox(outer)) tr.setNodeAttribute(tr.selection.$from.before(-1), "checked", false);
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
          if ($line.index(-1) === 0 && (holder.type.name === "taskItem" || isPlainCheckbox(holder))) return null;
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
          if (isPlainCheckbox(node)) state.write(node.attrs.checked ? "[x] " : "[ ] ");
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
    input.setAttribute("aria-label", `단순 체크박스 ${shown.firstChild?.textContent ?? ""}`.trim());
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
      if (!isPlainCheckbox(next)) return false;
      shown = next;
      show();
      return true;
    },
    ignoreMutation: (mutation) => mutation.type !== "selection" && !content.contains(mutation.target),
  };
}

/** Makes the line the cursor of `tr` is on a 단순 체크박스: a bullet in place, any other in a list of its own. */
export function makePlainCheckbox(tr: Transaction, checked = false): boolean {
  const { listItem, bulletList } = tr.doc.type.schema.nodes;
  const { $from } = tr.selection;
  if ($from.node(-1).type !== listItem || $from.index(-1) !== 0) {
    const line = $from.blockRange();
    const wrapping = line && findWrapping(line, bulletList);
    if (!wrapping) return false;
    tr.wrap(line, wrapping);
    joinLists(tr, [tr.selection.$from.before(-2)], bulletList);
  }
  tr.setNodeAttribute(tr.selection.$from.before(-1), "checked", checked);
  return true;
}

/** Joins the lists of `type` that meet at each of `edges`, which go from last to first. */
export function joinLists(tr: Transaction, edges: readonly number[], type: NodeType): void {
  for (const edge of edges) {
    const $edge = tr.doc.resolve(edge);
    // Only list to list: `canJoin` also allows an empty paragraph, which `join` then refuses.
    if ($edge.nodeBefore?.type === type && $edge.nodeAfter?.type === type && canJoin(tr.doc, edge)) tr.join(edge);
  }
}

/** Makes the 단순 체크박스 at `pos` a checkbox that becomes a 태스크 (ADR-0012), what is under it its 상세. */
export function plainToTask(editor: Editor, pos: number): void {
  const item = editor.state.doc.nodeAt(pos);
  if (!item || !isPlainCheckbox(item)) return;
  const { taskList, taskItem, paragraph } = editor.schema.nodes;
  // A title is plain text, so an image on the line goes under it.
  const line = item.firstChild!;
  const images = line.children.filter((child) => child.type.name === "image");
  const title = line.copy(Fragment.from(line.children.filter((child) => !images.includes(child))));
  const under = item.children.slice(1);
  if (images.length > 0) under.unshift(paragraph.create(null, images));
  swapItem(editor, pos, taskList, taskItem.create({ checked: item.attrs.checked }, [title, ...under]));
}

/** Makes the checkbox at `pos` a 단순 체크박스 with all it shows: the title, the tick, and the 상세 under it. */
export function taskToPlain(editor: Editor, pos: number): void {
  const item = editor.state.doc.nodeAt(pos);
  if (item?.type.name !== "taskItem") return;
  const { bulletList, listItem } = editor.schema.nodes;
  swapItem(editor, pos, bulletList, listItem.create({ checked: item.attrs.checked }, item.content));
}

/** Puts `item`, in a list of `type`, where the list item at `pos` is. The list around it is split in two. */
function swapItem(editor: Editor, pos: number, type: NodeType, item: ProseMirrorNode): void {
  const { tr, doc, selection } = editor.state;
  const $item = doc.resolve(pos);
  const list = $item.parent;
  const index = $item.index();
  const parts: ProseMirrorNode[] = [type.create(null, item)];
  if (index > 0) parts.unshift(list.copy(Fragment.from(list.children.slice(0, index))));
  if (index < list.childCount - 1) {
    const attrs = list.type.name === "orderedList" ? { ...list.attrs, start: list.attrs.start + index + 1 } : list.attrs;
    parts.push(list.type.create(attrs, list.children.slice(index + 1)));
  }
  const listStart = $item.before();
  const itemStart = listStart + (index > 0 ? parts[0].nodeSize : 0) + 1;
  tr.replaceWith(listStart, $item.after(), parts);
  // The cursor stays in the line, at its end if it was elsewhere.
  const within = selection.head - pos;
  const lineEnd = itemStart + 1 + item.firstChild!.nodeSize - 1;
  tr.setSelection(TextSelection.near(tr.doc.resolve(within > 0 && within < item.nodeSize ? itemStart + within : lineEnd)));
  joinLists(tr, [itemStart + item.nodeSize + 1, itemStart - 1], type);
  editor.view.dispatch(tr);
}
