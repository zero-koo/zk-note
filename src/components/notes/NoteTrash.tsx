import { useState, type ReactElement } from "react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import { useQueryResult } from "~/lib/query-cache";
import { Icon } from "../layout/icons";
import { FOCUS_RING } from "../layout/ui";
import { TrashScreen } from "../trash/TrashScreen";
import { noteName } from "./note-name";
import { useRestoreNote, useTrashLock } from "./trash";

export function NoteTrash(): ReactElement {
  const { value: notes, isFromDevice } = useQueryResult(api.notes.trashed, {});
  const restore = useRestoreNote();
  const [failed, setFailed] = useState(false);
  const items = notes?.map(({ _id, title, isDailyNote, purgeAt }) => {
    const name = noteName(title, isDailyNote);
    return {
      id: _id,
      title: name,
      purgeAt,
      icon: <Icon name={isDailyNote ? "calendar" : "file"} className="text-subtle" />,
      shown: (
        <Link
          to="/notes/$noteId"
          params={{ noteId: _id }}
          className={`touch-target rounded-sm hover:text-foreground hover:underline ${FOCUS_RING}`}
        >
          {name}
        </Link>
      ),
    };
  });
  return (
    <TrashScreen
      what="노트"
      items={items}
      restore={(noteId) =>
        void restore(noteId).then(
          () => setFailed(false),
          () => setFailed(true),
        )
      }
      lock={useTrashLock(isFromDevice)}
      failed={failed}
    />
  );
}
