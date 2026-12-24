/**
 * A 태스크's detail, opened from the 태스크 list for editing. It is edited
 * the way a 노트 edits it, by the view rule of ADR-0012 (ADR-0013). Like a
 * 노트, it is locked while the server may be about to say what `task` is now,
 * and offline it is not (ADR-0026).
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import type { Doc } from "../../../convex/_generated/dataModel";
import { parseDetail } from "../../../convex/noteDoc";
import { useConnection, useIsEditLocked } from "~/lib/connection";
import { baseAt, type Base } from "~/lib/drafts/edits";
import { withIds } from "~/lib/drafts/names";
import { noteExtensions } from "~/lib/editor/extensions";
import { detailCodec, unsentOver } from "~/lib/editor/task-detail";
import { SlashMenuExtension, type SlashBlock } from "~/lib/editor/slash-menu";
import { EmojiSuggestion } from "~/lib/editor/emoji-suggestion";
import { TaskFold } from "~/lib/editor/task-fold";
import { TaskStatus } from "~/lib/editor/task-status";
import { BlockMenu } from "~/lib/editor/block-menu";
import { nextRun, settle, type Side } from "~/lib/editor/task-sync";
import { useTaskSync, whenTypingPauses } from "../editor/use-task-sync";
import { useOutbox, useUnsentDetails } from "../drafts/DraftsProvider";
import { useNewIds } from "../drafts/new-ids";
import { useTaskEdits } from "../drafts/use-task-edits";
import { AttachmentView } from "../editor/AttachmentView";
import { EditorBody, useIsFilled, useUnlockOnce } from "../editor/EditorBody";
import { CheckboxStatusMenu } from "../editor/CheckboxStatusMenu";
import { SelectionMenu } from "../editor/SelectionMenu";
import { SlashMenu, createSlashMenu } from "../editor/SlashMenu";
import { EmojiList } from "../emoji/EmojiList";
import { createEmojiBridge } from "../editor/emoji-bridge";
import { UnknownBody, firstUnknown } from "../editor/UnknownBody";

/** Marks the editor changes made to show the 태스크's detail. */
const OWN_CHANGE = "detailSync";

/** What the slash menu offers in a detail: no links or files, which only a 노트 takes in, and no 태스크, which could be the detail's own. */
const SLASH_BLOCKS: SlashBlock[] = ["plainCheckbox", "codeBlock", "table", "emoji"];

interface TaskDetailEditorProps {
  task: Doc<"tasks">;
  /** `task` is from before the server answered for its real id: a detail sent since is not in it. */
  isAwaited?: boolean;
  /** Once it is as tall as it opens. */
  onFilled?: () => void;
}

export function TaskDetailEditor({ task, isAwaited, onFilled }: TaskDetailEditorProps): ReactElement {
  const unsent = useOutbox((outbox) => outbox.details().get(task._id)?.doc);
  const unknown = useMemo(
    () => firstUnknown([unsent, task.detail].flatMap((detail) => (detail ? [parseDetail(detail)] : []))),
    [unsent, task.detail],
  );
  if (unknown) {
    return <UnknownBody doc={unknown} label={`${task.title} 상세`} className="task-detail-body" onFilled={onFilled} />;
  }
  return <KnownDetailEditor task={task} isAwaited={isAwaited} onFilled={onFilled} />;
}

function KnownDetailEditor({ task, isAwaited = false, onFilled }: TaskDetailEditorProps): ReactElement {
  const isOld = useIsEditLocked();
  const { isOffline } = useConnection();
  const [isLocked, setIsLocked] = useState(isOld && !isOffline);
  // As in a 노트, a checkbox stored with no 태스크 waits until the detail it is in is saved.
  const isUnsent = useOutbox((outbox) => outbox.details().has(outbox.idOf(task._id)));
  const [canCreate, setCanCreate] = useState(!isOld && !isUnsent);
  const [slash] = useState(createSlashMenu);
  const [emoji] = useState(createEmojiBridge);
  const [extensions] = useState(() => [
    ...noteExtensions({ attachments: { nodeView: ReactNodeViewRenderer(AttachmentView) } }),
    SlashMenuExtension.configure({ render: slash.render, blocks: SLASH_BLOCKS }),
    EmojiSuggestion.configure({ render: emoji.render }),
    TaskFold,
    TaskStatus,
    BlockMenu,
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

  const { isAllLive: hasLiveTasks, isAllShown } = useTaskSync(
    editor,
    { noteId: task.linkedNoteId, parent: { id: task._id, title: task.title, status: task.status } },
    { isLocked, canCreate },
  );
  useDetailSync(editor, task, { isLocked, isAwaited });
  const isFilled = useIsFilled(editor, isAllShown);
  // biome-ignore lint/correctness/useExhaustiveDependencies(onFilled): Told once.
  useEffect(() => {
    if (isFilled) onFilled?.();
  }, [isFilled]);
  const isAllLive = () => !isOld && hasLiveTasks();
  useUnlockOnce(
    editor,
    isLocked,
    () => isOffline || isAllLive(),
    () => setIsLocked(false),
  );
  useEffect(() => {
    if (!canCreate && !isLocked && !isUnsent && isAllLive()) setCanCreate(true);
  });

  return (
    <>
      <EditorBody editor={editor} isLocked={isLocked} shows={{ detailOf: task._id }} />
      <SlashMenu bridge={slash} />
      <EmojiList source={emoji} />
      <CheckboxStatusMenu editor={editor} shows={{ detailOf: task._id }} />
      <SelectionMenu editor={editor} />
    </>
  );
}

function useDetailSync(
  editor: Editor | null,
  task: Doc<"tasks">,
  { isLocked, isAwaited }: { isLocked: boolean; isAwaited: boolean },
): void {
  const { detail, detailVersion } = task;
  const { saveDetail } = useTaskEdits();
  const [unsentDetails, unsentDetail] = useUnsentDetails();
  const { idOf } = useNewIds();
  const unsent = unsentDetails.get(idOf(task._id));
  // What this view last saw from the backend and last showed, and the run its
  // next edit belongs to. Null until the first plan.
  const last = useRef<(Side<string> & { run: Base }) | null>(null);

  const sync = useRef((_editor: Editor, _closing = false) => {});
  sync.current = (editor, closing) => {
    const codec = detailCodec(editor);
    const doc = codec.write(editor.state.doc.content);
    // `useTaskSync` has put their real ids on the checkboxes by now.
    const named = (text: string) => withIds(text, idOf);
    const prev = last.current && {
      ...last.current,
      server: named(last.current.server),
      doc: named(last.current.doc),
    };
    // A detail not sent yet, from this view or another, stands for the
    // 태스크's, which is still the old one.
    const unsent = unsentDetail(task._id);
    const { doc: text, base } = (unsent && { doc: unsentOver(unsent.doc, detail ?? ""), base: unsent.base }) ??
      (isAwaited && prev ? { doc: prev.server, base: prev.run } : undefined) ?? {
        doc: detail ?? "",
        base: baseAt(detailVersion ?? 0),
      };
    // Read and written back, so it compares with what the editor holds.
    const server = codec.write(codec.read(text));
    // On first sight the 태스크 wins, as in a 노트.
    const { shown, send } = prev ? settle(doc !== prev.doc ? doc : undefined, server, prev) : { shown: server, send: false };
    const run = nextRun(prev, server, shown, base);
    // What is sent counts as seen: refused, it gives way to what the 태스크 holds.
    // Locked, nothing is settled: the server's detail comes as on first sight.
    last.current = isLocked ? null : { server: shown, doc: shown, run };

    if (send) saveDetail(task, shown, run);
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
  }, [editor, detail, detailVersion, unsent, isLocked]);
}
