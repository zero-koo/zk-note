import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { useOutbox } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";

/**
 * The day `noteId` is the 데일리 노트 of, if it is one outside the 휴지통 or was made here. Until
 * the server has answered for that one, the lists, the 휴지통 too, may have
 * its day under an id this device does not know to be the same 노트.
 */
export function useDayAndPlace(noteId: string | undefined): { date: string; isTrashed: boolean } | undefined {
  const { idOf } = useNewIds();
  // Asked on every screen: on a phone nothing else keeps the list for 「오늘」 to open from.
  const days = useQuery(api.dailyNotes.list);
  const { made, trashes } = useOutbox((current) => current.unsent());
  const id = noteId === undefined ? undefined : idOf(noteId);
  const edit = id === undefined ? undefined : made.get(id);
  const madeDay = edit?.kind === "newDay" ? edit.date : undefined;
  const trashed = useQuery(api.notes.trashed, madeDay === undefined ? "skip" : {});
  if (id === undefined) {
    return;
  }
  if (madeDay !== undefined) {
    const isTrashed = trashes.get(id)?.to === true || trashed?.some(({ dailyNoteDate }) => dailyNoteDate === madeDay);
    return { date: madeDay, isTrashed: isTrashed === true };
  }
  const date = days?.find(({ _id }) => _id === id)?.date;
  return date === undefined ? undefined : { date, isTrashed: false };
}

/** The day `noteId` is the 데일리 노트 of, if it is one outside the 휴지통. */
export function useDayOf(noteId: string | undefined): string | undefined {
  const day = useDayAndPlace(noteId);
  return day?.isTrashed ? undefined : day?.date;
}
