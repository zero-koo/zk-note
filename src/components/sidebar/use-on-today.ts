/** Whether the open 노트 is today's 데일리 노트, the one 「오늘」 points at. */
import { useQuery } from "convex/react";
import { useParams } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import { localDate } from "~/lib/local-date";

export function useOnToday(): boolean {
  const days = useQuery(api.dailyNotes.list);
  const { noteId } = useParams({ strict: false }) as { noteId?: string };
  const today = localDate(new Date());
  return noteId !== undefined && days?.some((d) => d._id === noteId && d.date === today) === true;
}
