/**
 * Marks the checkboxes whose 태스크 is in progress (issue #46), so a 노트
 * draws them in the 진행 중 look of DESIGN.md 「체크박스」. A checkbox holds
 * only done or not (ADR-0012), so the status is drawn over it, never stored:
 * the screen feeds in which 태스크 are in progress (`showInProgress`).
 *
 * The status of a checkbox's 태스크 is set from the checkbox too (issue
 * #69): ⌘⇧↵ / Ctrl+Shift+Enter on its line toggles 진행 중, and a right
 * click or long press on the box asks for the status menu. Both go through
 * `setCheckboxStatus`, which tells the screen (`storage.taskStatus`) to
 * change the 태스크; the look follows from the 태스크 like any other change.
 */

import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Doc, Id } from "../../../convex/_generated/dataModel";

type Status = Doc<"tasks">["status"];

/** A checkbox the status menu was asked for, and where to show the menu. */
export interface StatusMenuTarget {
  taskId: Id<"tasks">;
  status: Status;
  anchor: HTMLElement;
}

export interface TaskStatusStorage {
  onStatus: (taskId: Id<"tasks">, status: Status) => void;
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

/**
 * A touch on a checkbox: resting on it, or past the long press that opened
 * the menu, whose own click must not tick the box.
 */
type Press =
  | { kind: "idle" }
  | { kind: "pressing"; timer: ReturnType<typeof setTimeout>; x: number; y: number }
  | { kind: "opened" };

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
        setCheckboxStatus(editor, taskIdOf(item), next);
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const storage = this.storage;
    const openMenu = (view: EditorView, label: HTMLElement, item: ProseMirrorNode) =>
      storage.onMenu({
        taskId: taskIdOf(item),
        status: checkboxStatus(item, inProgressOf(view.state)),
        anchor: label,
      });

    let press: Press = { kind: "idle" };
    const cancelPress = () => {
      if (press.kind !== "pressing") return;
      clearTimeout(press.timer);
      press = { kind: "idle" };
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
              if (press.kind === "opened") return true;
              if (press.kind === "pressing") {
                clearTimeout(press.timer);
                press = { kind: "opened" };
              }
              openMenu(view, box.label, box.item);
              return true;
            },
            pointerdown(view, event) {
              cancelPress();
              press = { kind: "idle" };
              if (event.pointerType !== "touch") return false;
              const box = checkboxAt(view, event.target);
              if (!box) return false;
              press = {
                kind: "pressing",
                x: event.clientX,
                y: event.clientY,
                timer: setTimeout(() => {
                  press = { kind: "idle" };
                  const again = checkboxAt(view, box.label);
                  if (!again) return;
                  press = { kind: "opened" };
                  openMenu(view, again.label, again.item);
                }, LONG_PRESS_MS),
              };
              return false;
            },
            pointermove(_view, event) {
              if (press.kind === "pressing" && Math.hypot(event.clientX - press.x, event.clientY - press.y) > PRESS_SLOP_PX) {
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
              if (press.kind !== "opened" || !checkboxAt(view, event.target)) return false;
              press = { kind: "idle" };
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
export function checkboxStatus(item: ProseMirrorNode, inProgress: ReadonlySet<string>): Status {
  if (item.attrs.checked) return "done";
  return inProgress.has(taskIdOf(item)) ? "in_progress" : "todo";
}

/**
 * Set a checkbox's 태스크 to `status`. The 노트's copies of the checkbox show
 * its done-ness first, so a tick made just before, not yet sent, is not sent
 * after this and does not undo it: the late sync finds the box as the 태스크
 * now has it.
 */
export function setCheckboxStatus(editor: Editor, taskId: Id<"tasks">, status: Status): void {
  if (editor.isDestroyed) return;
  const checked = status === "done";
  const { tr } = editor.state;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "taskItem" && node.attrs.taskId === taskId && node.attrs.checked !== checked) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked });
    }
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false));
  editor.storage.taskStatus.onStatus(taskId, status);
}

/** A checkbox's 태스크 id, as the node holds it untyped. */
const taskIdOf = (item: ProseMirrorNode) => String(item.attrs.taskId) as Id<"tasks">;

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
