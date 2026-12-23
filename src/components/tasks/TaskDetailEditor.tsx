/**
 * A 태스크's detail, opened from the 태스크 list for editing. It is edited
 * the way a 노트 edits it, by the view rule of ADR-0012 (ADR-0013). Like a
 * 노트, it is locked while `task` is what this device kept (ADR-0026).
 */

import { useEffect, useRef, useState, type ReactElement } from "react";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { EditLock, useConnection, useEditLock } from "~/lib/connection";
import { newRun, type DetailRun } from "~/lib/drafts/book";
import { noteExtensions } from "~/lib/editor/extensions";
import { detailCodec } from "~/lib/editor/task-detail";
import { TaskFold } from "~/lib/editor/task-fold";
import { TaskStatus } from "~/lib/editor/task-status";
import { nextRun, settle, type Side } from "~/lib/editor/task-sync";
import { useTaskSync, whenTypingPauses } from "../editor/use-task-sync";
import { useDetailChanges, useDrafts, useSendTask } from "../drafts/DraftsProvider";
import { AttachmentView } from "../editor/AttachmentView";
import { CheckboxStatusMenu } from "../editor/CheckboxStatusMenu";

/** Marks the editor changes made to show the 태스크's detail. */
const OWN_CHANGE = "detailSync";

export function TaskDetailEditor({ task }: { task: Doc<"tasks"> }): ReactElement {
  const { disabled: isOld = false } = useEditLock();
  const { isOffline } = useConnection();
  const [isLocked, setIsLocked] = useState<boolean>(isOld);
  const [extensions] = useState(() => [
    ...noteExtensions({ attachments: { nodeView: ReactNodeViewRenderer(AttachmentView) } }),
    TaskFold,
    TaskStatus,
  ]);
  const editor = useEditor({
    extensions,
    // The detail is put in by the first sync below, as on every later change.
    content: "",
    editable: !isLocked,
    immediatelyRender: false,
    editorProps: {
      attributes: { class: "note-body task-detail-body", "aria-label": `${task.title} 상세` },
    },
  });

  const hasLiveTasks = useTaskSync(editor, task.linkedNoteId, isLocked);
  useDetailSync(editor, task, isLocked);

  // After the effect above has shown the detail. That can bring other 태스크,
  // whose answer renders this again.
  useEffect(() => {
    if (!editor || !isLocked || isOld || !hasLiveTasks()) return;
    editor.setEditable(true, false);
    setIsLocked(false);
  });

  return (
    <>
      <EditLock on={isLocked}>
        <EditorContent editor={editor} data-read-only={isLocked && isOffline ? "" : undefined} />
      </EditLock>
      <CheckboxStatusMenu editor={editor} />
    </>
  );
}

function useDetailSync(
  editor: Editor | null,
  { _id: taskId, detail, detailVersion }: Doc<"tasks">,
  isLocked: boolean,
): void {
  const drafts = useDrafts();
  const sendTask = useSendTask();
  const detailChanges = useDetailChanges();
  // What this view last saw from the backend and last showed, and the run its
  // next edit belongs to. Null until the first plan.
  const last = useRef<(Side<string> & { run: DetailRun }) | null>(null);

  const sync = useRef((_editor: Editor, _closing = false) => {});
  sync.current = (editor, closing) => {
    const codec = detailCodec(editor);
    const doc = codec.write(editor.state.doc.content);
    // A detail not sent yet, from this view or another, stands for the
    // 태스크's, which is still the old one.
    const current = drafts.unsentDetail(taskId) ?? { detail: detail ?? "", ...newRun(detailVersion) };
    // Read and written back, so it compares with what the editor holds.
    const server = codec.write(codec.read(current.detail));
    const prev = last.current;
    // On first sight the 태스크 wins, as in a 노트.
    const { shown, send } = prev
      ? settle(doc !== prev.doc ? doc : undefined, server, prev)
      : { shown: server, send: false };
    const run = nextRun(prev, server, shown, current);
    // What is sent counts as seen: refused, it gives way to what the 태스크 holds.
    // Locked, nothing is settled: the server's detail comes as on first sight.
    last.current = isLocked ? null : { server: shown, doc: shown, run };

    if (send) {
      sendTask(taskId, { detail: { detail: shown, ...run } }).catch((error: unknown) =>
        console.error("태스크 상세를 저장하지 못했습니다:", error),
      );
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
  }, [editor, detail, detailVersion, detailChanges, isLocked]);
}
