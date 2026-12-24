import { useCallback } from "react";
import { useNavigate } from "@tanstack/react-router";
import type { Id } from "../../../convex/_generated/dataModel";
import { useIdToOpen } from "../drafts/new-ids";

/** Opens a 노트 just made here, by the local id it was given, ready to be written. */
export function useOpenNewNote(): (madeId: Id<"notes">) => Promise<void> {
  const idToOpen = useIdToOpen();
  const navigate = useNavigate();
  return useCallback(
    async (madeId) => {
      const noteId = await idToOpen(madeId);
      await navigate({ to: "/notes/$noteId", params: { noteId }, state: { isNewNote: true } });
    },
    [idToOpen, navigate],
  );
}
