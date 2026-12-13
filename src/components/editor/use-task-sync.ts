/**
 * Carries out `planTaskSync` for the open 노트: looks its checkboxes' 태스크
 * up, and turns each planned step into a mutation or an editor change.
 *
 * Plans run when the 태스크 answer changes (a toggle from the 태스크 list
 * shows up at once), after the 사용자 pauses typing (a title is sent once it
 * is written, not letter by letter), and when the 노트 closes (a toggle made
 * just before leaving still reaches its 태스크). Editor changes made here are
 * not undoable: the 사용자 did not make them. They are edits like any other,
 * so autosave writes them into the markdown.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  checkboxes,
  planTaskSync,
  taskIds,
  type Agreed,
  type KnownTask,
} from "~/lib/editor/task-sync";

/** How long typing must pause before a checkbox's text is sent as its title. */
export const TASK_SYNC_DELAY_MS = 500;

/** Marks the editor changes this hook makes, so they do not schedule another plan. */
const OWN_CHANGE = "taskSync";

export function useTaskSync(editor: Editor | null, noteId: Id<"notes">): void {
  const create = useMutation(api.tasks.create);
  const updateTask = useMutation(api.tasks.update);
  const setStatus = useMutation(api.tasks.updateStatus);
  const remove = useMutation(api.tasks.remove);

  // Serialized so an edit that keeps the same ids does not restart the query.
  const [idKey, setIdKey] = useState("[]");
  const ids = useMemo(() => JSON.parse(idKey) as string[], [idKey]);
  const answer = useQuery(api.tasks.lookup, ids.length > 0 ? { taskIds: ids } : "skip");
  const known = useMemo(
    () =>
      new Map<string, KnownTask>(
        (answer ?? []).map(({ taskId, task }) => [
          taskId,
          task && { id: task._id, title: task.title, done: task.status === "done" },
        ]),
      ),
    [answer],
  );

  const agreed = useRef(new Map<string, Agreed>());
  // Set when the 노트 closes. TipTap destroys the editor a moment later, so
  // `isDestroyed` alone would let a late answer edit a 노트 that is no longer
  // being saved.
  const closed = useRef(false);
  // `closing`: the 노트 is closing, so a new 태스크's id could not be put
  // on its checkbox any more. Those wait for the next open.
  const sync = useRef((_editor: Editor, _closing = false) => {});
  sync.current = (editor, closing) => {
    const plan = planTaskSync(checkboxes(editor.state.doc), known, agreed.current);
    agreed.current = plan.agreed;

    const { tr } = editor.state;
    for (const step of plan.steps) {
      if (closing && step.kind === "create") continue;
      switch (step.kind) {
        case "check": {
          const node = tr.doc.nodeAt(step.pos)!;
          tr.setNodeMarkup(step.pos, undefined, { ...node.attrs, checked: step.checked });
          break;
        }
        case "create": {
          const key = crypto.randomUUID();
          for (const pos of step.positions) {
            const node = tr.doc.nodeAt(pos)!;
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, pendingKey: key });
          }
          create({
            title: step.title,
            status: step.done ? "done" : "todo",
            linkedNoteId: noteId,
          }).then(
            (taskId) => {
              agreed.current.set(taskId, { done: step.done, text: step.title });
              // The 노트 closed before the id could be put on its checkbox,
              // so the saved markdown has none and the next open makes the
              // 태스크 again. Keep only that one.
              if (closed.current || !settle(editor, key, taskId)) void remove({ taskId });
            },
            () => settle(editor, key, null),
          );
          break;
        }
        case "rename":
          void updateTask({ taskId: step.taskId, title: step.title });
          break;
        case "setDone":
          void setStatus({ taskId: step.taskId, status: step.done ? "done" : "todo" });
          break;
      }
    }
    if (tr.docChanged && !editor.isDestroyed) dispatchOwn(editor, tr);
  };

  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Changing a checkbox mid-composition breaks the IME's input.
        if (editor.view.composing) schedule();
        else sync.current(editor);
      }, TASK_SYNC_DELAY_MS);
    };
    const trackIds = () => setIdKey(JSON.stringify(taskIds(checkboxes(editor.state.doc))));
    const onUpdate = ({ transaction }: { transaction: Transaction }) => {
      trackIds();
      if (!transaction.getMeta(OWN_CHANGE)) schedule();
    };
    // Opening plans once, from the effect below.
    trackIds();
    editor.on("update", onUpdate);
    return () => {
      clearTimeout(timer);
      editor.off("update", onUpdate);
      sync.current(editor, true);
      closed.current = true;
    };
  }, [editor]);

  useEffect(() => {
    if (editor && !editor.view.composing) sync.current(editor);
  }, [editor, known]);
}

function dispatchOwn(editor: Editor, tr: Transaction): void {
  editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(OWN_CHANGE, true));
}

/**
 * Put the new 태스크's id on the checkboxes that asked for it, wherever they
 * have moved since. When creating failed, clear the mark instead: the
 * next edit tries again. Returns false when the editor is gone and nothing
 * could be put anywhere. A checkbox deleted in the meantime leaves the
 * 태스크 behind, as a deleted checkbox always does (ADR-0012).
 */
function settle(editor: Editor, key: string, taskId: string | null): boolean {
  if (editor.isDestroyed) return false;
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
  if (tr.docChanged) dispatchOwn(editor, tr);
  return true;
}
