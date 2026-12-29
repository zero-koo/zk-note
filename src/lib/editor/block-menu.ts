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

import { type Editor, Extension, type Range } from "@tiptap/core";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Step, StepResult } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { TrashedTask } from "../drafts/edits.ts";
import { COMPOSED_MS, isComposing, newPresses } from "../keyboard.ts";
import { known } from "../known.ts";
import { noop } from "../noop.ts";
import { isPressed, keymapFor } from "../shortcuts.ts";
import {
  type BlockRange,
  canMove,
  convertRows,
  deleteRows,
  duplicateRows,
  gapAfter,
  gapBefore,
  gapNext,
  insertAt,
  isItem,
  isPlainCheckbox,
  isTask,
  isTrailingLine,
  kindsFor,
  lastOf,
  lineStart,
  moveRows,
  putCursor,
  type Row,
  rangeOf,
  rowOfLine,
  rowsBetween,
  sharedKind,
  turnLine,
} from "./blocks.ts";
import { BLOCK_KINDS, type BlockKind } from "./kinds.ts";
import { makePlainCheckbox } from "./plain-checkbox.ts";
import { canPut, isTaskTitle, leaveSlashMenu, openSlashMenu, slashAllowed } from "./slash-menu.ts";
import { isInFrozen, isReady } from "./task-status.ts";

export interface BlockMenuStorage {
  /** The 사용자 asked for the menu of the blocks the cursor is in. */
  onOpen: () => void;
  /** The 사용자 asked for the blocks to be turned into `kind`. */
  onConvert: (rows: readonly Row[], kind: BlockKind) => void;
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
  readonly task: TrashedTask;
  readonly to: boolean;

  constructor(task: TrashedTask, to: boolean) {
    super();
    this.task = task;
    this.to = to;
  }
  // biome-ignore lint/style/useThisInClassMethods: ProseMirror calls it on the step, and this one leaves the text alone.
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

/** Runs an edit once the syllable being composed, if there is one, is in the document: up to 20ms after it ends. */
export function whenComposed(editor: Editor, isComposed: boolean, run: () => void): void {
  if (!isComposed) {
    run();
    return;
  }
  if (editor.view.composing) {
    // Ends it. Focus comes back in the same press, or a phone would put its keyboard away.
    editor.view.dom.blur();
    editor.view.focus();
  }
  setTimeout(() => editor.isDestroyed || run(), COMPOSED_MS);
}

/**
 * Turns what is picked into `kind` as the block menu does, or back into text
 * when it is that already. The editor's own commands for some of the kinds
 * would leave the 태스크 of a line behind, and do nothing to a list.
 */
function toggleKind(editor: Editor, kind: BlockKind): void {
  if (!editor.isEditable) {
    return;
  }
  const { isBare, slash } = leaveSlashMenu(editor);
  if (!turnInto(editor, kind, isBare, slash) && slash) {
    edit(editor, (tr) => tr.delete(slash.from, slash.to).docChanged);
  }
}

/** Says whether it changed anything. The `slash` that opened the menu goes in the same step of undo. */
function turnInto(editor: Editor, kind: BlockKind, isInMenu: boolean, slash: Range | null): boolean {
  const { state } = editor;
  const convert = (those: readonly Row[], to: BlockKind): boolean => {
    if (slash) {
      return convertWithoutSlash(editor, those[0], to, slash);
    }
    editor.storage.blockMenu.onConvert(those, to);
    return true;
  };
  // The menu names the shortcut, which then does what the menu would: to the line alone, in a quote and a cell too.
  if (isInMenu && kind !== "paragraph" && canPut(state, kind)) {
    const row = rowOfLine(state.selection.$from);
    return actionsFor(state, [row]).kinds.has(kind) && convert([row], kind);
  }
  const picked = pickedRows(state);
  if (picked.every(isTable)) {
    return toggleInCell(editor, kind, slash);
  }
  const rows = picked.length > 1 && isTrailingLine(state.doc, lastOf(picked)) ? picked.slice(0, -1) : picked;
  if (rows.length === 0) {
    return false;
  }
  const { kind: now, kinds } = actionsFor(state, rows);
  const into = now === kind ? "paragraph" : kind;
  return into !== now && kinds.has(into) && convert(rows, into);
}

const isTable = ({ node }: Row): boolean => node.type.name === "table";

type Commands = Editor["commands"];
/** In a table's cell, which has no 전환, the editor's own commands turn a line into a kind. */
const CELL_EDITS: Record<BlockKind, (commands: Commands, state: EditorState) => boolean> = {
  paragraph: (commands) => commands.setParagraph(),
  heading1: (commands) => commands.toggleHeading({ level: 1 }),
  heading2: (commands) => commands.toggleHeading({ level: 2 }),
  heading3: (commands) => commands.toggleHeading({ level: 3 }),
  bulletList: (commands, state) => unboxed(commands, state, "bulletList") || commands.toggleBulletList(),
  orderedList: (commands, state) => unboxed(commands, state, "orderedList") || commands.toggleOrderedList(),
  // A 태스크 under another would come out from under it.
  task: (commands, { selection: { $from } }) =>
    !(isTaskTitle($from) && $from.node(-1).attrs.taskId !== null) && commands.toggleTaskList(),
  plainCheckbox: (commands, { selection: { $from } }) => {
    if (isTaskTitle($from)) {
      return false;
    }
    if (isPlainCheckbox($from.node(-1))) {
      return commands.liftListItem("listItem");
    }
    // It would take a line that is a paragraph already out of the quote it is in.
    if ($from.parent.type.name !== "paragraph") {
      commands.setParagraph();
    }
    return commands.command(({ tr }) => makePlainCheckbox(tr));
  },
  blockquote: (commands) => commands.toggleBlockquote(),
  codeBlock: (commands, { selection: { $from } }) => !isTaskTitle($from) && commands.toggleCodeBlock(),
};

/** Makes a 체크박스 an item of a list, whose own command would keep the box or take the line out. False for any other line. */
const unboxed = (commands: Commands, { selection: { $from } }: EditorState, kind: "bulletList" | "orderedList"): boolean =>
  isPlainCheckbox($from.node(-1)) && $from.index(-1) === 0 && commands.command(({ tr }) => turnLine(tr, kind));

/** Not when a 태스크 would be left behind, or lose its title. Says whether it changed anything. */
function toggleInCell(editor: Editor, kind: BlockKind, slash: Range | null): boolean {
  const { state } = editor;
  editor.commands.command(({ commands, tr }) => {
    closeHistory(tr);
    if (slash) {
      tr.delete(slash.from, slash.to);
    }
    const isDone = CELL_EDITS[kind](commands, state);
    if (!hasSameTasks(state.doc, tr.doc)) {
      tr.setMeta("preventDispatch", true);
    }
    return isDone;
  });
  const isChanged = !editor.state.doc.eq(state.doc);
  if (isChanged) {
    // What is typed next is undone on its own.
    editor.view.dispatch(closeHistory(editor.state.tr));
  }
  return isChanged;
}

function hasSameTasks(before: ProseMirrorNode, after: ProseMirrorNode): boolean {
  const [had, has] = [before, after].map(tasksIn);
  const lineOf = ({ firstChild }: ProseMirrorNode) => known(firstChild, "a checkbox's line");
  return (
    had.length === has.length &&
    had.every((one, i) => one.attrs.taskId === has[i].attrs.taskId && lineOf(one).eq(lineOf(has[i])))
  );
}

/** The checkboxes in the document that have a 태스크. */
function tasksIn(doc: ProseMirrorNode): ProseMirrorNode[] {
  const found: ProseMirrorNode[] = [];
  doc.descendants((node) => {
    if (isTask(node) && node.attrs.taskId !== null) {
      found.push(node);
    }
  });
  return found;
}

const targetKey = new PluginKey<BlockRange | null>("blockTarget");

export const BlockMenu = Extension.create<unknown, BlockMenuStorage>({
  name: "blockMenu",

  addStorage() {
    return { onOpen: noop, onConvert: noop, makeTask: () => null, onTrash: noop };
  },

  addKeyboardShortcuts() {
    const move = (direction: "up" | "down") => () => {
      const { view, state } = this.editor;
      if (!view.composing) {
        moveBlocks(this.editor, pickedRows(state), direction);
      }
      return true;
    };
    return {
      ...keymapFor("moveUp", move("up")),
      ...keymapFor("moveDown", move("down")),
      ...keymapFor("blockMenu", () => {
        if (this.editor.isEditable && !this.editor.view.composing) {
          this.storage.onOpen();
        }
        return true;
      }),
    };
  },

  onTransaction({ transaction }) {
    for (const step of transaction.steps) {
      // One is made before it is put in, so only undone and done again does it come back.
      if (step instanceof TrashStep && (step.to || isHistoryTransaction(transaction))) {
        this.storage.onTrash(step.task, step.to);
      }
    }
  },

  addProseMirrorPlugins() {
    const { editor } = this;
    const isNewPress = newPresses();
    return [
      new Plugin<BlockRange | null>({
        key: targetKey,
        state: {
          init: () => null,
          apply(tr, prev) {
            const next: BlockRange | null | undefined = tr.getMeta(targetKey);
            if (next !== undefined) {
              return next;
            }
            return prev && tr.docChanged ? carried(prev, tr) : prev;
          },
        },
        props: {
          handleDOMEvents: {
            // Not a keymap, which ProseMirror asks nothing of while a syllable is being composed.
            keydown: (view, event) => {
              const kind = BLOCK_KINDS.find((each) => isPressed(event, each));
              if (!kind) {
                return false;
              }
              event.preventDefault();
              const isComposed = isComposing(event) || view.composing;
              if (!isNewPress(event, isComposed)) {
                return true;
              }
              whenComposed(editor, isComposed, () => toggleKind(editor, kind));
              return true;
            },
          },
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
  if (mapping.mapResult(from + 1, -1).deletedAcross || mapping.mapResult(to - 1, 1).deletedAcross) {
    return null;
  }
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
  if (editor.isDestroyed || targetKey.getState(editor.state) === range) {
    return;
  }
  editor.view.dispatch(editor.state.tr.setMeta(targetKey, range).setMeta("addToHistory", false));
}

/** The blocks marked, as they are now, or null when they are gone. */
export function targetRows(state: EditorState): Row[] | null {
  const range = targetKey.getState(state);
  if (!range) {
    return null;
  }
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
    if (!range) {
      return false;
    }
    // What was picked in them stays picked.
    const isWithin = Math.min(anchor, head) >= from && Math.max(anchor, head) <= to;
    const shift = range.from - from;
    if (isWithin && range.to - range.from === to - from) {
      tr.setSelection(TextSelection.between(tr.doc.resolve(anchor + shift), tr.doc.resolve(head + shift)));
    } else {
      putCursor(tr, range.from);
    }
    return true;
  });

/** How much is written from `from` to `pos`, a line's end counting as one. It stays the same when the blocks change kind. */
function writtenBefore(doc: ProseMirrorNode, from: number, pos: number): number {
  let count = 0;
  if (pos > from) {
    doc.nodesBetween(from, pos, (node, at) => {
      if (!node.isTextblock) {
        return true;
      }
      const { size } = node.content;
      count += pos > at + 1 + size ? size + 1 : Math.max(0, pos - at - 1);
      return false;
    });
  }
  return count;
}

/** The place in `range` that has `count` written before it, or the end of its last line. */
function placeAfter(doc: ProseMirrorNode, { from, to }: BlockRange, count: number): number {
  let place = from;
  let left = count;
  doc.nodesBetween(from, to, (node, at) => {
    if (!node.isTextblock) {
      return true;
    }
    if (left >= 0) {
      place = at + 1 + Math.min(left, node.content.size);
    }
    left -= node.content.size + 1;
    return false;
  });
  return place;
}

/** Turns the rows into `kind`, with the cursor, or what was picked, where it was in the text. */
function convertKeepingPlace(tr: Transaction, rows: readonly Row[], kind: BlockKind): BlockRange {
  const { from, to, anchor, head } = tr.selection;
  const offset = head - lineStart(tr.doc, rows[0].pos);
  const isPicked = from < rows[0].pos + rows[0].node.nodeSize && to > lastOf(rows).pos;
  const picked = [anchor, head].map((pos) => writtenBefore(tr.doc, rows[0].pos, pos));
  const range = convertRows(tr, rows, kind);
  // What was picked over several lines stays picked, for the next change to be to them all as well.
  if (rows.length > 1 && isPicked) {
    const [$anchor, $head] = picked.map((count) => tr.doc.resolve(placeAfter(tr.doc, range, count)));
    tr.setSelection(TextSelection.between($anchor, $head));
  } else {
    putCursor(tr, range.from, offset);
  }
  return range;
}

/** @param lost  The 태스크 of the checkboxes among the rows that become something else. */
export const convertBlocks = (editor: Editor, rows: readonly Row[], kind: BlockKind, lost: readonly TrashedTask[]): boolean =>
  edit(editor, (tr, makeTasks) => {
    const range = convertKeepingPlace(tr, rows, kind);
    for (const task of lost) {
      tr.step(new TrashStep(task, true));
    }
    makeTasks(range);
    return true;
  });

/** Turns the row whose line holds the `slash` into `kind`, without it. Such a line is no 태스크's title, so none is lost. */
const convertWithoutSlash = (editor: Editor, { pos }: Row, kind: BlockKind, slash: Range): boolean =>
  edit(editor, (tr, makeTasks) => {
    tr.delete(slash.from, slash.to);
    makeTasks(convertKeepingPlace(tr, [{ pos, node: known(tr.doc.nodeAt(pos), "the row") }], kind));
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

/** Puts blocks in right beside a row, the cursor at the end of the first one's line. */
const insertBeside = (editor: Editor, row: Row, side: "above" | "below", blocks: readonly ProseMirrorNode[]): boolean =>
  edit(editor, (tr) => {
    const gap = side === "above" ? gapBefore(tr.doc, row) : gapAfter(tr.doc, row);
    putCursor(tr, insertAt(tr, gap, blocks).from);
    return true;
  });

export const insertBelow = (editor: Editor, rows: readonly Row[], blocks: readonly ProseMirrorNode[]): boolean =>
  insertBeside(editor, lastOf(rows), "below", blocks);

/** Whether a block may be put beside the row: it is in no checkbox that takes no change. */
export const canAddBlock = (state: EditorState, row: Row): boolean => !isInFrozen(state, row.pos);

/**
 * Opens the slash menu for a new block: on the row's own line when that is
 * empty and `side` is "below", or else on a new line of text beside the row.
 */
export function addBlock(editor: Editor, row: Row, side: "above" | "below"): void {
  if (!(editor.isEditable && canAddBlock(editor.state, row))) {
    return;
  }
  const { doc, tr } = editor.state;
  const line = side === "below" ? emptyLine(editor.state, row) : null;
  if (line !== null) {
    editor.view.dispatch(tr.setSelection(TextSelection.create(doc, line)));
  } else if (!insertBeside(editor, row, side, [editor.schema.nodes.paragraph.create()])) {
    return;
  }
  editor.view.focus();
  openSlashMenu(editor);
}

/** Where the cursor goes in a row whose own line is empty and may have the slash menu, or null. */
function emptyLine(state: EditorState, { pos, node }: Row): number | null {
  const hasOneLine = node.isTextblock || isItem(node) || (node.type.name === "blockquote" && node.childCount === 1);
  const at = lineStart(state.doc, pos);
  return hasOneLine && slashAllowed(state, { from: at, to: at }) ? at : null;
}

/**
 * Carries out one edit, which undo takes back by itself. Nothing is made or
 * thrown away for an edit the editor does not take.
 */
function edit(editor: Editor, change: (tr: Transaction, makeTasks: (range: BlockRange) => void) => boolean): boolean {
  if (!editor.isEditable || editor.isDestroyed) {
    return false;
  }
  const { state, view } = editor;
  const tr = closeHistory(state.tr);
  let made: BlockRange | null = null;
  const isChanged = change(tr, (range) => {
    made = range;
  });
  if (!isChanged) {
    return false;
  }
  if (state.applyTransaction(tr).transactions.length === 0) {
    return false;
  }
  if (made) {
    makeTasksIn(tr, made, editor.storage.blockMenu.makeTask);
  }
  view.dispatch(tr.scrollIntoView());
  // What is typed next is undone on its own.
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

/** Gives each new checkbox in the range its 태스크 in the transaction itself, so that undo and redo know which it is. */
function makeTasksIn(tr: Transaction, { from, to }: BlockRange, make: BlockMenuStorage["makeTask"]): void {
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!isTask(node) || node.attrs.taskId !== null || pos < from) {
      return;
    }
    const task = make(tr.doc, pos);
    if (!task) {
      return;
    }
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, taskId: task._id, filled: true, waits: false });
    tr.step(new TrashStep(task, false));
  });
}
