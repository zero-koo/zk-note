/**
 * The body of an editor that opens on what this device kept: a 노트's or a
 * 태스크 상세's. It takes no edit until it is unlocked, and from then on always
 * does (ADR-0026): once all it shows is the server's, or the server is out of
 * reach. An edit started on an old body while the
 * new one is on its way would be a false conflict.
 */

import type { Editor } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { type ReactElement, useEffect, useReducer, useState } from "react";
import { EditLock, useConnection } from "~/lib/connection.tsx";
import { areAttachmentsAnswered } from "~/lib/editor/attachment.ts";
import { BlockHandle } from "./BlockHandle.tsx";
import type { EditorSubject } from "./use-convert.tsx";

/**
 * Call it after the effects that put the server's content in the editor:
 * effects run in order, and that content must be in when this unlocks.
 *
 * @param isReady  Asked after every render, since the content just put in can
 *   bring 태스크 of its own, whose answer renders again.
 */
export function useUnlockOnce(editor: Editor | null, isLocked: boolean, isReady: () => boolean, unlock: () => void): void {
  useEffect(() => {
    if (!(editor && isLocked && isReady())) {
      return;
    }
    editor.setEditable(true, false);
    unlock();
  });
}

/**
 * Whether the editor holds all it opens with, or never will for want of the
 * server. A body has only the ids of its 태스크 and 첨부, and the details can
 * bring more; each answer makes it taller. Once true it stays so. Call it after the
 * effects that put the content in.
 */
export function useIsFilled(editor: Editor | null, isAllShown: () => boolean): boolean {
  const { isOffline } = useConnection();
  const [isFilled, setIsFilled] = useState(false);
  const [, lookAgain] = useReducer((times: number) => times + 1, 0);
  useEffect(() => {
    if (!editor || isFilled) {
      return;
    }
    editor.on("attachmentAnswered", lookAgain);
    return () => void editor.off("attachmentAnswered", lookAgain);
  }, [editor, isFilled]);
  useEffect(() => {
    if (!isFilled && editor && (isOffline || (isAllShown() && areAttachmentsAnswered(editor)))) {
      setIsFilled(true);
    }
  });
  return isFilled;
}

export function EditorBody({
  editor,
  isLocked,
  shows,
}: {
  editor: Editor | null;
  isLocked: boolean;
  /** Absent for what is only ever read. */
  shows?: EditorSubject;
}): ReactElement {
  const { isOffline } = useConnection();
  return (
    <EditLock on={isLocked}>
      <div className="relative">
        <EditorContent editor={editor} data-read-only={isLocked && isOffline ? "" : undefined} />
        {editor && !isLocked && shows && <BlockHandle editor={editor} shows={shows} />}
      </div>
    </EditLock>
  );
}
