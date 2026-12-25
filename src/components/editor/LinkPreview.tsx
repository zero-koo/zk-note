/**
 * A look at the 노트 a link points at, without going there (zk-note#42): in a
 * box by the link for the mouse and ⌥↵, in a sheet for a finger held on it.
 * Nothing is asked of the server until then, and what was looked at once is
 * there at once, offline too (ADR-0025, ADR-0026). Only to be read.
 */

import type { Editor } from "@tiptap/core";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { type ReactElement, useContext, useEffect, useMemo, useRef, useState } from "react";
import { noteExtensions } from "~/lib/editor/extensions.ts";
import { type AskedBy, type LinkPress, watchLinks } from "~/lib/editor/link-press.ts";
import { previewDoc } from "~/lib/editor/preview.ts";
import { showTaskStates, TaskStatus } from "~/lib/editor/task-status.ts";
import { fromStored } from "~/lib/editor/tones.ts";
import { knownPart } from "~/lib/editor/unknown.ts";
import { linkedNoteIds, unlinkedNames } from "~/lib/editor/wiki-link.ts";
import { noop } from "~/lib/noop.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { parseDoc } from "../../../convex/noteDoc.ts";
import { isClosed } from "../../../convex/taskStatus.ts";
import { useOutbox } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { Bar, Loading } from "../layout/loading.tsx";
import { BUTTON } from "../layout/ui.ts";
import { noteName } from "../notes/note-name.ts";
import { Drawer, DrawerContent } from "../ui/drawer.tsx";
import { useFocusOnOpen } from "../ui/focus-on-open.ts";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { NoteMeta } from "./NoteMeta.tsx";
import { NoteLinksContext, useNoteLinks, WikiLinkView } from "./note-links.tsx";
import { noteSchema } from "./UnknownBody.tsx";

interface Shown {
  noteId: Id<"notes">;
  /** Its title, or the last one known of a 노트 that is gone. */
  name: string;
  isGone: boolean;
  link: HTMLElement;
  by: AskedBy;
  /** The editor had the focus this takes, so it gets it back. */
  refocus: boolean;
}

/** Within `NoteLinksContext`, whose links it is about. */
export function LinkPreview({ editor }: { editor: Editor | null }): ReactElement | null {
  const [shown, setShown] = useState<Shown | null>(null);
  const press = useRef<LinkPress>(null);
  const focusOnOpen = useFocusOnOpen("[data-slot=open-note]");

  useEffect(() => {
    if (!editor) {
      return;
    }
    press.current = watchLinks(editor, (asked, how) => {
      const noteId = asked?.dataset.preview as Id<"notes"> | undefined;
      const isGone = asked?.dataset.linkState === "broken";
      const refocus = how !== "mouse" && editor.isFocused;
      const next = asked && noteId ? { noteId, name: asked.textContent ?? "", isGone, link: asked, by: how, refocus } : null;
      // The mouse passing by leaves alone what was opened by hand, which has the focus.
      setShown((before) => (how === "mouse" && before && before.by !== "mouse" ? before : next));
    });
    return () => press.current?.stop();
  }, [editor]);

  // A body saved elsewhere may take the link away.
  useEffect(() => {
    if (!(editor && shown)) {
      return;
    }
    const look = () => !shown.link.isConnected && setShown(null);
    editor.on("update", look);
    return () => void editor.off("update", look);
  }, [editor, shown]);

  if (!shown) {
    return null;
  }
  const { noteId, name, isGone, link, by, refocus } = shown;
  const close = () => {
    setShown(null);
    if (refocus) {
      editor?.view.focus();
    }
  };
  /** As pressing the link does, which may give it an id too. */
  const open = () => {
    // Back in the editor, a phone would bring its keyboard up on the way out.
    if (by === "touch") {
      setShown(null);
    } else {
      close();
    }
    link.click();
  };
  const content = (
    <Preview key={noteId} noteId={noteId} name={name} isGone={isGone}>
      {by !== "mouse" && !isGone && (
        <button data-slot="open-note" type="button" onClick={open} className={`${BUTTON} w-full`}>
          노트 열기
        </button>
      )}
    </Preview>
  );

  if (by === "touch") {
    return (
      <Drawer open={true} onOpenChange={(isOpen) => !isOpen && close()}>
        <DrawerContent aria-label="노트 미리보기" finalFocus={false}>
          {content}
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    // Opened anew by ⌥↵ over the mouse's, for the focus to go in.
    <Popover key={by} open={true} onOpenChange={(isOpen) => !isOpen && close()}>
      <PopoverContent
        anchor={link}
        align="start"
        aria-label="노트 미리보기"
        ref={focusOnOpen.ref}
        initialFocus={by === "key" && focusOnOpen.initialFocus}
        finalFocus={false}
        onPointerEnter={() => press.current?.hold(true)}
        onPointerLeave={() => by === "mouse" && press.current?.hold(false)}
        className="w-[360px] max-w-[calc(100vw-32px)] p-[16px]"
      >
        {content}
      </PopoverContent>
    </Popover>
  );
}

function Preview({
  noteId,
  name,
  isGone,
  children,
}: Pick<Shown, "noteId" | "name" | "isGone"> & { children: React.ReactNode }): ReactElement {
  const { isDaily } = useContext(NoteLinksContext);
  return (
    <div className="flex min-h-0 flex-col gap-[12px]">
      <div>
        <h2 className="text-[16px] leading-[1.4] font-semibold break-words">{noteName(name, isDaily(noteId, name))}</h2>
        {isGone ? <Gone noteId={noteId} /> : <Live noteId={noteId} />}
      </div>
      {children}
    </div>
  );
}

function Gone({ noteId }: { noteId: Id<"notes"> }): ReactElement {
  const { idOf } = useNewIds();
  // The only one that answers for a 노트 deleted for good too: `notes.get` fails for it.
  const trashed = useQuery(api.notes.trashed, {});
  const isInTrash = trashed?.some(({ _id }) => _id === idOf(noteId));
  let said = "지워진 노트입니다.";
  if (trashed !== undefined) {
    said = isInTrash ? "휴지통에 있는 노트입니다. 복원하면 링크가 다시 이어집니다." : "완전히 지워진 노트입니다.";
  }
  return <p className="mt-[6px] text-[13px] text-muted">{said}</p>;
}

function Live({ noteId }: { noteId: Id<"notes"> }): ReactElement {
  const note = useQuery(api.notes.get, { noteId, withTrashed: true });
  const body = useQuery(api.notes.getBody, { noteId });
  const tasks = useQuery(api.tasks.forNote, { noteId });
  const unsent = useOutbox((outbox) => outbox.body(noteId)?.doc);
  const stored = unsent ?? body?.doc;

  if (!note || stored === undefined || !tasks) {
    return (
      <Loading className="mt-[6px] text-[13px]">
        <div className="mt-[10px] flex h-[96px] flex-col gap-[16px]">
          <Bar className="w-[30%]" />
          <Bar className="w-[90%]" />
          <Bar className="w-[70%]" />
        </div>
      </Loading>
    );
  }
  return (
    <>
      <NoteMeta note={note} />
      <FirstLines stored={stored} tasks={tasks} />
    </>
  );
}

type NoteTask = NonNullable<ReturnType<typeof useQuery<typeof api.tasks.forNote>>>[number];

function FirstLines({ stored, tasks }: { stored: string; tasks: NoteTask[] }): ReactElement {
  const content = useMemo(() => {
    const shown = new Map(tasks.map(({ _id, title, status }) => [_id as string, { title, done: isClosed(status) }]));
    const doc = previewDoc(knownPart(noteSchema(), parseDoc(stored)), shown);
    return doc && fromStored(doc);
  }, [stored, tasks]);
  const [extensions] = useState(() => [
    ...noteExtensions({ links: { nodeView: ReactNodeViewRenderer(WikiLinkView) } }),
    TaskStatus,
  ]);
  const editor = useEditor(
    {
      extensions,
      content,
      editable: false,
      immediatelyRender: false,
      editorProps: { attributes: { class: "note-body note-preview", "aria-label": "노트의 앞부분" } },
    },
    [content],
  );
  const refs = useMemo(
    () =>
      editor ? { ids: linkedNoteIds(editor.state.doc), names: unlinkedNames(editor.state.doc) } : { ids: [], names: [] },
    [editor],
  );
  const links = useNoteLinks(refs, noop);

  useEffect(() => {
    if (!editor) {
      return;
    }
    showTaskStates(editor, { statuses: tasks.map(({ _id, status }) => [_id, status]), frozen: [] });
    // It is to be read: Tab goes past what could be pressed in a 노트.
    for (const control of editor.view.dom.querySelectorAll<HTMLElement>("a, button, input")) {
      control.tabIndex = -1;
    }
  }, [editor, tasks]);

  if (!content) {
    return <p className="mt-[12px] text-[13px] text-subtle">보일 글이 없습니다</p>;
  }
  return (
    <NoteLinksContext.Provider value={links}>
      <EditorContent
        editor={editor}
        className="pointer-events-none mt-[12px] max-h-[240px] overflow-hidden mask-[linear-gradient(to_bottom,black_200px,transparent_240px)]"
      />
    </NoteLinksContext.Provider>
  );
}
