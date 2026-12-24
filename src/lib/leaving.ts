/** What the 사용자 typed but waits in an editor for a pause in typing, for when the page may go before one. */

const editors = new Set<() => void>();

/** Has `writeTyped` call `write`, until the returned function is called. */
export function onWriteTyped(write: () => void): () => void {
  editors.add(write);
  return () => editors.delete(write);
}

/** Hands the outbox all that waits in an editor. */
export function writeTyped(): void {
  for (const write of editors) {
    try {
      write();
    } catch (error) {
      // The others, and what the outbox has already, are to be kept still.
      console.error("떠나기 전에 편집기의 글을 담지 못했습니다:", error);
    }
  }
}
