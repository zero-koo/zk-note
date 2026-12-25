/** The 「노트」 보기 of a 프로젝트 (DESIGN.md 「프로젝트」): the 노트 in it, latest edit first, and a line that makes one. */

import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import type { InProject } from "~/lib/drafts/edits.ts";
import type { ProjectNote } from "../../../convex/noteProjects.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon } from "../layout/icons.tsx";
import { Bar, barWidth } from "../layout/loading.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { noteName } from "../notes/note-name.ts";
import { useNewNote } from "../notes/use-new-note.ts";
import { NEW_TASK_PLACE } from "../tasks/list-controls.tsx";
import { dayOf } from "../tasks/timeline.ts";
import { eachPlace } from "../ui/each-place.tsx";

const ROW = "flex min-h-[36px] items-center gap-[8px] px-[8px] pointer-coarse:min-h-[44px]";

export function NewProjectNote({ project }: { project: NonNullable<InProject> }): ReactElement {
  const makeNote = useNewNote();
  const lock = useOutboxLock();
  return (
    <button
      type="button"
      onClick={() => makeNote(project)}
      {...lock}
      className={`flex w-full items-center gap-[12px] px-[14px] text-left text-[14px] text-subtle hover:bg-hover hover:text-foreground ${NEW_TASK_PLACE} ${FOCUS_RING}`}
    >
      <Icon name="plus" size={14} />새 노트
    </button>
  );
}

export function ProjectNotes({ notes, cut }: { notes: readonly ProjectNote[]; cut: boolean }): ReactElement {
  const { keyOf } = useNewIds();
  if (notes.length === 0) {
    return (
      <p className="text-[14px] text-muted">아직 노트가 없습니다. 노트의 제목 아래에서도 이 프로젝트를 고를 수 있습니다.</p>
    );
  }
  const now = Date.now();
  return (
    <>
      <ul aria-label="프로젝트의 노트" className="-mx-[8px]">
        {notes.map(({ _id, title, updatedAt }) => (
          <li key={keyOf(_id)}>
            <Link
              to="/notes/$noteId"
              params={{ noteId: _id }}
              className={`rounded-md text-[14px] hover:bg-hover ${ROW} ${FOCUS_RING}`}
            >
              <Icon name="file" className="shrink-0 text-subtle" />
              <span className="min-w-0 flex-1 truncate">{noteName(title, false)}</span>
              <time dateTime={new Date(updatedAt).toISOString()} className="shrink-0 text-[12px] text-subtle tabular-nums">
                {dayOf(updatedAt, now)}
              </time>
            </Link>
          </li>
        ))}
      </ul>
      {cut ? (
        <p className="mt-[8px] text-[12px] text-subtle">
          최근에 고친 노트 {notes.length.toLocaleString("ko")}개까지만 보입니다.
        </p>
      ) : null}
    </>
  );
}

export function ProjectNotesShape(): ReactElement {
  return (
    <>
      <div className={NEW_TASK_PLACE} />
      <ProjectNoteRowsShape />
    </>
  );
}

export function ProjectNoteRowsShape(): ReactElement[] {
  return eachPlace({ length: 5 }, (_, i) => (
    <div className={`-mx-[8px] ${ROW}`}>
      <Bar className="size-[16px]" />
      <Bar className={barWidth(i)} />
    </div>
  ));
}
