/**
 * A 태스크's detail, opened from the 태스크 list for editing. It is edited
 * the way a 노트 edits it, by the view rule of ADR-0012 (ADR-0013).
 */

import { useEffect, useReducer, useRef, useState, type ReactElement } from "react";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { newRun, type DetailRun } from "~/lib/drafts/book";
import { noteExtensions } from "~/lib/editor/extensions";
import { detailCodec } from "~/lib/editor/task-detail";
import { TaskFold } from "~/lib/editor/task-fold";
import { TaskStatus } from "~/lib/editor/task-status";
import { settle, type Side } from "~/lib/editor/task-sync";
import { useTaskSync, whenTypingPauses } from "../editor/use-task-sync";
import { useDrafts, useSendTask } from "../drafts/DraftsProvider";
import { AttachmentView } from "../editor/AttachmentView";
import { CheckboxStatusMenu } from "../editor/CheckboxStatusMenu";

/** Marks the editor changes made to show the 태스크's detail. */
const OWN_CHANGE = "detailSync";

export function TaskDetailEditor({ task }: { task: Doc<"tasks"> }): ReactElement {
  const [extensions] = useState(() => [
    ...noteExtensions({ attachments: { nodeView: ReactNodeViewRenderer(AttachmentView) } }),
    TaskFold,
    TaskStatus,
  ]);
  const editor = useEditor({
    extensions,
    // The detail is put in by the first sync below, as on every later change.
    content: "",
    immediatelyRender: false,
    editorProps: {
      attributes: { class: "note-body task-detail-body", "aria-label": `${task.title} 상세` },
    },
  });

  useTaskSync(editor, task.linkedNoteId);
  useDetailSync(editor, task);

  return (
    <>
      <EditorContent editor={editor} />
      <CheckboxStatusMenu editor={editor} />
    </>
  );
}

function useDetailSync(editor: Editor | null, { _id: taskId, detail, detailVersion }: Doc<"tasks">): void {
  const drafts = useDrafts();
  const sendTask = useSendTask();
  // What this view last saw from the backend and last showed. Null until
  // the first plan, and again after a failed send: the 태스크 then wins.
  const last = useRef<Side<string> | null>(null);
  // The run of edits made here belongs to. A new one starts whenever this
  // view and the 태스크 agree.
  const run = useRef<DetailRun>(newRun());
  // Counts the sends that are over. The next plan then sees the 태스크 as it is without them.
  const [sendsOver, countSend] = useReducer((n: number) => n + 1, 0);

  const sync = useRef((_editor: Editor, _closing = false) => {});
  sync.current = (editor, closing) => {
    const codec = detailCodec(editor);
    const doc = codec.write(editor.state.doc.content);
    // A detail reopened before its save lands is still the old one, and an
    // edit made on that would overwrite the save.
    const current = drafts.unsentDetail(taskId) ?? { detail: detail ?? "", ...newRun(detailVersion) };
    // Read and written back, so it compares with what the editor holds.
    const server = codec.write(codec.read(current.detail));
    const prev = last.current;
    // On first sight the 태스크 wins, as in a 노트.
    const { shown, send } = prev
      ? settle(doc !== prev.doc ? doc : undefined, server, prev)
      : { shown: server, send: false };
    last.current = { server, doc: shown };
    if (shown === server) run.current = current;

    if (send) {
      const { baseVersion, saveKey } = run.current;
      sendTask(taskId, { detail: { detail: shown, baseVersion, saveKey } })
        .then(
          (copyId) => {
            // What was sent is in the 사본. Taken as what the 태스크 held, so that
            // the 태스크 is shown again, once anything typed since is sent there too.
            if (copyId !== null && last.current) last.current.server = last.current.doc;
          },
          () => {
            last.current = null;
          },
        )
        .finally(countSend);
    }
    if (shown !== doc && !closing && !editor.isDestroyed) {
      const { tr } = editor.state;
      tr.replaceWith(0, tr.doc.content.size, codec.read(shown));
      editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(OWN_CHANGE, true));
    }
  };

  useEffect(() => {
    if (!editor) return;
    const stop = whenTypingPauses(editor, OWN_CHANGE, () => sync.current(editor));
    return () => {
      stop();
      sync.current(editor, true);
    };
  }, [editor]);

  useEffect(() => {
    if (editor && !editor.view.composing) sync.current(editor);
  }, [editor, detail, sendsOver]);
}
