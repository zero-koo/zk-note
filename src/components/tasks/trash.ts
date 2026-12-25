/** Moving a 태스크 to the 휴지통 and back (ADR-0017). Out of reach of the server it is done here, and sent later (ADR-0026). */
import { useMemo } from "react";
import type { TrashedTask } from "~/lib/drafts/edits.ts";
import { useDrafts } from "../drafts/DraftsProvider.tsx";

export function useTaskTrash(): { trash: (task: TrashedTask) => void; restore: (task: TrashedTask) => void } {
  const { outbox } = useDrafts();
  return useMemo(
    () => ({
      trash: (task) => outbox.trashTask(task, true),
      restore: (task) => outbox.trashTask(task, false),
    }),
    [outbox],
  );
}
