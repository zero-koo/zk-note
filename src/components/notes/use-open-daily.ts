import type { FunctionReturnType } from "convex/server";
import { useCallback, useRef } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { isLocalId } from "~/lib/drafts/names.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { useDrafts } from "../drafts/drafts-context.ts";
import { whenNamed } from "../drafts/new-ids.ts";

/** A server that is there answers sooner. */
const ANSWER_MS = 1000;

type Listed = FunctionReturnType<typeof api.dailyNotes.list>;
type Trashed = FunctionReturnType<typeof api.notes.trashed>;
function listedFor(date: string, days: Listed | undefined, trashed: Trashed | undefined): Id<"notes"> | undefined {
  const day = days?.find((note) => note.date === date)?._id;
  if (day !== undefined && !isLocalId(day)) {
    return day;
  }
  // One made here is among the days until the server has answered, even where the 휴지통 has that day's.
  return trashed && (trashed.find((note) => note.dailyNoteDate === date)?._id ?? day);
}

/** The 데일리 노트 for `date`, in the 휴지통 or not, once the lists say there is one. */
export function useListedDaily(date: string): Id<"notes"> | undefined {
  return listedFor(date, useQuery(api.dailyNotes.list), useQuery(api.notes.trashed, {}));
}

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
      return listedFor(date, known.days, known.trashed) ?? outbox.makeDay(date);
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
