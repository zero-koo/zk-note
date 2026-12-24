/**
 * The files whose editor closed before they were in their 노트 (zk-note#115).
 * Each belongs to this list or to one open editor, never to both. Nothing is
 * put into the body of a 노트 past an editor that has it open: that would not
 * see it, and write over it.
 */

import type { Id } from "../../../convex/_generated/dataModel";
import { placeAfter, type LeftFile } from "../editor/left-file";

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
  /** `file` is in the body, or is given up. */
  remove(file: WaitingFile, isIn: boolean): void;
  subscribe(listener: () => void): () => void;
}

/** @param idOf  The real id of what a local one stands for, as far as is known. */
export function createLeftFiles(idOf: (noteId: Id<"notes">) => Id<"notes">): LeftFiles {
  let files: readonly WaitingFile[] = [];
  let unattended = files;
  const open = new Set<{ noteId: Id<"notes"> }>();
  const listeners = new Set<() => void>();
  const isSame = (a: Id<"notes">, b: Id<"notes">) => idOf(a) === idOf(b);
  const change = (next: readonly WaitingFile[]) => {
    files = next;
    unattended = files.filter(({ noteId }) => ![...open].some((editor) => isSame(editor.noteId, noteId)));
    for (const listener of listeners) listener();
  };

  return {
    leave(noteId, { attaching, place }) {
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
    remove(file, isIn) {
      const others = files.filter(({ key }) => key !== file.key);
      const moved = (other: WaitingFile) =>
        isIn && isSame(other.noteId, file.noteId) ? { ...other, place: placeAfter(other.place, file.place) } : other;
      change(others.map(moved));
      file.attaching.end();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
