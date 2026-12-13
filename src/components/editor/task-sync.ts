/**
 * Carries out `planTaskSync` for the open 노트: looks its checkboxes' 태스크
 * up, and turns each planned step into a mutation or an editor change.
 *
 * Plans run when the 태스크 answer changes (a toggle from the 태스크 list
 * shows up at once) and after the 사용자 pauses typing, so a title is sent
 * once it is written rather than letter by letter. Editor changes made here
 * are not undoable: the 사용자 did not make them. They are edits like any
 * other, so autosave writes them into the markdown.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { Editor } from "@tiptap/core";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { AUTOSAVE_DELAY_MS } from "~/lib/editor/autosave";
import {
  checkboxes,
  planTaskSync,
  taskIds,
  type KnownTask,
} from "~/lib/editor/task-sync";

export function useTaskSync(editor: Editor | null, noteId: Id<"notes">): void {
  const create = useMutation(api.tasks.create);
  const rename = useMutation(api.tasks.update);
  const setStatus = useMutation(api.tasks.updateStatus);

  // Serialized so an edit that keeps the same ids does not restart the query.
  const [idKey, setIdKey] = useState("[]");
  const ids = useMemo(() => JSON.parse(idKey) as string[], [idKey]);
  const answer = useQuery(api.tasks.lookup, ids.length > 0 ? { taskIds: ids } : "skip");
  const known = useMemo(
    () =>
      new Map<string, KnownTask>(
        (answer ?? []).map(({ taskId, task }) => [
          taskId,
          task && { title: task.title, done: task.status === "done" },
        ]),
      ),
    [answer],
  );

  const agreed = useRef(new Map<string, boolean>());
  const sync = useRef((_editor: Editor) => {});
  sync.current = (editor) => {
    if (editor.isDestroyed) return;
    const plan = planTaskSync(checkboxes(editor.state.doc), known, agreed.current);
    agreed.current = plan.agreed;

    const { tr } = editor.state;
    for (const step of plan.steps) {
      switch (step.kind) {
        case "check": {
          const node = tr.doc.nodeAt(step.pos)!;
          tr.setNodeMarkup(step.pos, undefined, { ...node.attrs, checked: step.checked });
          break;
        }
        case "create": {
          const key = crypto.randomUUID();
          const node = tr.doc.nodeAt(step.pos)!;
          tr.setNodeMarkup(step.pos, undefined, { ...node.attrs, pendingKey: key });
          create({
            title: step.title,
            status: step.done ? "done" : "todo",
            linkedNoteId: noteId,
          }).then(
            (taskId) => {
              agreed.current.set(taskId, step.done);
              settle(editor, key, taskId);
            },
            () => settle(editor, key, null),
          );
          break;
        }
        case "rename":
          void rename({ taskId: step.taskId as Id<"tasks">, title: step.title });
          break;
        case "setDone":
          void setStatus({
            taskId: step.taskId as Id<"tasks">,
            status: step.done ? "done" : "todo",
          });
          break;
      }
    }
    if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false));
  };

  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUpdate = () => {
      setIdKey(JSON.stringify(taskIds(checkboxes(editor.state.doc))));
      clearTimeout(timer);
      timer = setTimeout(() => sync.current(editor), AUTOSAVE_DELAY_MS);
    };
    onUpdate();
    editor.on("update", onUpdate);
    return () => {
      clearTimeout(timer);
      editor.off("update", onUpdate);
    };
  }, [editor]);

  useEffect(() => {
    if (editor) sync.current(editor);
  }, [editor, known]);
}

/**
 * Put the new 태스크's id on the checkbox that asked for it — wherever that
 * checkbox has moved since — or, when creating failed, clear the mark so the
 * next plan tries again. A checkbox deleted in the meantime leaves the
 * 태스크 behind, as a deleted checkbox always does (ADR-0012).
 */
function settle(editor: Editor, key: string, taskId: string | null): void {
  if (editor.isDestroyed) return;
  const { tr } = editor.state;
  tr.doc.descendants((node, pos) => {
    if (node.type.name === "taskItem" && node.attrs.pendingKey === key) {
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        pendingKey: null,
        taskId: taskId ?? node.attrs.taskId,
      });
    }
  });
  if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false));
}
