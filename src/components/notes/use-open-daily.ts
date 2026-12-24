import { useCallback } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

/**
 * The 데일리 노트 for a date, made first if there is none. One in the 휴지통
 * is left there: its own screen says so and offers to restore it (ADR-0029).
 */
export function useOpenDaily(): (date: string) => Promise<Id<"notes">> {
  const open = useMutation(api.dailyNotes.open);
  return useCallback((date) => open({ date, leaveInTrash: true }), [open]);
}
