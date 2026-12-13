/**
 * A 태스크's detail, opened from the 태스크 list for editing (issue #12,
 * ADR-0013). It is the same detail a 노트 shows under the 태스크's
 * checkbox, edited the same way: the 노트's extension set, child checkboxes
 * that are 태스크 of their own, and the view rule of ADR-0012. An edit here
 * goes to the 태스크 once typing pauses, and a change made elsewhere shows
 * up here unless this view changed the detail too, in which case this view
 * wins, as a 노트 does.
 */

import { useEffect, useRef, useState, type ReactElement } from "react";
import { useMutation } from "convex/react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { noteExtensions } from "~/lib/editor/extensions";
import { detailCodec } from "~/lib/editor/task-detail";
import { TaskFold } from "~/lib/editor/task-fold";
import { settle, type Side } from "~/lib/editor/task-sync";
import { TASK_SYNC_DELAY_MS, useTaskSync } from "../editor/use-task-sync";

/** Marks the editor changes made to show the 태스크's detail. */
const OWN_CHANGE = "detailSync";

export function TaskDetailEditor({ task }: { task: Doc<"tasks"> }): ReactElement {
  const [extensions] = useState(() => [...noteExtensions(), TaskFold]);
  const editor = useEditor({
    extensions,
    content: task.detail ?? "",
    immediatelyRender: false,
    editorProps: {
      attributes: { class: "note-body task-detail-body", "aria-label": `${task.title} 상세` },
    },
  });

  useTaskSync(editor, task.linkedNoteId);
  useDetailSync(editor, task._id, task.detail);

  return <EditorContent editor={editor} />;
}

function useDetailSync(editor: Editor | null, taskId: Id<"tasks">, detail: string | undefined): void {
  const updateTask = useMutation(api.tasks.update);
  // What this view last saw from the backend and last showed. Null until
  // the first plan, and again after a failed send: the 태스크 then wins.
  const last = useRef<Side<string> | null>(null);

  const sync = useRef((_editor: Editor, _closing = false) => {});
  sync.current = (editor, closing) => {
    const codec = detailCodec(editor);
    const doc = codec.write(editor.state.doc.content);
    // Read and written back, so it compares with what the editor holds.
    const server = detail === undefined ? "" : codec.write(codec.read(detail));
    const prev = last.current;
    // On first sight the 태스크 wins, as in a 노트.
    const { shown, send } = prev
      ? settle(doc !== prev.doc ? doc : undefined, server, prev)
      : { shown: server, send: false };
    last.current = { server, doc: shown };

    if (send) {
      updateTask({ taskId, detail: shown }).catch(() => {
        last.current = null;
        if (!editor.isDestroyed) sync.current(editor);
      });
    }
    if (shown !== doc && !closing && !editor.isDestroyed) {
      const { tr } = editor.state;
      tr.replaceWith(0, tr.doc.content.size, codec.read(shown));
      editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(OWN_CHANGE, true));
    }
  };

  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (editor.view.composing) schedule();
        else sync.current(editor);
      }, TASK_SYNC_DELAY_MS);
    };
    const onUpdate = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.getMeta(OWN_CHANGE)) schedule();
    };
    editor.on("update", onUpdate);
    return () => {
      clearTimeout(timer);
      editor.off("update", onUpdate);
      sync.current(editor, true);
    };
  }, [editor]);

  useEffect(() => {
    if (editor && !editor.view.composing) sync.current(editor);
  }, [editor, detail]);
}
