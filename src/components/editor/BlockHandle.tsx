/**
 * The handle left of a block, and the menu it opens (zk-note#44, DESIGN.md
 * 「블록 손잡이」, 「블록 메뉴」). The 노트 and the 태스크 상세 share it. The
 * handle is no part of the document: it stands over the editor, by the block
 * the mouse is at. ⌘/ opens the same menu for the block the cursor is in.
 *
 * The + beside the handle opens the slash menu for a new block (zk-note#208).
 *
 * With several blocks picked, the handle of any of them is for all. Dragged,
 * it moves them. A finger has a bar instead (BlockBar.tsx).
 */

import { useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import {
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  actionsFor,
  addBlock,
  canMoveTo,
  deleteBlocks,
  duplicateBlocks,
  follow,
  insertBelow,
  moveBlocks,
  pickedRows,
  setTarget,
  targetRows,
  taskRows,
  tasksLost,
  whenComposed,
} from "~/lib/editor/block-menu.ts";
import { besideRow, handleRect, rowAtPoint } from "~/lib/editor/block-place.ts";
import { blocksOf, gapNext, isTask, lastOf, type Row, rangeOf } from "~/lib/editor/blocks.ts";
import { readBlocks, writeBlocks } from "~/lib/editor/clipboard.ts";
import { BLOCK_KINDS, type BlockKind, KIND_NAME } from "~/lib/editor/kinds.ts";
import { openSlashMenu } from "~/lib/editor/slash-menu.ts";
import { ariaShortcut, keysLabel, shortcutLabel } from "~/lib/shortcuts.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { Icon } from "../layout/icons.tsx";
import { scrollerOf } from "../layout/scroller.ts";
import { BUTTON, FOCUS_RING } from "../layout/ui.ts";
import { useMediaQuery } from "../layout/use-media-query.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
} from "../ui/dropdown-menu.tsx";
import { ShortcutHint } from "../ui/shortcut-hint.tsx";
import { BlockBar } from "./BlockBar.tsx";
import { KIND_LOOK } from "./block-kinds.ts";
import { closeMenu } from "./close-menu.ts";
import { useBlockDrag } from "./use-block-drag.ts";
import { type EditorSubject, useConvert, useLoseLock } from "./use-convert.tsx";

export function BlockHandle({ editor, shows }: { editor: Editor; shows: EditorSubject }): ReactElement {
  const beside = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const isTouch = useMediaQuery("(pointer: coarse)");
  const [isOpen, setIsOpen] = useState(false);
  const { convert, dialog } = useConvert(editor, shows);
  const [notice, setNotice] = useState<Notice | null>(null);
  const drag = useBlockDrag(editor);
  const { isDragging, line } = drag;
  const hovered = useHoveredRow(editor, !(isTouch || isOpen || isDragging));

  const open = useCallback(
    (rows: readonly Row[]) => {
      if (rows.length === 0 || !editor.isEditable || isDragging) {
        return;
      }
      setTarget(editor, rangeOf(rows));
      setIsOpen(true);
    },
    [editor, isDragging],
  );
  const close = useCallback(() => {
    setIsOpen(false);
    if (editor.isDestroyed) {
      return;
    }
    setTarget(editor, null);
    editor.view.focus();
  }, [editor]);

  useEffect(() => {
    editor.storage.blockMenu.onOpen = () => open(pickedRows(editor.state));
  }, [editor, open]);
  useEffect(() => {
    editor.storage.blockMenu.onConvert = convert;
  });
  const openRows = useTargetRows(editor, isOpen, close);

  const row = (isDragging ? targetRows(editor.state) : openRows)?.[0] ?? hovered;
  // Put in place as the browser has just laid the line out, which may have moved since the last time.
  useLayoutEffect(() => {
    if (!(beside.current && plus.current && row)) {
      return;
    }
    const edge = (scrollerOf(editor.view.dom)?.getBoundingClientRect().left ?? 0) + 1;
    const place = besideRow(editor.view, row, edge);
    const origin = beside.current.offsetParent?.getBoundingClientRect();
    beside.current.hidden = !place;
    if (!(place && origin)) {
      return;
    }
    // Where it is not there, the menu has what it does.
    plus.current.hidden = !place.hasPlus;
    const { style } = beside.current;
    style.translate = `${place.left - origin.left}px ${place.top - origin.top}px`;
    style.setProperty("--width", `${place.width}px`);
    style.height = `${place.height}px`;
  });

  return (
    <>
      {row ? (
        <div ref={beside} className="absolute top-0 left-0 z-10 flex">
          <button
            ref={plus}
            type="button"
            // The keyboard has the block menu for it.
            tabIndex={-1}
            aria-label="블록 넣기"
            title={`누르면 아래에 블록 넣기, ${keysLabel("Alt")} 과 함께 누르면 위에`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => addBeside(editor, row, event)}
            className={BESIDE}
          >
            <Icon name="plus" size={14} />
          </button>
          <button
            type="button"
            // The keyboard has ⌘/ for it.
            tabIndex={-1}
            aria-label="블록 메뉴"
            aria-haspopup="menu"
            aria-expanded={isOpen}
            title={`블록 메뉴 (${shortcutLabel("blockMenu")})`}
            // The editor keeps the keyboard and what is picked in it. Letters being composed are put in first.
            onMouseDown={(event) => {
              event.preventDefault();
              if (editor.view.composing) {
                editor.view.dom.blur();
              }
            }}
            onPointerDown={(event) => drag.onPointerDown(event, rowsFor(editor, row))}
            onClick={() => drag.isDrop() || open(rowsFor(editor, row))}
            className={`${BESIDE} cursor-grab active:cursor-grabbing aria-expanded:bg-hover aria-expanded:text-foreground`}
          >
            <Icon name="grip" size={14} />
          </button>
        </div>
      ) : null}
      {line
        ? createPortal(
            <div
              data-slot="drop-line"
              style={{ left: line.left, top: line.top, width: line.width, height: line.height }}
              className="pointer-events-none fixed z-40 rounded-full bg-accent"
            />,
            document.body,
          )
        : null}
      {isTouch && <BlockBar editor={editor} />}
      {openRows && (
        <DropdownMenu open={true} onOpenChange={(opens, details) => opens || closeMenu(editor, details, close)}>
          <DropdownMenuContent
            anchor={{
              getBoundingClientRect: () => handleRect(editor.view, openRows[0]) ?? new DOMRect(),
              contextElement: editor.view.dom,
            }}
            finalFocus={false}
            aria-label="블록 메뉴"
            className="w-[232px]"
          >
            <Items editor={editor} rows={openRows} onConvert={convert} onNotice={setNotice} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {dialog}
      <NoticeDialog
        notice={notice}
        onClose={() => {
          setNotice(null);
          if (!editor.isDestroyed) {
            editor.view.focus();
          }
        }}
      />
    </>
  );
}

function Items({
  editor,
  rows,
  onConvert,
  onNotice,
}: {
  editor: Editor;
  rows: readonly Row[];
  onConvert: (rows: readonly Row[], into: BlockKind) => void;
  onNotice: (notice: Notice) => void;
}): ReactElement {
  const navigate = useNavigate();
  const { state } = editor;
  const { kind, kinds, canEdit, canDuplicate } = actionsFor(state, rows);
  const tasks = taskRows(rows);
  const checkbox = rows.length === 1 && isTask(rows[0].node) ? rows[0].node : null;
  // Null for a moment after its title is written. The item is there from the start all the same: put in later, it would
  // push the others from under the mouse.
  const taskId = checkbox?.attrs.taskId as Id<"tasks"> | null | undefined;
  const loseLock = useLoseLock(tasks.map(({ node }) => node.attrs.taskId as string));
  const canMove = (direction: "up" | "down") => canMoveTo(state, rows, gapNext(state.doc, rows, direction));

  /** Whether it is on the clipboard now. */
  const copy = () =>
    writeBlocks(editor, blocksOf(state.doc, rows)).then(
      () => true,
      () => {
        onNotice("copy");
        return false;
      },
    );
  const cut = async () => {
    const followed = follow(editor, rows);
    const isCopied = await copy();
    followed.stop();
    const still = followed.rows();
    if (isCopied && still) {
      deleteBlocks(editor, still);
    }
  };

  return (
    <>
      {checkbox ? (
        <>
          <DropdownMenuItem
            disabled={!taskId}
            onClick={() => taskId && void navigate({ to: "/tasks/$taskId", params: { taskId } })}
          >
            <Icon name="arrowUpRight" className="text-muted" />
            태스크 열기
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      {kinds.size > 0 && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Icon name="convert" className="text-muted" />
            전환
          </DropdownMenuSubTrigger>
          <DropdownMenuContent side="inline-end" sideOffset={2} className="min-w-[192px]">
            <DropdownMenuRadioGroup value={kind}>
              {BLOCK_KINDS.filter((option) => kinds.has(option)).map((option) => (
                <DropdownMenuRadioItem
                  key={option}
                  value={option}
                  aria-keyshortcuts={ariaShortcut(option)}
                  onClick={() => option !== kind && onConvert(rows, option)}
                  {...(tasksLost(rows, option).length > 0 && loseLock)}
                >
                  <Icon name={KIND_LOOK[option].icon} className="text-muted" />
                  {KIND_NAME[option]}
                  <ShortcutHint id={option} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuItem onClick={() => void copy()}>
        <Icon name="copy" className="text-muted" />
        복사
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!canEdit} onClick={() => void cut()}>
        <Icon name="scissors" className="text-muted" />
        잘라내기
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!canEdit} onClick={() => addBlock(editor, lastOf(rows), "below")}>
        <Icon name="plus" className="text-muted" />
        블록 넣기
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!canEdit}
        onClick={() => void pasteBelow(editor, rows).then((notice) => notice && onNotice(notice))}
      >
        <Icon name="clipboard" className="text-muted" />
        아래에 붙여넣기
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!canDuplicate} onClick={() => duplicateBlocks(editor, rows)}>
        <Icon name="copyPlus" className="text-muted" />
        복제
        {tasks.length > 0 && <Hint>새 태스크로</Hint>}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        aria-keyshortcuts={ariaShortcut("moveUp")}
        disabled={!canMove("up")}
        onClick={() => moveBlocks(editor, rows, "up")}
      >
        <Icon name="arrowUp" className="text-muted" />
        위로 옮기기
        <ShortcutHint id="moveUp" />
      </DropdownMenuItem>
      <DropdownMenuItem
        aria-keyshortcuts={ariaShortcut("moveDown")}
        disabled={!canMove("down")}
        onClick={() => moveBlocks(editor, rows, "down")}
      >
        <Icon name="arrowDown" className="text-muted" />
        아래로 옮기기
        <ShortcutHint id="moveDown" />
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!canEdit} onClick={() => deleteBlocks(editor, rows)} className="text-danger">
        <Icon name="trash" />
        삭제
        {tasks.length > 0 && <Hint>태스크는 목록에 남음</Hint>}
      </DropdownMenuItem>
    </>
  );
}

const Hint = ({ children }: { children: string }) => <span className="ml-auto text-[12px] text-subtle">{children}</span>;

const BESIDE = `flex w-(--width) items-center justify-center rounded-sm text-subtle hover:bg-hover hover:text-foreground ${FOCUS_RING}`;

function addBeside(editor: Editor, row: Row, { altKey, detail }: ReactMouseEvent): void {
  // The second press of a double click, which closed the menu the first one opened.
  if (detail > 1) {
    openSlashMenu(editor);
    return;
  }
  // The row moves as the syllable goes in.
  const followed = follow(editor, [row]);
  whenComposed(editor, editor.view.composing, () => {
    const [still] = followed.rows() ?? [];
    followed.stop();
    if (still) {
      addBlock(editor, still, altKey ? "above" : "below");
    }
  });
}

/** The blocks a handle is for: all that are picked when its own is one of them. */
function rowsFor(editor: Editor, row: Row): Row[] {
  const picked = editor.isFocused && !editor.state.selection.empty ? pickedRows(editor.state) : [];
  return picked.some(({ pos }) => pos === row.pos) ? picked : [row];
}

/** What went wrong with the clipboard. */
type Notice = "copy" | "paste" | "empty";

/** Where the browser keeps the clipboard to itself, ⌘V still works, so the cursor is put where that is to go. */
async function pasteBelow(editor: Editor, rows: readonly Row[]): Promise<Notice | null> {
  // The browser may ask the 사용자 first, and the blocks move meanwhile.
  const followed = follow(editor, rows);
  const read = await readBlocks(editor).catch(() => null);
  followed.stop();
  const still = followed.rows();
  if (!still) {
    return null;
  }
  const insertLine = () => insertBelow(editor, still, [editor.schema.nodes.paragraph.create()]);
  if (!read) {
    return insertLine() ? "paste" : null;
  }
  const { blocks, files } = read;
  if (blocks.length > 0) {
    insertBelow(editor, still, blocks);
  } else if (files.length > 0 && editor.can().uploadFiles(files)) {
    if (insertLine()) {
      editor.commands.uploadFiles(files);
    }
  } else {
    return "empty";
  }
  return null;
}

const PASTE_KEYS = keysLabel("Mod-v");
const NOTICES: Record<Notice, { title: string; text: string }> = {
  copy: {
    title: "복사하지 못했습니다",
    text: "브라우저가 클립보드에 쓰지 못하게 했습니다. 바뀐 것은 없습니다. 글을 골라 직접 복사해 주세요.",
  },
  paste: {
    title: "클립보드를 읽지 못했습니다",
    text: `브라우저가 막았습니다. 블록 아래 빈 줄에 커서를 두었으니, 창을 닫고 ${PASTE_KEYS} 로 붙여 넣어 주세요.`,
  },
  empty: { title: "붙여 넣을 것이 없습니다", text: "클립보드가 비어 있거나 노트에 넣을 수 없는 것이 들어 있습니다." },
};

function NoticeDialog({ notice, onClose }: { notice: Notice | null; onClose: () => void }): ReactElement {
  return (
    <AlertDialog open={notice !== null} onOpenChange={(open) => open || onClose()}>
      <AlertDialogContent finalFocus={false}>
        {notice ? (
          <>
            <AlertDialogTitle>{NOTICES[notice].title}</AlertDialogTitle>
            <AlertDialogDescription>{NOTICES[notice].text}</AlertDialogDescription>
            <div className="mt-[20px] flex justify-end">
              <AlertDialogClose className={BUTTON}>닫기</AlertDialogClose>
            </div>
          </>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The blocks the open menu is for, as they are after each change. Tells when they are gone. */
function useTargetRows(editor: Editor, isOpen: boolean, onGone: () => void): Row[] | null {
  const [, redraw] = useState(0);
  // Done listening before anything that opens in its place takes focus: the editor's blur is a transaction too.
  useLayoutEffect(() => {
    if (!isOpen) {
      return;
    }
    const look = () => (targetRows(editor.state) && editor.isEditable ? redraw((count) => count + 1) : onGone());
    editor.on("transaction", look);
    return () => void editor.off("transaction", look);
  }, [editor, isOpen, onGone]);
  return isOpen ? targetRows(editor.state) : null;
}

/** The block the mouse is at, until something is typed. */
function useHoveredRow(editor: Editor, isOn: boolean): Row | null {
  const [row, setRow] = useState<Row | null>(null);
  useEffect(() => {
    if (!isOn) {
      return setRow(null);
    }
    const { dom } = editor.view;
    let mouse: { x: number; y: number } | null = null;
    const look = () => {
      const next = mouse && editor.isEditable ? rowAtPoint(editor.view, mouse) : null;
      setRow((before) => (before?.pos === next?.pos && before?.node === next?.node ? before : next));
    };
    const onMouseMove = (event: MouseEvent) => {
      // Not while text is being picked, nor over a menu or a window.
      if (event.buttons !== 0) {
        return;
      }
      const isOver = event.target instanceof Node && scrollerOf(editor.view.dom)?.contains(event.target);
      mouse = isOver ? { x: event.clientX, y: event.clientY } : null;
      look();
    };
    const forget = (event: Event) => {
      // Alt is held to press the + with, and types nothing by itself.
      if (event instanceof KeyboardEvent && event.key === "Alt") {
        return;
      }
      mouse = null;
      look();
    };
    editor.on("transaction", look);
    dom.addEventListener("keydown", forget);
    dom.addEventListener("beforeinput", forget);
    document.addEventListener("mousemove", onMouseMove);
    return () => {
      editor.off("transaction", look);
      dom.removeEventListener("keydown", forget);
      dom.removeEventListener("beforeinput", forget);
      document.removeEventListener("mousemove", onMouseMove);
    };
  }, [editor, isOn]);
  return row;
}
