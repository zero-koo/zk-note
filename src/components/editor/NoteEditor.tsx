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
 * Edits go to the outbox, which keeps them on this device until the server
 * has answered (ADR-0026). A 노트 with such edits opens on them, and goes on
 * from the version they were made on.
 *
 * Only a change to what the body says is saved. Showing each checkbox's
 * 태스크 is not one: the stored body holds only the 태스크's id (ADR-0014),
 * so opening a 노트 does not save it. A body that still holds a checkbox's
 * old title and detail loses them with its next save, once the checkbox has
 * shown its 태스크.
 *
 * A 노트 opened from what this device kept is locked until the server has said
 * what its title and body are now, or is out of reach. An edit started on an
 * old body while the new one is on its way would be a 충돌 사본 for nothing;
 * offline it is taken, since a 충돌 사본 is then the worst that can come of it.
 * Neither locks again. A checkbox stored with no 태스크 gets one only once the
 * server has said what the 노트 and its 태스크 are, and has its body.
 *
 * A 노트 in the 휴지통 shows as the server has it, and stays locked (ADR-0029).
 */

import { useNavigate } from "@tanstack/react-router";
import { ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import type { FunctionReturnType } from "convex/server";
import { type ReactElement, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { putAtEnd } from "~/lib/captured.ts";
import { useConnection, useOutboxLock } from "~/lib/connection.tsx";
import { type Base, baseAt } from "~/lib/drafts/edits.ts";
import { isLocalId, withIds } from "~/lib/drafts/names.ts";
import { ADOPTED_DOC, adoptDoc } from "~/lib/editor/adopt-doc.ts";
import { BlockMenu } from "~/lib/editor/block-menu.ts";
import { EmojiSuggestion } from "~/lib/editor/emoji-suggestion.ts";
import { bodyKey, noteExtensions, storedDoc } from "~/lib/editor/extensions.ts";
import { focusStart, isOnFirstLine } from "~/lib/editor/first-line.ts";
import { NoteTags } from "~/lib/editor/note-tags.ts";
import { SlashMenuExtension } from "~/lib/editor/slash-menu.ts";
import { TaskFold } from "~/lib/editor/task-fold.ts";
import { withShownTasks, withWaiting } from "~/lib/editor/task-refs.ts";
import { TaskStatus } from "~/lib/editor/task-status.ts";
import { fromStored } from "~/lib/editor/tones.ts";
import { LINK_NAME_SYNC, linkedNoteIds, syncLinkNames, unlinkedNames } from "~/lib/editor/wiki-link.ts";
import { NEW_NOTE_TITLE } from "~/lib/note-title.ts";
import { useQuery, useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";
import { type DocNode, docTaskIds, parseDoc, withDropped } from "../../../convex/noteDoc.ts";
import { useDrafts, useOutbox } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { EmojiList } from "../emoji/EmojiList.tsx";
import { FINDS_EMOJI } from "../emoji/FieldEmojis.tsx";
import { FavoriteItem } from "../favorites/FavoriteItem.tsx";
import { HabitMenuItem } from "../habits/HabitMenuItem.tsx";
import { HabitRow } from "../habits/HabitRow.tsx";
import { IfServed } from "../habits/IfServed.tsx";
import { Icon } from "../layout/icons.tsx";
import { Loading } from "../layout/loading.tsx";
import { SaveState } from "../layout/save-state.tsx";
import { ICON_BUTTON } from "../layout/ui.ts";
import { NoteHistory } from "../notes/NoteHistory.tsx";
import type { NoteArrival } from "../notes/note-arrival.ts";
import { TrashedNotice } from "../notes/TrashedNotice.tsx";
import { TrashNoteItem } from "../notes/TrashNoteItem.tsx";
import { useNoteTrash } from "../notes/trash.ts";
import { inOpenProject } from "../projects/use-project-of.ts";
import { createTagPicker, TagPicker } from "../tags/TagPicker.tsx";
import { dayAndClock } from "../tasks/timeline.ts";
import { StartFromTemplate } from "../templates/StartFromTemplate.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { AttachmentView } from "./AttachmentView.tsx";
import { attachFailure } from "./attach-failure.ts";
import { CheckboxStatusMenu } from "./CheckboxStatusMenu.tsx";
import { EditorBody, useIsFilled, useUnlockOnce } from "./EditorBody.tsx";
import { createEmojiBridge } from "./emoji-bridge.ts";
import { createLinkPicker, LinkPicker } from "./LinkPicker.tsx";
import { LinkPreview } from "./LinkPreview.tsx";
import { NoteExportNotice } from "./NoteExportNotice.tsx";
import { NoteMeta } from "./NoteMeta.tsx";
import { NoteBodyShape, NoteShape } from "./NoteShape.tsx";
import { type LinkRefs, NoteLinksContext, useNoteLinks, WikiLinkView } from "./note-links.tsx";
import { TitleQuestion, useNoteTitle } from "./note-title.tsx";
import { SelectionMenu } from "./SelectionMenu.tsx";
import { createSlashMenu, SlashMenu } from "./SlashMenu.tsx";
import { firstUnknown, UnknownNote } from "./UnknownBody.tsx";
import { useAttach } from "./use-attach.ts";
import { useNoteExport } from "./use-note-export.ts";
import { useOpeningCursor } from "./use-opening-cursor.ts";
import { NEW_IDS, useTaskSync } from "./use-task-sync.ts";

const NO_LINKS = JSON.stringify({ ids: [], names: [] } satisfies LinkRefs);
type EditorDoc = Parameters<typeof linkedNoteIds>[0];

interface NoteEditorProps {
  noteId: Id<"notes">;
  /** Decides whether it opens with a cursor in it. */
  arrival?: NoteArrival;
  /** Follow a 노트 link. The screen decides what opening a 노트 means. */
  onOpenNote: (noteId: Id<"notes">) => void;
  /** Stands under the 노트, once it is as tall as it opens. */
  below?: ReactNode;
}

type Body = FunctionReturnType<typeof api.notes.getBody>;

export function NoteEditor({ noteId, arrival = "opened", onOpenNote, below }: NoteEditorProps): ReactElement {
  const { value: note, isFromDevice: isOldNote, isAwaited } = useQueryResult(api.notes.get, { noteId, withTrashed: true });
  const { value: body, isFromDevice: isOldBody, isAwaited: isBodyAwaited } = useQueryResult(api.notes.getBody, { noteId });

  const { keyOf } = useNewIds();
  // Asked along with them, so the line under the title comes whole (NoteMeta).
  useQuery(api.tasks.forNote, { noteId });

  // Asked again when either is another's, not on every edit made here.
  const { outbox } = useDrafts();
  const unsentRun = useOutbox((current) => current.body(noteId)?.base.saveKey);
  const unknown = useMemo(
    () => firstUnknown([outbox.body(noteId)?.doc, body?.doc].flatMap((doc) => (doc ? [parseDoc(doc)] : []))),
    [outbox, noteId, unsentRun, body?.doc],
  );

  if (note === undefined || body === undefined) {
    return (
      <Loading>
        <NoteShape />
      </Loading>
    );
  }
  if (unknown) {
    return (
      <>
        <UnknownNote note={note} doc={unknown} isOld={isOldNote} />
        {below}
      </>
    );
  }
  // Keyed so that moving to another 노트 starts a fresh editor —
  // the previous one flushes on unmount and cannot save into the new 노트.
  // So does the 휴지통, on the way in and out. A new 노트 getting its real id
  // is the same one still.
  return (
    <LoadedNoteEditor
      key={`${keyOf(note._id)} ${note.deletedAt !== undefined}`}
      note={note}
      body={body}
      isLive={!(isOldNote || isOldBody)}
      isAwaited={isAwaited}
      isDayUnknown={note.isDailyNote && (isLocalId(note._id) || isAwaited || isBodyAwaited)}
      arrival={arrival}
      onOpenNote={onOpenNote}
      below={below}
    />
  );
}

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
  isAwaited,
  isDayUnknown,
  arrival,
  onOpenNote,
  below,
}: {
  note: Doc<"notes">;
  body: Body;
  /** `note` and `body` are the server's, not what this device kept. */
  isLive: boolean;
  /** As `useQueryResult` says of `note`. */
  isAwaited: boolean;
  /** It is a 데일리 노트 made here, and the server may have one of that day with something in it. */
  isDayUnknown: boolean;
  arrival: NoteArrival;
  onOpenNote: NoteEditorProps["onOpenNote"];
  below: ReactNode;
}): ReactElement {
  const { outbox, leftFiles, arriving } = useDrafts();
  const { deletedAt } = note;
  const isTrashed = deletedAt !== undefined;
  const attach = useAttach(note._id);
  // What is on its way may have a checkbox with no 태스크. Made one before that
  // is saved, it would be made another from the 충돌 사본, should there be one.
  const isBodyOnItsWay = useOutbox((current) => current.isBodyOnItsWay(note._id));
  const { isOffline } = useConnection();
  const [openedOn] = useState(() => docTaskIds(parseDoc(outbox.body(note._id)?.doc ?? body.doc)));
  const tasks = useQueryResult(api.tasks.lookup, openedOn.length > 0 ? { taskIds: openedOn } : "skip");
  // What has to wait. It only ever goes on to the next.
  const [waiting, setWaiting] = useState<"edits" | "newTasks" | "none">(() => {
    // Its checkboxes show what this device kept until the server's answer, and only a locked editor shows that.
    const isTaskUnknown = openedOn.length > 0 && (tasks.value === undefined || tasks.isFromDevice);
    if (!isLive || isTrashed || ((isTaskUnknown || isDayUnknown) && !isOffline)) {
      return "edits";
    }
    return isBodyOnItsWay ? "newTasks" : "none";
  });
  const isLocked = waiting === "edits";
  const canCreate = waiting === "none";
  const [hasPressedLocked, setHasPressedLocked] = useState(false);
  const isOpen = useRef(false);
  const [notAttached, setNotAttached] = useState<string[]>([]);
  const noteExport = useNoteExport();
  const exportLock = useOutboxLock(!canCreate);
  const navigate = useNavigate();
  const { trash } = useNoteTrash();
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isAddingHabit, setIsAddingHabit] = useState(false);
  /** When the 지난 모습 put back here was saved. */
  const [restoredFrom, setRestoredFrom] = useState<number | null>(null);
  const [copyId, setCopyId] = useState<Id<"notes"> | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const title = useNoteTitle(note, titleRef, isAwaited);
  // One moved to the 휴지통 elsewhere takes no edit: one still unsent goes into
  // a 충돌 사본. One moved there here has it before it goes.
  const isGoing = useOutbox((current) => current.unsent().trashes.has(current.idOf(note._id)));
  const unsentBody = () => (isTrashed && !isGoing ? undefined : outbox.body(note._id));
  const [unsent] = useState(unsentBody);
  // What this editor's content descends from. Edits on one base that end up
  // refused all go into one 충돌 사본, so its key changes only with the base.
  const base = useRef<Base>(unsent?.base ?? baseAt(body.version));
  // The `bodyKey` of what last went to the outbox or was taken in, or of the
  // body as it opened; null until the editor is mounted.
  const lastKey = useRef<string | null>(null);

  const latestTitle = useRef(title.current);
  latestTitle.current = title.current;

  const [picker] = useState(createLinkPicker);
  const [slash] = useState(createSlashMenu);
  const [tags] = useState(createTagPicker);
  const [emoji] = useState(createEmojiBridge);
  const [extensions] = useState(() => [
    ...noteExtensions({
      links: { nodeView: ReactNodeViewRenderer(WikiLinkView), picker: picker.render },
      attachments: {
        nodeView: ReactNodeViewRenderer(AttachmentView),
        upload: (file) => {
          setNotAttached([]);
          return attach(file);
        },
        onLeft: (left) => leftFiles.leave(note._id, left),
        onUploadError: (attaching, error) => {
          if (outbox.isGivenUp(note._id)) {
            return attaching.end("done");
          }
          // The editor outlives this screen by a moment. What it says then nobody sees.
          if (!isOpen.current) {
            return leftFiles.leave(note._id, { attaching, place: { index: 0, isEmptyLine: false } });
          }
          setNotAttached((others) => [...others, attachFailure(attaching.file, error)]);
          attaching.end("told");
        },
      },
    }),
    SlashMenuExtension.configure({ render: slash.render }),
    NoteTags.configure({ picker: tags.picker }),
    EmojiSuggestion.configure({ render: emoji.render }),
    TaskFold,
    TaskStatus,
    BlockMenu,
  ]);
  // Which 노트 the body links to and which id-less names it holds, kept as
  // a serialized key so an edit that leaves both alone does not restart the
  // subscriptions.
  const [linkKey, setLinkKey] = useState(NO_LINKS);
  const refs = useMemo(() => JSON.parse(linkKey) as LinkRefs, [linkKey]);
  const trackLinks = (doc: EditorDoc) => setLinkKey(JSON.stringify({ ids: linkedNoteIds(doc), names: unlinkedNames(doc) }));

  // Chrome on macOS sends a second, plain keydown for the same press of the Enter that ends a composition.
  const imeEnterHeld = useRef(false);
  /** Asked for from the title before the body was ready. Leaving the title, or clicking in it, takes it back. */
  const goesToBody = useRef(false);
  const stayInTitle = () => {
    goesToBody.current = false;
  };
  const editor = useEditor({
    extensions,
    content: fromStored(withWaiting(unsent ? unsentDoc(unsent.doc, body.doc) : parseDoc(body.doc))),
    editable: !isLocked,
    // SPA shell is prerendered (vite.config.ts); the editor only exists in the browser.
    immediatelyRender: false,
    editorProps: {
      attributes: { class: "note-body", "aria-label": "노트 본문" },
      // Asked before the menus' own key handlers, so an open menu is left its arrows here.
      handleKeyDown: (view, event) => {
        const menuOpen =
          picker.getSnapshot() !== null || Boolean(slash.getSnapshot()?.items.length) || tags.isOpen() || emoji.takesKeys();
        const field = titleRef.current;
        if (!field || menuOpen || !isPlainKey(event, "ArrowUp") || !isOnFirstLine(view)) {
          return false;
        }
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
        return true;
      },
    },
    onMount: ({ editor: mounted }) => {
      // Plugins that settle a fresh document (TrailingNode's empty last
      // line) do so on its first transaction. Run one now, so that is not
      // taken for an edit later.
      mounted.view.dispatch(mounted.state.tr.setMeta("addToHistory", false));
      lastKey.current = bodyKey(mounted);
    },
    onCreate: ({ editor: created }) => {
      trackLinks(created.state.doc);
    },
    onUpdate: ({ editor: updated, transaction }) => {
      trackLinks(updated.state.doc);
      if (lastKey.current === null || transaction.getMeta(LINK_NAME_SYNC)) {
        return;
      }
      const key = bodyKey(updated);
      if (transaction.getMeta(ADOPTED_DOC) || transaction.getMeta(NEW_IDS)) {
        lastKey.current = key;
      }
      if (key === lastKey.current) {
        return;
      }
      lastKey.current = key;
      if (!isLocked) {
        outbox.changeBody(note._id, latestTitle.current, storedDoc(updated), base.current);
      }
    },
  });

  const projects = useQuery(api.projects.list, {});
  // Until they are known the server decides whether the 노트's takes the 태스크.
  const project =
    note.projectId !== undefined && projects === undefined
      ? { id: note.projectId, name: "" }
      : inOpenProject(projects?.find(({ _id }) => _id === note.projectId));
  const {
    ids: taskIds,
    isTextWaiting,
    isAllLive: hasLiveTasks,
    isAllShown,
  } = useTaskSync(
    editor,
    {
      noteId: note._id,
      date: note.dailyNoteDate,
      project: project ?? undefined,
    },
    { isLocked, canCreate },
  );

  useEffect(
    () =>
      outbox.watchBody(note._id, {
        onSaved: (saveKey, next) => {
          if (saveKey === base.current.saveKey) {
            base.current = next;
          }
        },
        onCopied: setCopyId,
        // The server's body is taken in, whatever its version.
        onDropped: (saveKey) => {
          if (saveKey === base.current.saveKey) {
            base.current = baseAt(-1);
          }
        },
      }),
    [outbox, note._id],
  );

  useEffect(() => {
    if (editor) {
      editor.storage.taskStatus.onLocked = () => setHasPressedLocked(true);
    }
  }, [editor]);

  // Unsaved edits are never replaced: saving them either lands or makes a
  // 충돌 사본, and the body is taken in after that. Those of a tab that closed
  // are taken in as well, being the 노트's newest.
  const unsentRun = useOutbox((current) => current.body(note._id)?.base.saveKey);
  // biome-ignore lint/correctness/useExhaustiveDependencies(unsentBody): What it reads stays the same while this editor is mounted (see its key).
  useEffect(() => {
    if (!editor) {
      return;
    }
    // Checkboxes this editor already shows stay shown rather than drawn
    // again as placeholders: the body carries only their ids.
    const take = (doc: DocNode, from: Base) => {
      base.current = from;
      const shown = JSON.parse(withIds(JSON.stringify(editor.getJSON()), outbox.idOf)) as DocNode;
      adoptDoc(editor, withShownTasks(withWaiting(doc), shown));
    };
    const adopt = () => {
      if (editor.isDestroyed || editor.view.composing) {
        return;
      }
      const newest = unsentBody();
      if (newest) {
        if (newest.base.saveKey !== base.current.saveKey) {
          take(unsentDoc(newest.doc, body.doc), newest.base);
        }
      } else if (body.version > base.current.version) {
        take(parseDoc(body.doc), baseAt(body.version));
      }
    };
    adopt();
    return afterComposing(editor.view.dom, adopt);
  }, [editor, outbox, body, unsentRun]);

  const isFilled = useIsFilled(editor, isAllShown);
  const isAllLive = () => isLive && hasLiveTasks();
  useUnlockOnce(
    editor,
    isLocked,
    () => !isTrashed && (isOffline || (isAllLive() && !isDayUnknown)),
    () => setWaiting("newTasks"),
  );
  useEffect(() => {
    if (!editor || waiting !== "newTasks" || isBodyOnItsWay || !isAllLive()) {
      return;
    }
    setWaiting("none");
    setHasPressedLocked(false);
  });

  // Until then the body takes no focus.
  const isBodyReady = !isLocked && isFilled;
  useEffect(() => {
    if (editor && isBodyReady && goesToBody.current) {
      goesToBody.current = false;
      focusStart(editor.view);
    }
  }, [editor, isBodyReady]);
  useOpeningCursor({
    editor,
    isLocked: !isBodyReady,
    isDailyNote: note.isDailyNote,
    title: title.current,
    titleRef,
    arrival,
  });

  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  // A 노트 in the 휴지통 takes no file.
  useEffect(() => (isTrashed ? undefined : leftFiles.attend(note._id)), [leftFiles, isTrashed, note._id]);
  useEffect(() => {
    if (!editor || isLocked) {
      return;
    }
    const take = () => {
      const left = editor.isDestroyed ? [] : leftFiles.take(note._id);
      if (left.length > 0) {
        editor.commands.takeLeftFiles(left);
      }
    };
    take();
    return leftFiles.subscribe(take);
  }, [editor, leftFiles, isLocked, note._id]);
  useEffect(() => {
    if (!editor || isLocked) {
      return;
    }
    const take = () => {
      if (editor.isDestroyed || editor.view.composing) {
        return;
      }
      arriving.take(note._id, (blocks) => putAtEnd(editor, blocks));
    };
    take();
    const stopListening = arriving.subscribe(take);
    const stopWaiting = afterComposing(editor.view.dom, take);
    return () => {
      stopListening();
      stopWaiting();
    };
  }, [editor, arriving, isLocked, note._id]);

  const links = useNoteLinks(refs, onOpenNote);

  // A renamed target renames the link in the editor (ADR-0011). That alone
  // is not saved; the next edit's save carries the new name (ADR-0014).
  useEffect(() => {
    if (editor && !editor.isDestroyed) {
      syncLinkNames(editor, links.titles);
    }
  }, [editor, links]);

  // Leaving the 노트 (navigation or unmount) sends what is pending rather than
  // waiting for typing to pause.
  useEffect(() => () => outbox.flush(note._id), [outbox, note._id]);

  /** The 노트 as it stands on screen, edits not saved yet included. */
  const onExport = () => {
    if (!editor) {
      return;
    }
    void noteExport.run(() => ({ title: title.current, doc: editor.getJSON() as DocNode }));
  };

  return (
    <>
      <article className="flex flex-col gap-[16px]">
        {deletedAt !== undefined && <TrashedNotice note={note} deletedAt={deletedAt} isOld={!isLive} />}
        <header className="mb-[12px]">
          <div className="flex items-center gap-[12px]">
            <input
              ref={titleRef}
              aria-label="노트 제목"
              className="min-w-0 flex-1 bg-transparent text-[32px] leading-[1.25] font-bold tracking-[-0.025em] outline-none pointer-coarse:min-h-[44px] mobile:text-[26px]"
              defaultValue={title.shown}
              readOnly={isLocked || title.isFixed}
              placeholder={NEW_NOTE_TITLE}
              {...FINDS_EMOJI}
              onChange={(e) => title.change(e.target.value)}
              onKeyDown={(e) => {
                if (!editor || isTrashed) {
                  return;
                }
                const isEnter = isPlainKey(e.nativeEvent, "Enter");
                if (e.key === "Enter" && !isEnter) {
                  imeEnterHeld.current = true;
                }
                if (isEnter ? imeEnterHeld.current : !isPlainKey(e.nativeEvent, "ArrowDown")) {
                  return;
                }
                e.preventDefault();
                if (isBodyReady) {
                  focusStart(editor.view);
                } else {
                  goesToBody.current = true;
                }
              }}
              onBlur={stayInTitle}
              onPointerDown={stayInTitle}
              onKeyUp={() => {
                imeEnterHeld.current = false;
              }}
            />
            {!isTrashed && (
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="노트 메뉴" title="노트 메뉴" className={ICON_BUTTON}>
                  <Icon name="more" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={!editor || noteExport.state.kind === "exporting"}
                    onClick={onExport}
                    // Out of the server's reach, it is made from what this device kept.
                    {...exportLock}
                  >
                    <Icon name="download" size={14} className="text-muted" />
                    마크다운으로 내보내기
                  </DropdownMenuItem>
                  <FavoriteItem
                    target={{ kind: "note", id: note._id, title: title.current, isDailyNote: note.isDailyNote }}
                  />
                  <DropdownMenuItem onClick={() => void navigate({ to: "/notes/graph", search: { note: note._id } })}>
                    <Icon name="graph" size={14} className="text-muted" />
                    이어진 노트를 그래프로 보기
                  </DropdownMenuItem>
                  {/* The server has nothing yet of one it has not made. */}
                  <DropdownMenuItem disabled={isLocalId(note._id)} onClick={() => setIsHistoryOpen(true)}>
                    <Icon name="history" size={14} className="text-muted" />
                    지난 기록
                  </DropdownMenuItem>
                  {note.isDailyNote ? (
                    <IfServed>
                      <HabitMenuItem onAdd={() => setIsAddingHabit(true)} />
                    </IfServed>
                  ) : null}
                  <DropdownMenuSeparator />
                  <TrashNoteItem onClick={() => trash({ ...note, title: title.current })} />
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <NoteMeta note={note} />
          {note.dailyNoteDate !== undefined && !isTrashed && (
            <IfServed>
              <HabitRow date={note.dailyNoteDate} isAdding={isAddingHabit} onAdding={setIsAddingHabit} />
            </IfServed>
          )}
        </header>
        {!isTrashed && <SaveState noteId={note._id} taskIds={taskIds} isTaskTextWaiting={isTextWaiting} />}
        {title.question ? <TitleQuestion question={title.question} /> : null}
        {!canCreate && hasPressedLocked && (
          <p role="alert" className="text-sm text-muted">
            이 태스크는 이 기기에서 연 적이 없어 연결되면 보이고 고칠 수 있습니다.
          </p>
        )}
        {copyId !== null && (
          <p role="alert" className="text-sm">
            다른 곳에서 이 노트를 먼저 저장했습니다. 이 기기에서 고친 내용은 충돌 사본으로 저장했습니다.{" "}
            <button type="button" className="underline" onClick={() => onOpenNote(copyId)}>
              충돌 사본 열기
            </button>
          </p>
        )}
        {restoredFrom !== null && (
          <p role="status" className="text-sm">
            {dayAndClock(restoredFrom, Date.now())} 모습으로 되돌렸습니다. 되돌리기 전 모습은 지난 기록에 있습니다.{" "}
            <button type="button" className="underline" onClick={() => setIsHistoryOpen(true)}>
              지난 기록 열기
            </button>
          </p>
        )}
        {isHistoryOpen && note.deletedAt === undefined && (
          <NoteHistory noteId={note._id} onClose={() => setIsHistoryOpen(false)} onRestored={setRestoredFrom} />
        )}
        {notAttached.length > 0 && (
          <div role="alert" className="text-sm text-danger">
            {notAttached.map((failure, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: one is only ever added last, and two may say the same.
              <p key={i}>{failure}</p>
            ))}
          </div>
        )}
        <NoteExportNotice state={noteExport.state} className="text-sm" />
        <NoteLinksContext.Provider value={links}>
          <div className="relative">
            {!isFilled && (
              <div className="absolute inset-0">
                <Loading>
                  <NoteBodyShape />
                </Loading>
              </div>
            )}
            {/* There but unseen, asking for the 태스크 that fill it. */}
            <div inert={!isFilled} className={isFilled ? undefined : "opacity-0"}>
              <EditorBody editor={editor} isLocked={isLocked} shows={{ noteId: note._id }} />
              {editor && !isLocked && <StartFromTemplate editor={editor} date={note.dailyNoteDate} />}
            </div>
          </div>
          <LinkPreview editor={editor} />
        </NoteLinksContext.Provider>
        <LinkPicker bridge={picker} />
        <SlashMenu bridge={slash} />
        <TagPicker bridge={tags} noteId={note._id} />
        <EmojiList source={emoji} />
        <CheckboxStatusMenu editor={editor} shows={{ noteId: note._id }} />
        <SelectionMenu editor={editor} />
      </article>
      {isFilled && below}
    </>
  );
}

/**
 * Calls `act` after each composition in `dom`, until the returned function is
 * called. ProseMirror takes in the composed text up to 20ms after it ends;
 * that edit, if any, is made first.
 */
function afterComposing(dom: HTMLElement, act: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(act, 50);
  };
  dom.addEventListener("compositionend", wait);
  return () => {
    clearTimeout(timer);
    dom.removeEventListener("compositionend", wait);
  };
}

/** An unsent body, with what an app from before left out of it, as the server will put it back (ADR-0032, ADR-0034). */
const unsentDoc = (unsent: string, body: string): DocNode => withDropped(parseDoc(unsent), parseDoc(body));
