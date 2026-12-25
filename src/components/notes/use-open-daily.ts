import { useCallback, useRef } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { useDrafts } from "../drafts/drafts-context.ts";
import { whenNamed } from "../drafts/new-ids.ts";

/** A server that is there answers sooner. */
const ANSWER_MS = 1000;

/**
 * The 데일리 노트 for a date, made first if there is none. One in the 휴지통
 * is left there: its own screen says so and offers to restore it (ADR-0029).
 */
export function useEnsureDaily(): (date: string) => Id<"notes"> {
  const { outbox } = useDrafts();
  const days = useQuery(api.dailyNotes.list);
  const trashed = useQuery(api.notes.trashed, {});
  // Not in an effect: until that has run, what is pressed would go by the answer before the one on the screen.
  const latest = useRef({ days, trashed });
  latest.current = { days, trashed };
  return useCallback(
    (date) => {
      const known = latest.current;
      const day =
        known.days?.find((note) => note.date === date) ?? known.trashed?.find((note) => note.dailyNoteDate === date);
      return day?._id ?? outbox.makeDay(date);
    },
    [outbox],
  );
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
