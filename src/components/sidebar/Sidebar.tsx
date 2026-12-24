/**
 * 폴더 트리 사이드바 (issue #7).
 *
 * One subscription (`tree.get`) feeds the whole tree; every change goes
 * through a mutation and comes back through that subscription, so there is no
 * local copy of the tree to keep in step.
 *
 * Moving has two routes to the same mutations: drag-and-drop, and an "이동"
 * picker on each row. The picker is not a fallback for tests — it is the path
 * that works without a pointer, and the one that works in the desktop webview
 * if the OS file-drop handler ever swallows HTML drag events.
 *
 * It is a plain list, not a `role="tree"`: a tree promises one stop for Tab
 * and arrows between its rows, and these rows hold links and buttons of
 * their own.
 *
 * 노트 body, editor and saving are the 노트 화면's business (issue #6); the
 * sidebar only creates a 노트, names it, files it, saves it as `.md`, moves
 * it to the 휴지통, and navigates to it.
 */
import { useEffect, useRef, useState, type DragEvent, type ReactElement, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { cn } from "cn";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  buildTree,
  canMoveFolder,
  moveTargets,
  pathTo,
  type FolderNode,
  type Tree,
  type TreeFolder,
  type TreeNote,
} from "./tree";
import { Icon, type IconName } from "~/components/layout/icons";
import { SaidAs } from "~/components/layout/SaidAs";
import { COUNT, FOCUS_RING, ICON_BUTTON_SM, ROW, ROW_MENU_TRIGGER, ROW_SELECTED } from "~/components/layout/ui";
import { NoteExportNotice } from "~/components/editor/NoteExportNotice";
import { useDrafts } from "~/components/drafts/DraftsProvider";
import { useIdToOpen, useNewIds } from "~/components/drafts/new-ids";
import { useNoteExport } from "~/components/editor/use-note-export";
import { NEW_NOTE_TITLE } from "~/lib/note-title";
import { EditLock, useEditLock, useOutboxLock } from "~/lib/connection";
import type { Place } from "~/lib/drafts/edits";
import { useQuery, useQueryResult } from "~/lib/query-cache";
import { Loading } from "~/components/layout/loading";
import { useNoteTrash } from "~/components/notes/trash";
import { TrashNoteItem } from "~/components/notes/TrashNoteItem";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { SidebarRowsShape } from "./SidebarRowsShape";
import { SectionHeader } from "./SectionHeader";

export { NEW_NOTE_TITLE };
export const NEW_FOLDER_NAME = "새 폴더";

/** A 노트 goes by its `keyOf`, which is the same before and after the server has made it. */
type Item = { kind: "folder"; id: Id<"folders"> } | { kind: "note"; id: string };

const DRAG_TYPE = "application/x-zk-tree-item";

/** Finds the link or button that names the row of an item. */
const rowKey = ({ kind, id }: Item) => `${kind}:${id}`;

const sameItem = (a: Item | null, b: Item) => a !== null && a.kind === b.kind && a.id === b.id;

export function Sidebar(): ReactElement {
  const { value: data, isFromDevice } = useQueryResult(api.tree.get);
  const createFolder = useMutation(api.folders.create);
  const renameFolder = useMutation(api.folders.rename);
  const moveFolder = useMutation(api.folders.move);
  const removeFolder = useMutation(api.folders.remove);
  const { outbox } = useDrafts();
  const { trash } = useNoteTrash();
  const { idOf, keyOf } = useNewIds();
  const idToOpen = useIdToOpen();
  const trashed = useQuery(api.notes.trashed, {});
  const noteExport = useNoteExport();
  const navigate = useNavigate();
  const { noteId: activeNoteId } = useParams({ strict: false }) as {
    noteId?: string;
  };

  const [editing, setEditing] = useState<Item | null>(null);
  const [moving, setMoving] = useState<Item | null>(null);
  const [toFocus, setToFocus] = useState<Item | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [deleting, setDeleting] = useState<Id<"folders"> | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (toFocus === null) return;
    setToFocus(null);
    // The picker took the focus with it, to the page or the drawer around the list, unless the 사용자 has gone elsewhere since.
    if (!document.activeElement?.contains(listRef.current)) return;
    listRef.current?.querySelector<HTMLElement>(`[data-row="${rowKey(toFocus)}"]`)?.focus();
  }, [toFocus]);

  /** Run a mutation, surfacing a refusal instead of an unhandled rejection. */
  const run = async <T,>(work: Promise<T>): Promise<T | undefined> => {
    setError(null);
    try {
      return await work;
    } catch {
      setError("작업을 완료하지 못했습니다.");
      return undefined;
    }
  };

  /** Opens a 폴더 and those it is in, so that what it holds is on screen. */
  const expand = (id: Id<"folders"> | undefined) => {
    if (id === undefined) return;
    setCollapsed((prev) => {
      const next = new Set(prev);
      for (const folderId of pathTo(data?.folders ?? [], id)) next.delete(folderId);
      return next;
    });
  };

  const toggle = (id: Id<"folders">) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const noteOf = (key: string) => data?.notes.find(({ _id }) => keyOf(_id) === key);
  const placeOf = (id: Id<"folders"> | undefined): Place => {
    const folder = data?.folders.find(({ _id }) => _id === id);
    return folder ? { id: folder._id, name: folder.name } : null;
  };

  const onNewNote = async (folderId?: Id<"folders">) => {
    const madeId = outbox.makeNote(NEW_NOTE_TITLE, folderId ?? null);
    expand(folderId);
    const noteId = await idToOpen(madeId);
    await navigate({ to: "/notes/$noteId", params: { noteId }, state: { isNewNote: true } });
  };

  const onNewFolder = async (parentId?: Id<"folders">) => {
    const id = await run(createFolder({ name: NEW_FOLDER_NAME, parentId }));
    if (id === undefined) return;
    expand(parentId);
    setEditing({ kind: "folder", id });
  };

  const onRename = async (item: Item, value: string) => {
    setEditing(null);
    const name = value.trim();
    if (name === "") return;
    if (item.kind === "folder") return void (await run(renameFolder({ folderId: item.id, name })));
    const note = noteOf(item.id);
    if (note) outbox.changeTitle(note._id, note.title, name);
  };

  const onMove = async (item: Item, target: Id<"folders"> | undefined) => {
    setMoving(null);
    if (item.kind === "folder") {
      const done = await run(moveFolder({ folderId: item.id, parentId: target }));
      if (done !== undefined) expand(target);
      return;
    }
    const note = noteOf(item.id);
    if (!note) return;
    outbox.moveNote(note._id, note.title, placeOf(note.folderId), placeOf(target));
    expand(target);
  };

  const onPick = async (item: Item, target: Id<"folders"> | undefined) => {
    await onMove(item, target);
    setToFocus(item);
  };

  const onCancelMove = (item: Item) => {
    setMoving(null);
    setToFocus(item);
  };

  const onRemove = async (id: Id<"folders">) => {
    setDeleting(null);
    await run(removeFolder({ folderId: id }));
  };

  const onExport = (noteId: Id<"notes">) => void noteExport.run((source) => source.note(noteId));

  const onTrash = ({ _id, title, folderId }: TreeNote) => trash({ _id, title, folderId, isDailyNote: false });

  if (data === undefined) {
    return (
      <nav aria-label="폴더 트리" className="h-full overflow-hidden px-[8px] pt-[8px] pointer-coarse:h-auto">
        <SectionHeader title="노트" />
        <Loading className="px-[8px] py-[4px] text-subtle">
          <SidebarRowsShape count={8} />
        </Loading>
      </nav>
    );
  }

  const tree = buildTree(data.folders, data.notes);

  const ctx: RowContext = {
    tree,
    folders: data.folders,
    activeNoteId: activeNoteId && idOf(activeNoteId),
    keyOf,
    editing,
    moving,
    deleting,
    collapsed,
    exporting: noteExport.state.kind === "exporting",
    setEditing,
    setMoving,
    setDeleting,
    toggle,
    onNewNote,
    onNewFolder,
    onRename,
    onMove,
    onPick,
    onCancelMove,
    onRemove,
    onExport,
    onTrash,
  };

  return (
    <EditLock on={isFromDevice}>
      <nav aria-label="폴더 트리" className="flex h-full flex-col px-[8px] pt-[8px] pointer-coarse:h-auto">
        <SectionHeader title="노트">
          <IconButton label="새 폴더" icon="folderPlus" onClick={() => void onNewFolder()} />
          <IconButton label="새 노트" icon="plus" onClick={() => void onNewNote()} isKept />
        </SectionHeader>
        {error !== null && (
          <p role="alert" className="px-[8px] pb-[8px] text-[13px] text-danger">
            {error}
          </p>
        )}
        <NoteExportNotice state={noteExport.state} className="px-[8px] pb-[8px] text-[13px]" />
        <DropZone
          target={undefined}
          folders={data.folders}
          onMove={onMove}
          className="min-h-0 flex-1 overflow-auto pb-[16px]"
        >
          <ul ref={listRef} aria-label="노트와 폴더">
            <Level ctx={ctx} folders={tree.folders} notes={tree.notes} depth={0} />
          </ul>
          {tree.folders.length === 0 && tree.notes.length === 0 && (
            <p className="px-[8px] py-[4px] text-subtle">아직 노트가 없습니다.</p>
          )}
        </DropZone>
        <Link to="/notes/trash" className={`${ROW} my-[8px] shrink-0`} activeProps={{ className: ROW_SELECTED }}>
          <Icon name="trash" className="text-subtle" />
          <span className="min-w-0 flex-1 truncate">휴지통</span>
          {trashed !== undefined && trashed.length > 0 && (
            <SaidAs className={COUNT} label={`휴지통의 노트 ${trashed.length}개`}>
              {trashed.length}
            </SaidAs>
          )}
        </Link>
      </nav>
    </EditLock>
  );
}

type RowContext = {
  tree: Tree;
  folders: TreeFolder[];
  activeNoteId: string | undefined;
  keyOf: (id: string) => string;
  editing: Item | null;
  moving: Item | null;
  deleting: Id<"folders"> | null;
  collapsed: ReadonlySet<string>;
  exporting: boolean;
  setEditing: (item: Item | null) => void;
  setMoving: (item: Item | null) => void;
  setDeleting: (id: Id<"folders"> | null) => void;
  toggle: (id: Id<"folders">) => void;
  onNewNote: (folderId?: Id<"folders">) => Promise<void>;
  onNewFolder: (parentId?: Id<"folders">) => Promise<void>;
  onRename: (item: Item, value: string) => Promise<void>;
  onMove: (item: Item, target: Id<"folders"> | undefined) => Promise<void>;
  /** Moves what the picker was open for, which leaves the focus on it. */
  onPick: (item: Item, target: Id<"folders"> | undefined) => Promise<void>;
  onCancelMove: (item: Item) => void;
  onRemove: (id: Id<"folders">) => Promise<void>;
  onExport: (id: Id<"notes">) => void;
  onTrash: (note: TreeNote) => void;
};

function Level({
  ctx,
  folders,
  notes,
  depth,
}: {
  ctx: RowContext;
  folders: FolderNode[];
  notes: TreeNote[];
  depth: number;
}): ReactElement {
  return (
    <>
      {folders.map((node) => (
        <FolderRow key={node.folder._id} ctx={ctx} node={node} depth={depth} />
      ))}
      {notes.map((note) => (
        <NoteRow key={ctx.keyOf(note._id)} ctx={ctx} note={note} depth={depth} />
      ))}
    </>
  );
}

function FolderRow({ ctx, node, depth }: { ctx: RowContext; node: FolderNode; depth: number }): ReactElement {
  const { folder } = node;
  const item: Item = { kind: "folder", id: folder._id };
  const open = !ctx.collapsed.has(folder._id);
  const lock = useEditLock();
  const noteLock = useOutboxLock();
  const actions: { name: string; label: string; icon: IconName; run: () => void; isKept?: boolean }[] = [
    {
      name: "새 노트",
      label: `${folder.name}에 새 노트`,
      icon: "plus",
      run: () => void ctx.onNewNote(folder._id),
      isKept: true,
    },
    { name: "새 폴더", label: `${folder.name}에 새 폴더`, icon: "folderPlus", run: () => void ctx.onNewFolder(folder._id) },
    { name: "이름 변경", label: `${folder.name} 이름 변경`, icon: "pencil", run: () => ctx.setEditing(item) },
    { name: "이동", label: `${folder.name} 이동`, icon: "move", run: () => ctx.setMoving(item) },
    { name: "삭제", label: `${folder.name} 삭제`, icon: "trash", run: () => ctx.setDeleting(folder._id) },
  ];

  return (
    <li>
      <DropZone target={folder._id} folders={ctx.folders} onMove={ctx.onMove}>
        <Row depth={depth} item={item}>
          {sameItem(ctx.editing, item) ? (
            <>
              <Icon name={open ? "chevronDown" : "chevronRight"} size={14} className="text-subtle" />
              <RenameInput
                initial={folder.name}
                onDone={(value) => void ctx.onRename(item, value)}
                onCancel={() => ctx.setEditing(null)}
              />
            </>
          ) : (
            <button
              type="button"
              data-row={rowKey(item)}
              aria-label={open ? folder.name : `${folder.name}, 노트 ${countNotes(node)}개`}
              aria-expanded={open}
              onClick={() => ctx.toggle(folder._id)}
              className={`flex h-full min-w-0 flex-1 items-center gap-[8px] rounded-md text-left ${FOCUS_RING}`}
            >
              <Icon name={open ? "chevronDown" : "chevronRight"} size={14} className="text-subtle" />
              <span className="min-w-0 flex-1 truncate">{folder.name}</span>
              {!open && <span className={`${COUNT} group-focus-within:hidden group-hover:hidden`}>{countNotes(node)}</span>}
            </button>
          )}
          <RowActions>
            {actions.map(({ label, icon, run, isKept }) => (
              <IconButton key={icon} label={label} icon={icon} onClick={run} isKept={isKept} />
            ))}
          </RowActions>
          {/* A finger cannot hover for the buttons, nor hit five of them in a row this narrow. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${folder.name} 메뉴`}
              className={cn(ROW_MENU_TRIGGER, "hidden pointer-coarse:inline-flex")}
            >
              <Icon name="more" size={14} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {actions.map(({ name, icon, run, isKept }) => (
                <DropdownMenuItem key={icon} onClick={run} {...(isKept ? noteLock : lock)}>
                  <Icon name={icon} size={14} className="text-muted" />
                  {name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </Row>
      </DropZone>
      {sameItem(ctx.moving, item) && <MovePicker ctx={ctx} item={item} current={folder.parentId} depth={depth} />}
      {ctx.deleting === folder._id && (
        <div
          className="flex flex-wrap items-center gap-[8px] py-[4px] text-[12px]"
          style={{ paddingLeft: indent(depth + 1) }}
        >
          <span className="text-muted">폴더만 지우고 안의 항목은 위로 옮깁니다.</span>
          <button
            type="button"
            onClick={() => void ctx.onRemove(folder._id)}
            className={`rounded-sm border border-danger px-[4px] pointer-coarse:h-[44px] pointer-coarse:px-[12px] text-danger ${FOCUS_RING}`}
          >
            삭제 확인
          </button>
          <button
            type="button"
            onClick={() => ctx.setDeleting(null)}
            className={`rounded-sm border border-border-strong px-[4px] pointer-coarse:h-[44px] pointer-coarse:px-[12px] ${FOCUS_RING}`}
          >
            취소
          </button>
        </div>
      )}
      {open && (node.folders.length > 0 || node.notes.length > 0) && (
        <ul>
          <Level ctx={ctx} folders={node.folders} notes={node.notes} depth={depth + 1} />
        </ul>
      )}
    </li>
  );
}

function NoteRow({ ctx, note, depth }: { ctx: RowContext; note: TreeNote; depth: number }): ReactElement {
  const item: Item = { kind: "note", id: ctx.keyOf(note._id) };
  const title = note.title || NEW_NOTE_TITLE;
  const active = ctx.activeNoteId === note._id;
  const lock = useOutboxLock();

  return (
    <li>
      <Row depth={depth} item={item} active={active}>
        <Icon name="file" className="text-subtle" />
        {sameItem(ctx.editing, item) ? (
          <RenameInput
            initial={note.title}
            onDone={(value) => void ctx.onRename(item, value)}
            onCancel={() => ctx.setEditing(null)}
          />
        ) : (
          <Link
            to="/notes/$noteId"
            params={{ noteId: note._id }}
            data-row={rowKey(item)}
            aria-current={active ? "page" : undefined}
            className={`min-w-0 flex-1 truncate rounded-md pointer-coarse:leading-[44px] ${FOCUS_RING}`}
          >
            {title}
          </Link>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={`${title} 메뉴`} className={ROW_MENU_TRIGGER}>
            <Icon name="more" size={14} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => ctx.setEditing(item)} {...lock}>
              <Icon name="pencil" size={14} className="text-muted" />
              이름 변경
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => ctx.setMoving(item)} {...lock}>
              <Icon name="move" size={14} className="text-muted" />
              이동
            </DropdownMenuItem>
            <DropdownMenuItem disabled={ctx.exporting} onClick={() => ctx.onExport(note._id)} {...lock}>
              <Icon name="download" size={14} className="text-muted" />
              마크다운으로 내보내기
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <TrashNoteItem onClick={() => ctx.onTrash(note)} />
          </DropdownMenuContent>
        </DropdownMenu>
      </Row>
      {sameItem(ctx.moving, item) && <MovePicker ctx={ctx} item={item} current={note.folderId} depth={depth} />}
    </li>
  );
}

/** 깊이마다 14px (DESIGN.md 「사이드바 · 폴더 트리」). */
const indent = (depth: number) => `${depth * 14 + 8}px`;

const countNotes = (node: FolderNode): number =>
  node.notes.length + node.folders.reduce((n, child) => n + countNotes(child), 0);

function Row({
  depth,
  item,
  active = false,
  children,
}: {
  depth: number;
  item: Item;
  active?: boolean;
  children: ReactNode;
}): ReactElement {
  const isFolder = item.kind === "folder";
  const folderLock = useEditLock();
  const noteLock = useOutboxLock();
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dragging is for a pointer; 「이동」 in the row's menu or buttons moves it by keyboard and touch.
    <div
      draggable={!(isFolder ? folderLock : noteLock).disabled}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
        e.dataTransfer.effectAllowed = "move";
      }}
      className={`group flex h-[28px] pointer-coarse:h-[44px] items-center gap-[8px] rounded-md pr-[8px] pointer-coarse:pr-[11px] whitespace-nowrap hover:bg-hover ${
        active ? ROW_SELECTED : ""
      }`}
      style={{ paddingLeft: indent(depth) }}
    >
      {children}
    </div>
  );
}

function RowActions({ children }: { children: ReactNode }): ReactElement {
  return (
    <span className="hidden shrink-0 gap-[2px] pointer-fine:group-focus-within:flex pointer-fine:group-hover:flex">
      {children}
    </span>
  );
}

function IconButton({
  label,
  icon,
  onClick,
  isKept = false,
}: {
  label: string;
  icon: IconName;
  onClick: () => void;
  /** The outbox holds what it does, so it can be done without the server. */
  isKept?: boolean;
}): ReactElement {
  const editLock = useEditLock();
  const outboxLock = useOutboxLock();
  const lock = isKept ? outboxLock : editLock;
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} {...lock} className={ICON_BUTTON_SM}>
      <Icon name={icon} size={14} />
    </button>
  );
}

function RenameInput({
  initial,
  onDone,
  onCancel,
}: {
  initial: string;
  onDone: (value: string) => void;
  onCancel: () => void;
}): ReactElement {
  const [value, setValue] = useState(initial);
  // Enter and blur both commit; the flag stops blur firing a second commit
  // after Enter / Escape already settled it.
  const [settled, setSettled] = useState(false);
  const settle = (fn: () => void) => {
    if (settled) return;
    setSettled(true);
    fn();
  };

  return (
    <input
      aria-label="새 이름"
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") settle(() => onDone(value));
        if (e.key === "Escape") {
          // The drawer the list is in on a narrow screen would close too.
          e.stopPropagation();
          settle(onCancel);
        }
      }}
      onBlur={() => settle(() => onDone(value))}
      className="h-[24px] pointer-coarse:h-[44px] min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-[6px] outline-none focus:border-accent"
    />
  );
}

function MovePicker({
  ctx,
  item,
  current,
  depth,
}: {
  ctx: RowContext;
  item: Item;
  current: Id<"folders"> | undefined;
  depth: number;
}): ReactElement {
  const targets = moveTargets(ctx.tree, item.kind === "folder" ? item.id : undefined);
  const ROOT = "";
  const [chosen, setChosen] = useState(current ?? ROOT);
  // A letter or an arrow on a closed select changes it at once, so what a key chose waits for Enter.
  const byKey = useRef(false);
  const move = (value: string) => void ctx.onPick(item, value === ROOT ? undefined : (value as Id<"folders">));
  const isWaiting = chosen !== (current ?? ROOT);
  const folderLock = useEditLock();
  const noteLock = useOutboxLock();
  const lock = item.kind === "folder" ? folderLock : noteLock;

  return (
    <div className="flex items-center gap-[8px] py-[4px] text-[12px]" style={{ paddingLeft: indent(depth + 1) }}>
      <select
        aria-label="이동할 위치"
        autoFocus
        {...lock}
        value={chosen}
        onPointerDown={() => {
          byKey.current = false;
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // The drawer the list is in on a narrow screen would close too.
            e.stopPropagation();
            ctx.onCancelMove(item);
          } else if (e.key !== "Enter") byKey.current = true;
          else if (isWaiting) {
            e.preventDefault();
            move(chosen);
          }
        }}
        onChange={(e) => {
          if (byKey.current) setChosen(e.target.value);
          else move(e.target.value);
        }}
        className={`min-w-0 flex-1 rounded-md border border-border-strong bg-surface pointer-coarse:h-[44px] ${FOCUS_RING}`}
      >
        {targets.map((t) => (
          <option key={t.id ?? ROOT} value={t.id ?? ROOT}>
            {t.label.replace(/^( +)/, (s) => " ".repeat(s.length))}
          </option>
        ))}
      </select>
      {isWaiting && (
        <button
          type="button"
          onClick={() => move(chosen)}
          {...lock}
          className={`shrink-0 rounded-sm border border-border-strong px-[4px] pointer-coarse:h-[44px] pointer-coarse:px-[12px] ${FOCUS_RING}`}
        >
          옮기기
        </button>
      )}
      <button
        type="button"
        onClick={() => ctx.onCancelMove(item)}
        className={`rounded-sm border border-border-strong px-[4px] pointer-coarse:h-[44px] pointer-coarse:px-[12px] ${FOCUS_RING}`}
      >
        취소
      </button>
    </div>
  );
}

/** A drop target for dragged tree rows; `target` undefined means root. */
function DropZone({
  target,
  folders,
  onMove,
  className,
  children,
}: {
  target: Id<"folders"> | undefined;
  folders: TreeFolder[];
  onMove: (item: Item, target: Id<"folders"> | undefined) => Promise<void>;
  className?: string;
  children: ReactNode;
}): ReactElement {
  const [over, setOver] = useState(false);

  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: only what a pointer drags can land here; the keyboard's way is <MovePicker>.
    <div
      className={`${className ?? ""} ${over ? "rounded-md ring-1 ring-accent" : ""}`}
      onDragOver={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const item = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as Item;
        if (item.kind === "folder" && !canMoveFolder(folders, item.id, target)) {
          return;
        }
        void onMove(item, target);
      }}
    >
      {children}
    </div>
  );
}
