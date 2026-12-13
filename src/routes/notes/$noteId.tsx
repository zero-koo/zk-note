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
import { NoteEditor } from "~/components/editor/NoteEditor";

export const Route = createFileRoute("/notes/$noteId")({
  component: NotePage,
  // `notes.get` refuses an id that does not exist or is not the 소유자's.
  errorComponent: NoteNotFound,
});

function NotePage(): ReactElement {
  const { noteId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <main className="mx-auto max-w-[720px] p-8">
      <NoteEditor
        noteId={noteId as Id<"notes">}
        onOpenNote={(id) => navigate({ to: "/notes/$noteId", params: { noteId: id } })}
      />
    </main>
  );
}

function NoteNotFound(_props: ErrorComponentProps): ReactElement {
  return (
    <main className="mx-auto max-w-[720px] p-8">
      <p className="text-muted">이 노트를 열 수 없습니다. 지워졌거나 다른 사용자의 노트입니다.</p>
    </main>
  );
}
