import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { useOutbox } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";

/**
 * The day `noteId` is the 데일리 노트 of, if it is one outside the 휴지통. Until the server has
 * answered for one made here, the list may have that day under an id this
 * device does not know to be the same 노트.
 */
export function useDayOf(noteId: string | undefined): string | undefined {
  const { idOf } = useNewIds();
  // Asked on every screen: on a phone nothing else keeps the list for 「오늘」 to open from.
  const days = useQuery(api.dailyNotes.list);
  const { made, trashes } = useOutbox((current) => current.unsent());
  if (noteId === undefined) {
    return;
  }
  const id = idOf(noteId);
  const edit = made.get(id);
  const isMadeHere = edit?.kind === "newDay" && trashes.get(id)?.to !== true;
  return isMadeHere ? edit.date : days?.find(({ _id }) => _id === id)?.date;
}
