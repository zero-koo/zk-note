/** Whether the open 노트 is today's 데일리 노트, the one 「오늘」 points at. */
import { useParams } from "@tanstack/react-router";
import { useDayOf } from "~/components/notes/use-day-of.ts";
import { localDate } from "~/lib/local-date.ts";

export function useOnToday(): boolean {
  const { noteId } = useParams({ strict: false }) as { noteId?: string };
  return useDayOf(noteId) === localDate(new Date());
}
