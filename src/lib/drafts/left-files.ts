/**
 * The files whose editor closed before they were in their 노트 (zk-note#115).
 * Each belongs to this list or to one open editor, never to both. Nothing is
 * put into the body of a 노트 past an editor that has it open: that would not
 * see it, and write over it.
 */

import type { Id } from "../../../convex/_generated/dataModel";
import { placeAfter, type LeftFile, type Place } from "../editor/attachment-place";

export type Outcome = { attachmentId: string } | { error: unknown };

export interface WaitingFile extends LeftFile {
  key: string;
  noteId: Id<"notes">;
  /** Null while it is still on its way. */
  outcome: Outcome | null;
}

export interface LeftFiles {
  leave(noteId: Id<"notes">, left: LeftFile): void;
  /** Those of the 노트, which are the caller's from here on. */
  take(noteId: Id<"notes">): LeftFile[];
  /** An editor has the 노트 open. Returns what says it closed. */
  attend(noteId: Id<"notes">): () => void;
  /** Those of the 노트 no editor has open. The same array until something in it changes. */
  unattended(): readonly WaitingFile[];
  /** `file` went into the body, at `place`. */
  putIn(file: WaitingFile, place: Place): void;
  /** The 사용자 is told that `file` did not. */
  giveUp(file: WaitingFile): void;
  /** The 사용자 gave up the 노트 `file` was to go into. */
  drop(file: WaitingFile): void;
  subscribe(listener: () => void): () => void;
  /** The session is over with nobody left to put them in, nor any that come after. */
  close(): void;
}

/** @param idOf  The real id of what a local one stands for, as far as is known. */
export function createLeftFiles(idOf: (noteId: Id<"notes">) => Id<"notes">): LeftFiles {
  let files: readonly WaitingFile[] = [];
  let unattended = files;
  let isClosed = false;
  const open = new Set<{ noteId: Id<"notes"> }>();
  const listeners = new Set<() => void>();
  const isSame = (a: Id<"notes">, b: Id<"notes">) => idOf(a) === idOf(b);
  const change = (next: readonly WaitingFile[]) => {
    files = next;
    unattended = files.filter(({ noteId }) => ![...open].some((editor) => isSame(editor.noteId, noteId)));
    for (const listener of listeners) listener();
  };
  const remove = (file: WaitingFile) => change(files.filter(({ key }) => key !== file.key));

  return {
    leave(noteId, { attaching, place }) {
      if (isClosed) return attaching.end("lost");
      change([...files, { key: crypto.randomUUID(), attaching, place, noteId, outcome: null }]);
      const settle = (outcome: Outcome) =>
        change(files.map((file) => (file.attaching === attaching ? { ...file, outcome } : file)));
      attaching.id.then(
        (attachmentId) => settle({ attachmentId }),
        (error: unknown) => settle({ error }),
      );
    },
    take(noteId) {
      const taken = files.filter((file) => isSame(file.noteId, noteId));
      if (taken.length > 0) change(files.filter((file) => !taken.includes(file)));
      return taken;
    },
    attend(noteId) {
      const editor = { noteId };
      open.add(editor);
      change(files);
      return () => {
        open.delete(editor);
        change(files);
      };
    },
    unattended: () => unattended,
    putIn(file, place) {
      const others = files.filter(({ key }) => key !== file.key);
      const moved = (other: WaitingFile) =>
        isSame(other.noteId, file.noteId) ? { ...other, place: placeAfter(other.place, place) } : other;
      change(others.map(moved));
      file.attaching.end("done");
    },
    giveUp(file) {
      remove(file);
      file.attaching.end("told");
    },
    drop(file) {
      remove(file);
      file.attaching.end("done");
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      isClosed = true;
      for (const { attaching } of files) attaching.end("lost");
      change([]);
    },
  };
}
