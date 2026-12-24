import { useCallback, useEffect, useRef } from "react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useConnection } from "~/lib/connection";
import { useQuery } from "~/lib/query-cache";
import { useDrafts } from "../drafts/DraftsProvider";
import { whenNamed } from "../drafts/new-ids";

/** A server that is there answers sooner. */
const ANSWER_MS = 1_000;

/**
 * The 데일리 노트 for a date, made first if there is none. One in the 휴지통
 * is left there: its own screen says so and offers to restore it (ADR-0029).
 */
export function useEnsureDaily(): (date: string) => Id<"notes"> {
  const { outbox } = useDrafts();
  const days = useQuery(api.dailyNotes.list);
  const trashed = useQuery(api.notes.trashed, {});
  const known = useRef<(date: string) => Id<"notes"> | undefined>(() => undefined);
  useEffect(() => {
    known.current = (date) =>
      (days?.find((day) => day.date === date) ?? trashed?.find((note) => note.dailyNoteDate === date))?._id;
  });
  return useCallback((date) => known.current(date) ?? outbox.makeDay(date), [outbox]);
}

/**
 * The same, to be opened. With the server there, its answer is waited for: it
 * may have a 노트 for that day which this device has not heard of, and an
 * empty one would show first.
 */
export function useOpenDaily(): (date: string) => Promise<Id<"notes">> {
  const { outbox } = useDrafts();
  const { isReachable } = useConnection();
  const ensureDaily = useEnsureDaily();
  return useCallback(
    async (date) => {
      const noteId = ensureDaily(date);
      return isReachable ? whenNamed(outbox, noteId, ANSWER_MS) : outbox.idOf(noteId);
    },
    [outbox, isReachable, ensureDaily],
  );
}
