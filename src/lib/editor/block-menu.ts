/**
 * The block menu's side of the editor (zk-note#44): which blocks it is for,
 * its shortcuts, and its edits (blocks.ts) as one step of undo each.
 *
 * The blocks it is for are kept by their place in the document, carried along
 * with every change, so that a sync or a body saved on another device may come
 * in while it is open. An edit reads what is there when it is made.
 *
 * Turning a 태스크 into another kind sends it to the 휴지통, and a duplicated
 * checkbox gets a 태스크 at once. Undo has to take that back too, so it is a
 * step of the same transaction, one that changes no text (`TrashStep`).
 */

import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Step, StepResult } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { TrashedTask } from "../drafts/edits";
import {
  canMove,
  convertRows,
  deleteRows,
  duplicateRows,
  gapAfter,
  gapNext,
  insertAt,
  isTask,
  kindsFor,
  moveRows,
  rangeOf,
  rowsBetween,
  sharedKind,
  type BlockKind,
  type BlockRange,
  type Row,
} from "./blocks";
import { isInFrozen, isReady } from "./task-status";

export interface BlockMenuStorage {
  /** The 사용자 asked for the menu of the blocks the cursor is in. */
  onOpen: () => void;
  /** Makes the checkbox at `pos` of `doc` a 태스크. Null for one with no title. */
  makeTask: (doc: ProseMirrorNode, pos: number) => TrashedTask | null;
  /** Moves a 태스크 to the 휴지통, or (`to` is false) back. */
  onTrash: (task: TrashedTask, to: boolean) => void;
}

declare module "@tiptap/core" {
  interface Storage {
    blockMenu: BlockMenuStorage;
  }
}

/** A 태스크 goes to the 휴지통, or back, with the rest of the transaction, and the other way when that is undone. */
class TrashStep extends Step {
  constructor(
    readonly task: TrashedTask,
    readonly to: boolean,
  ) {
    super();
  }
  apply(doc: ProseMirrorNode): StepResult {
    return StepResult.ok(doc);
  }
  invert(): TrashStep {
    return new TrashStep(this.task, !this.to);
  }
  map(): TrashStep {
    return this;
  }
  toJSON(): object {
    return { stepType: "trash", taskId: this.task._id, to: this.to };
  }
}

const targetKey = new PluginKey<BlockRange | null>("blockTarget");

export const BlockMenu = Extension.create<unknown, BlockMenuStorage>({
  name: "blockMenu",

  addStorage() {
    return { onOpen: () => {}, makeTask: () => null, onTrash: () => {} };
  },

  addKeyboardShortcuts() {
    const move = (direction: "up" | "down") => () => {
      const { view, state } = this.editor;
      if (!view.composing) moveBlocks(this.editor, pickedRows(state), direction);
      return true;
    };
    return {
      "Alt-Shift-ArrowUp": move("up"),
      "Alt-Shift-ArrowDown": move("down"),
      "Mod-/": () => {
        if (this.editor.isEditable && !this.editor.view.composing) this.storage.onOpen();
        return true;
      },
    };
  },

  onTransaction({ transaction }) {
    for (const step of transaction.steps) {
      // One is made before it is put in, so only undone and done again does it come back.
      if (step instanceof TrashStep && (step.to || isHistoryTransaction(transaction)))
        this.storage.onTrash(step.task, step.to);
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<BlockRange | null>({
        key: targetKey,
        state: {
          init: () => null,
          apply(tr, prev) {
            const next: BlockRange | null | undefined = tr.getMeta(targetKey);
            if (next !== undefined) return next;
            return prev && tr.docChanged ? carried(prev, tr) : prev;
          },
        },
        props: {
          decorations: (state) => {
            const rows = targetRows(state);
            return (
              rows &&
              DecorationSet.create(
                state.doc,
                rows.map((row) => marked(row)),
              )
            );
          },
        },
      }),
    ];
  },
});

const marked = ({ pos, node }: Row) => Decoration.node(pos, pos + node.nodeSize, { class: "block-target" });

/**
 * Where blocks are after a change, or null when they are gone. So they are
 * when what they began or ended with was written over: a body saved elsewhere
 * comes in as one stretch, and which of its blocks they became nobody can tell.
 */
function carried({ from, to }: BlockRange, { mapping }: Transaction): BlockRange | null {
  // Not the blocks' own marks, which a change of their attributes puts in anew.
  if (mapping.mapResult(from + 1, -1).deletedAcross || mapping.mapResult(to - 1, 1).deletedAcross) return null;
  const next = { from: mapping.map(from, 1), to: mapping.map(to, -1) };
  return next.from < next.to ? next : null;
}

/** Keeps track of blocks while something is awaited. `rows` gives them as they are now, or null when they are gone. */
export function follow(editor: Editor, rows: readonly Row[]): { rows: () => Row[] | null; stop: () => void } {
  let range: BlockRange | null = rangeOf(rows);
  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    range = range && carried(range, transaction);
  };
  editor.on("transaction", onTransaction);
  return {
    rows: () => (range && !editor.isDestroyed ? rowsBetween(editor.state.doc, range.from, range.to) : null),
    stop: () => editor.off("transaction", onTransaction),
  };
}

/** Marks the blocks the menu is for, or none. */
export function setTarget(editor: Editor, range: BlockRange | null): void {
  if (editor.isDestroyed || targetKey.getState(editor.state) === range) return;
  editor.view.dispatch(editor.state.tr.setMeta(targetKey, range).setMeta("addToHistory", false));
}

/** The blocks marked, as they are now, or null when they are gone. */
export function targetRows(state: EditorState): Row[] | null {
  const range = targetKey.getState(state);
  if (!range) return null;
  const rows = rowsBetween(state.doc, range.from, range.to);
  return rows.length > 0 ? rows : null;
}

/** The blocks that what is picked, or the cursor, is in. */
export const pickedRows = ({ doc, selection }: EditorState): Row[] => rowsBetween(doc, selection.from, selection.to);

/** What may be done to the blocks. */
interface BlockActions {
  kind: BlockKind | null;
  kinds: ReadonlySet<BlockKind>;
  /** They are in no checkbox that takes no change. */
  canEdit: boolean;
  canDuplicate: boolean;
}

export function actionsFor(state: EditorState, rows: readonly Row[]): BlockActions {
  const canEdit = !isInFrozen(state, rows[0].pos);
  const canRead = rows.every(({ node }) => isReady(state, node));
  return {
    kind: sharedKind(state.doc, rows),
    kinds: canEdit && canRead ? kindsFor(state.doc, rows) : new Set(),
    canEdit,
    canDuplicate: canEdit && canRead,
  };
}

/** The checkboxes among the rows that have a 태스크. */
export const taskRows = (rows: readonly Row[]): Row[] =>
  rows.filter(({ node }) => isTask(node) && node.attrs.taskId !== null);

/** Those whose 태스크 is lost when they become `kind`. */
export const tasksLost = (rows: readonly Row[], kind: BlockKind): Row[] => (kind === "task" ? [] : taskRows(rows));

/** Whether the rows may go to `gap`: it changes something, and neither end is in a checkbox that takes no change. */
export const canMoveTo = (state: EditorState, rows: readonly Row[], gap: number | null): gap is number =>
  gap !== null && canMove(state.doc, rows, gap) && !isInFrozen(state, rows[0].pos) && !isInFrozen(state, gap);

export function moveBlocks(editor: Editor, rows: readonly Row[], direction: "up" | "down"): boolean {
  const gap = gapNext(editor.state.doc, rows, direction);
  return gap !== null && moveBlocksTo(editor, rows, gap);
}

export const moveBlocksTo = (editor: Editor, rows: readonly Row[], gap: number): boolean =>
  edit(editor, (tr) => {
    const { anchor, head } = tr.selection;
    const { from, to } = rangeOf(rows);
    const range = moveRows(tr, rows, gap);
    if (!range) return false;
    // What was picked in them stays picked.
    const isWithin = Math.min(anchor, head) >= from && Math.max(anchor, head) <= to;
    const shift = range.from - from;
    if (isWithin && range.to - range.from === to - from) {
      tr.setSelection(TextSelection.between(tr.doc.resolve(anchor + shift), tr.doc.resolve(head + shift)));
    } else putCursor(tr, range.from);
    return true;
  });

/** @param lost  The 태스크 of the checkboxes among the rows that become something else. */
export const convertBlocks = (editor: Editor, rows: readonly Row[], kind: BlockKind, lost: readonly TrashedTask[]): boolean =>
  edit(editor, (tr, makeTasks) => {
    const offset = tr.selection.head - lineStart(tr.doc, rows[0].pos);
    const range = convertRows(tr, rows, kind);
    putCursor(tr, range.from, offset);
    for (const task of lost) tr.step(new TrashStep(task, true));
    makeTasks(range);
    return true;
  });

export const duplicateBlocks = (editor: Editor, rows: readonly Row[]): boolean =>
  edit(editor, (tr, makeTasks) => {
    const range = duplicateRows(tr, rows);
    putCursor(tr, range.from);
    makeTasks(range);
    return true;
  });

export const deleteBlocks = (editor: Editor, rows: readonly Row[]): boolean =>
  edit(editor, (tr) => {
    deleteRows(tr, rows);
    return true;
  });

/** Puts blocks in right under the rows, the cursor at the end of the first one's line. */
export const insertBelow = (editor: Editor, rows: readonly Row[], blocks: readonly ProseMirrorNode[]): boolean =>
  edit(editor, (tr) => {
    putCursor(tr, insertAt(tr, gapAfter(tr.doc, rows[rows.length - 1]), blocks).from);
    return true;
  });

/**
 * Carries out one edit, which undo takes back by itself. Nothing is made or
 * thrown away for an edit the editor does not take.
 */
function edit(editor: Editor, change: (tr: Transaction, makeTasks: (range: BlockRange) => void) => boolean): boolean {
  if (!editor.isEditable || editor.isDestroyed) return false;
  const { state, view } = editor;
  const tr = closeHistory(state.tr);
  let made: BlockRange | null = null;
  if (!change(tr, (range) => (made = range))) return false;
  if (state.applyTransaction(tr).transactions.length === 0) return false;
  if (made) makeTasksIn(tr, made, editor.storage.blockMenu.makeTask);
  view.dispatch(tr.scrollIntoView());
  // What is typed next is undone on its own.
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

/** Gives each new checkbox in the range its 태스크 in the transaction itself, so that undo and redo know which it is. */
function makeTasksIn(tr: Transaction, { from, to }: BlockRange, make: BlockMenuStorage["makeTask"]): void {
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!isTask(node) || node.attrs.taskId !== null || pos < from) return;
    const task = make(tr.doc, pos);
    if (!task) return;
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, taskId: task._id, filled: true, waits: false });
    tr.step(new TrashStep(task, false));
  });
}

/** Where the text of a block's first line begins. */
function lineStart(doc: ProseMirrorNode, pos: number): number {
  let at = pos;
  for (let node = doc.nodeAt(at); node && !node.isTextblock && !node.isLeaf; node = doc.nodeAt(at)) at += 1;
  return at + 1;
}

/** Puts the cursor in the first line of the block at `pos`: `offset` into it, or at its end when that is not in it. */
function putCursor(tr: Transaction, pos: number, offset = -1): void {
  const start = lineStart(tr.doc, pos);
  const line = tr.doc.nodeAt(start - 1);
  const size = line?.isTextblock ? line.content.size : 0;
  const at = Math.min(start + (offset >= 0 && offset <= size ? offset : size), tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(at), -1));
}
