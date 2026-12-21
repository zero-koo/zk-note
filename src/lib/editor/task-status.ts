/**
 * Marks the checkboxes whose 태스크 is in progress (issue #46), so a 노트
 * draws them in the 진행 중 look of DESIGN.md 「체크박스」. A checkbox holds
 * only done or not (ADR-0012), so the status is drawn over it, never stored:
 * the screen feeds in which 태스크 are in progress (`showInProgress`).
 *
 * The status of a checkbox's 태스크 is set from the checkbox too (issue
 * #69): ⌘⇧↵ / Ctrl+Shift+Enter on its line toggles 진행 중, and a right
 * click or long press on the box asks for the status menu. Both only tell the
 * screen (`storage.taskStatus`), which changes the 태스크; the checkbox and
 * its look follow from the 태스크 like any other change to it.
 */

import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

export type CheckboxStatus = "todo" | "in_progress" | "done";

/** A checkbox the status menu was asked for, and where to show the menu. */
export interface StatusMenuTarget {
  taskId: string;
  status: CheckboxStatus;
  anchor: HTMLElement;
}

export interface TaskStatusStorage {
  onStatus: (taskId: string, status: CheckboxStatus) => void;
  onMenu: (target: StatusMenuTarget) => void;
}

declare module "@tiptap/core" {
  interface Storage {
    taskStatus: TaskStatusStorage;
  }
}

interface StatusState {
  inProgress: ReadonlySet<string>;
  decorations: DecorationSet;
}

const statusKey = new PluginKey<StatusState>("taskStatus");

/** How long a touch must rest on a checkbox to open its status menu. */
const LONG_PRESS_MS = 500;
/** How far a touch may drift before it counts as a scroll, not a press. */
const PRESS_SLOP_PX = 10;

export const TaskStatus = Extension.create<unknown, TaskStatusStorage>({
  name: "taskStatus",

  addStorage() {
    return { onStatus: () => {}, onMenu: () => {} };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-Enter": ({ editor }) => {
        const { state } = editor;
        const { $from } = state.selection;
        const depth = $from.depth - 1;
        if (depth < 1) return false;
        const item = $from.node(depth);
        if (item.type.name !== "taskItem" || $from.index(depth) !== 0 || !showsTask(item)) return false;
        const next = checkboxStatus(item, inProgressOf(state)) === "in_progress" ? "todo" : "in_progress";
        this.storage.onStatus(String(item.attrs.taskId), next);
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    const openMenu = (view: EditorView, label: HTMLElement, item: ProseMirrorNode) =>
      storage.onMenu({
        taskId: String(item.attrs.taskId),
        status: checkboxStatus(item, inProgressOf(view.state)),
        anchor: label,
      });

    let press: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
    // After a long press opened the menu, the tap's own click must not tick the box.
    let swallowClick = false;
    const cancelPress = () => {
      if (press) clearTimeout(press.timer);
      press = null;
    };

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
          handleDOMEvents: {
            contextmenu(view, event) {
              const box = checkboxAt(view, event.target);
              if (!box) return false;
              event.preventDefault();
              // A touch's long press brings this event too (Android), before
              // or after the press's own timer: the menu opens once either way.
              if (press) {
                cancelPress();
                swallowClick = true;
              } else if (swallowClick) {
                return true;
              }
              openMenu(view, box.label, box.item);
              return true;
            },
            pointerdown(view, event) {
              cancelPress();
              swallowClick = false;
              if (event.pointerType !== "touch") return false;
              const box = checkboxAt(view, event.target);
              if (!box) return false;
              press = {
                x: event.clientX,
                y: event.clientY,
                timer: setTimeout(() => {
                  press = null;
                  const again = checkboxAt(view, box.label);
                  if (!again) return;
                  swallowClick = true;
                  openMenu(view, again.label, again.item);
                }, LONG_PRESS_MS),
              };
              return false;
            },
            pointermove(_view, event) {
              if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > PRESS_SLOP_PX) {
                cancelPress();
              }
              return false;
            },
            pointerup() {
              cancelPress();
              return false;
            },
            pointercancel() {
              cancelPress();
              return false;
            },
            click(view, event) {
              if (!swallowClick || !checkboxAt(view, event.target)) return false;
              swallowClick = false;
              event.preventDefault();
              return true;
            },
          },
        },
        view: () => ({ destroy: cancelPress }),
      }),
    ];
  },
});

/** The status a checkbox shows: done by its own tick, in progress by its 태스크. */
export function checkboxStatus(item: ProseMirrorNode, inProgress: ReadonlySet<string>): CheckboxStatus {
  if (item.attrs.checked) return "done";
  return inProgress.has(String(item.attrs.taskId)) ? "in_progress" : "todo";
}

/** Whether a checkbox stands for a 태스크 already looked up, so it has one to change. */
const showsTask = (item: ProseMirrorNode) => Boolean(item.attrs.taskId) && item.attrs.filled === true;

const inProgressOf = (state: EditorState): ReadonlySet<string> =>
  statusKey.getState(state)?.inProgress ?? new Set();

/** The checkbox (TaskItem's `li > label`) an event landed on, and its item. */
function checkboxAt(
  view: EditorView,
  target: EventTarget | null,
): { label: HTMLElement; item: ProseMirrorNode } | null {
  if (!(target instanceof Element)) return null;
  const label = target.closest("label");
  const li = label?.parentElement;
  const content = li?.lastElementChild;
  if (!label || !li || li.tagName !== "LI" || !content || !view.dom.contains(li)) return null;
  const item = view.state.doc.resolve(view.posAtDOM(content, 0)).parent;
  return item.type.name === "taskItem" && showsTask(item) ? { label, item } : null;
}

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
