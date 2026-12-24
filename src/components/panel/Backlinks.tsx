/**
 * The 노트 that link to this one (issue #49, DESIGN.md 「우측 패널 › 백링크」):
 * each by its icon and title over two lines of the text around its link,
 * where the link reads as this 노트's current title on the blue wash.
 *
 * The right panel lists them under 「백링크」; under 760px, where there is no
 * panel, the same list folds under the 노트 (DESIGN.md 「반응형」).
 */
import type { ReactElement } from "react";
import { Link } from "@tanstack/react-router";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useQuery } from "~/lib/query-cache";
import { Icon } from "../layout/icons";
import { COUNT, FOCUS_RING } from "../layout/ui";
import { noteName } from "../notes/note-name";

export type Backlinks = FunctionReturnType<typeof api.notes.backlinks>;

/** `undefined` while loading, `null` for a 노트 that is not the 소유자's. */
export const useBacklinks = (noteId: Id<"notes">): Backlinks | undefined =>
  useQuery(api.notes.backlinks, { noteId });

export function BacklinkList({
  backlinks,
}: {
  backlinks: NonNullable<Backlinks>;
}): ReactElement {
  if (backlinks.links.length === 0) {
    return <p className="text-subtle">아직 이 노트를 가리키는 노트가 없습니다</p>;
  }
  return (
    <ul aria-label="이 노트를 가리키는 노트" className="flex flex-col gap-[12px]">
      {backlinks.links.map((link) => (
        <li key={link.noteId}>
          <Link
            to="/notes/$noteId"
            params={{ noteId: link.noteId }}
            className={`touch-target flex items-center gap-[6px] rounded-sm text-[13px] font-semibold text-foreground hover:underline ${FOCUS_RING}`}
          >
            <Icon
              name={link.isDailyNote ? "calendar" : "file"}
              size={14}
              className="shrink-0 text-subtle"
            />
            <span className="min-w-0 truncate">{noteName(link.title, link.isDailyNote)}</span>
          </Link>
          <p className="mt-[3px] ml-[20px] line-clamp-2 text-[13px] leading-[1.5] break-keep text-muted">
            {link.before}
            <mark className="rounded-[2px] bg-accent-subtle font-semibold text-accent-fg">
              {/* As the link in the body reads: a 데일리 노트 by its date. */}
              {backlinks.title}
            </mark>
            {link.after}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** The list folded under the 노트, where there is no right panel. */
export function BacklinksFold({ noteId }: { noteId: Id<"notes"> }): ReactElement | null {
  const backlinks = useBacklinks(noteId);
  if (backlinks === null) return null;
  return (
    <details className="mt-[32px] rounded-lg bg-sidebar px-[14px] py-[12px] text-[14px]">
      <summary className="cursor-pointer font-semibold pointer-coarse:-my-[12px] pointer-coarse:py-[12px]">
        이 노트를 가리키는 노트
        {backlinks && (
          <span className={`${COUNT} ml-[6px] font-medium`}>
            {backlinks.links.length}
          </span>
        )}
      </summary>
      <div className="mt-[10px]">{backlinks && <BacklinkList backlinks={backlinks} />}</div>
    </details>
  );
}
