/**
 * The 노트 screen: `/notes/$noteId` opens one 노트 by its Convex id.
 *
 * This is the entry point anything that opens a 노트 navigates to — the
 * folder tree included:
 *
 *   navigate({ to: "/notes/$noteId", params: { noteId } })
 */

import type { ReactElement } from "react";
import { createFileRoute, useNavigate, type ErrorComponentProps } from "@tanstack/react-router";
import type { Id } from "../../../convex/_generated/dataModel";
import { useNewIds } from "~/components/drafts/new-ids";
import { NoteEditor } from "~/components/editor/NoteEditor";
import { useIsMobile } from "~/components/layout/use-mobile";
import { useNoteArrival } from "~/components/notes/note-arrival";
import { BacklinksFold } from "~/components/panel/Backlinks";

export const Route = createFileRoute("/notes/$noteId")({
  component: NotePage,
  // `notes.get` refuses an id that does not exist or is not the 소유자's.
  errorComponent: NoteNotFound,
});

/** 700px of text between the margins (DESIGN.md 「Layout」). */
const PAGE =
  "mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]";

function NotePage(): ReactElement {
  const { noteId } = Route.useParams();
  const { keyOf } = useNewIds();
  const navigate = useNavigate();
  const mobile = useIsMobile();
  const arrival = useNoteArrival();

  return (
    <main className={PAGE}>
      <NoteEditor
        noteId={noteId as Id<"notes">}
        arrival={arrival}
        onOpenNote={(id) => navigate({ to: "/notes/$noteId", params: { noteId: id } })}
      />
      {/* The right panel's 백링크, folded under the 노트 where there is no panel (DESIGN.md 「반응형」). */}
      {mobile && <BacklinksFold key={keyOf(noteId)} noteId={noteId as Id<"notes">} />}
    </main>
  );
}

function NoteNotFound(_props: ErrorComponentProps): ReactElement {
  return (
    <main className={PAGE}>
      <p className="text-muted">이 노트를 열 수 없습니다. 지워졌거나 다른 사용자의 노트입니다.</p>
    </main>
  );
}
