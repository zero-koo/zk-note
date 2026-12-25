/**
 * Marks the checkboxes whose 태스크 is in a status a tick cannot say (issue
 * #46, ADR-0018) or in the 휴지통 (ADR-0017), so a 노트 draws them in the
 * looks of DESIGN.md 「태스크의 체크박스」. A checkbox holds only closed or not
 * (ADR-0012), so 초안 · 진행 중 · 리뷰 중 · 안 하기로 함 are drawn over it,
 * never stored: the screen feeds in each 태스크's status (`showTaskStates`).
 *
 * A checkbox whose 태스크 is frozen (`FrozenBy`) takes no change: its box does not
 * tick, its status menu and ⌘⇧↵ do nothing, and no edit of the 사용자's may
 * change it, however it comes (typing, Backspace joining the next line in,
 * paste, drop). It can still be deleted as a whole. So is a checkbox not
 * filled in while the editor is told no answer is coming (`lockUnfilled`), as
 * offline (ADR-0026): what is written there would give way to its 태스크.
 *
 * The status of a checkbox's 태스크 is set from the checkbox too (issue
 * #69): ⌘⇧↵ / Ctrl+Shift+Enter on its line toggles 진행 중, and a right
 * click or long press on the box asks for the status menu. Both go through
 * `setCheckboxStatus`, which tells the screen (`storage.taskStatus`) to
 * change the 태스크; the look follows from the 태스크 like any other change.
 * A 체크박스 has no status, but its menu is asked for in the same way.
 *
 * A tick changes the status too, which the 노트 does not hold, so undo would
 * only know closed or not. The status goes along with the tick as a step of
 * its own (`StatusStep`, ADR-0036).
 */

import { type Editor, Extension } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { type Mappable, Step, StepResult } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { type ClosedStatus, isClosed, type Status } from "../../../convex/taskStatus.ts";
import { noop } from "../noop.ts";
import { keymapFor } from "../shortcuts.ts";
import { isPlainCheckbox } from "./blocks.ts";
import type { FrozenBy } from "./task-sync.ts";

/** A checkbox whose menu was asked for. The menu shows at `anchor`, its label, which also finds it again (`checkboxAt`). */
export type CheckboxMenuTarget = { anchor: HTMLElement } & (
  | { kind: "task"; taskId: Id<"tasks">; status: Status }
  | { kind: "plain" }
);

export interface TaskStatusStorage {
  /** `task` is as the checkbox showed it. */
  onStatus: (task: { _id: Id<"tasks">; title: string; status: Status }, status: Status) => void;
  onMenu: (target: CheckboxMenuTarget) => void;
  /** The 사용자 pressed a locked checkbox. */
  onLocked: () => void;
}

declare module "@tiptap/core" {
  interface Storage {
    taskStatus: TaskStatusStorage;
  }
}

/** Each 태스크's status and which are frozen, by id, for the checkboxes of this editor. */
export interface TaskStates {
  statuses: ReadonlyMap<string, Status>;
  frozen: ReadonlyMap<string, FrozenBy>;
  /** A checkbox not filled in takes no change for now. */
  isLocked: boolean;
}

/** By its place, the status that undoing or redoing a checkbox's last tick brought back. */
export type Restored = ReadonlyMap<number, Status>;

interface CheckboxStates extends TaskStates {
  restored: Restored;
}

interface StatusState extends CheckboxStates {
  decorations: DecorationSet;
}

const NO_STATES: CheckboxStates = {
  statuses: new Map(),
  frozen: new Map(),
  isLocked: false,
  restored: new Map(),
};

/** A tick took the 태스크 of the checkbox at `pos` from one status to another. Undoing it goes the other way. The 노트 stays as it is. */
class StatusStep extends Step {
  readonly pos: number;
  readonly from: Status;
  readonly to: Status;

  constructor(pos: number, from: Status, to: Status) {
    super();
    this.pos = pos;
    this.from = from;
    this.to = to;
  }
  // biome-ignore lint/style/useThisInClassMethods: ProseMirror calls it on the step, and this one leaves the text alone.
  apply(doc: ProseMirrorNode): StepResult {
    return StepResult.ok(doc);
  }
  invert(): StatusStep {
    return new StatusStep(this.pos, this.to, this.from);
  }
  map(mapping: Mappable): StatusStep {
    return new StatusStep(mapping.map(this.pos), this.from, this.to);
  }
  toJSON(): object {
    return { stepType: "taskStatus", pos: this.pos, from: this.from, to: this.to };
  }
}

/** How a frozen checkbox is marked, and what it says when pointed at or read out. */
const FROZEN_LOOK: Record<FrozenBy, Record<string, string>> = {
  deleted: { "data-task-deleted": "", title: "삭제된 태스크 · 휴지통에서 복원할 수 있습니다" },
  unknown: { "data-task-unknown": "", title: "새 버전에서 쓴 내용이 있어 읽기만 할 수 있습니다" },
};

/** What a locked checkbox says when pointed at. */
const LOCKED_HINT = "연결되면 보이고 고칠 수 있습니다";

const statusKey = new PluginKey<StatusState>("taskStatus");

/**
 * A touch on a checkbox: resting on it, or past the long press that opened
 * the menu, whose own click must not tick the box. It stays `opened` after the
 * finger lifts, as `contextmenu` may come only then (Windows).
 */
type Press =
  { kind: "idle" } | { kind: "pressing"; timer: ReturnType<typeof setTimeout>; x: number; y: number } | { kind: "opened" };

/** How long a touch must rest on a checkbox to open its status menu. */
const LONG_PRESS_MS = 500;
/** How far a touch may drift before it counts as a scroll, not a press. */
const PRESS_SLOP_PX = 10;

export const TaskStatus = Extension.create<unknown, TaskStatusStorage>({
  name: "taskStatus",

  addStorage() {
    return { onStatus: noop, onMenu: noop, onLocked: noop };
  },

  addKeyboardShortcuts() {
    return {
      ...keymapFor("inProgress", ({ editor }: { editor: Editor }) => {
        const { state } = editor;
        const { $from } = state.selection;
        const depth = $from.depth - 1;
        if (depth < 1) {
          return false;
        }
        const item = $from.node(depth);
        if (item.type.name !== "taskItem" || $from.index(depth) !== 0 || !showsTask(item)) {
          return false;
        }
        const states = statesOf(state);
        // Swallowed, not passed on: nothing else should act on a frozen line.
        if (isFrozen(states, item)) {
          return true;
        }
        const next = checkboxStatus(item, $from.before(depth), states) === "in_progress" ? "todo" : "in_progress";
        setCheckboxStatus(editor, taskIdOf(item), next);
        return true;
      }),
    };
  },

  addProseMirrorPlugins() {
    const { storage } = this;
    const openMenu = (view: EditorView, { label: anchor, item, pos }: PressedCheckbox) => {
      if (isPlainCheckbox(item)) {
        storage.onMenu({ kind: "plain", anchor });
      } else {
        const status = checkboxStatus(item, pos, statesOf(view.state));
        storage.onMenu({ kind: "task", taskId: taskIdOf(item), status, anchor });
      }
    };

    let press: Press = { kind: "idle" };
    const cancelPress = () => {
      if (press.kind !== "pressing") {
        return;
      }
      clearTimeout(press.timer);
      press = { kind: "idle" };
    };

    return [
      new Plugin<StatusState>({
        key: statusKey,
        state: {
          init: (_, state) => ({ ...NO_STATES, decorations: draw(state.doc, NO_STATES) }),
          apply(tr, prev) {
            const fed: TaskStates | undefined = tr.getMeta(statusKey);
            if (!(fed || tr.docChanged)) {
              return prev;
            }
            const next = { ...(fed ?? prev), restored: restoredBy(tr, prev.restored) };
            return { ...next, decorations: draw(tr.doc, next) };
          },
        },
        appendTransaction: (trs, before, state) => {
          const { tr } = state;
          for (const step of statusSteps(trs, before)) {
            tr.step(step);
          }
          return tr.docChanged ? tr : null;
        },
        filterTransaction: (tr, state) => !changesFrozenItem(tr, state),
        props: {
          decorations: (state) => statusKey.getState(state)?.decorations,
          handleDOMEvents: {
            contextmenu(view, event) {
              const box = checkboxAt(view, event.target);
              if (!box) {
                return false;
              }
              event.preventDefault();
              if (isFrozen(statesOf(view.state), box.item)) {
                return true;
              }
              // A touch's long press brings this event too (Android), before
              // or after the press's own timer: the menu opens once either way.
              if (press.kind === "opened") {
                return true;
              }
              if (press.kind === "pressing") {
                clearTimeout(press.timer);
                press = { kind: "opened" };
              }
              openMenu(view, box);
              return true;
            },
            pointerdown(view, event) {
              cancelPress();
              press = { kind: "idle" };
              if (event.pointerType !== "touch") {
                return false;
              }
              const box = checkboxAt(view, event.target);
              if (!box) {
                return false;
              }
              press = {
                kind: "pressing",
                x: event.clientX,
                y: event.clientY,
                timer: setTimeout(() => {
                  press = { kind: "idle" };
                  const again = checkboxAt(view, box.label);
                  if (!again || isFrozen(statesOf(view.state), again.item)) {
                    return;
                  }
                  press = { kind: "opened" };
                  openMenu(view, again);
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
              // Anywhere on the line: it takes no caret, so a press is all there is to answer.
              // What is pressed for itself, as a link or a fold, is.
              const target = event.target instanceof Element ? event.target : null;
              if (target?.closest("li[data-task-locked]") && !target.closest("a, button")) {
                event.preventDefault();
                storage.onLocked();
                return true;
              }
              const box = checkboxAt(view, event.target);
              if (!box) {
                return false;
              }
              // A cancelled click leaves the box as it was and fires no change,
              // so the checkbox's own handler never ticks it.
              if (isFrozen(statesOf(view.state), box.item)) {
                event.preventDefault();
                return true;
              }
              if (press.kind !== "opened") {
                return false;
              }
              press = { kind: "idle" };
              event.preventDefault();
              return true;
            },
          },
        },
        view: ({ dom }) => {
          // The browser follows a touch with a press at the same place, where the menu is by now.
          const endPress = (event: TouchEvent) => {
            if (press.kind === "opened") {
              event.preventDefault();
            }
          };
          // Not in `handleDOMEvents`: ProseMirror listens to touches passively, so they cannot be prevented there.
          dom.addEventListener("touchend", endPress, { passive: false });
          return {
            destroy: () => {
              dom.removeEventListener("touchend", endPress);
              cancelPress();
            },
          };
        },
      }),
    ];
  },
});

/**
 * The status a checkbox shows. Its own tick says closed or open, which is
 * the truth a moment before its 태스크 answers; the 태스크 tells which
 * closed or open status it is, or an undo not sent yet does.
 */
function checkboxStatus(item: ProseMirrorNode, pos: number, { statuses, restored }: CheckboxStates): Status {
  const isTicked = item.attrs.checked === true;
  const known = [statuses.get(taskIdOf(item)), restored.get(pos)];
  return (
    known.find((status) => status !== undefined && isClosed(status) === isTicked) ?? PLAIN_LOOK[isTicked ? "closed" : "open"]
  );
}

/** The steps that go with what the 사용자 ticked or unticked by hand in `trs`, made on `before`. */
function statusSteps(trs: readonly Transaction[], before: EditorState): StatusStep[] {
  const states = statesOf(before);
  return trs.flatMap((tr, index) => {
    if (!tr.docChanged || tr.getMeta("addToHistory") === false || isHistoryTransaction(tr)) {
      return [];
    }
    const steps: StatusStep[] = [];
    tr.before.descendants((item, pos) => {
      if (item.type.name !== "taskItem" || !showsTask(item)) {
        return;
      }
      const at = tr.mapping.map(pos);
      const now = tr.doc.nodeAt(at);
      if (now?.attrs.taskId !== item.attrs.taskId || now?.attrs.checked === item.attrs.checked) {
        return;
      }
      const after = trs.slice(index + 1).reduce((last, { mapping }) => mapping.map(last), at);
      steps.push(
        new StatusStep(after, checkboxStatus(item, pos, states), PLAIN_LOOK[item.attrs.checked ? "open" : "closed"]),
      );
    });
    return steps;
  });
}

/** `last` after `tr`: a checkbox ticked or unticked since stands for what that says. */
function restoredBy(tr: Transaction, last: Restored): Restored {
  const restored = new Map([...last].map(([pos, status]) => [tr.mapping.map(pos), status]));
  if (isHistoryTransaction(tr)) {
    for (const [index, step] of tr.steps.entries()) {
      if (step instanceof StatusStep) {
        const pos = tr.mapping.slice(index + 1).map(step.pos);
        // The tick is not undone where its checkbox was replaced meanwhile.
        const was = tr.before.nodeAt(tr.mapping.invert().map(pos));
        if (was?.attrs.checked === isClosed(step.from)) {
          restored.set(pos, step.to);
        }
      }
    }
  }
  return new Map(
    [...restored].filter(([pos, status]) => {
      const item = tr.doc.nodeAt(pos);
      return item?.type.name === "taskItem" && item.attrs.checked === isClosed(status);
    }),
  );
}

export const restoredStatuses = (state: EditorState): Restored => statesOf(state).restored;

/** What the plain box says by itself: ticked or not. */
const PLAIN_LOOK: { closed: ClosedStatus; open: Exclude<Status, ClosedStatus> } = { closed: "done", open: "todo" };

/** The look drawn over a checkbox, or none where the plain box already says it. */
function overlayOf(status: Status): Status | null {
  return status === PLAIN_LOOK[isClosed(status) ? "closed" : "open"] ? null : status;
}

/**
 * Set a checkbox's 태스크 to `status`. The 노트's copies of the checkbox show
 * its done-ness first, so a tick made just before, not yet sent, is not sent
 * after this and does not undo it: the late sync finds the box as the 태스크
 * now has it.
 */
export function setCheckboxStatus(editor: Editor, taskId: Id<"tasks">, status: Status): void {
  if (editor.isDestroyed) {
    return;
  }
  const checked = isClosed(status);
  const { tr } = editor.state;
  // A tick not sent yet gives way too, so the edit is of what was before it.
  const known = statesOf(editor.state).statuses.get(taskId);
  let task: { _id: Id<"tasks">; title: string; status: Status } | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "taskItem" || node.attrs.taskId !== taskId) {
      return;
    }
    task ??= {
      _id: taskId,
      title: node.firstChild?.textContent ?? "",
      status: known ?? checkboxStatus(node, pos, NO_STATES),
    };
    if (node.attrs.checked !== checked) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked });
    }
  });
  if (!task) {
    return;
  }
  if (tr.docChanged) {
    editor.view.dispatch(tr.setMeta("addToHistory", false));
  }
  editor.storage.taskStatus.onStatus(task, status);
}

/** A checkbox's 태스크 id, as the node holds it untyped. */
const taskIdOf = (item: ProseMirrorNode) => String(item.attrs.taskId) as Id<"tasks">;

/** Whether a checkbox stands for a 태스크 already looked up, so it has one to change. */
const showsTask = (item: ProseMirrorNode) => Boolean(item.attrs.taskId) && item.attrs.filled === true;

const statesOf = (state: EditorState): CheckboxStates => statusKey.getState(state) ?? NO_STATES;

/** Whether a checkbox takes no change: its 태스크 is frozen, or not shown and locked. */
const isFrozen = ({ frozen, isLocked }: TaskStates, item: ProseMirrorNode) =>
  Boolean(item.attrs.taskId) && ((isLocked && !item.attrs.filled) || frozen.has(taskIdOf(item)));

/** Whether every checkbox in `node` that stands for a 태스크 shows it and takes changes. Those under one are not asked. */
export function isReady(state: EditorState, node: ProseMirrorNode): boolean {
  if (node.type.name !== "taskItem") {
    return node.children.every((child) => isReady(state, child));
  }
  return !node.attrs.taskId || (showsTask(node) && !isFrozen(statesOf(state), node));
}

/** Whether `pos` is in a checkbox that takes no change. */
export function isInFrozen(state: EditorState, pos: number): boolean {
  const $pos = state.doc.resolve(pos);
  const states = statesOf(state);
  return Array.from({ length: $pos.depth }, (_, above) => $pos.node(above + 1)).some(
    (node) => node.type.name === "taskItem" && isFrozen(states, node),
  );
}

/**
 * Whether an edit of the 사용자's changes a frozen checkbox that it leaves
 * standing. The 태스크 wins every value of such a checkbox
 * (task-sync.ts), so the change would only be taken back, along with
 * whatever it carried in. Changes the editor makes itself, such as the
 * sync's and a body taken in from elsewhere, are kept out of undo and pass.
 */
function changesFrozenItem(tr: Transaction, state: EditorState): boolean {
  const states = statesOf(state);
  if ((states.frozen.size === 0 && !states.isLocked) || !tr.docChanged || tr.getMeta("addToHistory") === false) {
    return false;
  }
  let changed = false;
  state.doc.descendants((node, pos) => {
    if (changed) {
      return false;
    }
    if (node.type.name !== "taskItem" || !isFrozen(states, node)) {
      return true;
    }
    const from = tr.mapping.map(pos, 1);
    const to = tr.mapping.map(pos + node.nodeSize, -1);
    changed = from < to && !tr.doc.nodeAt(from)?.eq(node);
    return false;
  });
  return changed;
}

interface PressedCheckbox {
  label: HTMLElement;
  item: ProseMirrorNode;
  pos: number;
}

/** The checkbox (the `li > label` of a 태스크 or a 체크박스) an event landed on, and its item. */
export function checkboxAt(view: EditorView, target: EventTarget | null): PressedCheckbox | null {
  if (!(target instanceof Element)) {
    return null;
  }
  const label = target.closest("label");
  const li = label?.parentElement;
  const content = li?.lastElementChild;
  if (!(label && li) || li.tagName !== "LI" || !content || !view.dom.contains(li)) {
    return null;
  }
  const $content = view.state.doc.resolve(view.posAtDOM(content, 0));
  const item = $content.parent;
  const hasMenu = isPlainCheckbox(item) || (item.type.name === "taskItem" && showsTask(item));
  return hasMenu ? { label, item, pos: $content.before() } : null;
}

/** Draw the checkboxes of this editor by these 태스크 statuses, and these 태스크 as frozen. */
export function showTaskStates(
  editor: Editor,
  states: { statuses: Iterable<[string, Status]>; frozen: Iterable<[string, FrozenBy]> },
): void {
  feed(editor, { statuses: new Map(states.statuses), frozen: new Map(states.frozen) });
}

/** Whether the checkboxes that do not show their 태스크 yet take no change for now. New ones, with none, always do. */
export function lockUnfilled(editor: Editor, isLocked: boolean): void {
  feed(editor, { isLocked });
}

function feed(editor: Editor, change: Partial<TaskStates>): void {
  const current = statusKey.getState(editor.state);
  if (editor.isDestroyed || !current) {
    return;
  }
  const { statuses, frozen, isLocked } = { ...current, ...change };
  if (isSame(current.statuses, statuses) && isSame(current.frozen, frozen) && current.isLocked === isLocked) {
    return;
  }
  const next: TaskStates = { statuses, frozen, isLocked };
  editor.view.dispatch(editor.state.tr.setMeta(statusKey, next).setMeta("addToHistory", false));
}

/** Whether `decorations` draw a checkbox as 진행 중. */
export const isDrawnInProgress = (decorations: readonly Decoration[]): boolean =>
  decorations.some(({ spec }) => spec.status === "in_progress");

const isSame = <T>(a: ReadonlyMap<string, T>, b: ReadonlyMap<string, T>) =>
  a.size === b.size && [...b].every(([id, value]) => a.get(id) === value);

function draw(doc: ProseMirrorNode, states: CheckboxStates): DecorationSet {
  const { statuses, frozen, isLocked } = states;
  if (statuses.size === 0 && frozen.size === 0 && !isLocked) {
    return DecorationSet.empty;
  }
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "taskItem" || !node.attrs.taskId) {
      return;
    }
    const id = String(node.attrs.taskId);
    const attrs: Record<string, string> = {};
    const overlay = overlayOf(checkboxStatus(node, pos, states));
    if (overlay) {
      attrs["data-status"] = overlay;
    }
    const by = frozen.get(id);
    if (by) {
      // The whole item, detail too: the 태스크 wins every value (task-sync.ts),
      // so anything written under it would only be taken back.
      Object.assign(attrs, { contenteditable: "false" }, FROZEN_LOOK[by]);
    } else if (isLocked && !node.attrs.filled) {
      Object.assign(attrs, { "data-task-locked": "", contenteditable: "false", title: LOCKED_HINT });
    }
    if (Object.keys(attrs).length > 0) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, attrs, { status: overlay }));
    }
  });
  return DecorationSet.create(doc, decorations);
}
