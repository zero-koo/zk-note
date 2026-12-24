/**
 * The body of an editor that opens on what this device kept: a 노트's or a
 * 태스크 상세's. It takes no edit until it is unlocked, and from then on always
 * does (ADR-0026): a 태스크 상세 once all it shows is the server's, a 노트 also
 * once the server is out of reach. An edit started on an old body while the
 * new one is on its way would be a false conflict.
 */
import { useEffect, type ReactElement } from "react";
import type { Editor } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { EditLock, useConnection } from "~/lib/connection";

/**
 * Call it after the effects that put the server's content in the editor:
 * effects run in order, and that content must be in when this unlocks.
 *
 * @param isLive  Asked after every render, since the content just put in can
 *   bring 태스크 of its own, whose answer renders again.
 */
export function useUnlockOnce(editor: Editor | null, isLocked: boolean, isLive: () => boolean, unlock: () => void): void {
  useEffect(() => {
    if (!editor || !isLocked || !isLive()) return;
    editor.setEditable(true, false);
    unlock();
  });
}

export function EditorBody({ editor, isLocked }: { editor: Editor | null; isLocked: boolean }): ReactElement {
  const { isOffline } = useConnection();
  return (
    <EditLock on={isLocked}>
      <EditorContent editor={editor} data-read-only={isLocked && isOffline ? "" : undefined} />
    </EditLock>
  );
}
