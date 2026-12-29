import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { TrashScreen } from "../trash/TrashScreen.tsx";
import { noteName } from "./note-name.ts";
import { useNoteTrash } from "./trash.ts";

export function NoteTrash(): ReactElement {
  const { value: notes, isFromDevice } = useQueryResult(api.notes.trashed, {});
  const { restore } = useNoteTrash();
  const items = notes?.map(({ _id, title, isDailyNote, deletedAt, purgeAt }) => {
    const name = noteName(title, isDailyNote);
    return {
      id: _id,
      title: name,
      deletedAt,
      purgeAt,
      icon: <Icon name={isDailyNote ? "calendar" : "file"} className="text-subtle" />,
      shown: (
        <Link
          to="/notes/$noteId"
          params={{ noteId: _id }}
          className={`rounded-sm hover:text-foreground hover:underline pointer-coarse:-my-[11px] pointer-coarse:block pointer-coarse:truncate pointer-coarse:py-[11px] mobile:whitespace-normal ${FOCUS_RING}`}
        >
          {name}
        </Link>
      ),
    };
  });
  return (
    <TrashScreen
      of="notes"
      items={items}
      restore={(noteId) => {
        const note = notes?.find(({ _id }) => _id === noteId);
        if (note) {
          restore(note);
        }
      }}
      isOld={isFromDevice}
    />
  );
}
