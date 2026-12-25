/** Moving a 노트 to the 휴지통 and back (ADR-0029). Out of reach of the server it is done here, and sent later (ADR-0026). */
import { useMemo } from "react";
import type { TrashedNote } from "~/lib/drafts/edits.ts";
import { useDrafts } from "../drafts/DraftsProvider.tsx";

export function useNoteTrash(): { trash: (note: TrashedNote) => void; restore: (note: TrashedNote) => void } {
  const { outbox } = useDrafts();
  return useMemo(
    () => ({
      trash: (note) => outbox.trashNote(note, true),
      restore: (note) => outbox.trashNote(note, false),
    }),
    [outbox],
  );
}
