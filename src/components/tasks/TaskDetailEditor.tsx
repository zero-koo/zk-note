/**
 * A 태스크's detail, opened from the 태스크 list for editing. It is edited
 * the way a 노트 edits it, by the view rule of ADR-0012 (ADR-0013). Like a
 * 노트, it is locked while the server may be about to say what `task` is now,
 * and offline it is not (ADR-0026).
 */

import type { Editor } from "@tiptap/core";
import { ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { useConnection, useIsEditLocked } from "~/lib/connection.tsx";
import { type Base, baseAt } from "~/lib/drafts/edits.ts";
import { withIds } from "~/lib/drafts/names.ts";
import { BlockMenu } from "~/lib/editor/block-menu.ts";
import { EmojiSuggestion } from "~/lib/editor/emoji-suggestion.ts";
import { noteExtensions } from "~/lib/editor/extensions.ts";
import { type SlashBlock, SlashMenuExtension, TEXT_BLOCKS } from "~/lib/editor/slash-menu.ts";
import { detailCodec, unsentOver } from "~/lib/editor/task-detail.ts";
import { TaskFold } from "~/lib/editor/task-fold.ts";
import { TaskStatus } from "~/lib/editor/task-status.ts";
import { nextRun, type Side, settle } from "~/lib/editor/task-sync.ts";
import { noop } from "~/lib/noop.ts";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { parseDetail } from "../../../convex/noteDoc.ts";
import { useOutbox, useUnsentDetails } from "../drafts/drafts-context.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { AttachmentView } from "../editor/AttachmentView.tsx";
import { CheckboxStatusMenu } from "../editor/CheckboxStatusMenu.tsx";
import { EditorBody, useIsFilled, useUnlockOnce } from "../editor/EditorBody.tsx";
import { createEmojiBridge } from "../editor/emoji-bridge.ts";
import { SelectionMenu } from "../editor/SelectionMenu.tsx";
import { createSlashMenu, SlashMenu } from "../editor/SlashMenu.tsx";
import { firstUnknown, UnknownBody } from "../editor/UnknownBody.tsx";
import { useTaskSync, whenTypingPauses } from "../editor/use-task-sync.ts";
import { EmojiList } from "../emoji/EmojiList.tsx";

/** Marks the editor changes made to show the 태스크's detail. */
const OWN_CHANGE = "detailSync";

/** What the slash menu offers in a detail: no links or files, which only a 노트 takes in, and no 태스크, which could be the detail's own. */
const SLASH_BLOCKS: SlashBlock[] = ["plainCheckbox", ...TEXT_BLOCKS, "emoji"];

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
  const [canCreate, setCanCreate] = useState(!(isOld || isUnsent));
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
    if (isFilled) {
      onFilled?.();
    }
  }, [isFilled]);
  const isAllLive = () => !isOld && hasLiveTasks();
  useUnlockOnce(
    editor,
    isLocked,
    () => isOffline || isAllLive(),
    () => setIsLocked(false),
  );
  useEffect(() => {
    if (!(canCreate || isLocked || isUnsent) && isAllLive()) {
      setCanCreate(true);
    }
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

  const sync = useRef<(source: Editor, closing?: boolean) => void>(noop);
  sync.current = (source, closing = false) => {
    const codec = detailCodec(source);
    const doc = codec.write(source.state.doc.content);
    // `useTaskSync` has put their real ids on the checkboxes by now.
    const named = (written: string) => withIds(written, idOf);
    const prev = last.current && {
      ...last.current,
      server: named(last.current.server),
      doc: named(last.current.doc),
    };
    // A detail not sent yet, from this view or another, stands for the
    // 태스크's, which is still the old one.
    const waiting = unsentDetail(task._id);
    const { doc: text, base } = (waiting && { doc: unsentOver(waiting.doc, detail ?? ""), base: waiting.base }) ??
      (isAwaited && prev ? { doc: prev.server, base: prev.run } : undefined) ?? {
        doc: detail ?? "",
        base: baseAt(detailVersion ?? 0),
      };
    // Read and written back, so it compares with what the editor holds.
    const server = codec.write(codec.read(text));
    // On first sight the 태스크 wins, as in a 노트.
    const { shown, send } = prev ? settle(doc === prev.doc ? undefined : doc, server, prev) : { shown: server, send: false };
    const run = nextRun(prev, server, shown, base);
    // What is sent counts as seen: refused, it gives way to what the 태스크 holds.
    // Locked, nothing is settled: the server's detail comes as on first sight.
    last.current = isLocked ? null : { server: shown, doc: shown, run };

    if (send) {
      saveDetail(task, shown, run);
    }
    if (shown !== doc && !closing && !source.isDestroyed) {
      const { tr } = source.state;
      tr.replaceWith(0, tr.doc.content.size, codec.read(shown));
      source.view.dispatch(tr.setMeta("addToHistory", false).setMeta(OWN_CHANGE, true));
    }
  };

  useEffect(() => {
    if (!editor) {
      return;
    }
    const stop = whenTypingPauses(editor, OWN_CHANGE, () => sync.current(editor));
    return () => {
      stop();
      sync.current(editor, true);
    };
  }, [editor]);

  useEffect(() => {
    if (editor && !editor.view.composing) {
      sync.current(editor);
    }
  }, [editor, detail, detailVersion, unsent, isLocked]);
}
