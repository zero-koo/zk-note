/**
 * Every 태스크 of the 소유자, oldest first, each with the 노트 it came from.
 * Toggling here changes the 태스크; a 노트 showing its checkbox follows
 * (issue #9, ADR-0012).
 */
import type { ReactElement } from "react";
import { useMutation, useQuery } from "convex/react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";

export function TaskList(): ReactElement {
  const tasks = useQuery(api.tasks.list, {});
  const setStatus = useMutation(api.tasks.updateStatus);
  const noteIds = [...new Set((tasks ?? []).flatMap((t) => t.linkedNoteId ?? []))];
  const notes = useQuery(api.notes.linkTargets, noteIds.length > 0 ? { noteIds } : "skip");
  const noteTitles = new Map((notes ?? []).map((n) => [n.noteId, n.title]));

  if (tasks === undefined) return <p className="text-muted">불러오는 중…</p>;
  if (tasks.length === 0) {
    return <p className="text-muted">아직 태스크가 없습니다. 노트에 체크박스를 쓰면 여기 나타납니다.</p>;
  }

  const sorted = [...tasks].sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <ul aria-label="태스크 목록" className="flex flex-col gap-1">
      {sorted.map((task) => {
        const done = task.status === "done";
        const noteTitle = task.linkedNoteId && noteTitles.get(task.linkedNoteId);
        return (
          <li key={task._id} className="flex items-center gap-2">
            <input
              type="checkbox"
              aria-label={task.title}
              checked={done}
              onChange={() => void setStatus({ taskId: task._id, status: done ? "todo" : "done" })}
            />
            <span className={`min-w-0 flex-1 truncate ${done ? "text-muted line-through" : ""}`}>
              {task.title}
            </span>
            {task.linkedNoteId && noteTitle && (
              <Link
                to="/notes/$noteId"
                params={{ noteId: task.linkedNoteId }}
                className="shrink-0 text-sm text-muted hover:underline"
              >
                {noteTitle}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
