/**
 * One 노트, open for editing: its title and its body, saved back as markdown.
 *
 * The body is loaded into the editor once, when the 노트 is first read.
 * Later answers from the live query — including the echo of our own saves —
 * are not pushed back into the editor: doing so would reset the cursor on
 * every save, and the 노트's markdown is what we just wrote anyway. Another
 * device's save arriving mid-edit is the LWW case ADR-0003 accepts; detecting
 * it is REQUIREMENTS §10-9's work, not this component's.
 */

import { useEffect, useRef, useState, type ReactElement } from "react";
import { useMutation, useQuery } from "convex/react";
import { EditorContent, useEditor } from "@tiptap/react";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { getMarkdown, noteExtensions } from "~/lib/editor/extensions";
import { createAutosave, type AutosaveStatus } from "~/lib/editor/autosave";

export function NoteEditor({ noteId }: { noteId: Id<"notes"> }): ReactElement {
  const note = useQuery(api.notes.get, { noteId });

  if (note === undefined) {
    return <p className="text-muted">불러오는 중…</p>;
  }
  // Keyed so that moving to another 노트 starts a fresh editor and autosave —
  // the previous one flushes on unmount and cannot save into the new 노트.
  return <LoadedNoteEditor key={note._id} note={note} />;
}

const STATUS_LABEL: Record<AutosaveStatus, string> = {
  saved: "저장됨",
  pending: "저장 대기",
  saving: "저장 중…",
  error: "저장 실패 — 다음 편집 때 다시 시도합니다",
};

function LoadedNoteEditor({ note }: { note: Doc<"notes"> }): ReactElement {
  const update = useMutation(api.notes.update);
  const [status, setStatus] = useState<AutosaveStatus>("saved");

  const [autosave] = useState(() =>
    createAutosave({
      save: (patch) => update({ noteId: note._id, ...patch }),
      onStatus: setStatus,
    }),
  );

  const editor = useEditor({
    extensions: noteExtensions(),
    content: note.content,
    // SPA shell is prerendered (vite.config.ts); the editor only exists in the browser.
    immediatelyRender: false,
    editorProps: {
      attributes: { class: "note-body", "aria-label": "노트 본문" },
    },
    onUpdate: ({ editor }) => {
      autosave.change({ content: getMarkdown(editor) });
    },
  });

  // Leaving the 노트 (navigation or unmount) saves what is pending rather than
  // waiting out the debounce.
  useEffect(
    () => () => {
      void autosave.flush();
      autosave.dispose();
    },
    [autosave],
  );

  // Closing the window with unsaved edits: try to save, and ask the browser to
  // hold the page while it does.
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (statusRef.current === "saved") return;
      void autosave.flush();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [autosave]);

  return (
    <article className="flex flex-col gap-4">
      <header className="flex items-center gap-3">
        <input
          aria-label="노트 제목"
          className="min-w-0 flex-1 bg-transparent text-2xl font-bold outline-none"
          defaultValue={note.title}
          placeholder="제목 없음"
          onChange={(e) => autosave.change({ title: e.target.value })}
        />
        <span role="status" className="shrink-0 text-sm text-muted">
          {STATUS_LABEL[status]}
        </span>
      </header>
      <EditorContent editor={editor} />
    </article>
  );
}
