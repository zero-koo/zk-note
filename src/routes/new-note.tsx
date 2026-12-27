/** Makes a 노트 and opens it: the 「새 노트」 of the installed app's icon, and of the Android app (ADR-0056). */

import { createFileRoute } from "@tanstack/react-router";
import { type ReactElement, useEffect, useRef } from "react";
import { NoteShape } from "~/components/editor/NoteShape.tsx";
import { Loading } from "~/components/layout/loading.tsx";
import { PAGE } from "~/components/layout/ui.ts";
import { useNewNote } from "~/components/notes/use-new-note.ts";
import { useOutboxLock } from "~/lib/connection.tsx";

export const Route = createFileRoute("/new-note")({
  component: NewNotePage,
});

function NewNotePage(): ReactElement {
  const makeNote = useNewNote({ replace: true });
  const { disabled: isLocked } = useOutboxLock();
  // This stays on the screen for a moment on the way to the 노트.
  const isMade = useRef(false);
  useEffect(() => {
    if (isLocked || isMade.current) {
      return;
    }
    isMade.current = true;
    makeNote(null);
  }, [isLocked, makeNote]);
  return (
    <main className={PAGE}>
      <Loading>
        <NoteShape />
      </Loading>
    </main>
  );
}
