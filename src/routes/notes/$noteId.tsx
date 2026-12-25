/**
 * The 노트 screen: `/notes/$noteId` opens one 노트 by its Convex id.
 *
 * This is the entry point anything that opens a 노트 navigates to, the
 * sidebar included:
 *
 *   navigate({ to: "/notes/$noteId", params: { noteId } })
 */

import { createFileRoute, type ErrorComponentProps, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { useNewIds } from "~/components/drafts/new-ids.ts";
import { NoteEditor } from "~/components/editor/NoteEditor.tsx";
import { PAGE } from "~/components/layout/ui.ts";
import { useIsMobile } from "~/components/layout/use-mobile.ts";
import { useNoteArrival } from "~/components/notes/note-arrival.ts";
import { BacklinksFold } from "~/components/panel/Backlinks.tsx";
import type { Id } from "../../../convex/_generated/dataModel.js";

export const Route = createFileRoute("/notes/$noteId")({
  component: NotePage,
  // `notes.get` refuses an id that does not exist or is not the 소유자's.
  errorComponent: NoteNotFound,
});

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
        // The right panel's 백링크, folded under the 노트 where there is no panel (DESIGN.md 「반응형」).
        below={mobile && <BacklinksFold key={keyOf(noteId)} noteId={noteId as Id<"notes">} />}
      />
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
