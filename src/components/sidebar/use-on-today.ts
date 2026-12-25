/** Whether the open 노트 is today's 데일리 노트, the one 「오늘」 points at. */
import { useParams } from "@tanstack/react-router";
import { useNewIds } from "~/components/drafts/new-ids.ts";
import { localDate } from "~/lib/local-date.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";

export function useOnToday(): boolean {
  const days = useQuery(api.dailyNotes.list);
  const { noteId } = useParams({ strict: false }) as { noteId?: string };
  const { idOf } = useNewIds();
  const today = localDate(new Date());
  return noteId !== undefined && days?.some((d) => d._id === idOf(noteId) && d.date === today) === true;
}
