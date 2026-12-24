import { useCallback, useEffect, useRef } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useQuery } from "~/lib/query-cache";
import { useDrafts } from "../drafts/DraftsProvider";
import { useIdToOpen } from "../drafts/new-ids";

/**
 * The 데일리 노트 for a date, made first if there is none. One in the 휴지통
 * is left there: its own screen says so and offers to restore it (ADR-0029).
 */
export function useOpenDaily(): (date: string) => Promise<Id<"notes">> {
  const { outbox } = useDrafts();
  const idToOpen = useIdToOpen();
  const days = useQuery(api.dailyNotes.list);
  const trashed = useQuery(api.notes.trashed, {});
  const known = useRef<(date: string) => Id<"notes"> | undefined>(() => undefined);
  useEffect(() => {
    known.current = (date) =>
      (days?.find((day) => day.date === date) ?? trashed?.find((note) => note.dailyNoteDate === date))?._id;
  });
  return useCallback(
    async (date) => known.current(date) ?? (await idToOpen(outbox.makeDay(date))),
    [outbox, idToOpen],
  );
}
