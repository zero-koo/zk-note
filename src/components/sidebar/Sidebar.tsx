/**
 * The 노트 of the 사이드바, by title. 데일리 노트 have a list of their own, by date.
 *
 * One subscription (`tree.get`) feeds the list; every change goes through a
 * mutation and comes back through that subscription, so there is no local
 * copy of it to keep in step. A 폴더 is no longer shown (ADR-0038): a 노트 that
 * is in one stands here among the others.
 *
 * 노트 body, editor and saving are the 노트 화면's business (issue #6); the
 * sidebar only creates a 노트, names it, saves it as `.md`, moves it to the
 * 휴지통, and navigates to it.
 */

import { Link, useParams } from "@tanstack/react-router";
import { type ReactElement, useEffectEvent, useLayoutEffect, useState } from "react";
import { useDrafts } from "~/components/drafts/drafts-context.ts";
import { useNewIds } from "~/components/drafts/new-ids.ts";
import { NoteExportNotice } from "~/components/editor/NoteExportNotice.tsx";
import { useNoteExport } from "~/components/editor/use-note-export.ts";
import { FavoriteItem } from "~/components/favorites/FavoriteItem.tsx";
import { Icon } from "~/components/layout/icons.tsx";
import { Loading } from "~/components/layout/loading.tsx";
import { SaidAs } from "~/components/layout/SaidAs.tsx";
import { COUNT, FOCUS_RING, ICON_BUTTON_SM, ROW, ROW_MENU_TRIGGER, ROW_SELECTED } from "~/components/layout/ui.ts";
import { TrashNoteItem } from "~/components/notes/TrashNoteItem.tsx";
import { useNoteTrash } from "~/components/notes/trash.ts";
import { useNewNote } from "~/components/notes/use-new-note.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu.tsx";
import { useTextInPlace } from "~/components/ui/use-text-in-place.ts";
import { useConnection, useOutboxLock } from "~/lib/connection.tsx";
import { NEW_NOTE_TITLE } from "~/lib/note-title.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { NOTE_LIST_LIMIT } from "../../../convex/limits.ts";
import type { TreeNote } from "../../../convex/tree.ts";
import { ProjectIcon } from "../projects/ProjectIcon.tsx";
import { inOpenProject, useProjectOf } from "../projects/use-project-of.ts";
import { NoteFilterLine, NoteFilterMenu, useNoteFilter } from "./note-filter.tsx";
import { SectionHeader } from "./SectionHeader.tsx";
import { SidebarRowsShape } from "./SidebarRowsShape.tsx";

const byTitle = new Intl.Collator("ko", { numeric: true }).compare;

export function Sidebar(): ReactElement {
  const tree = useQuery(api.tree.get);
  const { outbox } = useDrafts();
  const { trash } = useNoteTrash();
  const { idOf, keyOf } = useNewIds();
  const projectOf = useProjectOf();
  const trashed = useQuery(api.notes.trashed, {});
  const noteExport = useNoteExport();
  const makeNote = useNewNote();
  const filter = useNoteFilter();
  const lock = useOutboxLock();
  const { isOffline } = useConnection();
  const { noteId: activeNoteId } = useParams({ strict: false }) as {
    noteId?: string;
  };
  /** The `keyOf` of the 노트 being renamed, which is the same before and after the server has made it. */
  const [editing, setEditing] = useState<string | null>(null);

  // Made where it is seen: in the 프로젝트 whose 노트 are shown, if that takes any.
  const onNewNote = () => makeNote(inOpenProject(filter.project));

  if (tree === undefined) {
    return (
      <nav aria-label="노트" className="h-full overflow-hidden px-[8px] pt-[8px] pointer-coarse:h-auto">
        <SectionHeader title="노트" />
        <Loading className="px-[8px] py-[4px] text-subtle">
          <SidebarRowsShape count={8} />
        </Loading>
      </nav>
    );
  }

  const notes = tree.notes.filter(filter.shows).sort((a, b) => byTitle(a.title, b.title));
  return (
    <nav aria-label="노트" className="flex h-full flex-col px-[8px] pt-[8px] pointer-coarse:h-auto">
      <SectionHeader title="노트">
        <NoteFilterMenu filter={filter} notes={tree.notes} />
        <Link to="/notes/graph" aria-label="노트 그래프" title="노트 그래프" className={ICON_BUTTON_SM}>
          <Icon name="graph" size={14} />
        </Link>
        <button type="button" aria-label="새 노트" title="새 노트" onClick={onNewNote} {...lock} className={ICON_BUTTON_SM}>
          <Icon name="plus" size={14} />
        </button>
      </SectionHeader>
      <NoteFilterLine filter={filter} />
      <NoteExportNotice state={noteExport.state} className="px-[8px] pb-[8px] text-[13px]" />
      <div className="min-h-0 flex-1 overflow-auto pb-[16px]">
        <ul aria-label="노트 목록">
          {notes.map((note) => {
            const key = keyOf(note._id);
            return (
              <NoteRow
                key={key}
                note={note}
                project={projectOf(note.projectId)}
                isActive={activeNoteId !== undefined && idOf(activeNoteId) === note._id}
                isEditing={editing === key}
                isExporting={noteExport.state.kind === "exporting"}
                onEdit={() => setEditing(key)}
                onRename={({ from, to }) => outbox.changeTitle(note._id, from, to)}
                onEditDone={() => setEditing(null)}
                onExport={() => void noteExport.run((source) => source.note(note._id))}
                onTrash={() => trash({ ...note, isDailyNote: false })}
              />
            );
          })}
        </ul>
        {notes.length === 0 && (
          <p className="px-[8px] py-[4px] text-subtle">
            {tree.notes.length === 0 ? "아직 노트가 없습니다." : "여기에 맞는 노트가 없습니다."}
          </p>
        )}
        {tree.notes.length >= NOTE_LIST_LIMIT && (
          <p className="px-[8px] py-[4px] text-[12px] break-keep text-subtle">
            최근에 만든 노트 {NOTE_LIST_LIMIT.toLocaleString("ko")}개까지만 보입니다. 더 오래된 것은{" "}
            {isOffline ? "연결되면 " : null}검색에서 찾습니다.
          </p>
        )}
      </div>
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
  );
}

function NoteRow({
  note,
  project,
  isActive,
  isEditing,
  isExporting,
  onEdit,
  onRename,
  onEditDone,
  onExport,
  onTrash,
}: {
  note: TreeNote;
  project: Doc<"projects"> | undefined;
  isActive: boolean;
  isEditing: boolean;
  isExporting: boolean;
  onEdit: () => void;
  onRename: (change: { from: string; to: string }) => void;
  onEditDone: () => void;
  onExport: () => void;
  onTrash: () => void;
}): ReactElement {
  const title = note.title || NEW_NOTE_TITLE;
  const lock = useOutboxLock();

  return (
    <li
      className={`group flex h-[28px] pointer-coarse:h-[44px] items-center gap-[8px] rounded-md pr-[8px] pl-[8px] pointer-coarse:pr-[11px] whitespace-nowrap hover:bg-hover ${
        isActive ? ROW_SELECTED : ""
      }`}
    >
      <Icon name="file" className="text-subtle" />
      {isEditing ? (
        <RenameInput initial={note.title} onSave={onRename} onDone={onEditDone} />
      ) : (
        <Link
          to="/notes/$noteId"
          params={{ noteId: note._id }}
          aria-current={isActive ? "page" : undefined}
          className={`min-w-0 flex-1 truncate rounded-md pointer-coarse:leading-[44px] ${FOCUS_RING}`}
        >
          {title}
        </Link>
      )}
      {project ? (
        <span title={project.name} className="relative flex shrink-0">
          <ProjectIcon color={project.color} size={12} />
          <span className="sr-only">프로젝트 {project.name}</span>
        </span>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`${title} 메뉴`} className={ROW_MENU_TRIGGER}>
          <Icon name="more" size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onEdit} {...lock}>
            <Icon name="pencil" size={14} className="text-muted" />
            이름 변경
          </DropdownMenuItem>
          <DropdownMenuItem disabled={isExporting} onClick={onExport} {...lock}>
            <Icon name="download" size={14} className="text-muted" />
            마크다운으로 내보내기
          </DropdownMenuItem>
          <FavoriteItem target={{ kind: "note", id: note._id, title: note.title, isDailyNote: false }} />
          <DropdownMenuSeparator />
          <TrashNoteItem onClick={onTrash} />
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

function RenameInput({
  initial,
  onSave,
  onDone,
}: {
  initial: string;
  /** As in `useTextInPlace`. */
  onSave: (change: { from: string; to: string }) => void;
  onDone: () => void;
}): ReactElement {
  const field = useTextInPlace<HTMLInputElement>({ text: initial, onSave });
  // The row may go to the 휴지통 from elsewhere. Brought back, it is not being renamed.
  const close = useEffectEvent(onDone);
  useLayoutEffect(() => () => close(), []);
  return (
    <input
      {...field}
      aria-label="새 이름"
      // biome-ignore lint/a11y/noAutofocus: The 사용자 has just asked to rename it.
      autoFocus={true}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => {
        field.onBlur();
        onDone();
      }}
      className="h-[24px] pointer-coarse:h-[44px] min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-[6px] outline-none focus:border-accent"
    />
  );
}
