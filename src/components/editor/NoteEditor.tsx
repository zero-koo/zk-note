/**
 * One 노트, open for editing: its title and its body, saved back as one
 * ProseMirror JSON document (ADR-0014).
 *
 * A body saved elsewhere is swapped into the editor once this one has
 * nothing unsaved and no 한글 is being composed; the echo of our own saves
 * carries the version we already have and changes nothing. Each body save
 * names the version it started from. When another device saved in between,
 * the 노트 keeps that save and our edits go into a 충돌 사본, which this
 * screen points to; the editor then takes in the other save.
 *
 * Until an edit is saved it is also kept on this device as a draft, so
 * closing the app offline does not lose it (ADR-0015).
 *
 * Only a change to what the body says is saved. Showing each checkbox's
 * 태스크 is not one: the stored body holds only the 태스크's id (ADR-0014),
 * so opening a 노트 does not save it. A body that still holds a checkbox's
 * old title and detail loses them with its next save, once the checkbox has
 * shown its 태스크.
 *
 * A 노트 opened from what this device kept is locked until the server has said
 * what its title, body and 태스크 are now (ADR-0026): an edit started from an
 * old body would end up in a 충돌 사본. It never locks again after that.
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { useConnection, useEditLock } from "~/lib/connection";
import { useQuery, useQueryResult } from "~/lib/query-cache";
import { bodyKey, noteExtensions, storedDoc } from "~/lib/editor/extensions";
import { withShownTasks } from "~/lib/editor/task-refs";
import { focusStart, isOnFirstLine } from "~/lib/editor/first-line";
import { createAutosave, type AutosaveStatus } from "~/lib/editor/autosave";
import { ADOPTED_DOC, adoptDoc } from "~/lib/editor/adopt-doc";
import {
  LINK_NAME_SYNC,
  linkedNoteIds,
  syncLinkNames,
  unlinkedNames,
} from "~/lib/editor/wiki-link";
import { BODY_MAX_BYTES, docBytes, type DocNode } from "../../../convex/noteDoc";
import { NoteLinksContext, WikiLinkView, type NoteLinks } from "./note-links";
import { AttachmentView } from "./AttachmentView";
import { EditorBody, useUnlockOnce } from "./EditorBody";
import { LinkPicker, createLinkPicker } from "./LinkPicker";
import { SlashMenu, createSlashMenu } from "./SlashMenu";
import { CheckboxStatusMenu } from "./CheckboxStatusMenu";
import { SlashMenuExtension } from "~/lib/editor/slash-menu";
import { useTaskSync } from "./use-task-sync";
import { TaskFold } from "~/lib/editor/task-fold";
import { TaskStatus } from "~/lib/editor/task-status";
import { useDrafts } from "../drafts/DraftsProvider";
import { Icon } from "../layout/icons";
import { LoadingText } from "../layout/LoadingText";
import { ICON_BUTTON } from "../layout/ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { NEW_NOTE_TITLE } from "~/lib/note-title";
import { useNoteExport } from "./use-note-export";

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
  const { value: note, isFromDevice: isOldNote } = useQueryResult(api.notes.get, { noteId });
  const { value: body, isFromDevice: isOldBody } = useQueryResult(api.notes.getBody, { noteId });

  if (note === undefined || body === undefined) {
    return <p className="text-muted"><LoadingText /></p>;
  }
  // Keyed so that moving to another 노트 starts a fresh editor and autosave —
  // the previous one flushes on unmount and cannot save into the new 노트.
  return (
    <LoadedNoteEditor
      key={note._id}
      note={note}
      body={body}
      isLive={!isOldNote && !isOldBody}
      onOpenNote={onOpenNote}
    />
  );
}

const STATUS_LABEL: Record<AutosaveStatus, string> = {
  saved: "저장됨",
  pending: "저장 대기",
  saving: "저장 중…",
  error: "저장 실패 — 다음 편집 때 다시 시도합니다",
};

const LOCKED_LABEL = "읽기 전용 — 연결되면 고칠 수 있습니다";

const TOO_LARGE_LABEL = "저장 안 됨 — 노트가 너무 큽니다 (1MB 초과). 내용을 줄이면 다시 저장합니다";

/**
 * The body version this editor's content descends from, and the key its
 * saves carry. Edits on one base that end up refused all go into one 충돌
 * 사본, so the key changes only with the base.
 */
interface Base {
  version: number;
  saveKey: string;
}
const baseAt = (version: number): Base => ({ version, saveKey: crypto.randomUUID() });

/**
 * Whether `key` was pressed alone and is not the IME's. WebKit sends the key
 * that ends a composition after it has ended, marked only by keyCode 229.
 */
const isPlainKey = (event: KeyboardEvent, key: string) =>
  event.key === key &&
  !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) &&
  !(event.isComposing || event.keyCode === 229);

function LoadedNoteEditor({
  note,
  body,
  isLive,
  onOpenNote,
}: {
  note: Doc<"notes">;
  body: Body;
  /** `note` and `body` are the server's, not what this device kept. */
  isLive: boolean;
  onOpenNote: NoteEditorProps["onOpenNote"];
}): ReactElement {
  const update = useMutation(api.notes.update);
  const saveBody = useMutation(api.notes.saveBody);
  const generateUploadUrl = useMutation(api.attachments.generateUploadUrl);
  const createAttachment = useMutation(api.attachments.create);
  const [isLocked, setIsLocked] = useState(!isLive);
  const { isOffline } = useConnection();
  const lock = useEditLock(isLocked);
  const [uploadFailed, setUploadFailed] = useState<string | null>(null);
  const noteExport = useNoteExport();
  const [exportFailed, setExportFailed] = useState(false);
  const [status, setStatus] = useState<AutosaveStatus>("saved");
  // Read outside renders: whether a body from elsewhere may replace this one.
  const statusRef = useRef(status);
  const [tooLarge, setTooLarge] = useState(false);
  const [copyId, setCopyId] = useState<Id<"notes"> | null>(null);
  const base = useRef(baseAt(body.version));
  // The `bodyKey` of what last went to autosave or was taken in, or of the
  // body as it opened; null until the editor is mounted.
  const lastKey = useRef<string | null>(null);

  const drafts = useDrafts();
  const [autosave] = useState(() => {
    // The draft key last written, so a draft is dropped once its base moves on.
    let draftKey: string | null = null;
    const keepDraft = () => {
      const unsaved = autosave.unsaved();
      const { version, saveKey } = base.current;
      const key = unsaved ? saveKey : null;
      if (draftKey !== null && draftKey !== key) drafts.dropNote(draftKey);
      draftKey = key;
      if (unsaved) drafts.putNote({ kind: "note", noteId: note._id, baseVersion: version, saveKey, ...unsaved });
    };
    const autosave = createAutosave({
      save: async ({ title, doc }) => {
        if (title !== undefined) await update({ noteId: note._id, title });
        if (doc === undefined) return;
        // Thrown so autosave keeps the edit pending, as for any failed save.
        const large = docBytes(doc) > BODY_MAX_BYTES;
        setTooLarge(large);
        if (large) throw new Error("tooLarge");
        const { version, saveKey } = base.current;
        const result = await saveBody({ noteId: note._id, baseVersion: version, doc, saveKey });
        if (result.status === "conflict") setCopyId(result.copyId);
        else base.current = baseAt(result.version);
      },
      onStatus: (next) => {
        keepDraft();
        statusRef.current = next;
        setStatus(next);
      },
    });
    return autosave;
  });

  const [picker] = useState(createLinkPicker);
  const [slash] = useState(createSlashMenu);
  const [extensions] = useState(() => [
    ...noteExtensions({
      links: { nodeView: ReactNodeViewRenderer(WikiLinkView), picker: picker.render },
      attachments: {
        nodeView: ReactNodeViewRenderer(AttachmentView),
        upload: async (file) => {
          setUploadFailed(null);
          const mimeType = file.type || "application/octet-stream";
          const sent = await fetch(await generateUploadUrl(), {
            method: "POST",
            headers: { "Content-Type": mimeType },
            body: file,
          });
          if (!sent.ok) throw new Error(`upload ${sent.status}`);
          const { storageId } = (await sent.json()) as { storageId?: unknown };
          if (typeof storageId !== "string") throw new Error("upload answered no storageId");
          return await createAttachment({
            noteId: note._id,
            storageId: storageId as Id<"_storage">,
            fileName: file.name,
            mimeType,
            size: file.size,
          });
        },
        onUploadError: (file) => setUploadFailed(file.name),
      },
    }),
    SlashMenuExtension.configure({ render: slash.render }),
    TaskFold,
    TaskStatus,
  ]);
  // Which 노트 the body links to and which id-less names it holds, kept as
  // a serialized key so an edit that leaves both alone does not restart the
  // subscriptions.
  const [linkKey, setLinkKey] = useState(NO_LINKS);
  const refs = useMemo(() => JSON.parse(linkKey) as LinkRefs, [linkKey]);
  const trackLinks = (doc: EditorDoc) =>
    setLinkKey(JSON.stringify({ ids: linkedNoteIds(doc), names: unlinkedNames(doc) }));

  const titleInput = useRef<HTMLInputElement>(null);
  // Chrome on macOS sends a second, plain keydown for the same press of the Enter that ends a composition.
  const imeEnterHeld = useRef(false);
  const editor = useEditor({
    extensions,
    content: JSON.parse(body.doc),
    editable: !isLocked,
    // SPA shell is prerendered (vite.config.ts); the editor only exists in the browser.
    immediatelyRender: false,
    editorProps: {
      attributes: { class: "note-body", "aria-label": "노트 본문" },
      // Asked before the menus' own key handlers, so an open menu is left its arrows here.
      handleKeyDown: (view, event) => {
        const menuOpen = picker.getSnapshot() !== null || Boolean(slash.getSnapshot()?.items.length);
        const title = titleInput.current;
        if (!title || menuOpen || !isPlainKey(event, "ArrowUp") || !isOnFirstLine(view)) return false;
        title.focus();
        title.setSelectionRange(title.value.length, title.value.length);
        return true;
      },
    },
    onMount: ({ editor }) => {
      // Plugins that settle a fresh document (TrailingNode's empty last
      // line) do so on its first transaction. Run one now, so that is not
      // taken for an edit later.
      editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
      lastKey.current = bodyKey(editor);
    },
    onCreate: ({ editor }) => {
      trackLinks(editor.state.doc);
    },
    onUpdate: ({ editor, transaction }) => {
      trackLinks(editor.state.doc);
      if (lastKey.current === null || transaction.getMeta(LINK_NAME_SYNC)) return;
      const key = bodyKey(editor);
      if (transaction.getMeta(ADOPTED_DOC)) lastKey.current = key;
      if (key === lastKey.current) return;
      lastKey.current = key;
      if (!isLocked) autosave.change({ doc: storedDoc(editor) });
    },
  });

  const hasLiveTasks = useTaskSync(editor, note._id, isLocked);

  // Unsaved edits are never replaced: saving them either lands or makes a
  // 충돌 사본, and the body is taken in after that.
  useEffect(() => {
    if (!editor) return;
    const adopt = () => {
      if (editor.isDestroyed || editor.view.composing || statusRef.current !== "saved") return;
      if (body.version <= base.current.version) return;
      // Checkboxes this editor already shows stay shown rather than drawn
      // again as placeholders: the body carries only their ids.
      adoptDoc(editor, withShownTasks(JSON.parse(body.doc), editor.getJSON() as DocNode));
      base.current = baseAt(body.version);
    };
    adopt();
    // ProseMirror takes in the composed text up to 20ms after the composition
    // ends; that edit, if any, holds the body back like any other.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const afterComposing = () => {
      clearTimeout(timer);
      timer = setTimeout(adopt, 50);
    };
    const dom = editor.view.dom;
    dom.addEventListener("compositionend", afterComposing);
    return () => {
      clearTimeout(timer);
      dom.removeEventListener("compositionend", afterComposing);
    };
  }, [editor, body, status]);

  useUnlockOnce(editor, isLocked, () => isLive && hasLiveTasks(), () => setIsLocked(false));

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
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (statusRef.current === "saved") return;
      void autosave.flush();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [autosave]);

  /** The 노트 as it stands on screen, edits not saved yet included. */
  const onExport = async () => {
    if (!editor) return;
    setExportFailed(false);
    try {
      await noteExport.run(() => ({
        title: autosave.unsaved()?.title ?? note.title,
        doc: editor.getJSON() as DocNode,
      }));
    } catch {
      setExportFailed(true);
    }
  };

  return (
    <article className="flex flex-col gap-4">
      <header className="flex items-center gap-3">
        <input
          // Typed into freely, so it takes the server's title by starting over as it unlocks.
          key={isLocked ? "locked" : "open"}
          ref={titleInput}
          aria-label="노트 제목"
          className="min-w-0 flex-1 bg-transparent text-2xl font-bold outline-none mobile:text-[26px]"
          defaultValue={note.title}
          readOnly={isLocked}
          placeholder={NEW_NOTE_TITLE}
          onChange={(e) => autosave.change({ title: e.target.value })}
          onKeyDown={(e) => {
            if (!editor || isLocked) return;
            const isEnter = isPlainKey(e.nativeEvent, "Enter");
            if (e.key === "Enter" && !isEnter) imeEnterHeld.current = true;
            if (isEnter ? imeEnterHeld.current : !isPlainKey(e.nativeEvent, "ArrowDown")) return;
            e.preventDefault();
            focusStart(editor.view);
          }}
          onKeyUp={() => (imeEnterHeld.current = false)}
        />
        <span role="status" className="shrink-0 text-sm text-muted">
          {isLocked && isOffline
            ? LOCKED_LABEL
            : tooLarge && status !== "saved"
              ? TOO_LARGE_LABEL
              : STATUS_LABEL[status]}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="노트 메뉴" title="노트 메뉴" className={ICON_BUTTON}>
            <Icon name="more" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={!editor || noteExport.exporting}
              onClick={() => void onExport()}
              // It asks the server for what the ids in the body stand for.
              {...lock}
            >
              <Icon name="download" size={14} className="text-muted" />
              마크다운으로 내보내기
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {copyId !== null && (
        <p role="alert" className="text-sm">
          다른 곳에서 이 노트를 먼저 저장했습니다. 이 기기에서 고친 내용은 충돌 사본으로 저장했습니다.{" "}
          <button type="button" className="underline" onClick={() => onOpenNote(copyId)}>
            충돌 사본 열기
          </button>
        </p>
      )}
      {uploadFailed !== null && (
        <p role="alert" className="text-sm text-danger">
          {uploadFailed} 을(를) 올리지 못했습니다. 연결을 확인한 뒤 다시 넣어 주세요.
        </p>
      )}
      {exportFailed && (
        <p role="alert" className="text-sm text-danger">
          노트를 내보내지 못했습니다. 연결을 확인한 뒤 다시 해 주세요.
        </p>
      )}
      <NoteLinksContext.Provider value={links}>
        <EditorBody editor={editor} isLocked={isLocked} />
      </NoteLinksContext.Provider>
      <LinkPicker bridge={picker} />
      <SlashMenu bridge={slash} />
      <CheckboxStatusMenu editor={editor} />
    </article>
  );
}
