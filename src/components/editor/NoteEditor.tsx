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

import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useMutation, useQuery } from "convex/react";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { getMarkdown, noteExtensions } from "~/lib/editor/extensions";
import { createAutosave, type AutosaveStatus } from "~/lib/editor/autosave";
import { linkedNoteIds, syncLinkNames, unlinkedNames } from "~/lib/editor/wiki-link";
import { NoteLinksContext, WikiLinkView, type NoteLinks } from "./note-links";
import { LinkPicker, createLinkPicker } from "./LinkPicker";
import { useTaskSync } from "./use-task-sync";
import { TaskFold } from "~/lib/editor/task-fold";

interface LinkRefs {
  ids: string[];
  names: string[];
}
const NO_LINKS = JSON.stringify({ ids: [], names: [] } satisfies LinkRefs);
type EditorDoc = Parameters<typeof linkedNoteIds>[0];

interface NoteEditorProps {
  noteId: Id<"notes">;
  /** Follow a 노트 link. The screen decides what opening a 노트 means. */
  onOpenNote: (noteId: Id<"notes">) => void;
}

export function NoteEditor({ noteId, onOpenNote }: NoteEditorProps): ReactElement {
  const note = useQuery(api.notes.get, { noteId });

  if (note === undefined) {
    return <p className="text-muted">불러오는 중…</p>;
  }
  // Keyed so that moving to another 노트 starts a fresh editor and autosave —
  // the previous one flushes on unmount and cannot save into the new 노트.
  return <LoadedNoteEditor key={note._id} note={note} onOpenNote={onOpenNote} />;
}

const STATUS_LABEL: Record<AutosaveStatus, string> = {
  saved: "저장됨",
  pending: "저장 대기",
  saving: "저장 중…",
  error: "저장 실패 — 다음 편집 때 다시 시도합니다",
};

function LoadedNoteEditor({
  note,
  onOpenNote,
}: {
  note: Doc<"notes">;
  onOpenNote: NoteEditorProps["onOpenNote"];
}): ReactElement {
  const update = useMutation(api.notes.update);
  const [status, setStatus] = useState<AutosaveStatus>("saved");

  const [autosave] = useState(() =>
    createAutosave({
      save: (patch) => update({ noteId: note._id, ...patch }),
      onStatus: setStatus,
    }),
  );

  const [picker] = useState(createLinkPicker);
  const [extensions] = useState(() => [
    ...noteExtensions({
      nodeView: ReactNodeViewRenderer(WikiLinkView),
      picker: picker.render,
    }),
    TaskFold,
  ]);
  // Which 노트 the body links to and which id-less names it holds, kept as
  // a serialized key so an edit that leaves both alone does not restart the
  // subscriptions.
  const [linkKey, setLinkKey] = useState(NO_LINKS);
  const refs = useMemo(() => JSON.parse(linkKey) as LinkRefs, [linkKey]);
  const trackLinks = (doc: EditorDoc) =>
    setLinkKey(JSON.stringify({ ids: linkedNoteIds(doc), names: unlinkedNames(doc) }));

  const editor = useEditor({
    extensions,
    content: note.content,
    // SPA shell is prerendered (vite.config.ts); the editor only exists in the browser.
    immediatelyRender: false,
    editorProps: {
      attributes: { class: "note-body", "aria-label": "노트 본문" },
    },
    onCreate: ({ editor }) => trackLinks(editor.state.doc),
    onUpdate: ({ editor }) => {
      trackLinks(editor.state.doc);
      autosave.change({ content: getMarkdown(editor) });
    },
  });

  useTaskSync(editor, note._id);

  const targets = useQuery(
    api.notes.linkTargets,
    refs.ids.length > 0 ? { noteIds: refs.ids } : "skip",
  );
  const matches = useQuery(
    api.notes.resolveTitles,
    refs.names.length > 0 ? { titles: refs.names } : "skip",
  );
  const links = useMemo<NoteLinks>(
    () => ({
      titles: new Map((targets ?? []).map((t) => [t.noteId, t.title])),
      matches: new Map((matches ?? []).map((m) => [m.title, m.noteId])),
      open: (id) => onOpenNote(id as Id<"notes">),
    }),
    [targets, matches, onOpenNote],
  );

  // A renamed target renames the link in the markdown too (ADR-0011). The
  // rewrite is an edit like any other, so autosave picks it up.
  useEffect(() => {
    if (editor && !editor.isDestroyed) syncLinkNames(editor, links.titles);
  }, [editor, links]);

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
      <NoteLinksContext.Provider value={links}>
        <EditorContent editor={editor} />
      </NoteLinksContext.Provider>
      <LinkPicker bridge={picker} />
    </article>
  );
}
