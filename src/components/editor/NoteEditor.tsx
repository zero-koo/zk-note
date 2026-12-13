/**
 * One 노트, open for editing: its title and its body, saved back as one
 * ProseMirror JSON document (ADR-0014).
 *
 * The body is loaded into the editor once, when the 노트 is first read.
 * Later answers from the live query — including the echo of our own saves —
 * are not pushed back into the editor: doing so would reset the cursor on
 * every save. Each body save names the version it started from, so another
 * device's save in the meantime is refused rather than overwritten, and this
 * screen says the edit was not saved. Taking in that other save, and keeping
 * the refused edit as a 충돌 사본, is #37's work.
 *
 * A 노트 last saved as markdown opens from that markdown and is saved as a
 * document straight away, which moves it over for good.
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { noteExtensions, storedDoc } from "~/lib/editor/extensions";
import { createAutosave, type AutosaveStatus } from "~/lib/editor/autosave";
import {
  LINK_NAME_SYNC,
  linkedNoteIds,
  syncLinkNames,
  unlinkedNames,
} from "~/lib/editor/wiki-link";
import { BODY_MAX_BYTES, bodyBytes, docText, type DocNode } from "../../../convex/noteDoc";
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

type Body = FunctionReturnType<typeof api.notes.getBody>;

export function NoteEditor({ noteId, onOpenNote }: NoteEditorProps): ReactElement {
  const note = useQuery(api.notes.get, { noteId });
  const body = useQuery(api.notes.getBody, { noteId });

  if (note === undefined || body === undefined) {
    return <p className="text-muted">불러오는 중…</p>;
  }
  // Keyed so that moving to another 노트 starts a fresh editor and autosave —
  // the previous one flushes on unmount and cannot save into the new 노트.
  return <LoadedNoteEditor key={note._id} note={note} body={body} onOpenNote={onOpenNote} />;
}

const STATUS_LABEL: Record<AutosaveStatus, string> = {
  saved: "저장됨",
  pending: "저장 대기",
  saving: "저장 중…",
  error: "저장 실패 — 다음 편집 때 다시 시도합니다",
};

/** Why the body was not saved, when the reason is not a passing failure. */
type Refusal = "conflict" | "tooLarge";

const REFUSAL_LABEL: Record<Refusal, string> = {
  conflict: "저장 안 됨 — 다른 곳에서 이 노트를 먼저 저장했습니다",
  tooLarge: "저장 안 됨 — 노트가 너무 큽니다 (1MB 초과). 내용을 줄이면 다시 저장합니다",
};

function LoadedNoteEditor({
  note,
  body,
  onOpenNote,
}: {
  note: Doc<"notes">;
  body: Body;
  onOpenNote: NoteEditorProps["onOpenNote"];
}): ReactElement {
  const update = useMutation(api.notes.update);
  const saveBody = useMutation(api.notes.saveBody);
  const [status, setStatus] = useState<AutosaveStatus>("saved");
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  // The body version this editor's content descends from. A markdown 노트
  // has none yet: its first save creates version 1.
  const version = useRef(body.kind === "doc" ? body.version : 0);

  const [autosave] = useState(() =>
    createAutosave({
      save: async ({ title, doc }) => {
        if (title !== undefined) await update({ noteId: note._id, title });
        if (doc === undefined) return;
        // Thrown so autosave keeps the edit pending, as for any failed save.
        const refuse = (why: Refusal): never => {
          setRefusal(why);
          throw new Error(why);
        };
        if (bodyBytes(doc, docText(JSON.parse(doc) as DocNode)) > BODY_MAX_BYTES) refuse("tooLarge");
        const result = await saveBody({ noteId: note._id, baseVersion: version.current, doc });
        if (result.status === "conflict") refuse("conflict");
        version.current = result.version;
        setRefusal(null);
      },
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
    // A string is markdown, which the Markdown extension parses.
    content: body.kind === "doc" ? JSON.parse(body.doc) : body.markdown,
    // SPA shell is prerendered (vite.config.ts); the editor only exists in the browser.
    immediatelyRender: false,
    editorProps: {
      attributes: { class: "note-body", "aria-label": "노트 본문" },
    },
    onCreate: ({ editor }) => {
      trackLinks(editor.state.doc);
      if (body.kind === "markdown") {
        autosave.change({ doc: storedDoc(editor) });
        void autosave.flush();
      }
    },
    onUpdate: ({ editor, transaction }) => {
      trackLinks(editor.state.doc);
      if (transaction.getMeta(LINK_NAME_SYNC)) return;
      autosave.change({ doc: storedDoc(editor) });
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

  // A renamed target renames the link in the editor (ADR-0011). That alone
  // is not saved; the next edit's save carries the new name (ADR-0014).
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
          {refusal !== null && status !== "saved" ? REFUSAL_LABEL[refusal] : STATUS_LABEL[status]}
        </span>
      </header>
      <NoteLinksContext.Provider value={links}>
        <EditorContent editor={editor} />
      </NoteLinksContext.Provider>
      <LinkPicker bridge={picker} />
    </article>
  );
}
