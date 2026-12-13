/**
 * Every 태스크 of the 소유자, oldest first, each with the 노트 it came from.
 * Toggling here changes the 태스크; a 노트 showing its checkbox follows
 * (issue #9, ADR-0012). A 태스크 opens here to edit its detail (issue #12).
 * Which rows are open is this screen's own: a 노트's folding is the
 * 태스크's, but here every row starts closed (ADR-0013).
 */
import { useState, type ReactElement } from "react";
import { useQuery } from "convex/react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { TaskDetailEditor } from "./TaskDetailEditor";
import { useSendTask } from "../drafts/DraftsProvider";

export function TaskList(): ReactElement {
  const tasks = useQuery(api.tasks.list, {});
  const sendTask = useSendTask();
  const noteIds = [...new Set((tasks ?? []).flatMap((t) => t.linkedNoteId ?? []))];
  const notes = useQuery(api.notes.linkTargets, noteIds.length > 0 ? { noteIds } : "skip");
  const noteTitles = new Map((notes ?? []).map((n) => [n.noteId, n.title]));
  const [open, setOpen] = useState<ReadonlySet<Id<"tasks">>>(new Set());
  const toggle = (taskId: Id<"tasks">) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(taskId)) next.add(taskId);
      return next;
    });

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
        const isOpen = open.has(task._id);
        return (
          <li key={task._id} data-task-id={task._id}>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={`${task.title} 상세`}
                aria-expanded={isOpen}
                className={`w-4 shrink-0 ${task.detail ? "" : "text-muted"}`}
                onClick={() => toggle(task._id)}
              >
                {isOpen ? "▾" : "▸"}
              </button>
              <input
                type="checkbox"
                aria-label={task.title}
                checked={done}
                onChange={() => void sendTask(task._id, { done: !done }).catch(() => {})}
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
            </div>
            {isOpen && (
              <div className="mb-2 ml-12 mt-1">
                <TaskDetailEditor task={task} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
