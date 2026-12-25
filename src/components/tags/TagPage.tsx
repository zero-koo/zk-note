/** The 노트 with one 태그 or with one under it (DESIGN.md 「태그」), latest edit first. */

import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { EditLock } from "~/lib/connection.tsx";
import { isWithin } from "../../../convex/tagText.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Icon } from "../layout/icons.tsx";
import { Bar, barWidth, Loading } from "../layout/loading.tsx";
import { BACK_LINK, FOCUS_RING, ICON_BUTTON } from "../layout/ui.ts";
import { noteName } from "../notes/note-name.ts";
import { eachPlace } from "../ui/each-place.tsx";
import { TagMenu } from "./TagMenu.tsx";
import { type TaggedNote, useTaggedNotes } from "./use-tags.ts";

export function TagPage({ tag }: { tag: string }): ReactElement {
  const { notes: tagged, cut, isFromDevice } = useTaggedNotes();
  const { keyOf } = useNewIds();
  const navigate = useNavigate();
  const notes = tagged?.filter(({ tags }) => tags.some((had) => isWithin(had, tag)));
  const above = tag.includes("/") ? tag.slice(0, tag.lastIndexOf("/")) : null;

  return (
    <EditLock on={isFromDevice}>
      {above === null ? (
        <Link to="/notes" className={`${BACK_LINK} mb-[16px]`}>
          <Icon name="chevronLeft" size={14} />
          노트
        </Link>
      ) : (
        <Link to="/tags" search={{ tag: above }} className={`${BACK_LINK} mb-[16px]`}>
          <Icon name="chevronLeft" size={14} />#{above}
        </Link>
      )}
      <header className="mb-[24px]">
        <div className="flex items-start justify-between gap-[12px]">
          <h1 className="min-w-0 text-[32px] leading-[1.25] font-bold tracking-[-0.025em] break-words mobile:text-[26px]">
            <span className="text-subtle">#</span>
            {tag}
          </h1>
          {notes !== undefined && notes.length > 0 && (
            <TagMenu
              tag={tag}
              triggerClassName={`mt-[6px] mobile:mt-[2px] ${ICON_BUTTON}`}
              onRenamed={(to) =>
                void (to === null
                  ? navigate({ to: "/notes", replace: true })
                  : navigate({ to: "/tags", search: { tag: to }, replace: true }))
              }
            />
          )}
        </div>
        {notes !== undefined && <p className="mt-[6px] text-[13px] leading-[21px] text-muted">노트 {notes.length}개</p>}
        {cut ? (
          <p role="status" className="mt-[6px] text-[13px] text-muted">
            태그가 많아 일부가 보이지 않을 수 있습니다.
          </p>
        ) : null}
      </header>
      {notes === undefined && (
        <Loading>
          <div className="mt-[-18px] mb-[24px] flex h-[21px] items-center">
            <Bar className="w-[60px]" />
          </div>
          {eachPlace({ length: 5 }, (_, i) => (
            <div className="flex h-[36px] items-center gap-[8px] pointer-coarse:h-[44px]">
              <Bar className="size-[16px]" />
              <Bar className={barWidth(i)} />
            </div>
          ))}
        </Loading>
      )}
      {notes?.length === 0 && (
        <p className="text-[14px] text-muted">
          이 태그가 있는 노트가 없습니다. 노트 본문에 #{tag} 태그를 적으면 여기에 모입니다.
        </p>
      )}
      {notes !== undefined && notes.length > 0 && (
        <ul aria-label={`#${tag} 노트`} className="-mx-[8px]">
          {notes.map((note) => (
            <NoteLink key={keyOf(note._id)} note={note} tag={tag} />
          ))}
        </ul>
      )}
    </EditLock>
  );
}

function NoteLink({ note: { _id, title, isDailyNote, tags }, tag }: { note: TaggedNote; tag: string }): ReactElement {
  const under = tags.filter((had) => had !== tag && isWithin(had, tag)).map((had) => `#${had.slice(tag.length + 1)}`);
  return (
    <li>
      <Link
        to="/notes/$noteId"
        params={{ noteId: _id }}
        className={`flex min-h-[36px] items-center gap-[8px] rounded-md px-[8px] text-[14px] hover:bg-hover pointer-coarse:min-h-[44px] ${FOCUS_RING}`}
      >
        <Icon name={isDailyNote ? "calendar" : "file"} className="shrink-0 text-subtle" />
        <span className="min-w-0 flex-1 truncate">{noteName(title, isDailyNote)}</span>
        {under.length > 0 && <span className="max-w-[45%] shrink-0 truncate text-[12px] text-subtle">{under.join(" ")}</span>}
      </Link>
    </li>
  );
}
