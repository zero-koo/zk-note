import { useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import type { UnsentTags } from "~/lib/drafts/unsent-tags.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import type { TaggedNote as ServedNote } from "../../../convex/tags.ts";
import { isDate } from "../calendar/month.ts";
import { useOutbox } from "../drafts/DraftsProvider.tsx";

/** A 노트 with 태그, as the lists show it. */
export type TaggedNote = Omit<ServedNote, "updatedAt" | "tags"> & { tags: readonly string[] };

/** The 태그 whose screen is open. */
export const useOpenTag = (): string | undefined => (useSearch({ strict: false }) as { tag?: string }).tag;

/**
 * Every 노트 with a 태그, latest edit first, what is written here and not sent
 * yet included. All that is shown of 태그 comes from this one answer, so any
 * of them can be opened offline once one has been.
 */
export function useTaggedNotes(): { notes: TaggedNote[] | undefined; cut: boolean; isFromDevice: boolean } {
  const { value, isFromDevice } = useQueryResult(api.tags.list, {});
  const unsent = useOutbox((outbox) => outbox.tags());
  const notes = useMemo(() => value && withUnsent(value.notes, unsent), [value, unsent]);
  return { notes, cut: value?.cut ?? false, isFromDevice };
}

export function withUnsent(notes: TaggedNote[], unsent: ReadonlyMap<string, UnsentTags>): TaggedNote[] {
  if (unsent.size === 0) {
    return notes;
  }
  const known = new Map<string, TaggedNote>(notes.map((note) => [note._id, note]));
  const edited = [...unsent].reverse().flatMap(([noteId, { title, tags }]): TaggedNote[] => {
    if (tags.length === 0) {
      return [];
    }
    const note = known.get(noteId);
    // The server's list does not have one without 태그, nor says of it that it is a day's: its title does.
    return [note ? { ...note, tags } : { _id: noteId as Id<"notes">, title, isDailyNote: isDate(title), tags }];
  });
  return [...edited, ...notes.filter(({ _id }) => !unsent.has(_id))];
}

/** How many 노트 a rename or a deletion of `tag` changes. Undefined until the server has said. */
export function useTagUsage(tag: string): { notes: number; inTrash: number } | undefined {
  const { value, isFromDevice } = useQueryResult(api.tags.usage, { tag });
  return isFromDevice ? undefined : value;
}
